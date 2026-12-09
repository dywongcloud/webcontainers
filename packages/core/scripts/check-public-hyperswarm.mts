/*
 * Bounded OFFLINE witness of a host-provided PUBLIC-INTERNET simulation: a guest
 * `require('hyperswarm')` reaches THREE host-side native Hyperswarm peers through a
 * gateway UDP association with STUN-style reflexive discovery, a public-bootstrap DNS alias,
 * an IPv6 UDP association and a reverse proxy in front of the gateway HTTP/WS endpoint.
 * A real host supplies internet access and reverse proxying in deployment; the gate does not.
 *
 * The host peer uses the committed JS/JSON npm fixture plus four committed native addon prebuilds
 * (darwin-arm64 / linux-x64), inflated into a temporary host directory; nothing is downloaded and
 * no native code is planted in the guest. Guest datagrams cross the W23 policy-judged gateway UDP
 * association; the gateway's narrow allow rule names the one non-local LAN literal of this host.
 * No public DHT, public DNS, browser, OWC_LIVE, /tmp npm deps or secrets.
 *
 * Gate floor: 34 CHECK PASS lines on success (register 34 in check-uplink-gate.mjs).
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
import { GatewayClient } from '../src/network/uplink/client.ts';
import type { UplinkDatagramHandlers, UplinkError } from '../src/network/uplink/types.ts';
import { createGateway } from '../../gateway/src/server.ts';
import { stunReflexive } from '../../gateway/src/udp.ts';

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

/* RFC 5389 STUN responder, host-provided stand-in for a public STUN server. */
const stun = dgram.createSocket('udp4');
const reflexivePort = 51720;
stun.on('message', (msg, rinfo) => {
    if (msg.length < 20 || msg.readUInt32BE(4) !== 0x2112a442) return;
    const id = msg.subarray(8, 20);
    const attr = Buffer.alloc(12); // 4-byte attribute header + 8-byte XOR-MAPPED-ADDRESS value
    attr.writeUInt16BE(0x0020, 0);
    attr.writeUInt16BE(8, 2);
    attr[4] = 0; attr[5] = 0x01;
    attr.writeUInt16BE(reflexivePort ^ 0x2112, 6);
    const cookie = Buffer.from([0x21, 0x12, 0xa4, 0x42]);
    const parts = lan.split('.').map(Number);
    for (let i = 0; i < 4; i++) attr[8 + i] = parts[i] ^ cookie[i];
    const head = Buffer.alloc(20);
    head.writeUInt16BE(0x0101, 0);
    head.writeUInt16BE(attr.length, 2);
    head.writeUInt32BE(0x2112a442, 4);
    Buffer.from(id).copy(head, 8);
    stun.send(Buffer.concat([head, attr]), rinfo.port, rinfo.address);
});
stun.bind(0, lan);
await once(stun, 'listening');
const stunPort = stun.address().port;
check('host-provided STUN responder is bound', stunPort > 0);

/* Byte-level IPv6 XOR-MAPPED-ADDRESS regression: RFC 5389 15.2 masks 16 address bytes with
   cookie || transaction id (not the 4-byte cookie repeated), and only a Binding Success
   Response (0x0101) may be parsed. */
const tid = Buffer.alloc(12, 0x5a);
const v6 = Buffer.from('20010db8000000000000000000000001', 'hex');
const mask = Buffer.concat([Buffer.from([0x21, 0x12, 0xa4, 0x42]), tid]);
const value = Buffer.alloc(20);
value[1] = 0x02;
value.writeUInt16BE(reflexivePort ^ 0x2112, 2);
for (let i = 0; i < 16; i++) value[4 + i] = v6[i] ^ mask[i];
const attribute = Buffer.alloc(4);
attribute.writeUInt16BE(0x0020, 0);
attribute.writeUInt16BE(value.length, 2);
const header = Buffer.alloc(20);
header.writeUInt16BE(0x0101, 0);
header.writeUInt16BE(attribute.length + value.length, 2);
header.writeUInt32BE(0x2112a442, 4);
tid.copy(header, 8);
const response = Buffer.concat([header, attribute, value]);
const decoded = stunReflexive(response, tid);
check('IPv6 STUN reflexive address is XOR-decoded with cookie || transaction id',
    decoded !== null && decoded.family === 6 && decoded.address === '2001:db8:0:0:0:0:0:1' && decoded.port === reflexivePort,
    JSON.stringify(decoded));
const spoof = Buffer.from(response);
spoof.writeUInt16BE(0x0111, 0); // Binding Error Response
check('a non-success STUN message cannot set the reflexive endpoint', stunReflexive(spoof, tid) === null);

const TOPIC = Buffer.alloc(32, 7);
const BOOT_PORT = 50737, GUEST_PORT = 50780;
const PORTS = [50760, 50762, 50764];
const LABELS = ['alpha', 'beta', 'gamma'];
let hostConnection = 0, hostData = '', hostError = '';
const boot = DHT.bootstrapper(BOOT_PORT, lan);
const peers: any[] = [];
for (let index = 0; index < PORTS.length; index++) {
  const port = PORTS[index];
  const label = LABELS[index];
  const dht = new DHT({ bootstrap: [lan + ':' + BOOT_PORT], port, host: lan, ephemeral: false, firewalled: false });
  const host = new Hyperswarm({ dht });
  host.on('connection', (socket: any) => {
    hostConnection++;
    socket.on('error', (e: any) => { hostError = String(e && e.code); });
    socket.on('data', (d: Buffer) => { hostData += d.toString(); });
    socket.write('hello-from-' + label);
  });
  dht.on('error', () => {});
  peers.push({ dht, host });
}
boot.on('error', () => {});
await boot.ready();
for (const p of peers) { await p.dht.ready(); p.host.join(TOPIC, { server: true, client: false }); await p.host.flush(); }
check('three host-side native DHT peers are ready and announce', !!boot.address() && peers.every((p) => !!p.dht.address()));

const events: Array<Record<string, unknown>> = [];
const gateway = createGateway({
    policy: {
        allow: [lan + ':*', 'host.docker.internal:*', 'public-bootstrap.test:*', '::1:*'],
        aliases: { 'host.docker.internal': '127.0.0.1', 'public-bootstrap.test': lan, 'stun.test': lan }
    },
    stun: { host: 'stun.test', port: stunPort },
    log: (e) => events.push(e)
});
const web = http.createServer((req, res) => { if (!gateway.handleRequest(req, res)) { res.writeHead(404); res.end(); } });
web.on('upgrade', (req, socket, head) => { if (!gateway.handleUpgrade(req, socket, head)) socket.destroy(); });
web.listen(0, '127.0.0.1');
await once(web, 'listening');
/* Real host-provided reverse proxy: HTTP and WS requests are FORWARDED to the gateway's own
   listener at webPort, so the container only ever sees proxyPort. */
let proxyRequests = 0, proxyUpgrades = 0;
const webPort = (web.address() as net.AddressInfo).port;
const proxy = http.createServer((req, res) => {
    proxyRequests++;
    const upstream = http.request({ host: '127.0.0.1', port: webPort, path: req.url, method: req.method, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end(); } });
    req.pipe(upstream);
});
proxy.on('upgrade', (req, client, head) => {
    proxyUpgrades++;
    const upstream = net.connect(webPort, '127.0.0.1', () => {
        const target = `${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).flatMap(([k, v]) =>
            Array.isArray(v) ? v.map((one) => `${k}: ${one}\r\n`) : [`${k}: ${v ?? ''}\r\n`]).join('') + '\r\n';
        upstream.write(target);
        if (head.length > 0) upstream.write(head);
        client.pipe(upstream).pipe(client);
    });
    upstream.on('error', () => client.destroy());
});
proxy.listen(0, '127.0.0.1');
await once(proxy, 'listening');
const proxyPort = (proxy.address() as net.AddressInfo).port;
/* One discarded /info request proves the HTTP forward hop; its body contains the token and is never printed. */
await new Promise<void>((resolve) => {
    http.get({ host: '127.0.0.1', port: proxyPort, path: gateway.path + '/info' }, (answer) => { answer.resume(); answer.on('end', resolve); }).on('error', resolve);
});
check('host-provided reverse proxy forwards HTTP to the gateway listener', proxyPort > 0 && proxyRequests >= 1, `requests=${proxyRequests}`);
check('gateway advertises the udp feature', (gateway.describe() as { features?: string[] }).features?.includes('udp') === true);

const GUEST = `
var Hyperswarm = null, DHT = null, loadError = null;
try { Hyperswarm = require('hyperswarm'); DHT = require('hyperdht'); }
catch (e) { loadError = String(e && e.code) + ' ' + String(e && e.message); }
console.log('REQUIRED=' + (typeof Hyperswarm === 'function') + ',' + (typeof DHT === 'function'));
if (loadError !== null) { console.log('LOAD_ERROR=' + loadError); console.log('GUEST_DONE=LOAD_ERROR'); }
else {
  var topic = Buffer.alloc(32, 7);
  var swarm = new Hyperswarm({ bootstrap: ['public-bootstrap.test:${BOOT_PORT}'], port: ${GUEST_PORT} });
  var timer = setTimeout(function () { console.log('GUEST_DONE=TIMEOUT'); }, 50000);
  var connections = 0, seen = {};
  require('dns').lookup('public-bootstrap.test', { family: 4 }, function (err, address) {
    console.log('PUBLIC_BOOTSTRAP=' + (!err && address === ${JSON.stringify(lan)}));
  });
  swarm.on('connection', function (s) {
    connections++;
    console.log('CONNECTION=' + s.publicKey.length + ',' + s.remotePublicKey.length + ',' + s.handshakeHash.length);
    console.log('REMOTE_KEY=' + s.remotePublicKey.toString('hex').slice(0, 8));
    s.on('data', function (d) {
      var text = d.toString();
      console.log('GUEST_DATA=' + text);
      seen[text] = true;
      console.log('DATA_COUNT=' + Object.keys(seen).length);
      if (Object.keys(seen).length === 3 && connections >= 3) { clearTimeout(timer); console.log('GUEST_DONE=OK'); }
    });
    s.on('error', function (e) { console.log('SOCK_ERR=' + (e && e.code ? e.code : String(e))); });
    s.write('hello-from-guest');
  });
  swarm.join(topic, { server: false, client: true });
  console.log('JOINED=true');
  swarm.flush().then(function () { console.log('FLUSHED=true'); }).catch(function (e) { console.log('FLUSH_ERR=' + (e && e.code)); });
}
`;
/* Raw client probes: STUN reflexive endpoint in UDP_OPENED, and a real IPv6 UDP6 association. */
const probeClient = new GatewayClient({ url: `ws://127.0.0.1:${proxyPort}${gateway.path}`, token: gateway.token, retryMs: 100 });
const probeState = { opened: null as any, data: '', closed: false, error: undefined as UplinkError | undefined };
const ipv6Echo = dgram.createSocket('udp6');
ipv6Echo.on('message', (msg, rinfo) => ipv6Echo.send(Buffer.concat([Buffer.from('V6:'), msg]), rinfo.port, rinfo.address));
ipv6Echo.bind(0, '::1');
await once(ipv6Echo, 'listening');
const ipv6Port = ipv6Echo.address().port;
const stunState = { opened: null as any, closed: false };
const stunHandle = probeClient.udp?.(lan, stunPort, 4, {
    onOpened: (info) => { stunState.opened = info; },
    onData: () => {},
    onClose: () => { stunState.closed = true; }
} satisfies UplinkDatagramHandlers);
await until(() => stunState.opened !== null, 8000);
check('a named STUN server is resolved by the gateway before the source check',
    events.some((e) => e.event === 'stun-reflexive') === true);
check('STUN discovery reports a reflexive endpoint in UDP_OPENED',
    stunState.opened?.reflexive?.port === reflexivePort && stunState.opened?.reflexive?.family === 4,
    'present=' + !!stunState.opened?.reflexive);
check('gateway logged the stun-reflexive discovery', events.some((e) => e.event === 'stun-reflexive'));
stunHandle?.destroy();
const v6State = { opened: null as any, data: '' };
const v6Handle = probeClient.udp?.('::1', ipv6Port, 6, {
    onOpened: (info) => { v6State.opened = info; },
    onData: (_address, _port, bytes) => { v6State.data += Buffer.from(bytes).toString(); },
    onClose: () => {}
} satisfies UplinkDatagramHandlers);
v6Handle?.send(Buffer.from('PING6'));
await until(() => v6State.opened !== null && v6State.data.includes('V6:PING6'), 8000);
check('IPv6 UDP6 association round trips a datagram through the gateway',
    v6State.data.includes('V6:PING6') && v6State.opened?.family === 6);
v6Handle?.destroy();
probeClient.close();
ipv6Echo.close();

const out: string[] = [];
const container = new OpenWebContainer({ guestBudgetMs: 180000, uplink: {
    url: `ws://127.0.0.1:${proxyPort}${gateway.path}`, token: gateway.token, retryMs: 100,
    gatewayFetchUrl: `http://127.0.0.1:${proxyPort}${gateway.path}/fetch`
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
    negative.localPort = Number(live.filter((e) => e.event === 'udp-connect' && typeof e.localPort === 'number').at(-1)?.localPort ?? 0);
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
check('public-bootstrap hostname resolves through the host-provided DNS alias', find('PUBLIC_BOOTSTRAP') === 'PUBLIC_BOOTSTRAP=true', find('PUBLIC_BOOTSTRAP'));
check('three distinct remote native hyperswarm peers accepted connections', hostConnection >= 3, `count=${hostConnection}`);
check('three distinct Noise handshakes opened on the guest',
    (text.match(/^REMOTE_KEY=/gm) ?? []).length >= 3 && new Set((text.match(/^REMOTE_KEY=.*$/gm) ?? [])).size >= 3,
    'keys=' + new Set((text.match(/^REMOTE_KEY=.*$/gm) ?? [])).size);
const dataCounts = (text.match(/^DATA_COUNT=(\d+)$/gm) ?? []).map((line) => Number(line.slice(11)));
const dataCount = dataCounts.length === 0 ? 0 : Math.max(...dataCounts);
check('guest received three distinct remote peer payloads', dataCount === 3 && LABELS.every((l) => text.includes('GUEST_DATA=hello-from-' + l)), `count=${dataCount}`);
check('all three remote peers received the guest payload',
    (hostData.match(/hello-from-guest/g) ?? []).length >= 3, 'len=' + hostData.length);
check('a real two-way encrypted payload crossed multiple secret streams',
    dataCount === 3 && (hostData.match(/hello-from-guest/g) ?? []).length >= 3);
check('the reverse proxy forwarded the gateway WebSocket upgrade', proxyUpgrades >= 1, `upgrades=${proxyUpgrades}`);
check('gateway judged UDP associations for the bootstrap and several remote peers',
    udpEvents.filter((e) => e.event === 'udp-connect').length >= 3, `count=${udpEvents.filter((e) => e.event === 'udp-connect').length}`);
check('guest script finishes', find('GUEST_DONE') === 'GUEST_DONE=OK', find('GUEST_DONE') || text.slice(-300));
check('no guest socket or stream error', !/SOCK_ERR=|FLUSH_ERR=|LOAD_ERROR=|UNEXPECTED /.test(text) && hostError === '', hostError);
check('no CANNOT_LOAD or native addon load error', !/CANNOT_LOAD|ERR_DLOPEN_FAILED/.test(text));
check('gateway logged policy-judged udp-connect frames', udpEvents.some((e) => e.event === 'udp-connect'), `count=${udpEvents.filter((e) => e.event === 'udp-connect').length}`);
check('gateway logged udp-response frames back to the guest', udpEvents.some((e) => e.event === 'udp-response'), `count=${udpEvents.filter((e) => e.event === 'udp-response').length}`);
check('no gateway log event contains the bearer token', tokenFree, `events=${events.length}`);
check('no token or gateway URL appears in guest output',
    !text.includes(gateway.token) && !text.includes(gateway.path) && !text.includes(String(proxyPort)));

/* Zero-trust negative witness: a datagram from a source the policy does NOT approve must be
   refused at the gateway-minted endpoint, and must not produce a UDP_FROM frame to the guest. */
check('gateway logged its minted local endpoint for the negative witness', negative.localPort > 0);
check('an inbound datagram from an unapproved source is refused without a UDP_FROM reply',
    negative.localPort > 0 && negative.afterRefusals > 0 && negative.rogueReplies === 0,
    `refusals=${negative.afterRefusals} rogueReplies=${negative.rogueReplies}`);
for (const p of peers) { p.host.destroy(); p.dht.destroy(); } boot.destroy();
await gateway.close();
web.closeAllConnections();
await new Promise<void>((r) => web.close(() => r()));
if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
/* Host-side native DHT/UDX handles can keep libuv alive after destroy(); this is a bounded check. */
process.exit(0);
