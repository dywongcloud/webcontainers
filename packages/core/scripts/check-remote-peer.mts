/*
 * Bounded OFFLINE end-to-end witness: a guest `require('hyperswarm')` establishes a real
 * Noise/secretstream encrypted connection with a REMOTE host-side native Hyperswarm peer.
 *
 * The host peer uses the committed JS/JSON npm fixture plus four committed native addon prebuilds
 * (darwin-arm64 / linux-x64), inflated into a temporary host directory; nothing is downloaded and
 * no native code is planted in the guest. Guest datagrams cross the W23 policy-judged gateway UDP
 * association; the gateway's narrow allow rule names the one non-local LAN literal of this host.
 * No public DHT, public DNS, browser, OWC_LIVE, /tmp npm deps or secrets.
 *
 * Gate floor: 23 CHECK PASS lines on success (register 23 in check-uplink-gate.mjs).
 */
import dgram from 'node:dgram';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { OpenWebContainer } from '../src/index.ts';
import { createGateway } from '../../gateway/src/server.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(p: () => boolean, ms = 10000): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (p()) return true; await sleep(20); }
    return p();
}

const FIXTURES = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'fixtures');
const JS = JSON.parse(readFileSync(path.join(FIXTURES, 'hyperswarm-deps.json'), 'utf8')) as Record<string, string>;
const ADDONS = JSON.parse(readFileSync(path.join(FIXTURES, 'remote-peer-addons.json'), 'utf8')) as Record<string, string>;
const notice = readFileSync(path.join(FIXTURES, 'remote-peer-notice.md'), 'utf8');
check('committed JS/JSON and native addon fixtures inflate offline',
    Object.keys(JS).length === 300 && Object.keys(ADDONS).length === 4 && notice.includes('Apache-2.0') && notice.includes('MIT'),
    `js=${Object.keys(JS).length} addons=${Object.keys(ADDONS).length}`);

const platform = `${process.platform}-${process.arch}`;
const addonKeys = Object.keys(ADDONS).filter((k) => k.includes('/prebuilds/' + platform + '/'));
check('this host has committed native prebuilds for its platform', addonKeys.length === 2, `keys=${addonKeys.length}`);
if (addonKeys.length !== 2) { console.error(`${failures.length} checks failed`); process.exit(1); }

const hostTree = mkdtempSync(path.join(tmpdir(), 'owc-remote-peer-'));
for (const [rel, encoded] of Object.entries(JS)) {
    const target = path.join(hostTree, 'node_modules', rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, inflateRawSync(Buffer.from(encoded, 'base64')));
}
for (const [rel, encoded] of Object.entries(ADDONS)) {
    const target = path.join(hostTree, 'node_modules', rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, inflateRawSync(Buffer.from(encoded, 'base64')));
}
const hostRequire = createRequire(path.join(hostTree, 'index.cjs'));
const Hyperswarm = hostRequire('hyperswarm');
const DHT = hostRequire('hyperdht');
check('host-side native hyperswarm and hyperdht load from the committed fixture',
    typeof Hyperswarm === 'function' && typeof DHT === 'function');

const lan = Object.values(networkInterfaces()).flat().find((x) =>
    x && x.family === 'IPv4' && !x.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(x.address))!.address;
check('host has a non-local IPv4 literal for the judged UDP route', typeof lan === 'string' && net.isIP(lan) === 4);

const TOPIC = Buffer.alloc(32, 7);
const BOOT_PORT = 50737, HOST_PORT = 50760, GUEST_PORT = 50780;
let hostConnection = false, hostData = '', hostError = '';
const boot = DHT.bootstrapper(BOOT_PORT, lan);
const dht = new DHT({ bootstrap: [lan + ':' + BOOT_PORT], port: HOST_PORT, host: lan, ephemeral: false, firewalled: false });
const host = new Hyperswarm({ dht });
host.on('connection', (socket: any) => {
    hostConnection = true;
    socket.on('error', (e: any) => { hostError = String(e && e.code); });
    socket.on('data', (d: Buffer) => { hostData += d.toString(); });
    socket.write('hello-from-host');
});
dht.on('error', () => {});
boot.on('error', () => {});
await boot.ready();
await dht.ready();
check('host-side native DHT bootstrapper and peer are ready', !!boot.address() && !!dht.address());
host.join(TOPIC, { server: true, client: false });
const flushed = await host.flush().then(() => true, () => false);
check('host-side native hyperswarm announces the topic through its DHT',
    flushed && dht.nodes.toArray().length > 0 && TOPIC.length === 32, `nodes=${dht.nodes.toArray().length}`);

const events: Array<Record<string, unknown>> = [];
const gateway = createGateway({ policy: { allow: [lan + ':*', 'host.docker.internal:*'], aliases: { 'host.docker.internal': '127.0.0.1' } }, log: (e) => events.push(e) });
const web = http.createServer((req, res) => { if (!gateway.handleRequest(req, res)) { res.writeHead(404); res.end(); } });
web.on('upgrade', (req, socket, head) => { if (!gateway.handleUpgrade(req, socket, head)) socket.destroy(); });
web.listen(0, '127.0.0.1');
await once(web, 'listening');
const gatewayPort = (web.address() as net.AddressInfo).port;
check('gateway advertises the udp feature', (gateway.describe() as { features?: string[] }).features?.includes('udp') === true);

const GUEST = `
var Hyperswarm = null, DHT = null, loadError = null;
try { Hyperswarm = require('hyperswarm'); DHT = require('hyperdht'); }
catch (e) { loadError = String(e && e.code) + ' ' + String(e && e.message); }
console.log('REQUIRED=' + (typeof Hyperswarm === 'function') + ',' + (typeof DHT === 'function'));
if (loadError !== null) { console.log('LOAD_ERROR=' + loadError); console.log('GUEST_DONE=LOAD_ERROR'); }
else {
  var topic = Buffer.alloc(32, 7);
  var swarm = new Hyperswarm({ bootstrap: [${JSON.stringify(lan + ':' + BOOT_PORT)}], port: ${GUEST_PORT} });
  var timer = setTimeout(function () { console.log('GUEST_DONE=TIMEOUT'); }, 50000);
  var connected = false;
  swarm.on('connection', function (s) {
    connected = true;
    console.log('CONNECTION=' + s.publicKey.length + ',' + s.remotePublicKey.length + ',' + s.handshakeHash.length);
    s.on('data', function (d) {
      console.log('GUEST_DATA=' + d.toString());
      if (d.toString() === 'hello-from-host') { clearTimeout(timer); console.log('GUEST_DONE=OK'); }
    });
    s.on('error', function (e) { console.log('SOCK_ERR=' + (e && e.code ? e.code : String(e))); });
    s.write('hello-from-guest');
  });
  swarm.join(topic, { server: false, client: true });
  console.log('JOINED=true');
  swarm.flush().then(function () { console.log('FLUSHED=true'); }).catch(function (e) { console.log('FLUSH_ERR=' + (e && e.code)); });
}
`;
const out: string[] = [];
const container = new OpenWebContainer({ guestBudgetMs: 180000, uplink: {
    url: `ws://127.0.0.1:${gatewayPort}${gateway.path}`, token: gateway.token, retryMs: 100,
    gatewayFetchUrl: `http://127.0.0.1:${gatewayPort}${gateway.path}/fetch`
} });
container.onOutput((c: string) => out.push(c));
const dirs = new Set<string>(['/app', '/app/node_modules']);
const plant = (rel: string, content: string) => {
    let d = '/app/node_modules';
    for (const part of rel.split('/').slice(0, -1)) { d += '/' + part; dirs.add(d); }
    for (const dir of dirs) { try { container.createDirectory(dir); } catch {} }
    container.writeFile('/app/node_modules/' + rel, content);
};
for (const [rel, encoded] of Object.entries(JS)) plant(rel, inflateRawSync(Buffer.from(encoded, 'base64')).toString('utf8'));
plant('udx-native/prebuilds/linux-x64/udx-native.node', 'owc napi placeholder');
plant('sodium-native/prebuilds/linux-x64/sodium-native.node', 'owc napi placeholder');
container.writeFile('/app/server.js', GUEST);
/* The negative witness runs BEFORE dispose: the association's gateway socket is torn down with
   the container, so a later probe would hit a closed endpoint instead of the policy judge. */
const negative = { localPort: 0, before: 0, refusedBefore: 0, afterRefusals: 0, rogueReplies: 0 };
try {
    await container.spawn('node', ['/app/server.js']);
    const end = Date.now() + 70000;
    while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await sleep(50);
    const live = events.filter((e) => String(e.event).startsWith('udp-'));
    negative.localPort = Number(live.find((e) => e.event === 'udp-connect' && typeof e.localPort === 'number')?.localPort ?? 0);
    negative.before = live.filter((e) => e.event === 'udp-response').length;
    negative.refusedBefore = live.filter((e) => e.event === 'udp-refused').length;
    const rogue = dgram.createSocket('udp4');
    if (negative.localPort > 0) {
        rogue.bind(0, '127.0.0.1');
        await once(rogue, 'listening');
        rogue.send(Buffer.from('UNJUDGED_SOURCE'), negative.localPort, '127.0.0.1');
        await until(() => events.filter((e) => e.event === 'udp-refused').length > negative.refusedBefore
            || events.filter((e) => e.event === 'udp-response').length > negative.before, 3000);
    }
    negative.afterRefusals = events.filter((e) => e.event === 'udp-refused').length - negative.refusedBefore;
    /* A UDP_FROM frame for the rogue source would name it in the udp-response log; unrelated
       in-flight responses from the real peer are allowed and must not fail this witness. */
    negative.rogueReplies = events.filter((e) => e.event === 'udp-response' && e.host === '127.0.0.1').length;
    rogue.close();
} finally { await container.dispose(); }
/* The guest finishes as soon as it reads the remote payload; the host's read of the guest payload
   may land one macrotask later, so wait on that event before asserting (bounded, no sleep). */
await until(() => hostData.includes('hello-from-guest'), 5000);
const text = out.join('').replace(/\r/g, '');
const lines = text.split('\n');
const find = (p: string) => lines.find((l) => l.startsWith(p)) ?? '';
const udpEvents = events.filter((e) => String(e.event).startsWith('udp-'));
const tokenFree = !events.some((e) => JSON.stringify(e).includes(gateway.token));

check('guest requires hyperswarm and hyperdht from the committed fixture', find('REQUIRED') === 'REQUIRED=true,true', find('REQUIRED') || text.slice(0, 240));
check('guest joins the topic and flushes discovery', find('JOINED') === 'JOINED=true' && find('FLUSHED') === 'FLUSHED=true');
check('a Noise encrypted connection opened on the guest', find('CONNECTION') === 'CONNECTION=32,32,64', find('CONNECTION'));
check('the remote native hyperswarm peer accepted the connection', hostConnection);
check('guest received the exact remote peer payload', find('GUEST_DATA') === 'GUEST_DATA=hello-from-host', find('GUEST_DATA'));
check('remote native peer received the exact guest payload', hostData.includes('hello-from-guest'), 'len=' + hostData.length);
check('a real two-way encrypted payload crossed both secret streams',
    find('GUEST_DATA') === 'GUEST_DATA=hello-from-host' && hostData.includes('hello-from-guest'));
check('guest script finishes', find('GUEST_DONE') === 'GUEST_DONE=OK', find('GUEST_DONE') || text.slice(-300));
check('no guest socket or stream error', !/SOCK_ERR=|FLUSH_ERR=|LOAD_ERROR=|UNEXPECTED /.test(text) && hostError === '', hostError);
check('no CANNOT_LOAD or native addon load error', !/CANNOT_LOAD|ERR_DLOPEN_FAILED/.test(text));
check('gateway logged policy-judged udp-connect frames', udpEvents.some((e) => e.event === 'udp-connect'), `count=${udpEvents.filter((e) => e.event === 'udp-connect').length}`);
check('gateway logged udp-response frames back to the guest', udpEvents.some((e) => e.event === 'udp-response'), `count=${udpEvents.filter((e) => e.event === 'udp-response').length}`);
check('no gateway log event contains the bearer token', tokenFree, `events=${events.length}`);
check('no token or gateway URL appears in guest output',
    !text.includes(gateway.token) && !text.includes(gateway.path) && !text.includes(String(gatewayPort)));

/* Zero-trust negative witness: a datagram from a source the policy does NOT approve must be
   refused at the gateway-minted endpoint, and must not produce a UDP_FROM frame to the guest. */
check('gateway logged its minted local endpoint for the negative witness', negative.localPort > 0);
check('an inbound datagram from an unapproved source is refused without a UDP_FROM reply',
    negative.localPort > 0 && negative.afterRefusals > 0 && negative.rogueReplies === 0,
    `refusals=${negative.afterRefusals} rogueReplies=${negative.rogueReplies}`);
host.destroy(); dht.destroy(); boot.destroy();
await gateway.close();
web.closeAllConnections();
await new Promise<void>((r) => web.close(() => r()));
if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
