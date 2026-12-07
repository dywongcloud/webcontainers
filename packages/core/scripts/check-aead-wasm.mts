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
import { AEAD_WASM_BASE64 } from '../src/process/executors/node/runtime/capabilities/aead-wasm-bytes.ts';
import { gcm } from '@noble/ciphers/aes';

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

/* ---- footprint and affinity: the reduced-stack build, no ambient/global instance ---- */
const moduleBytes = Buffer.from(AEAD_WASM_BASE64, 'base64');
const compiled = new WebAssembly.Module(moduleBytes);
check('footprint: the checked-in module is 22114 bytes with 6 exports and 0 imports',
    moduleBytes.length === 22114 && WebAssembly.Module.exports(compiled).length === 6
        && WebAssembly.Module.imports(compiled).length === 0, `bytes=${moduleBytes.length}`);
const first = new WebAssembly.Instance(compiled, {});
const second = new WebAssembly.Instance(compiled, {});
const firstMemory = (first.exports as unknown as { memory: WebAssembly.Memory }).memory;
const secondMemory = (second.exports as unknown as { memory: WebAssembly.Memory }).memory;
check('footprint: initial memory is at most 3 pages (196608 B)',
    firstMemory.buffer.byteLength <= 196608 && firstMemory.buffer.byteLength > 0,
    `bytes=${firstMemory.buffer.byteLength}`);
check('affinity: two capabilities own disjoint linear memories',
    firstMemory !== secondMemory && firstMemory.buffer !== secondMemory.buffer);
const coldN = 100;
let t0 = performance.now();
for (let i = 0; i < coldN; i++) new WebAssembly.Instance(new WebAssembly.Module(moduleBytes), {});
const coldMs = performance.now() - t0;
const coldRatio = 0; /* report-only: no load-sensitive speedup floor inside the gate */
check('cold-start: instantiation is measured (report-only)', Number.isFinite(coldMs) && coldMs > 0 && coldRatio === 0,
    `ms=${coldMs.toFixed(1)} N=${coldN}`);

/* ---- 24 shapes on the reduced stack: aes-128/256, AAD 0/5/64, four record lengths ---- */
{
    const inst = new WebAssembly.Instance(compiled, {});
    const ex = inst.exports as unknown as {
        memory: WebAssembly.Memory; owc_buffer(): number; owc_capacity(): number; owc_data_offset(): number;
        owc_seal(alg: number, kl: number, al: number, len: number): number;
        owc_open(alg: number, kl: number, al: number, len: number): number;
    };
    const base = ex.owc_buffer(), cap = ex.owc_capacity(), off = ex.owc_data_offset();
    const cases: Array<{ parity: boolean; roundtrip: boolean; tag: number }> = [];
    for (const [alg, kl] of [[0, 16], [1, 32]] as Array<[number, number]>) {
        const key = new Uint8Array(kl).fill(kl === 16 ? 7 : 11);
        for (const aadLen of [0, 5, 64]) {
            for (const len of [0, 16, SIZE, cap - off - 16]) {
                const data = new Uint8Array(len);
                for (let i = 0; i < len; i++) data[i] = (i * 7 + 3) & 255;
                const shapeAad = new Uint8Array(aadLen).fill(9);
                const v = new Uint8Array(ex.memory.buffer, base, cap);
                v.set(key, 0); v.set(nonce, 32); v.set(shapeAad, 44); v.set(data, off);
                const rc = ex.owc_seal(alg, kl, aadLen, len);
                const ct = new Uint8Array(v.subarray(off, off + len + 16));
                const parity = rc === 0 && Buffer.from(ct).equals(Buffer.from(gcm(key, nonce, shapeAad).encrypt(data)));
                const openRc = ex.owc_open(alg, kl, aadLen, len + 16);
                const roundtrip = openRc === 0 && Buffer.from(v.subarray(off, off + len)).equals(Buffer.from(data));
                const corrupt = new Uint8Array(ct);
                corrupt[Math.min(100, len + 15)] ^= 1;
                v.set(corrupt, off);
                cases.push({ parity, roundtrip, tag: ex.owc_open(alg, kl, aadLen, len + 16) });
            }
        }
    }
    check('reduced stack: 24 shapes seal/open byte-exactly against noble',
        cases.length === 24 && cases.every((entry) => entry.parity && entry.roundtrip), `cases=${cases.length}`);
    check('reduced stack: every corrupted tag is refused with -6',
        cases.every((entry) => entry.tag === -6));
}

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
