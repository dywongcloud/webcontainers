/**
 * GatewayClient: the Uplink that speaks owc-gw.v1 to a gateway over one WebSocket (protocol.ts describes the frames).
 *
 * The socket opens when the first stream or query needs it and stays open while anything uses it; a lost connection fails every
 * stream on it with ECONNRESET, and the next use opens a new one. While the gateway is unreachable, uses fail at once with
 * ENETUNREACH (what the container reported before it had a gateway) and the client retries after a pause that doubles up to 30 s,
 * so a container with a dead gateway does not spend a handshake on every connect.
 *
 * Flow control is per stream: a stream may have the gateway's window of bytes in flight (writes wait in a queue for credit) and
 * grants credit back as its owner takes what arrived (`consumed`), so a guest that reads slowly slows only its own connection.
 * A UDP association uses the same window in both directions, but spends it on whole datagrams: one DATA frame out, one UDP_FROM
 * frame in, so a datagram is never split across frames.
 *
 * Exposures are separate capabilities. An even control stream carries EXPOSE, EXPOSED, UNEXPOSE and the final CLOSE; odd streams
 * carry INBOUND and then an ordinary duplex relay. Every value shown to the guest (id, host, port, url, label) comes from the
 * gateway: the client sends only a kind and its own target port, and never builds a URL from a Host header or a client label.
 */
import * as P from './protocol';
import type {
    Uplink, UplinkConfig, UplinkError, UplinkStream, UplinkStreamHandlers,
    UplinkInbound, UplinkInboundHandlers, UplinkExposure, UplinkExposureHandlers,
    UplinkFetch, UplinkFetchHandlers,
    UplinkDatagram, UplinkDatagramHandlers,
    UplinkRelay, UplinkRelayHandlers,
} from './types';

interface SocketLike {
    binaryType: string;
    readyState: number;
    send(data: ArrayBufferLike | ArrayBufferView): void;
    close(code?: number, reason?: string): void;
    onopen: ((event: unknown) => void) | null;
    onmessage: ((event: { data: unknown }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    onclose: ((event: { code?: number }) => void) | null;
}
type SocketFactory = (url: string, protocols: string[]) => SocketLike;

const OPEN = 1;
const OPEN_TIMEOUT_MS = 10_000;
/** The gateway answers a name lookup in 5 s at the most; a lookup that has waited this long has no gateway to wait for. */
const RESOLVE_TIMEOUT_MS = 12_000;
/** An EXPOSE or UNEXPOSE that has waited this long has no answer to wait for, even on a socket that stays open. */
const CONTROL_TIMEOUT_MS = 12_000;
/** Odd inbound ids below the high-water mark that may still arrive out of order: the guard never remembers more. */
const INBOUND_OUT_OF_ORDER_MAX = 256;
const BACKOFF_START_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

function errorFor(reason: number, detail: string, fallback: string): UplinkError {
    const code = P.ERRNO_CODE[reason] ?? 'ECONNRESET';
    return { code, message: detail !== '' ? detail : fallback };
}

/** A handler exception is reported as an errno-shaped failure instead of escaping through the socket's message event. */
function invoke(run: () => void): boolean {
    try { run(); return true; } catch { return false; }
}

function handlerFailure(message: string): UplinkError {
    return { code: 'ECONNRESET', message };
}

function validConfig(value: UplinkConfig | null): value is UplinkConfig {
    if (value === null || typeof value !== 'object') return false;
    const config = value as Partial<UplinkConfig>;
    if (typeof config.url !== 'string' || typeof config.token !== 'string') return false;
    return config.retryMs === undefined || (typeof config.retryMs === 'number' && Number.isFinite(config.retryMs) && config.retryMs > 0);
}

function copyConfig(config: UplinkConfig): UplinkConfig {
    return { url: config.url, token: config.token, retryMs: config.retryMs };
}

function configKey(config: UplinkConfig): string {
    return JSON.stringify([config.url, config.token, config.retryMs ?? null]);
}

/** A refresh poll must not drop a session when it rediscovers exactly the same values. */
function sameConfig(left: UplinkConfig, right: UplinkConfig): boolean {
    const a = new TextEncoder().encode(configKey(left));
    const b = new TextEncoder().encode(configKey(right));
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
    return true;
}

/** Keeps only the fields the client is allowed to send; bind, port and label belong to the gateway alone. */
function sanitizeExposeRequest(value: P.ExposeRequest): { kind: 'tcp' | 'http'; targetPort: number } | null {
    if (value === null || typeof value !== 'object') return null;
    const kind = (value as P.ExposeRequest).kind;
    const targetPort = (value as P.ExposeRequest).targetPort;
    if (kind !== 'tcp' && kind !== 'http') return null;
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) return null;
    return { kind, targetPort };
}

function validExposureHandlers(value: unknown): value is UplinkExposureHandlers {
    if (value === null || typeof value !== 'object') return false;
    const handlers = value as Partial<UplinkExposureHandlers>;
    return typeof handlers.onInbound === 'function' && typeof handlers.onExposed === 'function' && typeof handlers.onClose === 'function';
}

function validFetchHandlers(value: unknown): value is UplinkFetchHandlers {
    if (value === null || typeof value !== 'object') return false;
    const handlers = value as Partial<UplinkFetchHandlers>;
    return typeof handlers.onHead === 'function' && typeof handlers.onData === 'function'
        && typeof handlers.onEnd === 'function' && typeof handlers.onClose === 'function';
}

function validDatagramHandlers(value: unknown): value is UplinkDatagramHandlers {
    if (value === null || typeof value !== 'object') return false;
    const handlers = value as Partial<UplinkDatagramHandlers>;
    return typeof handlers.onOpened === 'function' && typeof handlers.onData === 'function'
        && typeof handlers.onClose === 'function';
}

function validRelayHandlers(value: unknown): value is UplinkRelayHandlers {
    if (value === null || typeof value !== 'object') return false;
    const handlers = value as Partial<UplinkRelayHandlers>;
    return typeof handlers.onOpened === 'function' && typeof handlers.onData === 'function'
        && typeof handlers.onClose === 'function';
}

function validInboundHandlers(value: unknown): value is UplinkInboundHandlers {
    if (value === null || typeof value !== 'object') return false;
    const handlers = value as Partial<UplinkInboundHandlers>;
    return typeof handlers.onData === 'function' && typeof handlers.onEnd === 'function' && typeof handlers.onClose === 'function';
}

function validWelcome(value: unknown): value is P.Welcome {
    if (value === null || typeof value !== 'object') return false;
    const welcome = value as Partial<P.Welcome>;
    if (welcome.version !== 1 || typeof welcome.session !== 'string') return false;
    if (!Number.isInteger(welcome.window) || (welcome.window as number) <= 0) return false;
    if (!Number.isInteger(welcome.maxFrame) || (welcome.maxFrame as number) <= 0) return false;
    if (!Number.isInteger(welcome.maxStreams) || (welcome.maxStreams as number) <= 0) return false;
    if (!Array.isArray(welcome.features) || !welcome.features.every((entry) => typeof entry === 'string')) return false;
    if (welcome.policy === null || typeof welcome.policy !== 'object' || !Array.isArray(welcome.policy.allowClasses) || !Array.isArray(welcome.policy.aliases)) return false;
    if (welcome.publicBase === undefined) (welcome as P.Welcome).publicBase = null;
    else if (welcome.publicBase !== null) {
        const base = welcome.publicBase;
        if (typeof base.scheme !== 'string' || typeof base.domain !== 'string') return false;
        if (base.port !== null && !Number.isInteger(base.port)) return false;
    }
    return true;
}

/** EXPOSED is untrusted input: its shape is checked, but no field is derived from what the client asked for. */
function validExposed(value: unknown, request: { kind: 'tcp' | 'http'; targetPort: number }): value is P.Exposed {
    if (value === null || typeof value !== 'object') return false;
    const info = value as Partial<P.Exposed>;
    if (!Number.isInteger(info.id) || (info.id as number) <= 0 || (info.id as number) > 0xffffffff) return false;
    if (info.kind !== 'tcp' && info.kind !== 'http') return false;
    if (info.kind !== request.kind || info.targetPort !== request.targetPort) return false;
    if (!Number.isInteger(info.targetPort) || typeof info.host !== 'string') return false;
    if (info.port !== null && (!Number.isInteger(info.port) || (info.port as number) < 0 || (info.port as number) > 65535)) return false;
    if (info.url !== null && typeof info.url !== 'string') return false;
    return true;
}

/** UDP_OPENED is untrusted input: its shape is checked, and its endpoint stays exactly what the gateway minted. */
function validUdpOpened(value: unknown): value is P.UdpOpened {
    if (value === null || typeof value !== 'object') return false;
    const info = value as Partial<P.UdpOpened>;
    return typeof info.address === 'string' && info.address.length > 0 && info.address.length <= 253
        && Number.isInteger(info.port) && (info.port as number) >= 1 && (info.port as number) <= 65535
        && (info.family === 4 || info.family === 6)
        && (info.reflexive === undefined || (info.reflexive !== null && typeof info.reflexive === 'object'
            && typeof info.reflexive.address === 'string' && Number.isInteger(info.reflexive.port)
            && (info.reflexive.family === 4 || info.reflexive.family === 6)));
}

function validInboundOpen(value: unknown): value is P.InboundOpen {
    if (value === null || typeof value !== 'object') return false;
    const open = value as Partial<P.InboundOpen>;
    if (!Number.isInteger(open.exposure) || (open.exposure as number) <= 0 || (open.exposure as number) > 0xffffffff) return false;
    if ((open.kind !== 'tcp' && open.kind !== 'http') || !Number.isInteger(open.targetPort)) return false;
    if (typeof open.host !== 'string') return false;
    if (open.method !== undefined && typeof open.method !== 'string') return false;
    if (open.path !== undefined && typeof open.path !== 'string') return false;
    const peer = open.peer as unknown as { address?: unknown; port?: unknown } | null | undefined;
    if (peer === null || typeof peer !== 'object' || typeof peer.address !== 'string' || !Number.isInteger(peer.port)) return false;
    return true;
}

interface PendingEvent {
    kind: 'data' | 'end' | 'close';
    bytes?: Uint8Array;
    error?: UplinkError;
}

type StreamHandlers = UplinkStreamHandlers | UplinkInboundHandlers;

class Stream implements UplinkStream {
    state: 'waiting' | 'connecting' | 'open' | 'closed' = 'waiting';
    sendCredit = 0;
    private readonly queue: Uint8Array[] = [];
    queued = 0;
    private endWanted = false;
    /** Bytes were held back for credit when write() returned: `onDrain` is owed when they have all gone out. */
    private blocked = false;
    private owed = 0;
    private creditScheduled = false;
    /** Frames that crossed the INBOUND before ACCEPT are replayed, in order, when the owner installs its handlers. */
    private readonly pending: PendingEvent[] = [];
    private pendingBytes = 0;
    closeRecorded = false;
    handlers: StreamHandlers | null;

    constructor(readonly id: number, readonly host: string, readonly port: number, readonly family: 0 | 4 | 6,
        handlers: StreamHandlers | null, private readonly client: GatewayClient,
        readonly inbound = false, readonly exposureId: number | null = null) {
        this.handlers = handlers;
    }

    write(bytes: Uint8Array): void {
        if (this.state === 'closed' || this.endWanted || bytes.length === 0) return;
        this.queue.push(bytes);
        this.queued += bytes.length;
        this.pump();
        if (this.queued > 0) this.blocked = true;
    }

    end(): void {
        if (this.state === 'closed' || this.endWanted) return;
        this.endWanted = true;
        this.pump();
    }

    destroy(reset = false): void {
        this.client.abandon(this, reset);
    }

    consumed(bytes: number): void {
        if (this.state === 'closed' || bytes <= 0) return;
        this.owed += bytes;
        if (this.creditScheduled) return;
        this.creditScheduled = true;
        queueMicrotask(() => {
            this.creditScheduled = false;
            const owed = this.owed;
            this.owed = 0;
            if (owed > 0 && this.state !== 'closed') this.client.sendFrame(P.Type.Credit, this.id, P.encodeCredit(owed));
        });
    }

    /** Sends what the credit allows; after the queue empties, the half close if one was asked for. */
    pump(): void {
        if (this.state !== 'open') return;
        const maxFrame = this.client.maxFrame;
        while (this.queue.length > 0 && this.sendCredit > 0) {
            const head = this.queue[0];
            const take = Math.min(head.length, maxFrame, this.sendCredit);
            this.client.sendFrame(P.Type.Data, this.id, take === head.length ? head : head.subarray(0, take));
            this.sendCredit -= take;
            this.queued -= take;
            if (take === head.length) this.queue.shift();
            else this.queue[0] = head.subarray(take);
        }
        if (this.queue.length === 0 && this.endWanted) {
            this.endWanted = false;
            this.client.sendFrame(P.Type.End, this.id);
        }
        if (this.blocked && this.queued === 0) {
            this.blocked = false;
            invoke(() => this.handlers?.onDrain?.());
        }
    }

    /** Bounded pre-ACCEPT buffering: a peer that overruns the window has broken the protocol. */
    bufferData(bytes: Uint8Array, window: number): boolean {
        if (this.pendingBytes + bytes.length > window) return false;
        this.pending.push({ kind: 'data', bytes: new Uint8Array(bytes) });
        this.pendingBytes += bytes.length;
        return true;
    }

    recordEnd(): void {
        if (!this.closeRecorded) this.pending.push({ kind: 'end' });
    }

    recordClose(error?: UplinkError): void {
        this.pending.push({ kind: 'close', error });
    }

    clearPendingData(): void {
        this.pending.length = 0;
        this.pendingBytes = 0;
    }

    takePending(): PendingEvent[] {
        const events = this.pending.slice();
        this.pending.length = 0;
        this.pendingBytes = 0;
        return events;
    }
}

/** A connect that cannot even be allocated still reports exactly one close, as any other stream does. */
class RefusedStream implements UplinkStream {
    readonly queued = 0;
    constructor(handlers: UplinkStreamHandlers, error: UplinkError) {
        queueMicrotask(() => { invoke(() => handlers.onClose(error)); });
    }
    write(): void {}
    end(): void {}
    destroy(): void {}
    consumed(): void {}
}

/** One FETCH exchange: a Stream for the request-body pump plus the response's credit and terminal events. */
interface FetchState {
    readonly id: number;
    readonly stream: Stream;
    readonly request: P.FetchRequest;
    readonly handlers: UplinkFetchHandlers;
    head: P.FetchHead | null;
    /** Response DATA the owner has not yet taken: the gateway may never have more than the window in flight. */
    unconsumed: number;
    settled: boolean;
}

/** The owner's capability for one FETCH exchange; the byte pump is the same Stream a TCP relay uses. */
class FetchHandle implements UplinkFetch {
    constructor(private readonly client: GatewayClient, private readonly state: FetchState) {}
    get queued(): number { return this.state.stream.queued; }
    write(bytes: Uint8Array): void { this.state.stream.write(bytes); }
    end(): void { this.state.stream.end(); }
    destroy(reset = false): void { this.client.abandonFetch(this.state, reset); }
    consumed(bytes: number): void {
        const granted = Math.min(bytes, this.state.unconsumed);
        this.state.unconsumed -= granted;
        if (granted > 0) this.state.stream.consumed(granted);
    }
}

/** A FETCH that cannot even be allocated still reports exactly one close, as any other stream does. */
class RefusedFetch implements UplinkFetch {
    readonly queued = 0;
    constructor(handlers: UplinkFetchHandlers, error: UplinkError) {
        queueMicrotask(() => { invoke(() => handlers.onClose(error)); });
    }
    write(): void {}
    end(): void {}
    destroy(): void {}
    consumed(): void {}
}

/** One UDP association: a Stream for the session lifecycle plus an atomic one-datagram-per-DATA pump. */
interface DatagramState {
    readonly id: number;
    readonly stream: Stream;
    readonly host: string;
    readonly port: number;
    readonly family: 4 | 6;
    readonly handlers: UplinkDatagramHandlers;
    /** Each entry is ONE datagram: it is never split across DATA frames. */
    readonly queue: Uint8Array[];
    queued: number;
    opened: boolean;
    /** UDP_FROM bytes the owner has not yet taken: the gateway may never have more than the window in flight. */
    unconsumed: number;
    settled: boolean;
    /** Datagrams were held back for credit when send() returned: `onDrain` is owed when they have all gone out. */
    blocked: boolean;
    /** Informational candidate frames on the parent association are bounded per stream. */
    candidateUpdates: number;
}

/** The owner's capability for one UDP association; the datagram pump keeps its own queue and credit. */
class DatagramHandle implements UplinkDatagram {
    constructor(private readonly client: GatewayClient, private readonly state: DatagramState) {}
    get queued(): number { return this.state.queued; }
    send(bytes: Uint8Array): void {
        const state = this.state;
        if (state.settled || bytes.length === 0 || bytes.length > this.client.maxFrame) return;
        state.queue.push(bytes);
        state.queued += bytes.length;
        this.client.pumpDatagrams(state);
        if (state.queued > 0) state.blocked = true;
    }
    destroy(): void { this.client.abandonDatagram(this.state); }
    consumed(bytes: number): void {
        if (!Number.isFinite(bytes) || bytes <= 0) return;
        const granted = Math.min(bytes, this.state.unconsumed);
        this.state.unconsumed -= granted;
        if (granted > 0) this.state.stream.consumed(granted);
    }
}

/** A datagram association that cannot even be allocated still reports exactly one close, as any other stream does. */
class RefusedDatagram implements UplinkDatagram {
    readonly queued = 0;
    constructor(handlers: UplinkDatagramHandlers, error: UplinkError) {
        queueMicrotask(() => { invoke(() => handlers.onClose(error)); });
    }
    send(): void {}
    destroy(): void {}
    consumed(): void {}
}

/** One bounded relay allocation on its own even stream, with whole-datagram RELAY_SEND pumping. */
interface RelayState {
    readonly id: number;
    readonly stream: Stream;
    readonly parentStream: number;
    readonly handlers: UplinkRelayHandlers;
    /** Each entry is ONE datagram for one gateway-reported channel; never split across frames. */
    readonly queue: Array<{ channel: number; bytes: Uint8Array }>;
    queued: number;
    opened: boolean;
    channel: number | null;
    /** Only channels the gateway reported (RELAY_OPENED / RELAY_FROM); no client-installed permission. */
    readonly channels: Set<number>;
    /** RELAY_FROM bytes the owner has not yet taken: the gateway may never have more than the window in flight. */
    unconsumed: number;
    settled: boolean;
    blocked: boolean;
    candidateUpdates: number;
}

/** The owner's capability for one relay allocation; every value it may use came from the gateway. */
class RelayHandle implements UplinkRelay {
    constructor(private readonly client: GatewayClient, private readonly state: RelayState) {}
    get queued(): number { return this.state.queued; }
    send(channel: number, bytes: Uint8Array): void {
        const state = this.state;
        if (state.settled || !Number.isInteger(channel) || !state.channels.has(channel)
            || bytes.length === 0 || bytes.length > this.client.maxFrame - 2) return;
        state.queue.push({ channel, bytes });
        state.queued += bytes.length;
        this.client.pumpRelays(state);
        if (state.queued > 0) state.blocked = true;
    }
    refresh(lifetimeMs: number): void {
        if (this.state.settled) return;
        const payload = P.encodeRelayRefresh(lifetimeMs);
        if (payload !== null) this.client.sendFrame(P.Type.RelayRefresh, this.state.id, payload);
    }
    destroy(): void { this.client.abandonRelay(this.state); }
    consumed(bytes: number): void {
        if (!Number.isFinite(bytes) || bytes <= 0) return;
        const granted = Math.min(bytes, this.state.unconsumed);
        this.state.unconsumed -= granted;
        if (granted > 0) this.state.stream.consumed(granted);
    }
}

/** A relay allocation that cannot even be allocated still reports exactly one close. */
class RefusedRelay implements UplinkRelay {
    readonly queued = 0;
    constructor(handlers: UplinkRelayHandlers, error: UplinkError) {
        queueMicrotask(() => { invoke(() => handlers.onClose(error)); });
    }
    send(): void {}
    refresh(): void {}
    destroy(): void {}
    consumed(): void {}
}

interface Desire {
    readonly id: number;
    readonly request: { kind: 'tcp' | 'http'; targetPort: number };
    readonly handlers: UplinkExposureHandlers;
    handle: Exposure | null;
    active: ControlState | null;
    closeNotified: boolean;
    resolveOpen: ((exposure: UplinkExposure) => void) | null;
    rejectOpen: ((error: UplinkError) => void) | null;
    resolveUnexpose: (() => void) | null;
    rejectUnexpose: ((error: UplinkError) => void) | null;
    unexposePromise: Promise<void> | null;
}

interface ControlState {
    readonly id: number;
    readonly desire: Desire;
    phase: 'exposing' | 'live' | 'unexposing';
    info: P.Exposed | null;
    exposureId: number | null;
    readonly inbounds: Set<number>;
    /** Armed only while an EXPOSE or UNEXPOSE is unanswered; cleared on every terminal path. */
    timer: ReturnType<typeof setTimeout> | null;
}

/** The handle is created only once EXPOSED exists, so info is always the gateway's current answer. */
class Exposure implements UplinkExposure {
    private current: P.Exposed;
    constructor(info: P.Exposed, private readonly doUnexpose: () => Promise<void>) {
        this.current = info;
    }
    get info(): P.Exposed { return this.current; }
    update(info: P.Exposed): void { this.current = info; }
    unexpose(): Promise<void> { return this.doUnexpose(); }
}

/** Accept and reject are once-only; the caller gets the same stream back on a second accept. */
class InboundCapability implements UplinkInbound {
    private settled = false;
    constructor(readonly open: P.InboundOpen, private readonly stream: UplinkStream,
        private readonly onAccept: (handlers: UplinkInboundHandlers) => void, private readonly onReject: () => void) {}
    get decided(): boolean { return this.settled; }
    accept(handlers: UplinkInboundHandlers): UplinkStream {
        if (!this.settled) {
            this.settled = true;
            this.onAccept(handlers);
        }
        return this.stream;
    }
    reject(): void {
        if (this.settled) return;
        this.settled = true;
        this.onReject();
    }
}

export class GatewayClient implements Uplink {
    private socket: SocketLike | null = null;
    private opening: Promise<void> | null = null;
    private openingReject: ((error: UplinkError) => void) | null = null;
    /** The timer of the opening that is currently pending; a detached opening owns no timer. */
    private openingTimer: ReturnType<typeof setTimeout> | null = null;
    /** Incremented on every detach, so an older opening cannot settle or publish into the live session. */
    private openingGeneration = 0;
    /** Only the newest reconfigure's reconnect may drop the session when its handshake fails. */
    private reconnectSeq = 0;
    private welcome: P.Welcome | null = null;
    private readonly streams = new Map<number, Stream>();
    private readonly fetchStreams = new Map<number, FetchState>();
    private readonly datagramStreams = new Map<number, DatagramState>();
    private readonly relayStreams = new Map<number, RelayState>();
    private readonly queries = new Map<number, { resolve(value: unknown): void; reject(error: UplinkError): void }>();
    /** One even control stream per exposure request in this session, keyed by that stream's id. */
    private readonly controls = new Map<number, ControlState>();
    /** The live control stream for each gateway-minted exposure id. */
    private readonly exposures = new Map<number, ControlState>();
    /** Exposure capabilities that survive a planned reconfigure; keyed by a per-instance sequence. */
    private readonly desired = new Map<number, Desire>();
    /** The gateway mints odd inbound ids in increasing order within a session, so this high-water mark refuses every
     *  replay without remembering every id. Only ids skipped by a jump that arrive out of order are kept, and bounded. */
    private inboundHigh = 0;
    private readonly inboundOutOfOrder = new Set<number>();
    private nextId = 2;
    private desireSeq = 1;
    private retryAt = 0;
    private backoff: number;
    private closed = false;
    private readonly makeSocket: SocketFactory;
    private config: UplinkConfig;

    constructor(config: UplinkConfig, factory?: SocketFactory) {
        /* A malformed configuration is inert rather than a constructor throw: ready() then reports the client as closed. */
        this.config = validConfig(config) ? copyConfig(config) : { url: '', token: '' };
        if (!validConfig(config)) this.closed = true;
        this.backoff = this.config.retryMs ?? BACKOFF_START_MS;
        this.makeSocket = factory ?? ((url, protocols) => new (globalThis as unknown as { WebSocket: new (url: string, protocols: string[]) => SocketLike }).WebSocket(url, protocols));
    }

    get maxFrame(): number {
        return this.welcome?.maxFrame ?? 16 * 1024;
    }

    available(): boolean {
        return !this.closed && Date.now() >= this.retryAt;
    }

    /** What the current WELCOME advertised; empty until a session opens and after it is lost. */
    features(): readonly string[] {
        return this.welcome?.features ?? [];
    }

    /** What the gateway announced when the session opened (null before the first connection). */
    session(): P.Welcome | null {
        return this.welcome;
    }

    connect(host: string, port: number, family: 0 | 4 | 6, handlers: UplinkStreamHandlers): UplinkStream {
        const id = this.allocate();
        if (id === null) return new RefusedStream(handlers, { code: 'ENOBUFS', message: 'too many streams through the gateway' });
        const stream = new Stream(id, host, port, family, handlers, this);
        this.streams.set(stream.id, stream);
        void this.start(stream);
        return stream;
    }

    resolve(name: string, rrtype: number): Promise<unknown> {
        const promise = new Promise<unknown>((resolve, reject) => {
            if (name.length === 0 || name.length > 253) {
                reject({ code: 'ENOTFOUND', message: `not a name a lookup can ask about (${name.length} characters)` } satisfies UplinkError);
                return;
            }
            const id = this.allocate();
            if (id === null) {
                reject({ code: 'ENOBUFS', message: 'too many streams through the gateway' } satisfies UplinkError);
                return;
            }
            const timer = setTimeout(() => {
                if (this.queries.delete(id)) reject({ code: 'ETIMEOUT', message: 'the gateway did not answer the lookup' } satisfies UplinkError);
            }, RESOLVE_TIMEOUT_MS);
            this.queries.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
            this.ready().then(() => {
                if (!this.queries.has(id)) return;
                this.sendFrame(P.Type.Resolve, id, P.encodeResolve(rrtype, name));
            }, (error: UplinkError) => {
                this.queries.get(id)?.reject(error);
                this.queries.delete(id);
            });
        });
        promise.catch(() => {});
        return promise;
    }

    /**
     * One streaming HTTP exchange on a FETCH wire stream. The request is validated against the
     * SAME decoder the gateway uses, so an invalid shape never reaches the wire; the outcome
     * arrives on handlers (FETCH_HEAD, DATA, END, then one close).
     */
    fetch(request: P.FetchRequest, handlers: UplinkFetchHandlers): UplinkFetch {
        if (!validFetchHandlers(handlers as unknown)) return new RefusedFetch({ onHead: () => {}, onData: () => {}, onEnd: () => {}, onClose: () => {} }, { code: 'EINVAL', message: 'a streaming fetch needs handlers' });
        const refused = (error: UplinkError): UplinkFetch => new RefusedFetch(handlers, error);
        if (this.closed) return refused({ code: 'ECONNRESET', message: 'the gateway client was closed' });
        let text: string;
        try { text = JSON.stringify(request); } catch { return refused({ code: 'EINVAL', message: 'the streaming fetch request could not be serialized' }); }
        let encoded: Uint8Array;
        try { encoded = new TextEncoder().encode(text); } catch { return refused({ code: 'EINVAL', message: 'the streaming fetch request could not be encoded' }); }
        const clean = P.decodeFetchRequest(encoded);
        if (clean === null) return refused({ code: 'EINVAL', message: 'the streaming fetch request has an invalid shape' });
        const id = this.allocate();
        if (id === null) return refused({ code: 'ENOBUFS', message: 'too many streams through the gateway' });
        const stream = new Stream(id, '', 0, 0, null, this);
        const state: FetchState = { id, stream, request: clean, handlers, head: null, unconsumed: 0, settled: false };
        this.streams.set(id, stream);
        this.fetchStreams.set(id, state);
        void this.startFetch(state, text);
        return new FetchHandle(this, state);
    }

    /** The owner gave up on a FETCH exchange: one CLOSE, no close callback. */
    abandonFetch(state: FetchState, reset = false): void {
        if (state.settled) return;
        state.settled = true;
        this.fetchStreams.delete(state.id);
        this.abandon(state.stream, reset);
    }

    private async startFetch(state: FetchState, text: string): Promise<void> {
        try {
            await this.ready();
        } catch (error) {
            this.settleFetch(state, error as UplinkError);
            return;
        }
        if (state.settled) return;
        const welcome = this.welcome;
        if (welcome === null || !welcome.features.includes('fetch')) {
            this.settleFetch(state, { code: 'ENOTSUP', message: 'the gateway does not advertise a streaming fetch feature' });
            return;
        }
        state.stream.state = 'open';
        state.stream.sendCredit = welcome.window;
        this.sendFrame(P.Type.Fetch, state.id, text);
        /* Bytes written before the session was ready wait in the same queue as a TCP relay's. */
        state.stream.pump();
    }

    /** Exactly one terminal close callback for a FETCH exchange, after its stream is retired. */
    private settleFetch(state: FetchState, error?: UplinkError): void {
        if (state.settled) return;
        state.settled = true;
        this.fetchStreams.delete(state.id);
        this.finish(state.stream, error);
        invoke(() => state.handlers.onClose(error));
    }

    private failFetch(state: FetchState, error: UplinkError, reset: boolean): void {
        if (state.settled) return;
        this.sendFrame(P.Type.Close, state.id, P.encodeReason(reset ? P.Reason.Reset : P.Reason.Protocol, error.message));
        this.settleFetch(state, error);
    }

    private receiveFetch(state: FetchState, frame: P.Frame): void {
        if (state.settled) return;
        switch (frame.type) {
            case P.Type.FetchHead: {
                const head = P.decodeFetchHead(frame.payload);
                if (head === null || state.head !== null) {
                    this.failFetch(state, { code: 'EPROTO', message: 'the gateway sent an invalid fetch head' }, true);
                    return;
                }
                state.head = head;
                if (!invoke(() => state.handlers.onHead(head))) {
                    this.failFetch(state, handlerFailure('a fetch handler failed'), true);
                }
                return;
            }
            case P.Type.Data: {
                if (state.head === null || frame.payload.length > this.maxFrame
                    || state.unconsumed + frame.payload.length > (this.welcome?.window ?? 65536)) {
                    this.failFetch(state, { code: 'EPROTO', message: 'more response data in flight than the window granted' }, true);
                    return;
                }
                state.unconsumed += frame.payload.length;
                if (!invoke(() => state.handlers.onData(frame.payload))) {
                    this.failFetch(state, handlerFailure('a fetch handler failed'), true);
                }
                return;
            }
            case P.Type.Credit: {
                const granted = P.decodeCredit(frame.payload);
                if (granted === null) { this.failFetch(state, { code: 'EPROTO', message: 'malformed CREDIT frame' }, true); return; }
                if (state.stream.sendCredit + granted > (this.welcome?.window ?? 65536)) {
                    this.failFetch(state, { code: 'EPROTO', message: 'credit above the window' }, true);
                    return;
                }
                state.stream.sendCredit += granted;
                state.stream.pump();
                return;
            }
            case P.Type.End: {
                if (state.head === null) {
                    this.failFetch(state, { code: 'EPROTO', message: 'end before the fetch head' }, true);
                    return;
                }
                if (!invoke(() => state.handlers.onEnd())) {
                    this.failFetch(state, handlerFailure('a fetch handler failed'), true);
                    return;
                }
                this.sendFrame(P.Type.Close, state.id, P.encodeReason(P.Reason.Ok, ''));
                this.settleFetch(state);
                return;
            }
            case P.Type.Close: {
                const { reason, detail } = P.decodeReason(frame.payload);
                const clean = reason === P.Reason.Ok || reason === P.Reason.Voluntary;
                this.settleFetch(state, clean ? undefined : errorFor(reason, detail, 'the fetch was closed by the gateway'));
                return;
            }
            case P.Type.Fail: {
                const { reason, detail } = P.decodeReason(frame.payload);
                this.settleFetch(state, errorFor(reason, detail, 'the fetch could not be completed'));
                return;
            }
            default:
                return;
        }
    }

    /**
     * One policy-judged UDP association on an even UDP_OPEN stream. The host, port and family are validated
     * against the SAME decoder the gateway uses, so an invalid shape never reaches the wire; the outcome
     * arrives on handlers (UDP_OPENED, UDP_FROM, then one close).
     */
    udp(host: string, port: number, family: 4 | 6, handlers: UplinkDatagramHandlers): UplinkDatagram {
        if (!validDatagramHandlers(handlers as unknown)) return new RefusedDatagram({ onOpened: () => {}, onData: () => {}, onClose: () => {} }, { code: 'EINVAL', message: 'a datagram association needs handlers' });
        const refused = (error: UplinkError): UplinkDatagram => new RefusedDatagram(handlers, error);
        if (this.closed) return refused({ code: 'ECONNRESET', message: 'the gateway client was closed' });
        let clean: P.UdpOpen | null;
        try {
            clean = typeof host === 'string' && Number.isInteger(port) && (family === 4 || family === 6)
                ? P.decodeUdpOpen(P.encodeUdpOpen(host, port, family)) : null;
        } catch { clean = null; }
        if (clean === null) return refused({ code: 'EINVAL', message: 'the datagram association has an invalid shape' });
        const id = this.allocate();
        if (id === null) return refused({ code: 'ENOBUFS', message: 'too many streams through the gateway' });
        const stream = new Stream(id, '', 0, 0, null, this);
        const state: DatagramState = {
            id, stream, host: clean.host, port: clean.port, family: clean.family, handlers,
            queue: [], queued: 0, opened: false, unconsumed: 0, settled: false, blocked: false, candidateUpdates: 0,
        };
        this.streams.set(id, stream);
        this.datagramStreams.set(id, state);
        void this.startDatagram(state);
        return new DatagramHandle(this, state);
    }

    /** The owner gave up on a datagram association: one CLOSE, no close callback. */
    abandonDatagram(state: DatagramState): void {
        if (state.settled) return;
        state.settled = true;
        this.datagramStreams.delete(state.id);
        state.queue.length = 0;
        state.queued = 0;
        this.abandon(state.stream);
    }

    private async startDatagram(state: DatagramState): Promise<void> {
        try {
            await this.ready();
        } catch (error) {
            this.settleDatagram(state, error as UplinkError);
            return;
        }
        if (state.settled) return;
        const welcome = this.welcome;
        if (welcome === null || !welcome.features.includes('udp')) {
            this.settleDatagram(state, { code: 'ENOTSUP', message: 'the gateway does not advertise a datagram feature' });
            return;
        }
        state.stream.state = 'open';
        state.stream.sendCredit = welcome.window;
        this.sendFrame(P.Type.UdpOpen, state.id, P.encodeUdpOpen(state.host, state.port, state.family));
    }

    /** Spends whole datagrams only: a frame is never part of a datagram, so credit cannot split one. */
    pumpDatagrams(state: DatagramState): void {
        if (state.settled || !state.opened || state.stream.state !== 'open') return;
        while (state.queue.length > 0) {
            const head = state.queue[0];
            if (head.length > state.stream.sendCredit || head.length > this.maxFrame) break;
            this.sendFrame(P.Type.Data, state.id, head);
            state.stream.sendCredit -= head.length;
            state.queued -= head.length;
            state.queue.shift();
        }
        if (state.blocked && state.queued === 0) {
            state.blocked = false;
            invoke(() => state.handlers.onDrain?.());
        }
    }

    /** Exactly one terminal close callback for a datagram association, after its stream is retired. */
    private settleDatagram(state: DatagramState, error?: UplinkError): void {
        if (state.settled) return;
        state.settled = true;
        this.datagramStreams.delete(state.id);
        state.queue.length = 0;
        state.queued = 0;
        this.finish(state.stream, error);
        invoke(() => state.handlers.onClose(error));
    }

    private failDatagram(state: DatagramState, error: UplinkError, reset: boolean): void {
        if (state.settled) return;
        this.sendFrame(P.Type.Close, state.id, P.encodeReason(reset ? P.Reason.Reset : P.Reason.Protocol, error.message));
        this.settleDatagram(state, error);
    }

    private receiveDatagram(state: DatagramState, frame: P.Frame): void {
        if (state.settled) return;
        const window = this.welcome?.window ?? 65536;
        switch (frame.type) {
            case P.Type.UdpOpened: {
                if (state.opened) {
                    this.failDatagram(state, { code: 'EPROTO', message: 'the gateway opened the datagram association twice' }, true);
                    return;
                }
                let info: P.UdpOpened;
                try { info = P.json<P.UdpOpened>(frame.payload); }
                catch { this.failDatagram(state, { code: 'EPROTO', message: 'the gateway sent an invalid UDP_OPENED payload' }, true); return; }
                if (!validUdpOpened(info)) {
                    this.failDatagram(state, { code: 'EPROTO', message: 'the gateway sent an invalid UDP_OPENED payload' }, true);
                    return;
                }
                state.opened = true;
                if (!invoke(() => state.handlers.onOpened(info))) {
                    this.failDatagram(state, handlerFailure('a datagram handler failed'), true);
                    return;
                }
                /* Datagrams written before UDP_OPENED waited for the association to exist. */
                this.pumpDatagrams(state);
                return;
            }
            case P.Type.UdpFrom: {
                const datagram = P.decodeUdpFrom(frame.payload);
                if (datagram === null || !state.opened || datagram.bytes.length > this.maxFrame
                    || state.unconsumed + datagram.bytes.length > window) {
                    this.failDatagram(state, { code: 'EPROTO', message: 'the gateway sent an invalid datagram or more in flight than the window granted' }, true);
                    return;
                }
                state.unconsumed += datagram.bytes.length;
                if (!invoke(() => state.handlers.onData(datagram.address, datagram.port, datagram.bytes))) {
                    this.failDatagram(state, handlerFailure('a datagram handler failed'), true);
                }
                return;
            }
            case P.Type.UdpCandidate: {
                if (++state.candidateUpdates > P.MAX_RELAY_CANDIDATE_UPDATES) {
                    this.failDatagram(state, { code: 'EPROTO', message: 'too many informational candidate updates' }, true);
                    return;
                }
                const candidate = P.decodeUdpCandidate(frame.payload);
                if (candidate === null) {
                    this.failDatagram(state, { code: 'EPROTO', message: 'the gateway sent an invalid candidate' }, true);
                    return;
                }
                /* Informational only: no routing call, no peer-address folding. */
                if (!invoke(() => state.handlers.onCandidate?.(candidate))) {
                    this.failDatagram(state, handlerFailure('a datagram handler failed'), true);
                }
                return;
            }
            case P.Type.Credit: {
                const granted = P.decodeCredit(frame.payload);
                if (granted === null) { this.failDatagram(state, { code: 'EPROTO', message: 'malformed CREDIT frame' }, true); return; }
                if (state.stream.sendCredit + granted > window) {
                    this.failDatagram(state, { code: 'EPROTO', message: 'credit above the window' }, true);
                    return;
                }
                state.stream.sendCredit += granted;
                this.pumpDatagrams(state);
                return;
            }
            case P.Type.Close: {
                const { reason, detail } = P.decodeReason(frame.payload);
                const clean = reason === P.Reason.Ok || reason === P.Reason.Voluntary;
                this.settleDatagram(state, clean ? undefined : errorFor(reason, detail, 'the datagram association was closed by the gateway'));
                return;
            }
            case P.Type.Fail: {
                const { reason, detail } = P.decodeReason(frame.payload);
                this.settleDatagram(state, errorFor(reason, detail, 'the gateway could not open the datagram association'));
                return;
            }
            default:
                return;
        }
    }

    /**
     * One bounded TURN-like relay allocation on a NEW even stream, child of an existing UDP_OPEN
     * association. parentStream and lifetimeMs are validated against the SAME decoder the gateway
     * uses before anything reaches the wire; the WELCOME 'relay' feature gates the open frame.
     */
    relay(parentStream: number, lifetimeMs: number, handlers: UplinkRelayHandlers): UplinkRelay {
        if (!validRelayHandlers(handlers as unknown)) {
            return new RefusedRelay({ onOpened: () => {}, onData: () => {}, onClose: () => {} },
                { code: 'EINVAL', message: 'a relay allocation needs handlers' });
        }
        const refused = (error: UplinkError): UplinkRelay => new RefusedRelay(handlers, error);
        if (this.closed) return refused({ code: 'ECONNRESET', message: 'the gateway client was closed' });
        const open = P.encodeRelayOpen(parentStream, lifetimeMs);
        if (open === null || P.decodeRelayOpen(open) === null) {
            return refused({ code: 'EINVAL', message: 'the relay allocation has an invalid shape' });
        }
        const id = this.allocate();
        if (id === null) return refused({ code: 'ENOBUFS', message: 'too many streams through the gateway' });
        const stream = new Stream(id, '', 0, 0, null, this);
        const state: RelayState = {
            id, stream, parentStream, handlers, queue: [], queued: 0, opened: false, channel: null,
            channels: new Set<number>(), unconsumed: 0, settled: false, blocked: false, candidateUpdates: 0,
        };
        this.streams.set(id, stream);
        this.relayStreams.set(id, state);
        void this.startRelay(state, open);
        return new RelayHandle(this, state);
    }

    /** The owner gave up on a relay allocation: one CLOSE, no close callback. */
    abandonRelay(state: RelayState): void {
        if (state.settled) return;
        state.settled = true;
        this.relayStreams.delete(state.id);
        state.queue.length = 0;
        state.queued = 0;
        this.abandon(state.stream);
    }

    private async startRelay(state: RelayState, open: Uint8Array): Promise<void> {
        try {
            await this.ready();
        } catch (error) {
            this.settleRelay(state, error as UplinkError);
            return;
        }
        if (state.settled) return;
        const welcome = this.welcome;
        if (welcome === null || !welcome.features.includes('relay')) {
            this.settleRelay(state, { code: 'ENOTSUP', message: 'the gateway does not advertise a relay feature' });
            return;
        }
        state.stream.state = 'open';
        state.stream.sendCredit = welcome.window;
        this.sendFrame(P.Type.RelayOpen, state.id, open);
    }

    /** Spends whole datagrams only, as CREDIT and the gateway's window allow. */
    pumpRelays(state: RelayState): void {
        if (state.settled || !state.opened || state.stream.state !== 'open') return;
        while (state.queue.length > 0) {
            const head = state.queue[0];
            if (head.bytes.length > state.stream.sendCredit || head.bytes.length > this.maxFrame - 2) break;
            const encoded = P.encodeRelaySend(head.channel, head.bytes, this.maxFrame);
            state.queue.shift();
            state.queued -= head.bytes.length;
            if (encoded === null) continue;
            this.sendFrame(P.Type.RelaySend, state.id, encoded);
            state.stream.sendCredit -= head.bytes.length;
        }
        if (state.blocked && state.queued === 0) {
            state.blocked = false;
            invoke(() => state.handlers.onDrain?.());
        }
    }

    /** Exactly one terminal close callback for a relay allocation, after its stream is retired. */
    private settleRelay(state: RelayState, error?: UplinkError): void {
        if (state.settled) return;
        state.settled = true;
        this.relayStreams.delete(state.id);
        state.queue.length = 0;
        state.queued = 0;
        this.finish(state.stream, error);
        invoke(() => state.handlers.onClose(error));
    }

    private failRelay(state: RelayState, error: UplinkError, reset: boolean): void {
        if (state.settled) return;
        this.sendFrame(P.Type.Close, state.id, P.encodeReason(reset ? P.Reason.Reset : P.Reason.Protocol, error.message));
        this.settleRelay(state, error);
    }

    private receiveRelay(state: RelayState, frame: P.Frame): void {
        if (state.settled) return;
        const window = this.welcome?.window ?? 65536;
        switch (frame.type) {
            case P.Type.RelayOpened: {
                if (state.opened) {
                    this.failRelay(state, { code: 'EPROTO', message: 'the gateway opened the relay allocation twice' }, true);
                    return;
                }
                const info = P.decodeRelayOpened(frame.payload);
                if (info === null) {
                    this.failRelay(state, { code: 'EPROTO', message: 'the gateway sent an invalid RELAY_OPENED payload' }, true);
                    return;
                }
                state.opened = true;
                state.channel = info.channel;
                state.channels.add(info.channel);
                for (const candidate of info.candidates) {
                    if (!invoke(() => state.handlers.onCandidate?.(candidate))) {
                        this.failRelay(state, handlerFailure('a relay handler failed'), true);
                        return;
                    }
                }
                if (!invoke(() => state.handlers.onOpened(info))) {
                    this.failRelay(state, handlerFailure('a relay handler failed'), true);
                    return;
                }
                this.pumpRelays(state);
                return;
            }
            case P.Type.UdpCandidate: {
                if (++state.candidateUpdates > P.MAX_RELAY_CANDIDATE_UPDATES) {
                    this.failRelay(state, { code: 'EPROTO', message: 'too many informational candidate updates' }, true);
                    return;
                }
                const candidate = P.decodeUdpCandidate(frame.payload);
                if (candidate === null) {
                    this.failRelay(state, { code: 'EPROTO', message: 'the gateway sent an invalid candidate' }, true);
                    return;
                }
                if (!invoke(() => state.handlers.onCandidate?.(candidate))) {
                    this.failRelay(state, handlerFailure('a relay handler failed'), true);
                }
                return;
            }
            case P.Type.RelayFrom: {
                const from = P.decodeRelayFrom(frame.payload, this.maxFrame);
                if (from === null || !state.opened || from.bytes.length > this.maxFrame
                    || state.unconsumed + from.bytes.length > window) {
                    this.failRelay(state, { code: 'EPROTO', message: 'the gateway sent an invalid relay datagram or more in flight than the window granted' }, true);
                    return;
                }
                /* The channel was minted and judged by the gateway; this is a bounded capability list,
                   never a client-installed permission or a policy decision. */
                if (!state.channels.has(from.channel)) {
                    /* The gateway evicts LIVE permissions at MAX_RELAY_PERMISSIONS and mints a
                       fresh monotone channel per judged source. The client's capability list is
                       cumulative for the allocation, bounded by MAX_RELAY_CHANNELS (not 8). */
                    if (state.channels.size >= P.MAX_RELAY_CHANNELS) {
                        this.failRelay(state, { code: 'EPROTO', message: 'too many gateway-reported channels' }, true);
                        return;
                    }
                    state.channels.add(from.channel);
                }
                state.unconsumed += from.bytes.length;
                if (!invoke(() => state.handlers.onData(from.channel, from.address, from.port, from.bytes))) {
                    this.failRelay(state, handlerFailure('a relay handler failed'), true);
                }
                return;
            }
            case P.Type.Credit: {
                const granted = P.decodeCredit(frame.payload);
                if (granted === null) { this.failRelay(state, { code: 'EPROTO', message: 'malformed CREDIT frame' }, true); return; }
                if (state.stream.sendCredit + granted > window) {
                    this.failRelay(state, { code: 'EPROTO', message: 'credit above the window' }, true);
                    return;
                }
                state.stream.sendCredit += granted;
                this.pumpRelays(state);
                return;
            }
            case P.Type.RelayRefreshed: {
                const info = P.decodeRelayRefreshed(frame.payload);
                if (info === null || !state.opened) {
                    this.failRelay(state, { code: 'EPROTO', message: 'the gateway sent an invalid RELAY_REFRESHED payload' }, true);
                    return;
                }
                if (!invoke(() => state.handlers.onRefreshed?.(info))) {
                    this.failRelay(state, handlerFailure('a relay handler failed'), true);
                }
                return;
            }
            case P.Type.Close: {
                const { reason, detail } = P.decodeReason(frame.payload);
                const clean = reason === P.Reason.Ok || reason === P.Reason.Voluntary;
                this.settleRelay(state, clean ? undefined : errorFor(reason, detail, 'the relay allocation was closed by the gateway'));
                return;
            }
            case P.Type.Fail: {
                const { reason, detail } = P.decodeReason(frame.payload);
                this.settleRelay(state, errorFor(reason, detail, 'the gateway could not open the relay allocation'));
                return;
            }
            default:
                return;
        }
    }

    close(): void {
        if (this.closed) return;
        this.closed = true;
        this.reconnectSeq++;
        this.detachSocket({ code: 'ECONNRESET', message: 'the gateway client was closed' });
        this.drop({ code: 'ECONNRESET', message: 'the gateway client was closed' }, false);
    }

    /** Byte-equal config is a no-op; a changed config reconnects at once and re-EXPOSEs the surviving capabilities. */
    reconfigure(config: UplinkConfig | null): void {
        if (config === null) { this.close(); return; }
        try {
            if (!validConfig(config)) { this.close(); return; }
            if (this.closed) return;
            if (sameConfig(this.config, config)) return;
            this.config = copyConfig(config);
            this.detachSocket({ code: 'ECONNRESET', message: 'the gateway session was replaced' });
            this.retryAt = 0;
            this.backoff = this.config.retryMs ?? BACKOFF_START_MS;
            this.drop({ code: 'ECONNRESET', message: 'the gateway configuration changed' }, true);
            const seq = ++this.reconnectSeq;
            const reconnect = this.ready();
            reconnect.then(() => {}, (error: UplinkError) => {
                /* A newer reconfigure (or close) owns the session now: its rejection must not
                   drop the desired exposures that the newest WELCOME will re-EXPOSE. */
                if (this.closed || seq !== this.reconnectSeq) return;
                this.drop(error, false);
            });
        } catch {
            this.close();
        }
    }

    expose(request: P.ExposeRequest, handlers: UplinkExposureHandlers): Promise<UplinkExposure> {
        const promise = new Promise<UplinkExposure>((resolve, reject) => {
            const clean = sanitizeExposeRequest(request);
            if (clean === null || !validExposureHandlers(handlers as unknown)) {
                reject({ code: 'EINVAL', message: 'an exposure needs a kind, a target port and handlers' } satisfies UplinkError);
                return;
            }
            if (this.closed) {
                reject({ code: 'ECONNRESET', message: 'the gateway client was closed' } satisfies UplinkError);
                return;
            }
            const id = this.desireSeq++;
            const desire: Desire = {
                id, request: clean, handlers, handle: null, active: null, closeNotified: false,
                resolveOpen: resolve, rejectOpen: reject, resolveUnexpose: null, rejectUnexpose: null, unexposePromise: null,
            };
            this.desired.set(id, desire);
            this.ready().then(() => {
                if (this.desired.get(id) !== desire || desire.active !== null) return;
                const welcome = this.welcome;
                if (welcome === null) {
                    this.endDesire(desire, { code: 'ECONNRESET', message: 'the gateway session is not ready' }, false);
                    return;
                }
                this.beginExposure(desire, welcome);
            }, (error: UplinkError) => {
                if (this.desired.get(id) !== desire) return;
                if (error.code === 'ECONNRESET' && error.message === 'the gateway session was replaced') return;
                this.endDesire(desire, error, false);
            });
        });
        promise.catch(() => {});
        return promise;
    }

    /** Even ids are never reused while a stream, query or control still holds them. */
    private allocate(): number | null {
        const limit = this.streams.size + this.fetchStreams.size + this.datagramStreams.size + this.relayStreams.size
            + this.queries.size + this.controls.size + 1;
        for (let attempt = 0; attempt <= limit; attempt++) {
            const id = this.nextId;
            this.nextId += 2;
            if (this.nextId > 0xfffffffe) this.nextId = 2;
            if (id !== 0 && !this.streams.has(id) && !this.fetchStreams.has(id) && !this.datagramStreams.has(id)
                && !this.relayStreams.has(id) && !this.queries.has(id) && !this.controls.has(id)) return id;
        }
        return null;
    }

    /** The opening timer belongs to the client, not to a local closure: a detach must be able to cancel it. */
    private clearOpeningTimer(): void {
        if (this.openingTimer !== null) clearTimeout(this.openingTimer);
        this.openingTimer = null;
    }

    /** Retires the whole session: no pending opening, stale timer or stale handler may survive into the next one. */
    private detachSocket(error: UplinkError | null = null): void {
        this.openingGeneration++;
        this.clearOpeningTimer();
        const reject = this.openingReject;
        this.openingReject = null;
        this.opening = null;
        this.welcome = null;
        const socket = this.socket;
        this.socket = null;
        if (socket !== null) {
            socket.onmessage = null;
            socket.onerror = () => {};
            socket.onclose = null;
            socket.onopen = null;
            try { socket.close(); } catch { /* already closed */ }
        }
        /* A pending opener is always rejected, even when the detach itself carries no error, so it cannot hang. */
        if (reject !== null) reject(error ?? { code: 'ECONNRESET', message: 'the gateway session was replaced' } satisfies UplinkError);
    }

    private async start(stream: Stream): Promise<void> {
        try {
            await this.ready();
        } catch (error) {
            this.finish(stream, error as UplinkError);
            return;
        }
        if (stream.state !== 'waiting') return;
        if (this.streams.size > (this.welcome?.maxStreams ?? Infinity)) {
            this.finish(stream, { code: 'ENOBUFS', message: 'too many open connections through the gateway' });
            return;
        }
        stream.state = 'connecting';
        stream.sendCredit = this.welcome?.window ?? 65536;
        this.sendFrame(P.Type.Connect, stream.id, P.encodeConnect(stream.host, stream.port, stream.family));
    }

    /** Resolves once a session is open (WELCOME received); rejects with ENETUNREACH while the gateway cannot be reached. */
    private ready(): Promise<void> {
        if (this.socket !== null && this.socket.readyState === OPEN && this.welcome !== null) return Promise.resolve();
        if (this.closed) return Promise.reject({ code: 'ECONNRESET', message: 'the gateway client was closed' } satisfies UplinkError);
        if (this.opening !== null) return this.opening;
        if (Date.now() < this.retryAt) return Promise.reject({ code: 'ENETUNREACH', message: 'the gateway is unreachable (retrying shortly)' } satisfies UplinkError);
        const generation = this.openingGeneration;
        const opening = new Promise<void>((resolve, reject) => {
            this.openingReject = reject;
            let settled = false;
            const failure = (message: string) => {
                /* A detached opening owns neither its timer nor the live session: it must not set backoff or clear WELCOME. */
                if (settled || generation !== this.openingGeneration || this.openingTimer !== timer) return;
                settled = true;
                /* This opening is abandoned: its handlers, even if captured, must read as stale from now on. */
                this.openingGeneration++;
                if (this.openingReject === reject) this.openingReject = null;
                this.clearOpeningTimer();
                this.retryAt = Date.now() + this.backoff;
                this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
                if (socket !== null) {
                    socket.onmessage = null;
                    socket.onerror = () => {};
                    socket.onclose = null;
                    socket.onopen = null;
                }
                try { socket?.close(); } catch { /* not open */ }
                if (this.socket === socket) this.socket = null;
                this.welcome = null;
                reject({ code: 'ENETUNREACH', message } satisfies UplinkError);
            };
            let socket: SocketLike | null = null;
            const timer = setTimeout(() => failure('the gateway did not answer'), OPEN_TIMEOUT_MS);
            this.openingTimer = timer;
            try {
                socket = this.makeSocket(this.config.url, [P.SUBPROTOCOL, P.TOKEN_SUBPROTOCOL_PREFIX + this.config.token]);
            } catch (error) {
                failure(`the gateway address is not usable: ${error instanceof Error ? error.message : String(error)}`);
                return;
            }
            socket.binaryType = 'arraybuffer';
            this.socket = socket;
            socket.onmessage = (event) => {
                /* A socket from an older generation cannot publish a WELCOME or feed frames to the live session. */
                if (generation !== this.openingGeneration) return;
                const frame = event.data instanceof ArrayBuffer ? P.decodeFrame(new Uint8Array(event.data)) : ArrayBuffer.isView(event.data) ? P.decodeFrame(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength)) : null;
                if (frame === null) return;
                if (frame.type === P.Type.Welcome && !settled && frame.stream === 0) {
                    let welcome: P.Welcome;
                    try { welcome = P.json<P.Welcome>(frame.payload); } catch { failure('the gateway sent an invalid welcome'); return; }
                    if (!validWelcome(welcome)) { failure('the gateway sent an invalid welcome'); return; }
                    settled = true;
                    if (this.openingReject === reject) this.openingReject = null;
                    this.clearOpeningTimer();
                    this.welcome = welcome;
                    this.backoff = this.config.retryMs ?? BACKOFF_START_MS;
                    this.retryAt = 0;
                    resolve();
                    this.resumeDesired();
                    return;
                }
                this.receive(frame);
            };
            socket.onerror = () => {
                if (generation === this.openingGeneration) failure('the gateway refused or dropped the connection');
            };
            socket.onclose = () => {
                if (generation !== this.openingGeneration) return;
                if (!settled) return failure('the gateway refused or dropped the connection');
                if (this.socket === socket) this.lost();
            };
        });
        this.opening = opening;
        const clear = () => { if (this.opening === opening) this.opening = null; };
        opening.then(clear, clear);
        return opening;
    }

    /** An unplanned session loss is terminal for every exposure and rejects every pending control. */
    private lost(): void {
        this.detachSocket();
        this.drop({ code: 'ECONNRESET', message: 'the connection to the gateway was lost' }, false);
    }

    /** keepDesired is used only by reconfigure, where the owner asked for a new session and expects new EXPOSED values. */
    private drop(error: UplinkError, keepDesired: boolean): void {
        const streams = [...this.streams.values()];
        this.streams.clear();
        for (const stream of streams) this.finish(stream, error, false);
        for (const state of [...this.fetchStreams.values()]) this.settleFetch(state, error);
        for (const state of [...this.datagramStreams.values()]) this.settleDatagram(state, error);
        for (const state of [...this.relayStreams.values()]) this.settleRelay(state, error);
        const queries = [...this.queries.values()];
        this.queries.clear();
        for (const query of queries) query.reject(error);
        const controls = [...this.controls.values()];
        this.controls.clear();
        this.exposures.clear();
        /* A new gateway session mints odd ids from 1 again, so the whole guard starts over. */
        this.inboundHigh = 0;
        this.inboundOutOfOrder.clear();
        for (const control of controls) {
            this.clearControlTimer(control);
            control.inbounds.clear();
            if (control.desire.active === control) control.desire.active = null;
        }
        for (const desire of [...this.desired.values()]) {
            if (keepDesired) {
                this.rejectUnexposeOnly(desire, error);
                continue;
            }
            this.desired.delete(desire.id);
            this.rejectPending(desire, error);
            this.notifyExposureClose(desire, error);
        }
        if (this.closed && this.socket !== null) {
            try { this.socket.close(); } catch { /* already closed */ }
            this.socket = null;
        }
    }

    /** Refuses a replayed odd id; a bounded set still admits an id skipped by a jump that arrives out of order. */
    private admitInboundId(id: number): boolean {
        if (id > this.inboundHigh) return true;
        return this.inboundOutOfOrder.delete(id);
    }

    /** Records an admitted id. The skipped odd ids below it may still arrive late, up to a fixed bound; no unbounded set. */
    private recordInboundId(id: number): void {
        if (id <= this.inboundHigh) return;
        let skipped = this.inboundHigh === 0 ? 1 : this.inboundHigh + 2;
        while (skipped < id && this.inboundOutOfOrder.size < INBOUND_OUT_OF_ORDER_MAX) {
            this.inboundOutOfOrder.add(skipped);
            skipped += 2;
        }
        this.inboundHigh = id;
    }

    sendFrame(type: number, stream: number, payload?: Uint8Array | string): void {
        const socket = this.socket;
        if (socket === null || socket.readyState !== OPEN) return;
        try {
            socket.send(P.encodeFrame(type, stream, payload));
        } catch {
            // the socket is going away; its close handler reports it
        }
    }

    /** The owner gave up on a stream. */
    abandon(stream: Stream, reset = false): void {
        if (stream.state === 'closed') return;
        const wasLive = stream.state === 'connecting' || stream.state === 'open';
        stream.state = 'closed';
        stream.closeRecorded = true;
        stream.takePending();
        this.streams.delete(stream.id);
        this.unlinkStream(stream);
        if (wasLive) this.sendFrame(P.Type.Close, stream.id, P.encodeReason(reset ? P.Reason.Reset : P.Reason.Voluntary));
    }

    private finish(stream: Stream, error: UplinkError | undefined, forget = true): void {
        if (stream.closeRecorded) return;
        stream.closeRecorded = true;
        stream.state = 'closed';
        if (forget) this.streams.delete(stream.id);
        this.unlinkStream(stream);
        if (stream.handlers === null) {
            stream.recordClose(error);
            return;
        }
        invoke(() => stream.handlers?.onClose(error));
    }

    private unlinkStream(stream: Stream): void {
        if (stream.exposureId !== null) this.exposures.get(stream.exposureId)?.inbounds.delete(stream.id);
    }

    private closeStream(stream: Stream, error: UplinkError | undefined, reset: boolean): void {
        if (stream.closeRecorded || stream.state === 'closed') return;
        const wasLive = stream.state === 'connecting' || stream.state === 'open';
        this.finish(stream, error);
        if (reset || wasLive) this.sendFrame(P.Type.Close, stream.id, P.encodeReason(reset ? P.Reason.Reset : P.Reason.Voluntary));
    }

    private clearControlTimer(control: ControlState): void {
        if (control.timer !== null) clearTimeout(control.timer);
        control.timer = null;
    }

    /** Only an unanswered EXPOSE or UNEXPOSE waits; a live exposure has no armed timer. */
    private armControlTimer(control: ControlState): void {
        if (this.controls.get(control.id) !== control || control.phase === 'live') return;
        this.clearControlTimer(control);
        const timer: ReturnType<typeof setTimeout> = setTimeout(() => this.expireControl(control, timer), CONTROL_TIMEOUT_MS);
        control.timer = timer;
    }

    /** The socket stayed open but the answer never came: fail once, close the control stream and end the desire. */
    private expireControl(control: ControlState, timer: ReturnType<typeof setTimeout>): void {
        if (control.timer !== timer) return;
        this.clearControlTimer(control);
        this.sendFrame(P.Type.Close, control.id, P.encodeReason(P.Reason.Protocol));
        this.failControl(control, { code: 'ETIMEDOUT', message: 'the gateway did not answer the exposure control request' } satisfies UplinkError);
    }

    private detachControl(control: ControlState): void {
        this.clearControlTimer(control);
        this.controls.delete(control.id);
        if (control.exposureId !== null) this.exposures.delete(control.exposureId);
        if (control.desire.active === control) control.desire.active = null;
    }

    private terminateInbounds(control: ControlState, error: UplinkError): void {
        for (const id of [...control.inbounds]) {
            control.inbounds.delete(id);
            const stream = this.streams.get(id);
            if (stream !== undefined) this.closeStream(stream, error, true);
        }
    }

    private rejectPending(desire: Desire, error: UplinkError): void {
        const rejectOpen = desire.rejectOpen;
        const rejectUnexpose = desire.rejectUnexpose;
        desire.resolveOpen = null;
        desire.rejectOpen = null;
        desire.resolveUnexpose = null;
        desire.rejectUnexpose = null;
        desire.unexposePromise = null;
        rejectOpen?.(error);
        rejectUnexpose?.(error);
    }

    private rejectUnexposeOnly(desire: Desire, error: UplinkError): void {
        const reject = desire.rejectUnexpose;
        desire.resolveUnexpose = null;
        desire.rejectUnexpose = null;
        desire.unexposePromise = null;
        reject?.(error);
    }

    private notifyExposureClose(desire: Desire, error?: UplinkError): void {
        if (desire.closeNotified) return;
        desire.closeNotified = true;
        invoke(() => desire.handlers.onClose(error));
    }

    private endDesire(desire: Desire, error: UplinkError | undefined, sendUnexpose: boolean): void {
        const terminal: UplinkError = error ?? { code: 'ECONNRESET', message: 'the exposure ended' };
        const control = desire.active;
        if (control !== null) {
            this.clearControlTimer(control);
            this.detachControl(control);
            this.terminateInbounds(control, terminal);
            if (sendUnexpose && control.phase === 'live' && control.exposureId !== null) {
                try { this.sendFrame(P.Type.Unexpose, control.id, P.encodeExposureId(control.exposureId)); } catch { /* invalid id */ }
            }
        }
        this.desired.delete(desire.id);
        this.rejectPending(desire, terminal);
        this.notifyExposureClose(desire, error);
    }

    private failControl(control: ControlState, error: UplinkError): void {
        this.clearControlTimer(control);
        this.detachControl(control);
        this.endDesire(control.desire, error, false);
        if (control.phase === 'live' && control.exposureId !== null) {
            try { this.sendFrame(P.Type.Unexpose, control.id, P.encodeExposureId(control.exposureId)); } catch { /* invalid id */ }
        }
    }

    private beginExposure(desire: Desire, welcome: P.Welcome): void {
        if (!welcome.features.includes('inbound')) {
            this.endDesire(desire, { code: 'ENOTSUP', message: 'the gateway does not support inbound exposures' }, false);
            return;
        }
        if (this.streams.size + this.controls.size >= welcome.maxStreams) {
            this.endDesire(desire, { code: 'ENOBUFS', message: 'too many streams through the gateway' }, false);
            return;
        }
        const id = this.allocate();
        if (id === null) {
            this.endDesire(desire, { code: 'ENOBUFS', message: 'too many streams through the gateway' }, false);
            return;
        }
        const control: ControlState = { id, desire, phase: 'exposing', info: null, exposureId: null, inbounds: new Set<number>(), timer: null };
        desire.active = control;
        this.controls.set(id, control);
        this.sendFrame(P.Type.Expose, id, JSON.stringify(desire.request));
        this.armControlTimer(control);
    }

    private resumeDesired(): void {
        const welcome = this.welcome;
        if (welcome === null) return;
        for (const desire of [...this.desired.values()]) {
            if (desire.active !== null || desire.closeNotified) continue;
            this.beginExposure(desire, welcome);
        }
    }

    private unexposeExposure(desireId: number): Promise<void> {
        const desire = this.desired.get(desireId);
        if (desire === undefined || desire.closeNotified) return Promise.resolve();
        if (desire.unexposePromise !== null) return desire.unexposePromise;
        const control = desire.active;
        if (control === null || control.phase !== 'live' || control.exposureId === null) {
            this.endDesire(desire, undefined, false);
            return Promise.resolve();
        }
        const promise = new Promise<void>((resolve, reject) => {
            desire.resolveUnexpose = resolve;
            desire.rejectUnexpose = reject;
        });
        promise.catch(() => {});
        desire.unexposePromise = promise;
        if (this.socket === null || this.socket.readyState !== OPEN) {
            this.endDesire(desire, { code: 'ECONNRESET', message: 'the gateway session is gone' }, false);
            return promise;
        }
        try {
            control.phase = 'unexposing';
            this.sendFrame(P.Type.Unexpose, control.id, P.encodeExposureId(control.exposureId));
            this.armControlTimer(control);
        } catch {
            this.endDesire(desire, { code: 'EPROTO', message: 'the exposure id cannot be encoded' }, false);
        }
        return promise;
    }

    private receiveControl(control: ControlState, frame: P.Frame): void {
        const desire = control.desire;
        switch (frame.type) {
            case P.Type.Exposed: {
                if (control.phase !== 'exposing') return;
                /* EXPOSED answers the outstanding EXPOSE: the timer goes away and a live exposure keeps none armed. */
                this.clearControlTimer(control);
                let info: P.Exposed;
                try { info = P.json<P.Exposed>(frame.payload); }
                catch { this.failControl(control, { code: 'EPROTO', message: 'the gateway sent an invalid EXPOSED payload' }); return; }
                if (!validExposed(info, desire.request) || this.exposures.has(info.id)) {
                    this.failControl(control, { code: 'EPROTO', message: 'the gateway sent an invalid EXPOSED payload' });
                    return;
                }
                control.phase = 'live';
                control.info = info;
                control.exposureId = info.id;
                this.exposures.set(info.id, control);
                const first = desire.handle === null;
                if (first) desire.handle = new Exposure(info, () => this.unexposeExposure(desire.id));
                else desire.handle?.update(info);
                if (!invoke(() => desire.handlers.onExposed(info))) {
                    this.failControl(control, handlerFailure('an exposure handler failed'));
                    return;
                }
                if (first && desire.handle !== null) {
                    const resolveOpen = desire.resolveOpen;
                    desire.resolveOpen = null;
                    desire.rejectOpen = null;
                    resolveOpen?.(desire.handle);
                }
                return;
            }
            case P.Type.Fail: {
                this.clearControlTimer(control);
                const { reason, detail } = P.decodeReason(frame.payload);
                this.failControl(control, errorFor(reason, detail, 'the gateway refused the exposure'));
                return;
            }
            case P.Type.Close: {
                this.clearControlTimer(control);
                const { reason, detail } = P.decodeReason(frame.payload);
                const clean = reason === P.Reason.Ok || reason === P.Reason.Voluntary;
                if (control.phase === 'unexposing') {
                    const resolve = desire.resolveUnexpose;
                    const reject = desire.rejectUnexpose;
                    desire.resolveUnexpose = null;
                    desire.rejectUnexpose = null;
                    desire.unexposePromise = null;
                    if (clean) {
                        resolve?.();
                        this.endDesire(desire, undefined, false);
                    } else {
                        const failure = errorFor(reason, detail, 'the gateway refused to unexpose');
                        reject?.(failure);
                        this.endDesire(desire, failure, false);
                    }
                    return;
                }
                this.failControl(control, clean
                    ? { code: 'ECONNRESET', message: 'the gateway closed the exposure' }
                    : errorFor(reason, detail, 'the gateway closed the exposure'));
                return;
            }
            default:
                return;
        }
    }

    private receiveInbound(frame: P.Frame): void {
        const id = frame.stream;
        const reset = () => this.sendFrame(P.Type.Close, id, P.encodeReason(P.Reason.Reset));
        const welcome = this.welcome;
        if (id === 0 || id % 2 !== 1 || welcome === null || !this.admitInboundId(id)
            || this.streams.has(id) || this.queries.has(id) || this.controls.has(id)) {
            reset();
            return;
        }
        let open: P.InboundOpen;
        try { open = P.json<P.InboundOpen>(frame.payload); } catch { reset(); return; }
        if (!validInboundOpen(open)) { reset(); return; }
        const control = this.exposures.get(open.exposure);
        if (control === undefined || control.phase !== 'live' || control.info === null
            || control.info.kind !== open.kind || control.info.targetPort !== open.targetPort) {
            reset();
            return;
        }
        if (this.streams.size + this.controls.size >= welcome.maxStreams) { reset(); return; }
        /* The odd stream is pre-registered with the full window before the owner decides, as the gateway already granted it. */
        const stream = new Stream(id, '', 0, 0, null, this, true, open.exposure);
        stream.sendCredit = welcome.window;
        this.streams.set(id, stream);
        this.recordInboundId(id);
        control.inbounds.add(id);
        const capability = new InboundCapability(open, stream,
            (handlers) => this.acceptInbound(stream, handlers),
            () => this.rejectInbound(stream));
        try { control.desire.handlers.onInbound(capability); }
        catch {
            capability.reject();
            this.failControl(control, handlerFailure('an inbound callback failed'));
            return;
        }
        if (!capability.decided) capability.reject();
    }

    private acceptInbound(stream: Stream, handlers: UplinkInboundHandlers): void {
        if (!validInboundHandlers(handlers)) { this.rejectInbound(stream); return; }
        stream.handlers = handlers;
        if (stream.closeRecorded) { this.replayPending(stream, handlers); return; }
        if (stream.state !== 'waiting') return;
        this.sendFrame(P.Type.Accept, stream.id);
        stream.state = 'open';
        this.replayPending(stream, handlers);
        stream.pump();
    }

    private rejectInbound(stream: Stream): void {
        if (stream.closeRecorded) return;
        stream.closeRecorded = true;
        stream.state = 'closed';
        stream.takePending();
        this.streams.delete(stream.id);
        this.unlinkStream(stream);
        this.sendFrame(P.Type.Close, stream.id, P.encodeReason(P.Reason.Reset));
    }

    private replayPending(stream: Stream, handlers: UplinkInboundHandlers): void {
        for (const event of stream.takePending()) {
            const ok = event.kind === 'data' ? invoke(() => handlers.onData(event.bytes as Uint8Array))
                : event.kind === 'end' ? invoke(() => handlers.onEnd())
                : invoke(() => handlers.onClose(event.error));
            if (!ok) {
                this.closeStream(stream, handlerFailure('an inbound stream handler failed'), true);
                return;
            }
        }
    }

    private protocolViolation(stream: Stream, message: string): void {
        if (stream.inbound && stream.state === 'waiting') stream.clearPendingData();
        this.sendFrame(P.Type.Close, stream.id, P.encodeReason(P.Reason.Protocol, message));
        this.finish(stream, { code: 'EPROTO', message });
    }

    private receive(frame: P.Frame): void {
        /* INBOUND is handled first: it opens a NEW odd stream and must never be captured by a control or query map. */
        if (frame.type === P.Type.Inbound) { this.receiveInbound(frame); return; }
        const control = this.controls.get(frame.stream);
        if (control !== undefined) { this.receiveControl(control, frame); return; }
        const fetch = this.fetchStreams.get(frame.stream);
        if (fetch !== undefined) { this.receiveFetch(fetch, frame); return; }
        const relay = this.relayStreams.get(frame.stream);
        if (relay !== undefined) { this.receiveRelay(relay, frame); return; }
        const datagram = this.datagramStreams.get(frame.stream);
        if (datagram !== undefined) { this.receiveDatagram(datagram, frame); return; }
        const query = this.queries.get(frame.stream);
        if (query !== undefined) {
            if (frame.type === P.Type.Resolved) {
                this.queries.delete(frame.stream);
                let value: unknown;
                try { value = P.json(frame.payload); }
                catch { query.reject({ code: 'EPROTO', message: 'the gateway sent an invalid lookup answer' }); return; }
                query.resolve(value);
            } else if (frame.type === P.Type.Fail) {
                this.queries.delete(frame.stream);
                const { reason, detail } = P.decodeReason(frame.payload);
                const named = /^(E[A-Z0-9_]+) (.*)$/s.exec(detail);
                query.reject(named !== null ? { code: named[1], message: named[2] } : errorFor(reason, detail, 'name resolution failed'));
            }
            return;
        }
        const stream = this.streams.get(frame.stream);
        if (stream === undefined) return;
        switch (frame.type) {
            case P.Type.Connected: {
                if (stream.state !== 'connecting') return;
                let info: P.Connected;
                try { info = P.json<P.Connected>(frame.payload); }
                catch { this.protocolViolation(stream, 'invalid CONNECTED payload'); return; }
                const handlers = stream.handlers;
                if (handlers === null || !('onConnected' in handlers)) {
                    this.protocolViolation(stream, 'CONNECTED on an inbound stream');
                    return;
                }
                stream.state = 'open';
                const egress = handlers as UplinkStreamHandlers;
                if (!invoke(() => egress.onConnected(info))) {
                    this.closeStream(stream, handlerFailure('a stream handler failed'), true);
                    return;
                }
                stream.pump();
                return;
            }
            case P.Type.Data: {
                if (stream.inbound) {
                    if (frame.payload.length > this.maxFrame) { this.protocolViolation(stream, 'data frame larger than maxFrame'); return; }
                    if (stream.state === 'waiting') {
                        if (!stream.bufferData(frame.payload, this.welcome?.window ?? 65536)) {
                            this.protocolViolation(stream, 'inbound data before ACCEPT exceeds the window');
                        }
                        return;
                    }
                    if (stream.state === 'open' && stream.handlers !== null && !invoke(() => stream.handlers?.onData(frame.payload))) {
                        this.closeStream(stream, handlerFailure('an inbound stream handler failed'), true);
                    }
                    return;
                }
                if (stream.state === 'open' && stream.handlers !== null && !invoke(() => stream.handlers?.onData(frame.payload))) {
                    this.closeStream(stream, handlerFailure('a stream handler failed'), true);
                }
                return;
            }
            case P.Type.Credit: {
                const granted = P.decodeCredit(frame.payload);
                if (granted === null) { this.protocolViolation(stream, 'malformed CREDIT frame'); return; }
                if (stream.inbound && stream.sendCredit + granted > (this.welcome?.window ?? 65536)) {
                    this.protocolViolation(stream, 'credit above the window');
                    return;
                }
                stream.sendCredit += granted;
                stream.pump();
                return;
            }
            case P.Type.End: {
                if (stream.inbound && stream.state === 'waiting') { stream.recordEnd(); return; }
                if (stream.state === 'open' && stream.handlers !== null && !invoke(() => stream.handlers?.onEnd())) {
                    this.closeStream(stream, handlerFailure('a stream handler failed'), true);
                }
                return;
            }
            case P.Type.Close: {
                const { reason, detail } = P.decodeReason(frame.payload);
                const clean = reason === P.Reason.Ok || reason === P.Reason.Voluntary;
                this.finish(stream, clean && stream.state === 'open' ? undefined : errorFor(reason, detail, 'the connection was closed by the gateway'));
                return;
            }
            case P.Type.Fail: {
                const { reason, detail } = P.decodeReason(frame.payload);
                this.finish(stream, errorFor(reason, detail, 'the gateway could not connect'));
                return;
            }
            default:
                return;
        }
    }
}
