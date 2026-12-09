/*
 * Bounded OFFLINE witness for W23: one policy-judged `owc-gw.v1` UDP association carrying guest
 * datagrams to a REAL host-side `node:dgram` echo node, through a real `createGateway` and a real
 * authenticated WebSocket uplink. Nothing leaves this machine: the destination is a non-local IPv4
 * literal of one of the host's own interfaces (so `hub.isLocal()` takes the NEW external branch and
 * the gateway's `node:dgram` socket can still reach the echo node bound on the wildcard), and the
 * gateway's allow rule names that one literal and that one echo port. No public DNS, no /tmp npm
 * deps, no native UDX remote, no browser, no OWC_LIVE, no secrets and no host address in the output.
 *
 * Guest script A uses `require('dgram')`; guest script B plants the COMMITTED W22 hyperswarm
 * dependency tree, requires hyperswarm/hyperdht, runs a local DHT bootstrapper through the
 * in-container UDP hub and fires a real dht-rpc ping at the remote literal over the judged UDP
 * route. An encrypted peer connection to a native-UDX remote node is NOT claimed.
 *
 * Gate floor: 31 CHECK PASS lines on success (register 31 for check-remote-hyperswarm in
 * check-uplink-gate.mjs). Details are counts, markers and booleans only; never a token, URL,
 * hostname or interface address.
 */
import dgram from 'node:dgram';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { createGateway } from '../../gateway/src/server.ts';
import { GatewayClient } from '../src/network/uplink/client.ts';
import type { UplinkDatagramHandlers, UplinkError } from '../src/network/uplink/types.ts';
import { OpenWebContainer } from '../src/index.ts';
import * as P from '../src/network/uplink/protocol.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => boolean, ms = 10000): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (predicate()) return true; await sleep(20); }
    return predicate();
}

const PING = 'REMOTE_UDP_PING';
const REPLY = 'REMOTE_UDP_OK';
const REFUSE = 'REMOTE_UDP_REFUSED';
const REFUSED_HOST = '10.55.44.33';
const ALIAS = 'host.docker.internal';
const FIXTURE_FILES = 300;
const FIXTURE_PACKAGES = 60;

/** One non-local IPv4 literal of THIS host: never printed, only injected into config/guest source. */
function nonLocalLiteral(): string | undefined {
    const found: string[] = [];
    for (const list of Object.values(networkInterfaces())) {
        for (const entry of list ?? []) {
            if (entry.family !== 'IPv4' || entry.internal || net.isIP(entry.address) !== 4) continue;
            if (/^127\./.test(entry.address) || /^169\.254\./.test(entry.address)) continue;
            found.push(entry.address);
        }
    }
    return found.sort()[0];
}
const remoteHost = nonLocalLiteral();
if (remoteHost === undefined) {
    check('host has a non-local IPv4 literal the gateway can reach offline', false, 'no non-internal IPv4 interface');
    console.error('1 checks failed');
    process.exit(1);
}
check('host has a non-local IPv4 literal the gateway can reach offline', true);

/* ------------------------------------------------------------------------------------------ */
/* Host-side UDP echo node: replies with a FIXED marker and counts every inbound/outbound datagram. */

let inbound = 0;
let outbound = 0;
let pingSeen = 0;
let binarySeen = 0;
let refusedSeen = 0;
const echo = dgram.createSocket('udp4');
echo.on('error', () => {});
echo.on('message', (msg: Buffer, rinfo: dgram.RemoteInfo) => {
    inbound++;
    const text = msg.toString('utf8');
    if (text === PING) pingSeen++;
    else if (text === REFUSE) refusedSeen++;
    else binarySeen++;
    echo.send(Buffer.from(REPLY), rinfo.port, rinfo.address);
    outbound++;
});
echo.bind(0, '0.0.0.0');
await once(echo, 'listening');
const echoPort = (echo.address() as net.AddressInfo).port;
check('host-side UDP echo node binds an ephemeral port', echoPort > 0 && echoPort < 65536);

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/hyperswarm-deps.json', import.meta.url), 'utf8')) as Record<string, string>;
const keys = Object.keys(FIXTURE);
check('committed hyperswarm fixture inflates to the full JS/JSON-only dependency tree',
    keys.length === FIXTURE_FILES && keys.filter((k) => k.endsWith('/package.json')).length === FIXTURE_PACKAGES &&
    keys.every((k) => /\.(js|json|mjs|cjs)$/.test(k)) && !keys.some((k) => k.endsWith('.node')),
    `files=${keys.length} packages=${keys.filter((k) => k.endsWith('/package.json')).length}`);

/* ------------------------------------------------------------------------------------------ */
/* Real gateway on a real HTTP server, with one narrow judged destination and one minted alias.   */

const events: Array<Record<string, unknown>> = [];
const gateway = createGateway({
    policy: {
        allow: [`${remoteHost}:${echoPort}`, `${ALIAS}:*`],
        aliases: { [ALIAS]: '127.0.0.1' },
    },
    log: (event) => { events.push(event); },
});
const web = http.createServer((request, response) => {
    if (!gateway.handleRequest(request, response)) { response.writeHead(404); response.end(); }
});
web.on('upgrade', (request, socket, head) => { if (!gateway.handleUpgrade(request, socket, head)) socket.destroy(); });
web.listen(0, '127.0.0.1');
await once(web, 'listening');
const gatewayPort = (web.address() as net.AddressInfo).port;
const wsUrl = `ws://127.0.0.1:${gatewayPort}${gateway.path}`;
const fetchUrl = `http://127.0.0.1:${gatewayPort}${gateway.path}/fetch`;

/** A dedicated WELCOME probe: `session()` is a live value that a later idle detach nulls, so
    the WELCOME is CAPTURED as soon as the first session opens, on a client that does nothing else. */
const welcomeProbe = new GatewayClient({ url: wsUrl, token: gateway.token, retryMs: 100 });
let welcome: ReturnType<GatewayClient['session']> = null;
void welcomeProbe.resolve(ALIAS, 0).catch(() => {});
await until(() => {
    const seen = welcomeProbe.session();
    if (seen === null) return false;
    welcome = seen;
    return true;
}, 10000);
const described = gateway.describe() as { features?: string[] };
let asciiCodec = false;
try {
    const frame = P.encodeUdpFrom('192.0.2.7', 49737, new Uint8Array([1, 2, 3]));
    const decoded = P.decodeUdpFrom(frame);
    asciiCodec = decoded !== null && decoded.port === 49737 && decoded.address === '192.0.2.7'
        && decoded.bytes.length === 3 && decoded.bytes[0] === 1;
} catch { /* a codec that throws is also a refusal, not a round trip */ }
check('UDP_FROM ASCII codec round trips address, port and bytes', asciiCodec);
let nonAsciiRefused = false;
try { P.encodeUdpFrom('\u00e9'.repeat(200), 1, new Uint8Array(0)); } catch { nonAsciiRefused = true; }
check('UDP_FROM refuses a non-ASCII address instead of wrapping its u8 length', nonAsciiRefused);
check('gateway WELCOME advertises the udp feature', welcome?.features.includes('udp') === true,
    `features=${welcome?.features.length ?? 0}`);
check('gateway describe() advertises the udp feature', Array.isArray(described.features) && described.features.includes('udp'));
check('WELCOME carries the gateway-minted alias without leaking rules',
    welcome?.policy.aliases.includes(ALIAS) === true && (welcome?.policy.allowClasses.length ?? 0) > 0);

/** A second real client: witnesses the errno-shaped policy refusal on the UDP wire. */
const probe = new GatewayClient({ url: wsUrl, token: gateway.token, retryMs: 100 });

const refusedState = { closed: false, error: undefined as UplinkError | undefined };
const refusedHandle = probe.udp?.(REFUSED_HOST, echoPort, 4, {
    onOpened: () => {},
    onData: () => {},
    onClose: (error?: UplinkError) => { refusedState.closed = true; refusedState.error = error; },
} satisfies UplinkDatagramHandlers);
refusedHandle?.send(Buffer.from(REFUSE));
await until(() => refusedState.closed, 10000);
check('a disallowed UDP association fails closed with EACCES, not a silent drop',
    refusedHandle !== undefined && refusedState.closed && refusedState.error?.code === 'EACCES',
    `closed=${refusedState.closed} code=${refusedState.error?.code ?? 'none'}`);

/* ------------------------------------------------------------------------------------------ */
/* Guest scripts. REMOTE_HOST/REMOTE_PORT are injected; neither is ever printed by a guest.       */

const GUEST_A = `
const dgram = require('dgram');
const dns = require('dns');
const HOST = ${JSON.stringify(remoteHost)};
const PORT = ${echoPort};
const PING = ${JSON.stringify(PING)};
const REPLY = ${JSON.stringify(REPLY)};
const socket = dgram.createSocket('udp4');
var done = false;
function finish(label) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  console.log('A_GUEST_DONE=' + label);
  try { socket.close(); } catch (e) {}
}
socket.on('error', function (e) { console.log('A_SOCKET_ERROR=' + (e && e.code ? e.code : String(e))); });
socket.on('message', function (msg, rinfo) {
  var text = msg.toString('utf8');
  if (text !== REPLY) { console.log('A_OTHER=' + msg.length); return; }
  console.log('A_ECHO=' + text);
  console.log('A_FROM_OK=' + (rinfo.address === HOST && rinfo.port === PORT));
  finish('OK');
});
var timer = setTimeout(function () { finish('TIMEOUT'); }, 12000);
socket.bind(0, '127.0.0.1', function () {
  console.log('A_BOUND=true');
  /* The gateway session is lazy: resolve the minted alias FIRST, so WELCOME (and its udp
     feature) has arrived before the first datagram is sent to the judged destination. */
  dns.lookup(${JSON.stringify(ALIAS)}, { family: 4 }, function (err, address) {
    console.log('A_ALIAS_LOOKUP=' + (!err && address === '127.0.0.1'));
    socket.send(PING, PORT, HOST, function (err2, bytes) {
      console.log('A_SEND=' + (err2 ? err2.code : 'ok') + ',' + bytes);
    });
  });
});
`;

const GUEST_B = `
var Hyperswarm = null, DHT = null, loadCode = null, loadMessage = '';
try {
  Hyperswarm = require('hyperswarm');
  DHT = require('hyperdht');
} catch (e) {
  loadCode = e && e.code ? String(e.code) : 'ERR_UNKNOWN';
  loadMessage = e && e.message ? String(e.message) : String(e);
}
console.log('B_REQUIRED=' + (typeof Hyperswarm === 'function') + ',' + (typeof DHT === 'function'));
if (loadCode !== null) {
  console.log((loadCode === 'CANNOT_LOAD' || loadCode === 'ERR_DLOPEN_FAILED' ? 'CANNOT_LOAD ' : 'UNEXPECTED ') + loadCode);
  console.log('B_GUEST_DONE=LOAD_ERROR');
} else {
  var HOST = ${JSON.stringify(remoteHost)};
  var PORT = ${echoPort};
  var topic = Buffer.alloc(32, 7);
  var boot = DHT.bootstrapper(49737, '127.0.0.1');
  var dht = new DHT({ bootstrap: ['127.0.0.1:49737'], port: 49743 });
  var swarm = new Hyperswarm({ dht: dht });
  var remote = new DHT({ bootstrap: [HOST + ':' + PORT], port: 49749 });
  var finished = false, announced = false, remotePing = false;
  function finish(label) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    console.log('B_GUEST_DONE=' + label);
    try { swarm.destroy(); remote.destroy(); boot.destroy(); } catch (e) {}
  }
  function maybeFinish() { if (announced && remotePing) finish('OK'); }
  var timer = setTimeout(function () { finish('TIMEOUT'); }, 55000);
  boot.ready().then(function () { console.log('B_BOOT_READY=true'); });
  dht.ready().then(function () { console.log('B_DHT_READY=true'); });
  remote.ready().then(function () { console.log('B_REMOTE_DHT_READY=true'); }, function () {});
  /* One real dht-rpc PING datagram at the remote literal: udx.lookup -> hub.sendUdp -> judged UDP association. */
  setTimeout(function () {
    try {
      remote.ping({ host: HOST, port: PORT }).catch(function () {});
      console.log('B_REMOTE_PING=sent');
    } catch (e) { console.log('B_REMOTE_PING_ERROR=' + (e && e.code ? e.code : String(e))); }
    remotePing = true;
    maybeFinish();
  }, 1500);
  Promise.all([boot.ready(), dht.ready()]).then(function () {
    swarm.join(topic, { server: true, client: false });
    console.log('B_JOINED=server');
    return swarm.flush();
  }).then(function () {
    console.log('B_ANNOUNCED=true');
    announced = true;
    maybeFinish();
  }).catch(function (e) {
    console.log('UNEXPECTED ' + (e && e.code ? e.code : 'ERR_UNKNOWN') + ' ' + (e && e.message ? e.message : String(e)));
    console.log('B_GUEST_DONE=ERROR');
  });
}
`;

const out: string[] = [];
const container = new OpenWebContainer({
    guestBudgetMs: 180000,
    uplink: { url: wsUrl, token: gateway.token, retryMs: 100, gatewayFetchUrl: fetchUrl },
});
container.onOutput((chunk: string) => { out.push(chunk); });
const dirs = new Set<string>(['/app', '/app/node_modules']);
const plant = (rel: string, content: string): void => {
    const parts = rel.split('/');
    let d = '/app/node_modules';
    for (const part of parts.slice(0, -1)) { d += '/' + part; dirs.add(d); }
    for (const dir of dirs) { try { container.createDirectory(dir); } catch { /* already exists */ } }
    container.writeFile('/app/node_modules/' + rel, content);
};
for (const [rel, encoded] of Object.entries(FIXTURE)) {
    plant(rel, inflateRawSync(Buffer.from(encoded, 'base64')).toString('utf8'));
}
plant('udx-native/prebuilds/linux-x64/udx-native.node', 'owc napi placeholder (udx-native)');
plant('sodium-native/prebuilds/linux-x64/sodium-native.node', 'owc napi placeholder (sodium-native)');
container.writeFile('/app/a.js', GUEST_A);
container.writeFile('/app/b.js', GUEST_B);
try {
    await container.spawn('node', ['/app/a.js']);
    const endA = Date.now() + 25000;
    while (Date.now() < endA && !/A_GUEST_DONE/.test(out.join(''))) await sleep(50);
    await container.spawn('node', ['/app/b.js']);
    const end = Date.now() + 90000;
    while (Date.now() < end && !/B_GUEST_DONE/.test(out.join(''))) await sleep(50);
} finally {
    await container.dispose();
}
const text = out.join('').replace(/\r/g, '');
const lines = text.split('\n');
const find = (prefix: string): string => lines.find((line) => line.startsWith(prefix)) ?? '';

/* ------------------------------------------------------------------------------------------ */
/* Guest A: the exact marker crossed the judged UDP route with the gateway's remote endpoint.    */

check('guest A binds a udp4 socket on the container loopback', find('A_BOUND') === 'A_BOUND=true', find('A_BOUND'));
check('guest A resolves the gateway-minted alias through guest DNS', find('A_ALIAS_LOOKUP') === 'A_ALIAS_LOOKUP=true', find('A_ALIAS_LOOKUP'));
check('guest A sends the marker to a non-local destination', find('A_SEND').startsWith('A_SEND=ok,'), find('A_SEND'));
check('guest A receives the exact host echo marker', find('A_ECHO') === 'A_ECHO=' + REPLY, find('A_ECHO'));
check('guest A sees the correct remote address and port', find('A_FROM_OK') === 'A_FROM_OK=true', find('A_FROM_OK'));
check('guest A reports no socket error', find('A_SOCKET_ERROR') === '', find('A_SOCKET_ERROR'));
check('guest A finishes with GUEST_DONE=OK', find('A_GUEST_DONE') === 'A_GUEST_DONE=OK', find('A_GUEST_DONE') || 'no A_GUEST_DONE line');

check('host echo node saw the guest marker and replied to it', pingSeen >= 1 && outbound >= pingSeen,
    `inbound=${inbound} markers=${pingSeen} replies=${outbound}`);
check('a refused destination never reaches the host echo node', refusedSeen === 0, `refused=${refusedSeen}`);

/* ------------------------------------------------------------------------------------------ */
/* Gateway log: judged connect, response and refusal, and strict token hygiene.                 */

const udpConnect = events.filter((e) => e.event === 'udp-connect');
const udpResponse = events.filter((e) => e.event === 'udp-response');
const udpRefused = events.filter((e) => e.event === 'udp-refused');
const judgedConnect = udpConnect.filter((e) => e.host === remoteHost && e.port === echoPort);
const judgedRefused = udpRefused.filter((e) => e.host === REFUSED_HOST);
const eventText = JSON.stringify(events);
check('gateway logged a policy-judged udp-connect for the narrow destination', judgedConnect.length >= 1,
    `connects=${judgedConnect.length}`);
check('gateway logged udp-response frames back to the guest', udpResponse.length >= 1, `responses=${udpResponse.length}`);
check('gateway logged a udp-refused event for the disallowed destination',
    judgedRefused.length >= 1 && udpConnect.every((e) => e.host !== REFUSED_HOST),
    `refusals=${judgedRefused.length}`);
check('no gateway log event contains the bearer token', !eventText.includes(gateway.token), `events=${events.length}`);

/* ------------------------------------------------------------------------------------------ */
/* Guest B: committed hyperswarm tree, local DHT bootstrap, one real remote DHT ping.           */

check('guest B requires both hyperswarm and hyperdht from the committed fixture',
    find('B_REQUIRED') === 'B_REQUIRED=true,true', find('B_REQUIRED'));
check('guest B witnesses a ready local DHT bootstrapper and DHT node',
    find('B_BOOT_READY') === 'B_BOOT_READY=true' && find('B_DHT_READY') === 'B_DHT_READY=true',
    `${find('B_BOOT_READY')} | ${find('B_DHT_READY')}`);
check('guest B joins a topic and flushes the announce',
    find('B_JOINED') === 'B_JOINED=server' && find('B_ANNOUNCED') === 'B_ANNOUNCED=true',
    `${find('B_JOINED')} | ${find('B_ANNOUNCED')}`);
check('guest B fires a real dht-rpc ping at the remote literal', find('B_REMOTE_PING') === 'B_REMOTE_PING=sent', find('B_REMOTE_PING'));
check('the remote ping crossed the judged UDP route as a real datagram',
    binarySeen >= 1 && judgedConnect.length >= 2, `dhtDatagrams=${binarySeen} connects=${judgedConnect.length}`);
check('guest B finishes with GUEST_DONE=OK', find('B_GUEST_DONE') === 'B_GUEST_DONE=OK', find('B_GUEST_DONE') || 'no B_GUEST_DONE line');
check('no CANNOT_LOAD or native addon load error in the guest output',
    !/CANNOT_LOAD/.test(text) && !/ERR_DLOPEN_FAILED/.test(text));
check('guest reported no unexpected error', !/UNEXPECTED /.test(text));
check('no token or gateway URL appears in guest output', !text.includes(gateway.token) && !text.includes(wsUrl));

/* ------------------------------------------------------------------------------------------ */

welcomeProbe.close();
probe.close();
try {
    await gateway.close();
} finally {
    web.closeAllConnections();
    await new Promise<void>((resolve) => web.close(() => resolve()));
    await new Promise<void>((resolve) => echo.close(() => resolve()));
}
if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
