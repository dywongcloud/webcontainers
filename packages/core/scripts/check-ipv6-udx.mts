/*
 * Bounded OFFLINE witness of an IPv6 UDX STREAM between TWO guest-shim instances, in the
 * W22/W24/W25 check convention. The checked-in src/napi/udx-native shim is bundled with the
 * workspace esbuild exactly as scripts/build-napi-guest.mjs bundles it for QuickJS (neutral
 * platform, IIFE with a global name, ASCII charset, no npm install); the IIFE is evaluated
 * TWICE so the two peers have separate createFunctions() registries, and each createAddon()
 * gets its own fake NAPI_HOST.udp view over ONE in-memory IPv6 UDP hub.
 *
 * The hub reproduces the guest's net.udpBind/net.udpSend/net.udpClose shape: bind('IPv6',...)
 * registers an endpoint with a hub-assigned port, send copies the datagram on the binary
 * channel and delivers (bytes, rinfo.address, rinfo.port) on a host macrotask, close unbinds,
 * lookup answers IPv6 literals. No container, gateway, browser, real socket, WASM engine,
 * Noise/dht-rpc peer, /tmp npm dependency, secret or network access is involved.
 *
 * Wire scope: the REAL libudx 20-byte header (frames.ts), DATA/END/SACK/DESTROY, cumulative
 * acks, base-MTU 1152-byte DATA chunks, ack-driven _onack (flush-like), fail-closed oversize
 * frames. Ceilings: dht-rpc's peer encoding remains IPv4-only; this is NOT an IPv6 dht-rpc or
 * Noise/Hyperswarm connection, and no public-internet or real-Chrome witness.
 *
 * Offline floor: 30 CHECK PASS lines on success.
 */
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import {
    DEFAULT_RWND_MAX,
    HEADER_SIZE,
    MAX_DATA_PAYLOAD,
    MAX_FRAME_PAYLOAD,
    MAX_SACK_PAIRS,
    TYPE_CLOSE,
    TYPE_DATA,
    TYPE_END,
    TYPE_HEARTBEAT,
    TYPE_SACK,
    buildFrame,
    decodeFrame,
    type Frame,
} from '../src/napi/udx-native/frames.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(p: () => boolean, ms = 4000): Promise<boolean> {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (p()) return true; await sleep(10); }
    return p();
}
const digest = (bytes: Uint8Array): string => bytesToHex(sha256(bytes));
const pattern = (size: number, seed: number): Buffer =>
    Buffer.from(Uint8Array.from({ length: size }, (_, i) => (i * 37 + seed * 13 + 11) & 0xff));

/* ------------------------------------------------------------------------------------------ */
/* One esbuild bundle, two independent guest-shim instances.                                   */
/* ------------------------------------------------------------------------------------------ */
const root = fileURLToPath(new URL('..', import.meta.url));
const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../src/napi/udx-native/index.ts', import.meta.url))],
    absWorkingDir: root,
    bundle: true,
    format: 'iife',
    globalName: '__owcUdxShim',
    target: 'es2020',
    platform: 'neutral',
    charset: 'ascii',
    minify: true,
    legalComments: 'none',
    write: false,
    metafile: true,
    logLevel: 'warning',
});
const code = bundled.outputFiles[0].text;
const inputs = Object.keys(bundled.metafile?.inputs ?? {});
type Api = Record<string, (...args: any[]) => any>;
type Shim = { createAddon: (host: unknown) => Api };
const loadShim = (): Shim => new Function(code + '\nreturn __owcUdxShim;')();
const shimA = loadShim();
const shimB = loadShim();
check('esbuild bundles the checked-in udx-native shim as a neutral ASCII IIFE',
    /^[\x00-\x7f]*$/.test(code) && !code.includes('WebAssembly') &&
    code.includes('var __owcUdxShim=(()=>') && !/^\s*(?:import|export)\b/m.test(code) &&
    typeof shimA.createAddon === 'function' &&
    ['runtime.ts', 'frames.ts', 'state.ts', 'constants.ts'].every((f) => inputs.includes('src/napi/udx-native/' + f)),
    `bytes=${code.length} inputs=${inputs.length}`);

/* ------------------------------------------------------------------------------------------ */
/* In-memory IPv6 UDP hub with exact rinfo fidelity, and a fake host.udp view per shim.         */
/* ------------------------------------------------------------------------------------------ */
interface Endpoint {
    id: number;
    port: number;
    address: string;
    family: string;
    closed: boolean;
    onMessage: (bytes: Uint8Array, address: string, port: number) => void;
}
interface Datagram {
    from: string;
    fromPort: number;
    to: string;
    toPort: number;
    bytes: Uint8Array;
    delivered: Uint8Array | null;
}
class Ipv6Hub {
    readonly endpoints = new Map<number, Endpoint>();
    readonly datagrams: Datagram[] = [];
    readonly binds: { family: string; address: string; port: number }[] = [];
    private nextId = 1;
    private nextPort = 46000;
    private receiver(address: string, port: number, family: string): Endpoint | undefined {
        return [...this.endpoints.values()].find((e) =>
            !e.closed && e.address === address && e.port === port && e.family === family);
    }
    bind = (family: string, address: string, port: number,
        onMessage: Endpoint['onMessage']): Endpoint => {
        const endpoint: Endpoint = {
            id: this.nextId++, port: port || this.nextPort++, address, family, closed: false, onMessage,
        };
        this.endpoints.set(endpoint.id, endpoint);
        this.binds.push({ family, address, port: endpoint.port });
        return endpoint;
    };
    send = (binding: Endpoint, address: string, port: number, bytes: Uint8Array): boolean => {
        const source = this.endpoints.get(binding.id);
        if (source === undefined || source.closed) return false;
        /* The IPv4 fallback endpoint has no IPv6 route in this hub. */
        if (source.family !== 'IPv6') return false;
        const receiver = this.receiver(address, port, 'IPv6');
        if (receiver === undefined) return false;
        this.deliver(this.record(source.address, source.port, address, port, bytes), receiver);
        return true;
    };
    close = (binding: Endpoint): void => {
        const endpoint = this.endpoints.get(binding.id);
        if (endpoint === undefined) return;
        endpoint.closed = true;
        binding.closed = true;
        this.endpoints.delete(endpoint.id);
    };
    lookup = (name: string, family: number, cb: (error: unknown, host: string | null, family: number) => void): void => {
        const literal = /^[0-9a-fA-F:.]+$/.test(name) && name.indexOf(':') >= 0 ? 6 : 0;
        if (literal === 6 && (family === 0 || family === 6)) cb(null, name, 6);
        else cb(new Error('EAI_NONAME: ' + name), null, 0);
    };
    /** A host-side fixture datagram with an explicitly chosen source rinfo (no shim send). */
    inject(from: string, fromPort: number, to: string, toPort: number, bytes: Uint8Array): boolean {
        const receiver = this.receiver(to, toPort, 'IPv6');
        if (receiver === undefined) return false;
        this.deliver(this.record(from, fromPort, to, toPort, bytes), receiver);
        return true;
    }
    private record(from: string, fromPort: number, to: string, toPort: number, bytes: Uint8Array): Datagram {
        const datagram: Datagram = { from, fromPort, to, toPort, bytes: Uint8Array.from(bytes), delivered: null };
        this.datagrams.push(datagram);
        return datagram;
    }
    private deliver(datagram: Datagram, receiver: Endpoint): void {
        const rinfo = { address: datagram.from, port: datagram.fromPort };
        setTimeout(() => {
            if (receiver.closed) return;
            /* The host hands the datagram over as a copy on the binary channel. */
            const copy = new Uint8Array(datagram.bytes);
            datagram.delivered = copy;
            receiver.onMessage(copy, rinfo.address, rinfo.port);
        }, 0);
    }
}
const hub = new Ipv6Hub();
interface UdpView {
    bind: typeof hub.bind;
    send: typeof hub.send;
    close: typeof hub.close;
    lookup: typeof hub.lookup;
    binds: number;
    sends: number;
    closes: number;
}
function makeUdp(): UdpView {
    const view: UdpView = {
        binds: 0, sends: 0, closes: 0,
        bind: (family, address, port, onMessage) => {
            view.binds++;
            return hub.bind(family, address, port, onMessage);
        },
        send: (binding, address, port, bytes) => {
            view.sends++;
            return hub.send(binding, address, port, bytes);
        },
        close: (binding) => { view.closes++; hub.close(binding); },
        lookup: hub.lookup,
    };
    return view;
}
/** Decode every native-format datagram; raw dht-rpc-shaped datagrams have no libudx magic. */
function framesOf(datagrams: readonly Datagram[]): { d: Datagram; f: Frame }[] {
    return datagrams.map((d) => ({ d, f: decodeFrame(d.bytes) }))
        .filter((x): x is { d: Datagram; f: Frame } => x.f !== null);
}

/* ------------------------------------------------------------------------------------------ */
/* Both peers: init, socket_init, bind(..., literal, 6), stream_init/connect/recv_start.        */
/* ------------------------------------------------------------------------------------------ */
interface StreamLog {
    handle: Uint8Array;
    events: string[];
    chunks: Buffer[];
    endBytes: Buffer | null;
    endLen: number;
}
interface Peer {
    name: string;
    api: Api;
    udp: UdpView;
    address: string;
    port: number;
    udx: Uint8Array;
    socket: Uint8Array;
    socketEvents: string[];
    messages: { len: number; port: number; from: string; family: number; bytes: Buffer }[];
    streams: Map<number, StreamLog>;
}
function makePeer(name: string, shim: Shim, address: string): Peer {
    const udp = makeUdp();
    const api = shim.createAddon({ Buffer, udp });
    const udx = new Uint8Array(64);
    const messageBuffer = new Uint8Array(69632);
    api.udx_napi_init(udx, messageBuffer);
    const socket = new Uint8Array(128);
    const socketEvents: string[] = [];
    const messages: Peer['messages'] = [];
    api.udx_napi_socket_init(
        udx, socket, {},
        (id: number, status: number) => socketEvents.push(`onsend ${id} ${status}`),
        (len: number, port: number, from: string, family: number) => {
            messages.push({ len, port, from, family, bytes: Buffer.from(messageBuffer.subarray(0, len)) });
            return messageBuffer;
        },
        () => socketEvents.push('onclose'),
        () => new Uint8Array(69632),
    );
    const port = api.udx_napi_socket_bind(socket, 0, address, 6, 0) as number;
    return { name, api, udp, address, port, udx, socket, socketEvents, messages, streams: new Map() };
}
const A = makePeer('A', shimA, '::1');
const B = makePeer('B', shimB, 'fd00::1');
const REQUIRED = [
    'udx_napi_init', 'udx_napi_socket_init', 'udx_napi_socket_bind', 'udx_napi_socket_send_ttl',
    'udx_napi_socket_close', 'udx_napi_stream_init', 'udx_napi_stream_connect', 'udx_napi_stream_recv_start',
    'udx_napi_stream_write', 'udx_napi_stream_writev', 'udx_napi_stream_write_end',
    'udx_napi_stream_destroy', 'udx_napi_lookup',
];
check('two IIFE evaluations give two independent guest-shim instances',
    shimA !== shimB && shimA.createAddon !== shimB.createAddon && A.api !== B.api &&
    A.udp !== B.udp && A.udx !== B.udx &&
    REQUIRED.every((name) => typeof A.api[name] === 'function' && typeof B.api[name] === 'function'),
    `functions=${REQUIRED.length} A=::1:${A.port} B=fd00::1:${B.port}`);
check('explicit IPv6 literals bind the IPv6 arm on both shims with hub-assigned ports',
    Number.isInteger(A.port) && Number.isInteger(B.port) && A.port !== B.port &&
    hub.binds.length === 2 &&
    hub.binds.some((b) => b.family === 'IPv6' && b.address === '::1' && b.port === A.port) &&
    hub.binds.some((b) => b.family === 'IPv6' && b.address === 'fd00::1' && b.port === B.port),
    `A=::1:${A.port} B=fd00::1:${B.port} binds=${hub.binds.length}`);

/* lib/socket.js probes '::'/6 first, then falls back to '0.0.0.0'/4. */
const probe = new Uint8Array(128);
A.api.udx_napi_socket_init(A.udx, probe, {}, () => 0, () => new Uint8Array(69632), () => 0, () => new Uint8Array(69632));
let wildcardError = '';
try { A.api.udx_napi_socket_bind(probe, 0, '::', 6, 0); } catch (error) { wildcardError = (error as Error).message; }
check('the :: IPv6 wildcard is refused so lib/socket.js falls back to IPv4',
    wildcardError.includes('EAFNOSUPPORT') && !hub.binds.some((b) => b.address === '::'),
    wildcardError || 'NO_ERROR');
let v4Port = 0;
try { v4Port = A.api.udx_napi_socket_bind(probe, 0, '0.0.0.0', 4, 0) as number; } catch (error) { wildcardError += '|' + (error as Error).message; }
const v4Endpoint = hub.binds.find((b) => b.family === 'IPv4' && b.address === '0.0.0.0');
A.api.udx_napi_socket_close(probe);
check('the IPv4 fallback binds IPv4 only and socket close unbinds it',
    v4Port > 0 && v4Port !== A.port && v4Endpoint?.port === v4Port &&
    hub.endpoints.size === 2 && A.udp.closes === 1,
    `v4=${v4Port} endpoints=${hub.endpoints.size} closes=${A.udp.closes}`);

const lookups: string[] = [];
for (const [peer, literal] of [[A, '::1'], [B, 'fd00::1']] as const) {
    peer.api.udx_napi_lookup(peer.udx, new Uint8Array(32), literal, 6, {},
        (error: unknown, host: string | null, family: number) => lookups.push(`${literal}:${error === null}:${host}:${family}`));
}
await sleep(20);
check('host.udp.lookup resolves IPv6 literals with family 6 on both shims',
    lookups.length === 2 && lookups[0] === '::1:true:::1:6' && lookups[1] === 'fd00::1:true:fd00::1:6',
    lookups.join(','));
let noname = '';
A.api.udx_napi_lookup(A.udx, new Uint8Array(32), 'ipv6-only.invalid', 6, {},
    (error: unknown) => { noname = (error as { code?: string } | null)?.code ?? 'NO_ERROR'; });
await sleep(20);
check('an unresolvable hostname keeps getaddrinfo EAI_NONAME', noname === 'EAI_NONAME', noname || 'NO_CALLBACK');

/* Raw (dht-rpc-shaped) datagram fidelity, plus a wrong IPv6 destination refusal. */
const raw = Buffer.from('V6:PING6');
A.api.udx_napi_socket_send_ttl(A.socket, new Uint8Array(32), 71, raw, B.port, B.address, 6, 64);
await sleep(30);
check('a raw socket datagram carries the exact IPv6 rinfo, family and bytes',
    A.socketEvents.includes('onsend 71 0') && B.messages.length === 1 &&
    B.messages[0].from === '::1' && B.messages[0].port === A.port && B.messages[0].family === 6 &&
    B.messages[0].len === raw.length && B.messages[0].bytes.equals(raw),
    `events=${A.socketEvents.join(',')} messages=${B.messages.length} ` +
    `from=${B.messages[0]?.from}:${B.messages[0]?.port} family=${B.messages[0]?.family} ` +
    `len=${B.messages[0]?.len} bytes=${B.messages[0]?.bytes.toString('hex')}`);
const beforeWrong = hub.datagrams.length;
A.api.udx_napi_socket_send_ttl(A.socket, new Uint8Array(32), 72, raw, B.port, 'fd00::9', 6, 64);
await sleep(30);
check('a datagram to an unknown IPv6 literal is dropped without delivery',
    A.socketEvents.includes('onsend 72 -1') && hub.datagrams.length === beforeWrong && B.messages.length === 1,
    `datagrams=${hub.datagrams.length - beforeWrong}`);

interface ConnectPair { a: StreamLog; b: StreamLog }
function makeStream(peer: Peer, id: number, remoteId: number, remote: Peer): StreamLog {
    const handle = new Uint8Array(256);
    const log: StreamLog = { handle, events: [], chunks: [], endBytes: null, endLen: -1 };
    const recv = new Uint8Array(69632);
    peer.api.udx_napi_stream_init(
        peer.udx, handle, id, 0, {},
        (len: number) => { log.chunks.push(Buffer.from(recv.subarray(0, len))); log.events.push('ondata ' + len); return recv; },
        (len: number) => {
            log.endLen = len;
            log.endBytes = Buffer.from(recv.subarray(0, len));
            log.events.push('onend ' + len);
        },
        () => log.events.push('ondrain'),
        (rid: number) => log.events.push('onack ' + rid),
        (rid: number) => log.events.push('onsend ' + rid),
        (len: number) => { log.events.push('onmessage ' + len); return new Uint8Array(69632); },
        (err: unknown) => log.events.push('onclose ' + ((err as { code?: string } | null)?.code ?? err ?? 0)),
        () => 0,
        () => log.events.push('remotechanged'),
        () => new Uint8Array(69632),
        () => new Uint8Array(69632),
    );
    peer.api.udx_napi_stream_recv_start(handle, recv);
    peer.api.udx_napi_stream_connect(handle, peer.socket, remoteId, remote.port, remote.address, 6);
    peer.streams.set(id, log);
    return log;
}
function pair(idA: number, idB: number): ConnectPair {
    return { a: makeStream(A, idA, idB, B), b: makeStream(B, idB, idA, A) };
}

/* ------------------------------------------------------------------------------------------ */
/* Main two-way stream: write (2500 bytes) and writev (3 buffers), DATA/ACK, _onack.           */
/* ------------------------------------------------------------------------------------------ */
const main = pair(101, 202);
const aPayload = pattern(2500, 1);
const bParts = [pattern(900, 2), pattern(400, 3), pattern(176, 4)];
const bPayload = Buffer.concat(bParts);
A.api.udx_napi_stream_write(main.a.handle, new Uint8Array(32), 7, aPayload);
B.api.udx_napi_stream_writev(main.b.handle, new Uint8Array(32), 9, bParts);
const settled = await until(() =>
    Buffer.concat(main.b.chunks).length === aPayload.length &&
    Buffer.concat(main.a.chunks).length === bPayload.length &&
    main.a.events.includes('onack 7') && main.b.events.includes('onack 9'), 4000);
await sleep(60);
const mainEnd = hub.datagrams.length;
const mainDatagrams = hub.datagrams.slice(0, mainEnd);
const mainFrames = framesOf(mainDatagrams);
const dataFrames = mainFrames.filter((x) => (x.f.type & (TYPE_DATA | TYPE_END)) !== 0);
const ackFrames = mainFrames.filter((x) => (x.f.type & (TYPE_DATA | TYPE_END)) === 0);
const aData = dataFrames.filter((x) => x.d.from === A.address && x.f.destination === 202);
const bData = dataFrames.filter((x) => x.d.from === B.address && x.f.destination === 101);
check('guest A write reaches guest B byte-exactly over IPv6 (sha256)',
    settled && Buffer.concat(main.b.chunks).equals(aPayload),
    `chunks=${main.b.chunks.length} sha256=${digest(Buffer.concat(main.b.chunks))}`);
check('guest B writev reaches guest A byte-exactly over IPv6 (sha256)',
    settled && Buffer.concat(main.a.chunks).equals(bPayload),
    `chunks=${main.a.chunks.length} sha256=${digest(Buffer.concat(main.a.chunks))}`);
check('DATA frames carry the real little-endian 20-byte libudx header',
    HEADER_SIZE === 20 && dataFrames.length === 5 &&
    dataFrames.every((x) => x.d.bytes[0] === 0xff && x.d.bytes[1] === 1) &&
    aData.every((x) => x.f.destination === 202 && x.f.rwnd === DEFAULT_RWND_MAX) &&
    bData.every((x) => x.f.destination === 101 && x.f.rwnd === DEFAULT_RWND_MAX) &&
    (() => {
        const first = aData[0]?.d.bytes;
        if (first === undefined) return false;
        const view = new DataView(first.buffer, first.byteOffset, first.byteLength);
        return view.getUint32(4, true) === aData[0].f.destination &&
            view.getUint32(8, true) === aData[0].f.rwnd &&
            view.getUint32(12, true) === aData[0].f.seq &&
            view.getUint32(16, true) === aData[0].f.ack;
    })(),
    `data=${dataFrames.length} a=${aData.length} b=${bData.length}`);
check('DATA seq advances one per 1152-byte packet in both directions',
    aData.map((x) => x.f.seq).join(',') === '0,1,2' && bData.map((x) => x.f.seq).join(',') === '0,1',
    `A=[${aData.map((x) => x.f.seq)}] B=[${bData.map((x) => x.f.seq)}]`);
const aAcks = ackFrames.filter((x) => x.d.from === B.address).map((x) => x.f.ack);
const bAcks = ackFrames.filter((x) => x.d.from === A.address).map((x) => x.f.ack);
check('cumulative ack advances and the flush-like _onack fires on both shims',
    Math.max(...aAcks) === 3 && Math.max(...bAcks) === 2 &&
    main.a.events.includes('onack 7') && main.b.events.includes('onack 9'),
    `ackToA=[${aAcks}] ackToB=[${bAcks}] A=${main.a.events.join(',')} B=${main.b.events.join(',')}`);
check('no native-format DATA frame exceeds the 1152-byte base-MTU bound',
    dataFrames.length > 0 && dataFrames.every((x) =>
        x.f.length <= MAX_DATA_PAYLOAD && x.f.payload.byteLength <= MAX_DATA_PAYLOAD &&
        x.d.bytes.byteLength <= HEADER_SIZE + MAX_DATA_PAYLOAD + MAX_SACK_PAIRS * 8) &&
    aData.map((x) => x.f.length).join(',') === '1152,1152,196' && MAX_DATA_PAYLOAD === 1152,
    `sizes=[${dataFrames.map((x) => x.f.length)}] bound=${MAX_DATA_PAYLOAD}`);
/* A native SACK-only ACK with 60 pairs: decodeFrame must cap at libudx UDX_MAX_SACKS = 50. */
const wide = new Uint8Array(HEADER_SIZE + 60 * 8);
wide.set([0xff, 1, TYPE_SACK, 0], 0);
for (let i = 0; i < 60; i++) {
    new DataView(wide.buffer).setUint32(HEADER_SIZE + i * 8, 10 + i, true);
    new DataView(wide.buffer).setUint32(HEADER_SIZE + i * 8 + 4, 11 + i, true);
}
const wideFrame = decodeFrame(wide);
check('SACK cap is 50: a 500-byte native ACK with 60 pairs decodes 50, never more',
    MAX_SACK_PAIRS === 50 && wideFrame !== null && wideFrame.sacks.length === 50 &&
    wideFrame.sacks[49].start === 59 && wideFrame.sacks[49].end === 60 &&
    mainFrames.every((x) => x.f.sacks.length <= MAX_SACK_PAIRS),
    `pairs=${wideFrame?.sacks.length ?? -1} bytes=${wide.length} observedMax=${Math.max(0, ...mainFrames.map((x) => x.f.sacks.length))}`);
check('no ACK storm: ACK frames are bounded by DATA frames and no HEARTBEAT fired',
    ackFrames.length <= 2 * dataFrames.length + 4 && mainDatagrams.length <= 20 &&
    mainFrames.every((x) => (x.f.type & TYPE_HEARTBEAT) === 0),
    `data=${dataFrames.length} ack=${ackFrames.length} datagrams=${mainDatagrams.length}`);
check('every main-phase datagram has exact IPv6 rinfo identity and byte fidelity',
    mainDatagrams.length >= 8 && mainDatagrams.length === 1 + dataFrames.length + ackFrames.length &&
    mainDatagrams.every((d) =>
        (d.from === A.address && d.fromPort === A.port && d.to === B.address && d.toPort === B.port) ||
        (d.from === B.address && d.fromPort === B.port && d.to === A.address && d.toPort === A.port)) &&
    mainDatagrams.every((d) => d.delivered !== null && Buffer.from(d.delivered).equals(Buffer.from(d.bytes))),
    `datagrams=${mainDatagrams.length} A=::1:${A.port} B=fd00::1:${B.port}`);

/* A forged source literal with the RIGHT port and destination id must be ignored. */
const bBeforeRogue = Buffer.concat(main.b.chunks);
hub.inject('fd00::9', A.port, B.address, B.port,
    buildFrame(TYPE_DATA, 202, 101, 3, Buffer.from('ROGUE'), { ack: 3 }));
await sleep(40);
check('an inbound DATA frame from a different IPv6 literal is refused by rinfo identity',
    Buffer.concat(main.b.chunks).equals(bBeforeRogue) && !main.b.chunks.some((c) => c.includes(Buffer.from('ROGUE'))),
    `chunks=${main.b.chunks.length}`);

/* ------------------------------------------------------------------------------------------ */
/* A real SACK-only ACK from an out-of-order gap, then exact reassembly.                        */
/* ------------------------------------------------------------------------------------------ */
const gap = pair(707, 808);
const gapParts = [pattern(300, 5), pattern(300, 6), pattern(300, 7)];
const gapAt = hub.datagrams.length;
hub.inject(A.address, A.port, B.address, B.port,
    buildFrame(TYPE_DATA, 808, 707, 0, gapParts[0], { ack: 0 }));
await sleep(20);
hub.inject(A.address, A.port, B.address, B.port,
    buildFrame(TYPE_DATA, 808, 707, 2, gapParts[2], { ack: 0 }));
await sleep(40);
const gapFrames = framesOf(hub.datagrams.slice(gapAt));
const sackAck = gapFrames.find((x) => (x.f.type & TYPE_SACK) !== 0 && x.f.sacks.length > 0);
hub.inject(A.address, A.port, B.address, B.port,
    buildFrame(TYPE_DATA, 808, 707, 1, gapParts[1], { ack: 0 }));
await sleep(50);
check('an out-of-order gap elicits a real SACK-only ACK and reassembles byte-exactly',
    sackAck !== undefined && sackAck.f.sacks.some((s) => s.start === 2 && s.end === 3) &&
    (sackAck.f.type & (TYPE_DATA | TYPE_END)) === 0 &&
    Buffer.concat(gap.b.chunks).equals(Buffer.concat(gapParts)),
    `sacks=${JSON.stringify(sackAck?.f.sacks)} chunks=${gap.b.chunks.length} sha256=${digest(Buffer.concat(gap.b.chunks))}`);

/* ------------------------------------------------------------------------------------------ */
/* END, DESTROY, fail-closed oversize, socket close.                                          */
/* ------------------------------------------------------------------------------------------ */
const eof = Buffer.from('EOF');
A.api.udx_napi_stream_write_end(main.a.handle, new Uint8Array(32), 11, eof);
await sleep(60);
const endFrames = framesOf(hub.datagrams).filter((x) => (x.f.type & TYPE_END) !== 0);
check('END delivers exact final bytes, closes the peer and is acked through _onack',
    main.b.endBytes !== null && main.b.endBytes.equals(eof) && main.b.endLen === eof.length &&
    main.b.events.includes('onclose 0') && main.a.events.includes('onack 11') && endFrames.length === 1,
    `end=${main.b.endLen} onclose=${main.b.events.includes('onclose 0')} onack11=${main.a.events.includes('onack 11')}`);
const destroyPair = pair(303, 404);
const destroyAt = hub.datagrams.length;
A.api.udx_napi_stream_destroy(destroyPair.a.handle);
await sleep(50);
const destroyFrames = framesOf(hub.datagrams.slice(destroyAt)).filter((x) => (x.f.type & TYPE_CLOSE) !== 0);
check('DESTROY emits a native TYPE_CLOSE frame and closes the remote IPv6 stream',
    destroyFrames.length === 1 && destroyFrames[0].f.destination === 404 &&
    destroyPair.b.events.includes('onclose 0') && destroyPair.a.events.includes('onclose 0'),
    `frames=${destroyFrames.length} remote=${destroyPair.b.events.join(',')}`);
const overPair = pair(505, 606);
const overAt = hub.datagrams.length;
A.api.udx_napi_stream_write(overPair.a.handle, new Uint8Array(32), 13, new Uint8Array(MAX_FRAME_PAYLOAD + 1));
await sleep(40);
check('an over-bound write fails closed with a named error, no ack and no datagram',
    overPair.a.events.includes('onclose ERR_OWC_UDX_FRAME_TOO_LARGE') &&
    !overPair.a.events.includes('onack 13') && hub.datagrams.length === overAt &&
    framesOf(hub.datagrams).every((x) => x.f.length <= MAX_FRAME_PAYLOAD),
    `events=${overPair.a.events.join(',')} datagrams=${hub.datagrams.length - overAt}`);
hub.inject(A.address, A.port, B.address, B.port,
    buildFrame(TYPE_DATA, 606, 505, 0, new Uint8Array(MAX_FRAME_PAYLOAD + 1), { ack: 0 }));
await sleep(50);
const overInbound = hub.datagrams[hub.datagrams.length - 1];
check('an over-bound inbound frame fails closed with the same named error',
    overPair.b.events.includes('onclose ERR_OWC_UDX_FRAME_TOO_LARGE') &&
    overInbound.from === A.address && overInbound.fromPort === A.port &&
    overInbound.to === B.address && overInbound.toPort === B.port,
    `events=${overPair.b.events.join(',')} bytes=${overInbound.bytes.byteLength}`);
const endpointsBeforeClose = hub.endpoints.size;
/* One bound over the WHOLE run: only the deliberate fail-closed oversize injection is excluded. */
const boundedDatagrams = hub.datagrams.filter((d) => d.bytes.byteLength <= HEADER_SIZE + MAX_FRAME_PAYLOAD);
const oversizeInjections = hub.datagrams.filter((d) => d.bytes.byteLength > HEADER_SIZE + MAX_FRAME_PAYLOAD);
const boundedData = framesOf(boundedDatagrams).filter((x) => (x.f.type & (TYPE_DATA | TYPE_END)) !== 0);
check('every non-oversize DATA frame in the whole run stays inside the 1152-byte bound',
    oversizeInjections.length === 1 && boundedData.length >= 9 &&
    boundedData.every((x) => x.f.length <= MAX_DATA_PAYLOAD),
    `data=${boundedData.length} max=${Math.max(0, ...boundedData.map((x) => x.f.length))} oversizeInjected=${oversizeInjections.length}`);
/* Outbound SACK cap: >=32 out-of-order packets must produce a pure SACK-only ACK with 32..50
   pairs (data_offset 0); the u8 extension cap applies only to data-carrying packets. */
const sacks = pair(303, 404);
const ackAt = hub.datagrams.length;
for (let seq = 2; seq <= 82; seq += 2) {
    hub.inject(A.address, A.port, B.address, B.port,
        buildFrame(TYPE_DATA, 404, 303, seq, Buffer.from([seq & 0xff]), { ack: 0 }));
}
await sleep(80);
const sacked = framesOf(hub.datagrams.slice(ackAt)).filter((x) =>
    (x.f.type & TYPE_SACK) !== 0 && (x.f.type & (TYPE_DATA | TYPE_END)) === 0 && x.d.from === B.address);
const biggest = Math.max(0, ...sacked.map((x) => x.f.sacks.length));
check('outbound SACK-only ACK carries >=32 pairs with data_offset 0', biggest >= 32 && biggest <= 50 &&
    sacked.some((x) => x.d.bytes[3] === 0 && x.f.sacks.length === biggest),
    `pairs=${biggest} frames=${sacked.length} datagrams=${hub.datagrams.length - ackAt} bEvents=${sacks.b.events.join(',')} bChunks=${sacks.b.chunks.length}`);

/* A DATA write while 40 disjoint gaps are held must NOT be stalled by the u8
   data_offset SACK bound: the piggybacked ranges are capped at 31 pairs. */
const gapWrite = Buffer.from('gap-write');
const wideGapAt = hub.datagrams.length;
B.api.udx_napi_stream_write(sacks.b.handle, new Uint8Array(32), 41, gapWrite);
await sleep(80);
const wideGapFrames = framesOf(hub.datagrams.slice(wideGapAt));
const gapData = wideGapFrames.filter((x) => x.d.from === B.address
    && (x.f.type & (TYPE_DATA | TYPE_END)) !== 0);
check('a DATA write during 40 disjoint gaps emits DATA with <=31 piggybacked SACK pairs',
    gapData.length >= 1 && gapData.every((x) => x.f.sacks.length <= 31 && x.d.bytes[3] <= 255)
    && gapData.some((x) => x.f.sacks.length === 31)
    && sacks.a.chunks.some((c) => c.equals(gapWrite)),
    `data=${gapData.length} sacks=${Math.max(0, ...gapData.map((x) => x.f.sacks.length))} received=${sacks.a.chunks.length}`);

/* Native relay close parity: a relayed stream emits no DESTROY, and closing the
   destination destroys every stream in relaying_streams without a DESTROY storm. */
const relayer = makeStream(A, 909, 1010, B);
const destination = makeStream(A, 1010, 909, B);
A.api.udx_napi_stream_relay_to(relayer.handle, destination.handle);
const relayerDestroyAt = hub.datagrams.length;
A.api.udx_napi_stream_destroy(relayer.handle);
await sleep(30);
const relayerFrames = framesOf(hub.datagrams.slice(relayerDestroyAt));
check('destroying a relaying stream emits no DESTROY frame and closes locally',
    relayer.events.includes('onclose 0')
    && !relayerFrames.some((x) => (x.f.type & TYPE_CLOSE) !== 0),
    `events=${relayer.events.join(',')} frames=${relayerFrames.length}`);

const relayer2 = makeStream(A, 1111, 1212, B);
const destination2 = makeStream(A, 1212, 1111, B);
A.api.udx_napi_stream_relay_to(relayer2.handle, destination2.handle);
const closeAt = hub.datagrams.length;
A.api.udx_napi_stream_destroy(destination2.handle);
await sleep(30);
const closeFrames = framesOf(hub.datagrams.slice(closeAt));
check('closing a relay destination closes its relaying stream with no extra DESTROY',
    relayer2.events.includes('onclose 0') && destination2.events.includes('onclose 0')
    && closeFrames.filter((x) => (x.f.type & TYPE_CLOSE) !== 0).length === 1,
    `relayer=${relayer2.events.join(',')} closeFrames=${closeFrames.length}`);

A.api.udx_napi_socket_close(A.socket);
B.api.udx_napi_socket_close(B.socket);
await sleep(30);
check('socket close unbinds both IPv6 endpoints',
    endpointsBeforeClose === 2 && hub.endpoints.size === 0 &&
    A.socketEvents.includes('onclose') && B.socketEvents.includes('onclose') &&
    A.udp.closes === 2 && B.udp.closes === 1,
    `before=${endpointsBeforeClose} after=${hub.endpoints.size} closes=${A.udp.closes},${B.udp.closes}`);

if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
