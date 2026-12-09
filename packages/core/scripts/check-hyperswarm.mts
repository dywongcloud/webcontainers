/*
 * Bounded offline witness for a real in-container hyperswarm flow.
 *
 * Plants a committed, compressed JS/JSON-only fixture of the published npm dependency tree of
 * hyperswarm@4.17.2 into ONE OpenWebContainer instance, then runs a guest script with three local
 * HyperDHT nodes (one bootstrapper, two peers), a server/client topic join on each Hyperswarm and
 * a two-way payload over the Noise/secretstream encrypted connection. All UDP is in-container
 * loopback; no public DHT bootstrap, gateway, browser or external network is involved.
 *
 * Gate floor: 26 CHECK PASS lines on success (register 26 for check-hyperswarm in check-uplink-gate.mjs).
 */
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { OpenWebContainer } from '../src/index.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/hyperswarm-deps.json', import.meta.url), 'utf8')) as Record<string, string>;
const keys = Object.keys(FIXTURE);
const PACKAGES = 60;
const FILES = 300;
check('fixture inflates to the full JS/JSON-only dependency tree', keys.length === FILES, `${keys.length} files`);
check('fixture carries every vendored package.json', keys.filter((k) => k.endsWith('/package.json')).length === PACKAGES, `${keys.filter((k) => k.endsWith('/package.json')).length} package.json files`);
check('fixture carries the hyperswarm, hyperdht and dht-rpc entrypoints',
    ['hyperswarm/index.js', 'hyperdht/index.js', 'dht-rpc/index.js'].every((k) => typeof FIXTURE[k] === 'string'));
check('fixture vendors no native addon binaries', keys.every((k) => !k.endsWith('.node')) &&
    keys.every((k) => /\.(js|json|mjs|cjs)$/.test(k)));

/* The two .node files are text placeholders: the guest NAPI host resolves them to shims. */
const PLACEHOLDERS: Record<string, string> = {
    'udx-native/prebuilds/linux-x64/udx-native.node': 'owc napi placeholder (udx-native)',
    'sodium-native/prebuilds/linux-x64/sodium-native.node': 'owc napi placeholder (sodium-native)',
};

const GUEST_SCRIPT = `
var Hyperswarm = null;
var DHT = null;
var loadCode = null;
var loadMessage = '';
try {
  Hyperswarm = require('hyperswarm');
  DHT = require('hyperdht');
} catch (e) {
  loadCode = e && e.code ? String(e.code) : 'ERR_UNKNOWN';
  loadMessage = e && e.message ? String(e.message) : String(e);
}
console.log('REQUIRED=' + (typeof Hyperswarm === 'function') + ',' + (typeof DHT === 'function'));
if (loadCode !== null) {
  if (loadCode === 'CANNOT_LOAD' || loadCode === 'ERR_DLOPEN_FAILED') console.log('CANNOT_LOAD ' + loadMessage);
  else console.log('UNEXPECTED ' + loadCode + ' ' + loadMessage);
  console.log('NO_ADDON_ERROR=false');
  console.log('GUEST_DONE=LOAD_ERROR');
} else {
  var sodium = require('sodium-native');
  var low = Buffer.alloc(32); low[0] = 1;
  var q = Buffer.alloc(32, 0xaa); var scalar = Buffer.alloc(32); scalar[0] = 1;
  try { sodium.crypto_scalarmult_ed25519_noclamp(q, scalar, low); console.log('LOW_ORDER=accepted'); }
  catch (e) { console.log('LOW_ORDER=refused,' + (q.toString('hex') === 'aa'.repeat(32))); }
  var key = Buffer.alloc(32, 9), nonce = Buffer.alloc(12, 3), mac = Buffer.alloc(16);
  var c1 = Buffer.alloc(3), m1 = Buffer.from('abc');
  sodium.crypto_aead_chacha20poly1305_ietf_encrypt_detached(c1, mac, m1, null, null, nonce, key);
  var opened = Buffer.alloc(3);
  sodium.crypto_aead_chacha20poly1305_ietf_decrypt_detached(opened, null, c1, mac, null, nonce, key);
  console.log('DETACHED_CHACHA=' + opened.toString());
  var c2 = Buffer.alloc(3), mac2 = Buffer.alloc(16), opened2 = Buffer.alloc(3);
  var xkey = Buffer.alloc(32, 4), xnonce = Buffer.alloc(24, 5);
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt_detached(c2, mac2, m1, null, null, xnonce, xkey);
  sodium.crypto_aead_xchacha20poly1305_ietf_decrypt_detached(opened2, null, c2, mac2, null, xnonce, xkey);
  console.log('DETACHED_XCHACHA=' + opened2.toString());
  var ssKey = Buffer.alloc(32, 6), header = Buffer.alloc(24), state = Buffer.alloc(52);
  sodium.crypto_secretstream_xchacha20poly1305_init_push(state, header, ssKey);
  var before = state.subarray(0, 32).toString('hex');
  state.fill(255, 32, 36);
  var cipher = Buffer.alloc(17);
  try {
    sodium.crypto_secretstream_xchacha20poly1305_push(state, cipher, Buffer.alloc(0), null, 0);
    console.log('COUNTER_WRAP=' + (state.subarray(0, 32).toString('hex') !== before) + ',' + state.readUInt32LE(32));
  } catch (e) { console.log('COUNTER_WRAP=error'); }
  var topic = Buffer.alloc(32, 7);
  var kp = DHT.keyPair();
  console.log('KEYPAIR=' + kp.publicKey.length + ',' + kp.secretKey.length);
  var boot = DHT.bootstrapper(49737, '127.0.0.1');
  var dhtA = new DHT({ bootstrap: ['127.0.0.1:49737'], port: 49743 });
  var dhtB = new DHT({ bootstrap: ['127.0.0.1:49737'], port: 49749 });
  var a = new Hyperswarm({ dht: dhtA });
  var b = new Hyperswarm({ dht: dhtB });
  var finished = false;
  var aConnection = false, bConnection = false, aData = false, bData = false;
  boot.ready().then(function () { console.log('BOOT_READY=true'); });
  dhtA.ready().then(function () { console.log('A_READY=true'); });
  dhtB.ready().then(function () { console.log('B_READY=true'); });
  function maybeFinish() {
    if (aConnection && bConnection && aData && bData) finish('OK');
  }
  function finish(label) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    console.log('NO_ADDON_ERROR=true');
    console.log('GUEST_DONE=' + label);
    try { a.destroy(); b.destroy(); boot.destroy(); } catch (e) {}
  }
  var timer = setTimeout(function () { finish('TIMEOUT'); }, 55000);
  function onConnection(name, socket) {
    if (name === 'a') { aConnection = true; console.log('A_CONNECTION=true'); }
    else { bConnection = true; console.log('B_CONNECTION=true'); }
    var pk = socket.publicKey ? socket.publicKey.length : 0;
    var rpk = socket.remotePublicKey ? socket.remotePublicKey.length : 0;
    var hash = socket.handshakeHash ? socket.handshakeHash.length : 0;
    console.log('ENCRYPTED_' + (name === 'a' ? 'A' : 'B') + '=' + pk + ',' + rpk + ',' + hash);
    var got = '';
    socket.on('data', function (chunk) {
      got += chunk.toString();
      var expected = name === 'a' ? 'hello-from-b' : 'hello-from-a';
      if (got.indexOf(expected) !== -1 && (name === 'a' ? !aData : !bData)) {
        if (name === 'a') aData = true; else bData = true;
        console.log((name === 'a' ? 'A_DATA=' : 'B_DATA=') + expected);
        maybeFinish();
      }
    });
    socket.on('error', function () {});
    socket.write('hello-from-' + name);
  }
  a.on('connection', function (socket) { onConnection('a', socket); });
  b.on('connection', function (socket) { onConnection('b', socket); });
  function main() {
    return Promise.all([boot.ready(), dhtA.ready(), dhtB.ready()]).then(function () {
      a.join(topic, { server: true, client: false });
      return a.flush();
    }).then(function () {
      console.log('ANNOUNCED=true');
      b.join(topic, { server: false, client: true });
      console.log('JOINED=server,client');
      return b.flush();
    });
  }
  main().catch(function (e) {
    console.log('UNEXPECTED ' + (e && e.code ? String(e.code) : 'ERR_UNKNOWN') + ' ' + (e && e.message ? String(e.message) : String(e)));
    console.log('GUEST_DONE=ERROR');
    try { clearTimeout(timer); } catch (err) {}
  });
}
`;

async function runGuest(): Promise<string> {
    const out: string[] = [];
    const container = new OpenWebContainer({ guestBudgetMs: 180000 });
    container.onOutput((chunk: string) => { out.push(chunk); });
    const dirs = new Set<string>(['/app', '/app/node_modules']);
    const plant = (rel: string, content: string) => {
        const parts = rel.split('/');
        let d = '/app/node_modules';
        for (const part of parts.slice(0, -1)) { d += '/' + part; dirs.add(d); }
        for (const dir of dirs) { try { container.createDirectory(dir); } catch { /* already exists */ } }
        container.writeFile('/app/node_modules/' + rel, content);
    };
    for (const [rel, encoded] of Object.entries(FIXTURE)) {
        plant(rel, inflateRawSync(Buffer.from(encoded, 'base64')).toString('utf8'));
    }
    for (const [rel, content] of Object.entries(PLACEHOLDERS)) plant(rel, content);
    container.writeFile('/app/server.js', GUEST_SCRIPT);
    try {
        await container.spawn('node', ['/app/server.js']);
        const end = Date.now() + 150000;
        while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await new Promise((r) => setTimeout(r, 50));
    } finally {
        await container.dispose();
    }
    return out.join('').replace(/\r/g, '');
}

const text = await runGuest();
const lines = text.split('\n');
const find = (prefix: string) => lines.find((line) => line.startsWith(prefix)) ?? '';

check('guest requires both hyperswarm and hyperdht', find('REQUIRED') === 'REQUIRED=true,true', find('REQUIRED') || text.slice(0, 240));
check('guest derives a 32/64-byte Noise key pair', find('KEYPAIR') === 'KEYPAIR=32,64', find('KEYPAIR'));check('a low-order Ed25519 point is refused without writing the output',
    find('LOW_ORDER') === 'LOW_ORDER=refused,true', find('LOW_ORDER'));
check('chacha20poly1305 detached decrypt round trips through the 5.x wrapper shape',
    find('DETACHED_CHACHA') === 'DETACHED_CHACHA=abc', find('DETACHED_CHACHA'));
check('xchacha20poly1305 detached decrypt round trips through the 5.x wrapper shape',
    find('DETACHED_XCHACHA') === 'DETACHED_XCHACHA=abc', find('DETACHED_XCHACHA'));
check('libsodium secretstream rekeys and resets the counter at wrap instead of reusing a nonce',
    find('COUNTER_WRAP') === 'COUNTER_WRAP=true,1', find('COUNTER_WRAP'));

check('local bootstrapper is ready', find('BOOT_READY') === 'BOOT_READY=true', find('BOOT_READY'));
check('server peer DHT is ready', find('A_READY') === 'A_READY=true', find('A_READY'));
check('client peer DHT is ready', find('B_READY') === 'B_READY=true', find('B_READY'));
check('server announce completed and both swarms joined the topic',
    find('ANNOUNCED') === 'ANNOUNCED=true' && find('JOINED') === 'JOINED=server,client', `${find('ANNOUNCED')} | ${find('JOINED')}`);
check('server swarm receives a connection', find('A_CONNECTION') === 'A_CONNECTION=true', find('A_CONNECTION'));
check('client swarm receives a connection', find('B_CONNECTION') === 'B_CONNECTION=true', find('B_CONNECTION'));
check('server socket carries a Noise handshake', find('ENCRYPTED_A') === 'ENCRYPTED_A=32,32,64', find('ENCRYPTED_A'));
check('client socket carries a Noise handshake', find('ENCRYPTED_B') === 'ENCRYPTED_B=32,32,64', find('ENCRYPTED_B'));
check('server receives the exact client payload', find('A_DATA') === 'A_DATA=hello-from-b', find('A_DATA'));
check('client receives the exact server payload', find('B_DATA') === 'B_DATA=hello-from-a', find('B_DATA'));
check('a real two-way encrypted payload crossed both secret streams',
    find('A_DATA') === 'A_DATA=hello-from-b' && find('B_DATA') === 'B_DATA=hello-from-a' &&
    find('ENCRYPTED_A') === 'ENCRYPTED_A=32,32,64' && find('ENCRYPTED_B') === 'ENCRYPTED_B=32,32,64',
    `${find('A_DATA')} | ${find('B_DATA')}`);
check('guest reports no native addon load error', find('NO_ADDON_ERROR') === 'NO_ADDON_ERROR=true', find('NO_ADDON_ERROR'));
check('guest script finishes', find('GUEST_DONE') === 'GUEST_DONE=OK', find('GUEST_DONE') || text.slice(-300));
check('no CANNOT_LOAD in the guest output', !/CANNOT_LOAD/.test(text), find('CANNOT_LOAD') || lines.filter((l) => /CANNOT_LOAD/.test(l)).join(' | '));
check('no ERR_DLOPEN_FAILED in the guest output', !/ERR_DLOPEN_FAILED/.test(text), lines.filter((l) => /ERR_DLOPEN_FAILED/.test(l)).join(' | '));
check('guest reported no unexpected error', !/UNEXPECTED /.test(text), find('UNEXPECTED') || lines.filter((l) => /UNEXPECTED /.test(l)).join(' | '));

if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
