/*
 * Bounded offline checks of the Rust/WASM AES-GCM capability on the binary AEAD channel.
 *
 * Every measurement is a within-run ratio: the noble-only context and the WASM context are timed
 * in the SAME Node process on the SAME bytes. No external network, no browser, no secrets.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { invokeSyncBytesOut } from '../src/process/executors/node/runtime/capabilities/dispatch.ts';
import { BYTES_OUT_CAPABILITIES } from '../src/process/executors/node/runtime/capabilities/index.ts';
import { createAeadWasm } from '../src/process/executors/node/runtime/capabilities/aead-wasm.ts';
import { AEAD_WASM_BYTES } from '../src/process/executors/node/runtime/capabilities/aead-wasm-bytes.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const sha = (u: Uint8Array) => createHash('sha256').update(u).digest('hex');
const SIZE = 16384;
const plain = new Uint8Array(SIZE);
for (let i = 0; i < SIZE; i++) plain[i] = (i * 7 + 3) & 255;
const key128 = new Uint8Array(16).fill(7);
const key256 = new Uint8Array(32).fill(11);
const nonce = new Uint8Array(12).fill(3);
const aad = new Uint8Array([23, 3, 3, 0, 0]);
const args = (alg: string, key: Uint8Array) => JSON.stringify({ alg, key: b64(key), nonce: b64(nonce), aad: b64(aad) });
const wasm = createAeadWasm();
const withWasm = { aeadWasm: wasm } as never;
const nobleOnly = {} as never;
const seal = (ctx: never, alg: string, key: Uint8Array, bytes: Uint8Array) =>
    invokeSyncBytesOut('tls.aead.sealBytes', args(alg, key), bytes, ctx);
const open = (ctx: never, alg: string, key: Uint8Array, bytes: Uint8Array) =>
    invokeSyncBytesOut('tls.aead.openBytes', args(alg, key), bytes, ctx);

/* ---- the artifact, its embedding and its binding to the binary registry ---- */
const generated = String(execFileSync('node', ['scripts/build-aead-wasm.mjs', '--check'], { encoding: 'utf8' }));
check('generator: the checked-in WASM embedding is current', generated.includes('embedding is current'), generated.trim());
check('capability: createAeadWasm instantiates the checked-in module', wasm !== null && wasm.moduleBytes === AEAD_WASM_BYTES,
    `bytes=${AEAD_WASM_BYTES}`);
check('registry: only the two binary AEAD ops changed hands',
    Object.keys(BYTES_OUT_CAPABILITIES).sort().join(',') === 'tls.aead.openBytes,tls.aead.sealBytes');

/* ---- byte-exact parity with the unchanged noble implementation ---- */
for (const [alg, key] of [['aes-128-gcm', key128], ['aes-256-gcm', key256]] as Array<[string, Uint8Array]>) {
    const a = seal(nobleOnly, alg, key, plain);
    const b = seal(withWasm, alg, key, plain);
    check(`parity: ${alg} sealBytes matches noble byte-for-byte`,
        a.ok && b.ok && Buffer.from(a.bytes).equals(Buffer.from(b.bytes)), sha(b.bytes ?? new Uint8Array(0)));
    const da = open(nobleOnly, alg, key, a.bytes as Uint8Array);
    const db = open(withWasm, alg, key, b.bytes as Uint8Array);
    check(`parity: ${alg} openBytes matches noble byte-for-byte`,
        da.ok && db.ok && Buffer.from(da.bytes).equals(Buffer.from(db.bytes)) && Buffer.from(db.bytes ?? []).equals(plain));
}

/* ---- error paths stay fixed-text on the WASM arm ---- */
const ct = seal(withWasm, 'aes-128-gcm', key128, plain).bytes as Uint8Array;
const corrupt = Uint8Array.from(ct);
corrupt[100] ^= 1;
const badTag = open(withWasm, 'aes-128-gcm', key128, corrupt);
check('corrupted tag is refused with ERR_TLS_BAD_RECORD_MAC', !badTag.ok && badTag.code === 'ERR_TLS_BAD_RECORD_MAC'
    && badTag.message === 'record failed authentication', JSON.stringify(badTag));
const short = open(withWasm, 'aes-128-gcm', key128, new Uint8Array(8));
check('short record is refused before the module runs', !short.ok && short.code === 'ERR_TLS_BAD_RECORD_MAC');
const unknown = seal(withWasm, 'nope', key128, plain);
check('unknown algorithm is refused with ERR_TLS_INVALID_ARG', !unknown.ok && unknown.code === 'ERR_TLS_INVALID_ARG');
const wrongKey = invokeSyncBytesOut('tls.aead.sealBytes',
    JSON.stringify({ alg: 'aes-128-gcm', key: b64(new Uint8Array(8)), nonce: b64(nonce), aad: b64(aad) }), plain, withWasm);
check('wrong key length is refused with ERR_TLS_INVALID_ARG', !wrongKey.ok && wrongKey.code === 'ERR_TLS_INVALID_ARG');
const longAadArgs = JSON.stringify({ alg: 'aes-128-gcm', key: b64(key128), nonce: b64(nonce), aad: b64(new Uint8Array(200).fill(1)) });
const longAad = invokeSyncBytesOut('tls.aead.sealBytes', longAadArgs, plain, withWasm);
const longAadNoble = invokeSyncBytesOut('tls.aead.sealBytes', longAadArgs, plain, nobleOnly);
check('AAD over the WASM window falls back to noble byte-for-byte',
    longAad.ok && longAadNoble.ok && Buffer.from(longAad.bytes).equals(Buffer.from(longAadNoble.bytes)));
const tooLongAad = invokeSyncBytesOut('tls.aead.sealBytes',
    JSON.stringify({ alg: 'aes-128-gcm', key: b64(key128), nonce: b64(nonce), aad: b64(new Uint8Array(300).fill(1)) }), plain, withWasm);
check('AAD over the shared cap is still refused', !tooLongAad.ok && tooLongAad.code === 'ERR_TLS_INVALID_ARG');

/* ---- shapes outside the WASM window fall back to noble without breaking ---- */
const big = new Uint8Array(65536);
for (let i = 0; i < big.length; i++) big[i] = (i * 5 + 1) & 255;
const bigA = seal(nobleOnly, 'aes-128-gcm', key128, big);
const bigB = seal(withWasm, 'aes-128-gcm', key128, big);
check('a record beyond the WASM window falls back to noble byte-for-byte',
    bigA.ok && bigB.ok && Buffer.from(bigA.bytes).equals(Buffer.from(bigB.bytes)));
const chacha = invokeSyncBytesOut('tls.aead.sealBytes', args('chacha20-poly1305', key256), plain, withWasm);
const chachaNoble = invokeSyncBytesOut('tls.aead.sealBytes', args('chacha20-poly1305', key256), plain, nobleOnly);
check('chacha20-poly1305 stays on noble', chacha.ok && chachaNoble.ok && Buffer.from(chacha.bytes).equals(Buffer.from(chachaNoble.bytes)));
const nullContext = { aeadWasm: null } as never;
const nullSeal = seal(nullContext, 'aes-128-gcm', key128, plain);
check('a null capability keeps the unchanged noble answer',
    nullSeal.ok && Buffer.from(nullSeal.bytes).equals(Buffer.from(seal(nobleOnly, 'aes-128-gcm', key128, plain).bytes as Uint8Array)));

/* ---- within-run speed ratio through the real capability dispatch ---- */
const N = 200;
for (let i = 0; i < 20; i++) { seal(nobleOnly, 'aes-128-gcm', key128, plain); seal(withWasm, 'aes-128-gcm', key128, plain); }
let t = performance.now();
for (let i = 0; i < N; i++) seal(nobleOnly, 'aes-128-gcm', key128, plain);
const jsMs = performance.now() - t;
t = performance.now();
for (let i = 0; i < N; i++) seal(withWasm, 'aes-128-gcm', key128, plain);
const wasmMs = performance.now() - t;
const ratio = jsMs / Math.max(0.001, wasmMs);
console.log(`WASM_AB noble=${jsMs.toFixed(1)} ms wasm=${wasmMs.toFixed(1)} ms N=${N} RATIO=${ratio.toFixed(3)}`);
check('the within-run A/B ratio is reported (no load-sensitive speedup gate)',
    Number.isFinite(ratio) && ratio > 0, `ratio=${ratio.toFixed(3)}`);
check('the A/B answers are byte-identical',
    Buffer.from(seal(nobleOnly, 'aes-128-gcm', key128, plain).bytes as Uint8Array)
        .equals(Buffer.from(seal(withWasm, 'aes-128-gcm', key128, plain).bytes as Uint8Array)));

if (failures.length > 0) {
    console.error(`${failures.length} checks failed`);
    process.exit(1);
}
console.log('all checks passed');
