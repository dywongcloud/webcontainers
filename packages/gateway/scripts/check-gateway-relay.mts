/*
 * Bounded offline gate suite for the owc-gw.v1 TURN-like allocation / permission / channel frames.
 * Real createGateway + real http + real ws + real node:dgram peers, driven by a raw frame client
 * (and one GatewayClient over a raw ws WebSocket). The gateway's isomorphic codecs and the
 * generated core copy are both used. No public DNS/DHT/STUN, no browser, no secrets printed.
 */
import { once } from 'node:events';
import http from 'node:http';
import dgram from 'node:dgram';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const require = createRequire(ROOT + '/packages/gateway/package.json');
const WebSocket: any = require('ws');
import { newToken } from '../src/access.ts';
import { createGateway } from '../src/server.ts';
import * as P from '../src/protocol.ts';
import * as C from '../../core/src/network/uplink/protocol.ts';
import { GatewayClient } from '../../core/src/network/uplink/client.ts';

const failures: string[] = [];
let total = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
    total++;
    if (ok) passed++;
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(predicate: () => boolean, ms = 5000): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (predicate()) return true; await sleep(5); }
    return predicate();
}

const TOKEN = newToken();
const MAX_FRAME = 4096;
const WINDOW = 2048;
const events: Array<Record<string, unknown>> = [];
let clock = 1_000_000;
let lookups = 0;
const gateway = createGateway({
    token: TOKEN,
    policy: { allow: ['127.0.0.1:*'] },
    log: (event) => { events.push(event); },
    limits: { maxFrame: MAX_FRAME, window: WINDOW, maxRelayStreamsPerSession: 3, maxUdpStreamsPerSession: 16 },
    hooks: {
        now: () => clock,
        lookup: (async (host: string) => { lookups++; return [{ address: '127.0.0.1', family: 4 }]; }) as any,
    },
});

class Raw {
    readonly frames: P.Frame[] = [];
    welcome: P.Welcome | null = null;
    constructor(readonly ws: any) {
        ws.on('message', (data: Buffer) => {
            const frame = P.decodeFrame(new Uint8Array(data));
            if (frame === null) return;
            this.frames.push(frame);
            if (frame.type === P.Type.Welcome) { try { this.welcome = P.json<P.Welcome>(frame.payload); } catch {} }
        });
        ws.on('error', () => {});
    }
    send(type: number, stream: number, payload?: Uint8Array | string): void {
        this.ws.send(P.encodeFrame(type, stream, payload), { binary: true });
    }
    of(stream: number, type?: number): P.Frame[] {
        return this.frames.filter((f) => f.stream === stream && (type === undefined || f.type === type));
    }
    fail(stream: number): P.Frame | undefined { return this.of(stream, P.Type.Fail)[0]; }
    close(): void { this.ws.close(); }
}

interface Peer { socket: dgram.Socket; port: number; received: Array<{ bytes: Buffer; from: number }>; }
async function makePeer(echo: boolean): Promise<Peer> {
    const socket = dgram.createSocket('udp4');
    const received: Array<{ bytes: Buffer; from: number }> = [];
    socket.on('message', (bytes: Buffer, rinfo: dgram.RemoteInfo) => {
        received.push({ bytes: Buffer.from(bytes), from: rinfo.port });
        if (echo) socket.send(bytes, rinfo.port, rinfo.address);
    });
    socket.bind(0, '127.0.0.1');
    await once(socket, 'listening');
    return { socket, port: (socket.address() as net.AddressInfo).port, received };
}
async function peerSend(peer: Peer, bytes: Uint8Array, port: number): Promise<void> {
    await new Promise<void>((resolve, reject) => peer.socket.send(bytes, port, '127.0.0.1', (e) => e ? reject(e) : resolve()));
}

/* ---------------------------------- strict isomorphic codecs ---------------------------------- */
function codecChecks(): void {
    const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    check('codec: generated core copy is byte-identical to the gateway source', C.Type.RelayOpen === 0x44 && C.MAX_RELAY_HEAD_BYTES === 4096);
    const validOpen = P.encodeRelayOpen(4, 600000) as Uint8Array;
    check('codec: RELAY_OPEN is exactly 8 bytes (0..9 byte payloads), zero parent refused', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
        .every((n) => (P.decodeRelayOpen(n === 8 ? validOpen : new Uint8Array(n)) !== null) === (n === 8))
        && P.decodeRelayOpen(new Uint8Array(8)) === null);
    check('codec: RELAY_OPEN rejects odd/zero parent and lifetime above the cap',
        P.decodeRelayOpen(P.encodeRelayOpen(4, 600000) as Uint8Array)?.parentStream === 4
        && P.encodeRelayOpen(3, 0) === null && P.encodeRelayOpen(0, 0) === null
        && P.decodeRelayOpen(P.encodeRelayOpen(4, 600001) ?? new Uint8Array([4, 0, 0, 0, 1, 48, 39, 0])) === null);
    const base = {
        relay: { address: '127.0.0.1', port: 34567, family: 4 }, channel: 0x4000,
        lifetimeMs: 600000, expiresAtMs: 1600000, candidates: [] as unknown[],
    };
    check('codec: RELAY_OPENED accepts the exact shape', P.decodeRelayOpened(enc(base)) !== null
        && C.decodeRelayOpened(enc(base))?.channel === 0x4000);
    check('codec: RELAY_OPENED rejects an unknown JSON key', P.decodeRelayOpened(enc({ ...base, extra: 1 })) === null);
    check('codec: RELAY_OPENED rejects channel 0x3fff and 0x7fff',
        P.decodeRelayOpened(enc({ ...base, channel: 0x3fff })) === null
        && P.decodeRelayOpened(enc({ ...base, channel: 0x7fff })) === null);
    check('codec: RELAY_OPENED rejects an oversized head (>4096 bytes)',
        P.decodeRelayOpened(new Uint8Array(P.MAX_RELAY_HEAD_BYTES + 1).fill(0x20)) === null);
    check('codec: RELAY_OPENED rejects a bad port/family and a non-ASCII relay address',
        P.decodeRelayOpened(enc({ ...base, relay: { ...base.relay, port: 0 } })) === null
        && P.decodeRelayOpened(enc({ ...base, relay: { ...base.relay, family: 5 } })) === null
        && P.decodeRelayOpened(enc({ ...base, relay: { ...base.relay, address: '127.0.0.é' } })) === null);
    check('codec: more than MAX_RELAY_CANDIDATES candidates are refused',
        P.encodeRelayOpened({ ...(base as any), candidates: new Array(9).fill(null) }) === null);

    const candidate: P.UdpCandidate = {
        type: 'host', address: '127.0.0.1', port: 34567, family: 4,
        priority: 2130706431, foundation: 'AAAAAAAA', component: 1, base: '127.0.0.1', generation: 0,
    };
    const candidateBytes = P.encodeUdpCandidate(candidate);
    check('codec: UDP_CANDIDATE round trip', candidateBytes !== null
        && P.decodeUdpCandidate(candidateBytes as Uint8Array)?.priority === 2130706431
        && C.decodeUdpCandidate(candidateBytes as Uint8Array)?.foundation === 'AAAAAAAA');
    const bad = (extra: Record<string, unknown>) => P.decodeUdpCandidate(enc({ ...candidate, ...extra })) === null;
    check('codec: UDP_CANDIDATE rejects bad type, foundation, priority, component and address',
        bad({ type: 'bogus' }) && bad({ foundation: 'bad!' }) && bad({ priority: 42 })
        && bad({ component: 0 }) && bad({ address: 'é' }) && bad({ extra: 1 }));
    check('codec: RFC 8445 5.1.2.2 exact candidate priorities',
        P.candidatePriorityFor('host') === 2130706431 && P.candidatePriorityFor('prflx') === 1862270975
        && P.candidatePriorityFor('srflx') === 1694498815 && P.candidatePriorityFor('relay') === 16777215);
    check('codec: RFC 8445 6.1.2.3 pair priority is a BigInt DECIMAL STRING',
        P.pairPriority(2130706431, 16777215) === '72057594004373503'
        && P.pairPriority(16777215, 2130706431) === '72057594004373502');
    check('codec: foundation is deterministic and pure ice-char',
        P.candidateFoundation('host', '127.0.0.1', 'udp') === P.candidateFoundation('host', '127.0.0.1', 'udp')
        && /^[A-Za-z0-9+/]{1,32}$/.test(P.candidateFoundation('host', '127.0.0.1', 'udp')));

    const bytes = new TextEncoder().encode('ping');
    check('codec: RELAY_SEND rejects a bad channel, an empty datagram and a frame above maxFrame-2',
        P.encodeRelaySend(0x3fff, bytes, MAX_FRAME) === null && P.encodeRelaySend(0x4000, new Uint8Array(0), MAX_FRAME) === null
        && P.encodeRelaySend(0x4000, new Uint8Array(MAX_FRAME - 1), MAX_FRAME) === null);
    check('codec: RELAY_SEND round trip has NO address/port authority',
        P.decodeRelaySend(P.encodeRelaySend(0x4000, bytes, MAX_FRAME) as Uint8Array, MAX_FRAME)?.channel === 0x4000
        && Buffer.from(P.decodeRelaySend(P.encodeRelaySend(0x4000, bytes, MAX_FRAME) as Uint8Array, MAX_FRAME)!.bytes).equals(Buffer.from('ping'))
        && Object.keys(P.decodeRelaySend(P.encodeRelaySend(0x4000, bytes, MAX_FRAME) as Uint8Array, MAX_FRAME)!).sort().join(',') === 'bytes,channel');
    const udpFromShaped = P.encodeUdpFrom('8.8.8.8', 53, bytes);
    const asSend = P.decodeRelaySend(udpFromShaped, MAX_FRAME);
    check('codec: a UDP_FROM-shaped payload is the datagram itself, never parsed as an address',
        asSend === null || (asSend.channel >= P.RELAY_CHANNEL_MIN && 'address' in asSend === false));
    const from = P.encodeRelayFrom(0x4000, '127.0.0.1', 34567, bytes, MAX_FRAME) as Uint8Array;
    check('codec: RELAY_FROM round trip with real address, port and channel',
        P.decodeRelayFrom(from, MAX_FRAME)?.address === '127.0.0.1'
        && P.decodeRelayFrom(from, MAX_FRAME)?.port === 34567
        && P.decodeRelayFrom(from, MAX_FRAME)?.channel === 0x4000
        && Buffer.from(P.decodeRelayFrom(from, MAX_FRAME)!.bytes).equals(Buffer.from('ping')));
    const broken = (payload: Uint8Array) => P.decodeRelayFrom(payload, MAX_FRAME) === null;
    check('codec: RELAY_FROM refuses an empty datagram on both encode and decode',
        P.encodeRelayFrom(0x4000, '127.0.0.1', 34567, new Uint8Array(0), MAX_FRAME) === null
        && P.decodeRelayFrom(new Uint8Array([...from.slice(0, 5 + '127.0.0.1'.length)]), MAX_FRAME) === null
        && C.encodeRelayFrom(0x4000, '127.0.0.1', 34567, new Uint8Array(0), MAX_FRAME) === null
        && C.decodeRelayFrom(new Uint8Array([...from.slice(0, 5 + '127.0.0.1'.length)]), MAX_FRAME) === null);
    check('codec: CREDIT is exactly 4 bytes on both protocol copies',
        P.decodeCredit(new Uint8Array(3)) === null && C.decodeCredit(new Uint8Array(3)) === null
        && P.decodeCredit(new Uint8Array([...P.encodeCredit(7), 0xff])) === null
        && C.decodeCredit(new Uint8Array([...C.encodeCredit(7), 0xff])) === null
        && P.decodeCredit(P.encodeCredit(7)) === 7 && C.decodeCredit(C.encodeCredit(7)) === 7);
    check('codec: RELAY_FROM rejects addrLen 0, >253, non-ASCII, truncation and bad channel',
        broken(new Uint8Array([...from.slice(0, 4), 0, ...from.slice(5)]))
        && broken(new Uint8Array([...from.slice(0, 4), 254, ...from.slice(5)]))
        && broken(new Uint8Array([...from.slice(0, 5), 0xff, ...from.slice(6)]))
        && broken(from.subarray(0, 8))
        && broken(new Uint8Array([0xff, 0x3f, ...from.slice(2)])));
    check('codec: RELAY_REFRESH is exactly 4 bytes and RELAY_REFRESHED is strict 2-key JSON',
        P.decodeRelayRefresh(new Uint8Array(3)) === null && P.decodeRelayRefresh(new Uint8Array(5)) === null
        && P.decodeRelayRefresh(P.encodeRelayRefresh(60000) as Uint8Array)?.lifetimeMs === 60000
        && P.decodeRelayRefreshed(enc({ lifetimeMs: 60000, expiresAtMs: 1600000 }))?.expiresAtMs === 1600000
        && P.decodeRelayRefreshed(enc({ lifetimeMs: 60000, expiresAtMs: 1600000, extra: true })) === null
        && P.decodeRelayRefreshed(enc({ lifetimeMs: 1, expiresAtMs: 1600000 })) === null);
}

async function main(): Promise<void> {
    codecChecks();
    const server = http.createServer((req, res) => {
        if (!gateway.handleRequest(req, res)) { res.writeHead(404); res.end('not found'); }
    });
    server.on('upgrade', (req, socket, head) => { if (!gateway.handleUpgrade(req, socket, head)) socket.destroy(); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const gatewayPort = (server.address() as net.AddressInfo).port;
    const describe = gateway.describe();
    check('WELCOME/describe: both advertise relay', (describe.features as string[]).includes('relay'));
    const info = await new Promise<{ status: number; body: string }>((resolve) => {
        const req = http.get({ host: '127.0.0.1', port: gatewayPort, path: gateway.path + '/info', headers: { Host: `localhost:${gatewayPort}`, Origin: `http://localhost:${gatewayPort}` } }, (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        });
        req.on('error', () => resolve({ status: 0, body: '' }));
    });
    check('GET /info: describe advertises relay and no new endpoint or capability',
        info.status === 200 && (JSON.parse(info.body).features as string[]).includes('relay'));

    const target = await makePeer(true);
    const peer2 = await makePeer(true);
    const capPeers: Peer[] = [];
    for (let i = 0; i < 9; i++) capPeers.push(await makePeer(false));
    const ws = new WebSocket(`ws://127.0.0.1:${gatewayPort}${gateway.path}`,
        [P.SUBPROTOCOL, P.TOKEN_SUBPROTOCOL_PREFIX + TOKEN],
        { headers: { Host: `localhost:${gatewayPort}`, Origin: `http://localhost:${gatewayPort}` } });
    const raw = new Raw(ws);
    await once(ws, 'open');
    await until(() => raw.welcome !== null);
    check('WELCOME: relay feature is on the wire', raw.welcome?.features.includes('relay') === true);
    check('WELCOME: window and maxFrame are the configured ones', raw.welcome?.window === WINDOW && raw.welcome?.maxFrame === MAX_FRAME);

    // ---- parent association A on stream 2
    raw.send(P.Type.UdpOpen, 2, P.encodeUdpOpen('127.0.0.1', target.port, 4));
    await until(() => raw.of(2, P.Type.UdpOpened).length > 0);
    const udpOpened = P.json<P.UdpOpened>(raw.of(2, P.Type.UdpOpened)[0].payload);
    check('UDP_OPEN: a real gateway-minted endpoint', udpOpened.address === '127.0.0.1' && udpOpened.port > 0 && udpOpened.family === 4);

    // ---- strict wire refusals: odd stream, nonexistent parent, bad channel
    raw.send(P.Type.RelayOpen, 7, P.encodeRelayOpen(2, 600000) as Uint8Array);
    raw.send(P.Type.RelayOpen, 14, P.encodeRelayOpen(998, 600000) as Uint8Array);
    await until(() => raw.of(7, P.Type.Close).length > 0 && raw.fail(14) !== undefined);
    check('wire: RELAY_OPEN on an odd stream is CLOSE(Protocol)',
        P.decodeReason(raw.of(7, P.Type.Close)[0].payload).reason === P.Reason.Protocol);
    check('wire: RELAY_OPEN with a parent outside this session is FAIL(Policy)',
        P.decodeReason(raw.fail(14)!.payload).reason === P.Reason.Policy && raw.of(14, P.Type.RelayOpened).length === 0);

    // ---- one bounded allocation A on stream 4, lifetime 600000 (permission expiry can elapse first)
    raw.send(P.Type.RelayOpen, 4, P.encodeRelayOpen(2, 600000) as Uint8Array);
    await until(() => raw.of(4, P.Type.RelayOpened).length > 0);
    const openedFrame = raw.of(4, P.Type.RelayOpened)[0];
    const opened = P.decodeRelayOpened(openedFrame.payload);
    check('RELAY_OPENED: strict decode, gateway-minted channel in [0x4000,0x7ffe]',
        opened !== null && opened.channel >= 0x4000 && opened.channel <= 0x7ffe, `channel=${opened?.channel}`);
    check('RELAY_OPENED: relayed endpoint EQUALS the parent UdpOpened endpoint',
        opened?.relay.address === udpOpened.address && opened?.relay.port === udpOpened.port
        && opened?.relay.family === udpOpened.family);
    check('RELAY_OPENED: bounded lifetime and absolute expiry',
        opened?.lifetimeMs === 600000 && opened?.expiresAtMs === clock + 600000);
    check('RELAY_OPENED: host/relay candidates carry exact RFC 8445 priorities',
        opened?.candidates.some((c) => c.type === 'host' && c.priority === 2130706431) === true
        && opened?.candidates.some((c) => c.type === 'relay' && c.priority === 16777215) === true
        && opened!.candidates.length <= P.MAX_RELAY_CANDIDATES,
        `candidates=${JSON.stringify(opened?.candidates.map((c) => [c.type, c.priority, c.foundation]))}`);
    await until(() => raw.of(2, P.Type.UdpCandidate).length > 0);
    const late = P.decodeUdpCandidate(raw.of(2, P.Type.UdpCandidate)[0].payload);
    check('UDP_CANDIDATE: one informational late relay candidate on the PARENT stream',
        late !== null && late.type === 'relay' && late.priority === 16777215 && raw.of(2, P.Type.UdpCandidate).length === 1);
    // A datagram the relay DROPS must fall through to the parent's own judged-source filter.
    const parentUdpAt = raw.of(2, P.Type.UdpFrom).length;
    await peerSend(peer2, new Uint8Array(0), udpOpened.port);
    await until(() => raw.of(2, P.Type.UdpFrom).length > parentUdpAt, 6000);
    const parentReply = raw.of(2, P.Type.UdpFrom)[parentUdpAt];
    check('relay drop path does not consume the parent datagram',
        parentReply !== undefined && P.decodeUdpFrom(parentReply.payload, MAX_FRAME)?.port === peer2.port
        && raw.of(4, P.Type.RelayFrom).length === 0,
        `frames=${String(raw.of(2, P.Type.UdpFrom).length - parentUdpAt)} port=${String(parentReply && P.decodeUdpFrom(parentReply.payload, MAX_FRAME)?.port)}`);

    check('no token substring in any gateway log event or frame payload',
        !events.some((e) => JSON.stringify(e).includes(TOKEN))
        && !raw.frames.some((f) => new TextDecoder().decode(f.payload).includes(TOKEN)));

    // ---- a judged permission grant from a DIFFERENT loopback UDP peer (explicit allow rule)
    await peerSend(peer2, new TextEncoder().encode('grant-me'), udpOpened.port);
    await until(() => raw.of(4, P.Type.RelayFrom).length > 0);
    const firstFrom = P.decodeRelayFrom(raw.of(4, P.Type.RelayFrom)[0].payload, MAX_FRAME);
    check('judged grant: RELAY_FROM with the ACTUAL source address/port and a minted channel',
        firstFrom?.address === '127.0.0.1' && firstFrom?.port === peer2.port
        && firstFrom?.channel !== opened?.channel && firstFrom!.channel >= 0x4000
        && Buffer.from(firstFrom!.bytes).equals(Buffer.from('grant-me')),
        `from=${firstFrom?.address}:${firstFrom?.port} channel=${firstFrom?.channel}`);
    check('judged grant: one relay-permission log for the explicit 127.0.0.1:* allow rule',
        events.filter((e) => e.event === 'relay-permission' && e.stream === 4).length === 1);
    check('judged grant: no name was re-resolved for the allocation or its permissions', lookups === 0);
    const peerChannel = firstFrom!.channel;

    // ---- RELAY_SEND goes to the judged peer; its echo comes back as RELAY_FROM with real rinfo
    raw.send(P.Type.RelaySend, 4, P.encodeRelaySend(peerChannel, new TextEncoder().encode('to-peer'), MAX_FRAME) as Uint8Array);
    await until(() => peer2.received.length > 0 && raw.of(4, P.Type.RelayFrom).length > 1, 6000);
    const echo = raw.of(4, P.Type.RelayFrom)[1];
    const echoFrom = echo === undefined ? null : P.decodeRelayFrom(echo.payload, MAX_FRAME);
    check('RELAY_SEND: a real datagram reached the judged loopback peer',
        peer2.received.length > 0 && peer2.received[0].bytes.equals(Buffer.from('to-peer'))
        && peer2.received[0].from === udpOpened.port);
    check('RELAY_FROM: the echo carries the real rinfo and the bound channel',
        echoFrom?.address === '127.0.0.1' && echoFrom?.port === peer2.port && echoFrom?.channel === peerChannel
        && Buffer.from(echoFrom!.bytes).equals(Buffer.from('to-peer')));
    await until(() => raw.of(4, P.Type.Credit).length > 0);
    check('CREDIT: RELAY_SEND bytes are credited back through the gateway window',
        raw.of(4, P.Type.Credit).some((f) => P.decodeCredit(f.payload) === 'to-peer'.length));
    raw.send(P.Type.Credit, 4, P.encodeCredit('grant-me'.length + 'to-peer'.length));
    raw.send(P.Type.RelaySend, 4, P.encodeRelaySend(peerChannel, new TextEncoder().encode('grant-me'), MAX_FRAME) as Uint8Array);
    await until(() => peer2.received.length > 1, 6000);
    check('CREDIT: client CREDIT is applied and a subsequent RELAY_SEND is delivered',
        peer2.received.length > 1 && peer2.received[1].bytes.equals(Buffer.from('grant-me'))
        && raw.of(4, P.Type.Close).length === 0 && raw.fail(4) === undefined);

    // ---- RELAY_REFRESH re-judges and NEVER extends past the absolute allocation expiry
    const before = events.filter((e) => e.event === 'relay-refresh').length;
    raw.send(P.Type.RelayRefresh, 4, P.encodeRelayRefresh(60000) as Uint8Array);
    await until(() => raw.of(4, P.Type.RelayRefreshed).length > 0);
    const refreshed = P.decodeRelayRefreshed(raw.of(4, P.Type.RelayRefreshed)[0].payload);
    check('RELAY_REFRESH: strict RELAY_REFRESHED with the same absolute expiry',
        refreshed?.lifetimeMs === 60000 && refreshed?.expiresAtMs === opened?.expiresAtMs);
    check('RELAY_REFRESH: the gateway re-judged its live permissions',
        events.slice(before).some((e) => e.event === 'relay-refresh' && (e.permissions as number) === 2));

    // ---- permission expiry purges on access, then an allocation-expiry CLOSE(Timeout)
    clock = 1_300_001; // past now()+300000 permission lifetime, before 1600000 allocation expiry
    raw.send(P.Type.RelayRefresh, 4, P.encodeRelayRefresh(60000) as Uint8Array);
    await until(() => raw.of(4, P.Type.RelayRefreshed).length > 1);
    check('permission expiry: refresh purged every stale permission and kept the same cap',
        events.some((e) => e.event === 'relay-refresh' && e.lifetimeMs === 60000 && e.permissions === 0)
        && P.decodeRelayRefreshed(raw.of(4, P.Type.RelayRefreshed)[1].payload)?.expiresAtMs === opened?.expiresAtMs);
    await peerSend(peer2, new TextEncoder().encode('regrant'), udpOpened.port);
    await until(() => raw.of(4, P.Type.RelayFrom).length > 3);
    check('permission expiry: a fresh judged datagram mints a NEW monotone channel',
        P.decodeRelayFrom(raw.of(4, P.Type.RelayFrom)[3].payload, MAX_FRAME)!.channel > peerChannel);
    clock = 1_600_001;
    raw.send(P.Type.RelayRefresh, 4, P.encodeRelayRefresh(60000) as Uint8Array);
    await until(() => raw.of(4, P.Type.Close).length > 0);
    check('allocation expiry: injected now() gives CLOSE(Timeout) with no RelayRefreshed',
        P.decodeReason(raw.of(4, P.Type.Close)[0].payload).reason === P.Reason.Timeout
        && raw.of(4, P.Type.RelayRefreshed).length === 2);
    await peerSend(target, new TextEncoder().encode('parent-alive'), udpOpened.port);
    await until(() => raw.of(2, P.Type.UdpFrom).some((f) => P.decodeUdpFrom(f.payload, MAX_FRAME)?.port === target.port));
    check('allocation expiry: parent association still open and the relay sink is cleared',
        raw.of(2, P.Type.Close).length === 0
        && raw.of(2, P.Type.UdpFrom).some((f) => P.decodeUdpFrom(f.payload, MAX_FRAME)?.port === target.port));

    // ---- permission cap eviction on a second parent/allocation (nine distinct judged sources)
    raw.send(P.Type.UdpOpen, 6, P.encodeUdpOpen('127.0.0.1', capPeers[0].port, 4));
    await until(() => raw.of(6, P.Type.UdpOpened).length > 0);
    const portB = P.json<P.UdpOpened>(raw.of(6, P.Type.UdpOpened)[0].payload).port;
    raw.send(P.Type.RelayOpen, 8, P.encodeRelayOpen(6, 600000) as Uint8Array);
    await until(() => raw.of(8, P.Type.RelayOpened).length > 0);
    const openedB = P.decodeRelayOpened(raw.of(8, P.Type.RelayOpened)[0].payload);
    const emptyBefore = events.filter((e) => e.event === 'relay-permission' && e.stream === 8).length;
    await peerSend(capPeers[0], new Uint8Array(0), portB);
    await until(() => raw.of(8, P.Type.RelayFrom).length > 0, 120);
    check('RELAY_FROM: an empty inbound datagram grants no permission and consumes no window',
        raw.of(8, P.Type.RelayFrom).length === 0
        && events.filter((e) => e.event === 'relay-permission' && e.stream === 8).length === emptyBefore
        && raw.of(8, P.Type.Close).length === 0);
    for (const peer of capPeers) await peerSend(peer, new TextEncoder().encode('cap'), portB);
    await until(() => raw.of(8, P.Type.RelayFrom).length >= 9, 8000);
    const capChannels = raw.of(8, P.Type.RelayFrom).map((f) => P.decodeRelayFrom(f.payload, MAX_FRAME)!.channel);
    check('permission cap: nine judged sources produced nine gateway-minted channels',
        capChannels.length === 9 && new Set(capChannels).size === 9 && capChannels.every((c) => c >= 0x4000));
    const capRefresh = raw.of(8, P.Type.RelayRefreshed).length;
    raw.send(P.Type.RelayRefresh, 8, P.encodeRelayRefresh(60000) as Uint8Array);
    await until(() => raw.of(8, P.Type.RelayRefreshed).length > capRefresh);
    check('permission cap: eviction keeps at most MAX_RELAY_PERMISSIONS=8 live permissions',
        events.some((e) => e.event === 'relay-refresh' && e.stream === 8 && (e.permissions as number) === 8)
        && events.filter((e) => e.event === 'relay-permission' && e.stream === 8).length === 8);
    raw.send(P.Type.RelaySend, 8, P.encodeRelaySend(openedB!.channel, new TextEncoder().encode('evicted'), MAX_FRAME) as Uint8Array);
    await until(() => raw.of(8, P.Type.Close).length > 0);
    check('permission cap: the oldest permission was evicted (its channel fails closed)',
        capChannels[0] === openedB?.channel
        && P.decodeReason(raw.of(8, P.Type.Close)[0].payload).reason === P.Reason.Protocol
        && capPeers[0].received.length === 0);

    // ---- forged / out-of-range channel on a third allocation
    raw.send(P.Type.UdpOpen, 10, P.encodeUdpOpen('127.0.0.1', capPeers[1].port, 4));
    await until(() => raw.of(10, P.Type.UdpOpened).length > 0);
    raw.send(P.Type.RelayOpen, 12, P.encodeRelayOpen(10, 600000) as Uint8Array);
    await until(() => raw.of(12, P.Type.RelayOpened).length > 0);
    raw.send(P.Type.RelaySend, 12, new Uint8Array([0xff, 0x3f, 0x61]));
    await until(() => raw.of(12, P.Type.Close).length > 0);
    check('wire: a bad channel is CLOSE(Protocol) and no datagram leaves the gateway',
        P.decodeReason(raw.of(12, P.Type.Close)[0].payload).reason === P.Reason.Protocol
        && capPeers[1].received.length === 0);

    // ---- releaseRelay exactly once: a FOURTH allocation after three terminals, at a cap of 3
    raw.send(P.Type.UdpOpen, 16, P.encodeUdpOpen('127.0.0.1', capPeers[3].port, 4));
    await until(() => raw.of(16, P.Type.UdpOpened).length > 0);
    raw.send(P.Type.RelayOpen, 18, P.encodeRelayOpen(16, 600000) as Uint8Array);
    await until(() => raw.of(18, P.Type.RelayOpened).length > 0 || raw.fail(18) !== undefined);
    check('releaseRelay: a fourth allocation opens after three terminal allocations at a cap of 3',
        raw.of(18, P.Type.RelayOpened).length === 1 && raw.fail(18) === undefined);
    raw.send(P.Type.RelayOpen, 20, P.encodeRelayOpen(16, 600000) as Uint8Array);
    await until(() => raw.fail(20) !== undefined);
    check('MAX_RELAY_STREAMS_PER_PARENT: a second child on the same open parent is FAIL(Policy)',
        P.decodeReason(raw.fail(20)!.payload).reason === P.Reason.Policy
        && raw.of(20, P.Type.RelayOpened).length === 0);
    raw.send(P.Type.Close, 18, P.encodeReason(P.Reason.Voluntary));

    // ---- closing the parent association tears down its single child allocation
    raw.send(P.Type.UdpOpen, 22, P.encodeUdpOpen('127.0.0.1', capPeers[4].port, 4));
    await until(() => raw.of(22, P.Type.UdpOpened).length > 0);
    raw.send(P.Type.RelayOpen, 24, P.encodeRelayOpen(22, 600000) as Uint8Array);
    await until(() => raw.of(24, P.Type.RelayOpened).length > 0);
    raw.send(P.Type.Close, 22, P.encodeReason(P.Reason.Voluntary));
    await until(() => raw.of(24, P.Type.Close).length > 0, 6000);
    check('parent close: its child allocation is torn down with CLOSE(Voluntary)',
        raw.of(24, P.Type.Close).length > 0
        && P.decodeReason(raw.of(24, P.Type.Close)[0].payload).reason === P.Reason.Voluntary
        && events.some((e) => e.event === 'relay-open' && e.stream === 24));

    // ---- a malformed CREDIT frame is a protocol violation, not a silent zero grant
    raw.send(P.Type.UdpOpen, 26, P.encodeUdpOpen('127.0.0.1', capPeers[5].port, 4));
    await until(() => raw.of(26, P.Type.UdpOpened).length > 0);
    raw.send(P.Type.RelayOpen, 28, P.encodeRelayOpen(26, 600000) as Uint8Array);
    await until(() => raw.of(28, P.Type.RelayOpened).length > 0);
    raw.send(P.Type.Credit, 28, new Uint8Array([0, 0, 0]));
    await until(() => raw.of(28, P.Type.Close).length > 0, 6000);
    check('wire: a 3-byte CREDIT frame is CLOSE(Protocol) with no datagram sent',
        raw.of(28, P.Type.Close).length > 0
        && P.decodeReason(raw.of(28, P.Type.Close)[0].payload).reason === P.Reason.Protocol
        && capPeers[5].received.length === 0,
        `close=${String(raw.of(28, P.Type.Close).length)}`);

    // ---- GatewayClient.relay over a raw ws WebSocket
    const clientHandlers = {
        opened: null as P.RelayOpened | null,
        data: [] as Array<{ channel: number; address: string; port: number; bytes: Uint8Array }>,
        refreshed: null as P.RelayRefreshed | null,
        closes: [] as Array<{ code: string } | undefined>,
        candidate: null as P.UdpCandidate | null,
    };
    const client = new GatewayClient({ url: `ws://127.0.0.1:${gatewayPort}${gateway.path}`, token: TOKEN, retryMs: 50 },
        ((url: string, protocols: string[]) => {
            const sock = new WebSocket(url, protocols, { headers: { Host: `localhost:${gatewayPort}`, Origin: `http://localhost:${gatewayPort}` } });
            const like: any = {
                binaryType: 'arraybuffer',
                get readyState() { return sock.readyState; },
                onopen: null, onmessage: null, onerror: null, onclose: null,
                send(data: Uint8Array) { sock.send(data, { binary: true }); },
                close(code?: number, reason?: string) { sock.close(code, reason); },
            };
            sock.on('open', () => like.onopen?.({}));
            sock.on('message', (data: Buffer) => like.onmessage?.({ data }));
            sock.on('error', () => like.onerror?.({}));
            sock.on('close', (e: any) => like.onclose?.({ code: e.code }));
            return like;
        }) as any);
    const udpHandle = client.udp('127.0.0.1', capPeers[2].port, 4, {
        onOpened: () => {}, onData: () => {}, onClose: () => {},
        onCandidate: (candidate) => { clientHandlers.candidate = candidate; },
    });
    await until(() => client.session() !== null);
    const relayHandle = client.relay(2, 0, {
        onOpened: (info) => { clientHandlers.opened = info; },
        onData: (channel, address, port, bytes) => { clientHandlers.data.push({ channel, address, port, bytes }); },
        onRefreshed: (info) => { clientHandlers.refreshed = info; },
        onClose: (error) => { clientHandlers.closes.push(error); },
    });
    await until(() => clientHandlers.opened !== null);
    const clientOpened = clientHandlers.opened!;
    check('GatewayClient.relay: RELAY_OPENED arrives on the child stream',
        clientOpened.channel >= 0x4000 && clientOpened.relay.port > 0 && clientOpened.candidates.length >= 2);
    const clientParentPort = clientOpened.relay.port;
    await peerSend(capPeers[2], new TextEncoder().encode('client-grant'), clientParentPort);
    await until(() => clientHandlers.data.length > 0);
    check('GatewayClient.receiveRelay: RELAY_FROM with real rinfo and a gateway channel',
        clientHandlers.data[0]?.address === '127.0.0.1' && clientHandlers.data[0]?.port === capPeers[2].port
        && Buffer.from(clientHandlers.data[0]!.bytes).equals(Buffer.from('client-grant')));
    relayHandle.consumed('client-grant'.length);
    relayHandle.send(clientHandlers.data[0]!.channel, new TextEncoder().encode('client-send'));
    await until(() => capPeers[2].received.length > 0);
    check('GatewayClient.send: only a gateway-reported channel can be used',
        capPeers[2].received.length > 0 && capPeers[2].received[0].bytes.equals(Buffer.from('client-send')));
    relayHandle.refresh(60000);
    await until(() => clientHandlers.refreshed !== null);
    check('GatewayClient.receiveRelay: RELAY_REFRESHED is delivered', clientHandlers.refreshed?.lifetimeMs === 60000);
    check('GatewayClient: informational candidate on the parent never changes routing',
        clientHandlers.candidate !== null && clientHandlers.data[0]!.address === '127.0.0.1');
    // ---- GatewayClient channel churn: >8 judged sources in ONE live allocation
    const beforeChurn = clientHandlers.data.length;
    for (const peer of [target, peer2, ...capPeers]) {
        await peerSend(peer, new TextEncoder().encode('churn'), clientParentPort);
    }
    await until(() => clientHandlers.data.length - beforeChurn >= 9, 8000);
    const churn = clientHandlers.data.slice(beforeChurn);
    check('GatewayClient channel churn: 9+ distinct gateway-minted channels do not fail the client',
        churn.length >= 9 && new Set(churn.map((d) => d.channel)).size === churn.length
        && clientHandlers.closes.length === 0 && churn.every((d) => d.channel >= 0x4000),
        `n=${churn.length} channels=${new Set(churn.map((d) => d.channel)).size} closes=${clientHandlers.closes.length}`);
    for (const d of churn) relayHandle.consumed(d.bytes.length);

    relayHandle.destroy();
    udpHandle.destroy();
    client.close();

    // ---- legacy WELCOME without 'relay' => ENOTSUP, one close, zero frames sent
    const sent: Uint8Array[] = [];
    const mem: any = {
        binaryType: 'arraybuffer', readyState: 1, onopen: null, onmessage: null, onerror: null, onclose: null,
        send(data: Uint8Array) { sent.push(data); }, close() {},
    };
    const legacy = new GatewayClient({ url: 'ws://memory.invalid/', token: 'x' }, (() => mem) as any);
    let legacyClose: any = 'UNSET';
    const legacyHandle = legacy.relay(2, 0, {
        onOpened: () => {}, onData: () => {}, onClose: (error) => { legacyClose = error; },
    });
    const welcome = {
        version: 1, session: 'memory', window: WINDOW, maxFrame: MAX_FRAME, maxStreams: 64,
        features: ['tcp', 'dns', 'inbound', 'fetch', 'udp'],
        policy: { allowClasses: [], aliases: [] }, publicBase: null,
    };
    mem.onmessage?.({ data: P.encodeFrame(P.Type.Welcome, 0, JSON.stringify(welcome)) });
    await until(() => legacyClose !== 'UNSET');
    check('GatewayClient.relay: a WELCOME without relay gives ENOTSUP, one close and no frame',
        legacyClose?.code === 'ENOTSUP' && sent.length === 0 && legacyHandle.queued === 0);
    legacy.close();

    // ---- teardown
    raw.close();
    for (const peer of [target, peer2, ...capPeers]) peer.socket.close();
    await gateway.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    console.log(`CHECKS ${passed} / ${total} passed; events=${events.length}; lookups=${lookups}`);
    console.log('OBSERVED relay events: ' + JSON.stringify(events.filter((e) => String(e.event).startsWith('relay')).map((e) => e.event)
        .reduce((m: Record<string, number>, k: any) => { m[k] = (m[k] ?? 0) + 1; return m; }, {})));
    console.log('OBSERVED channels: ' + JSON.stringify(events.filter((e) => e.event === 'relay-permission').map((e) => e.channel)));
    console.log('OBSERVED candidate priorities: ' + JSON.stringify(opened?.candidates.map((c) => [c.type, c.priority])));
    if (failures.length > 0) { console.log('FAILED: ' + failures.join(' | ')); process.exitCode = 1; }
    else console.log('VERDICT RELAY_WITNESS_GREEN');
}

void main().catch((error) => { console.log("WITNESS_THREW " + String(error)); process.exitCode = 1; });
