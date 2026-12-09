/**
 * Per-addon state for the udx-native shim. createAddon() makes one Registry:
 * four WeakMaps keyed by the typed-array handle the JS side allocated, plus a
 * UDX-scoped map of local stream ids. Nothing here is module-global, so two
 * guest contexts (or two dlopen calls) never share a socket or a stream.
 *
 * The native binding stores a persistent reference to `ctx` (the UDXSocket,
 * UDXStream, NetworkInterfaces or lookup context) and calls every callback with
 * that object as the receiver; the shim keeps the same object and uses .call().
 */

import type { Frame } from './frames';

/** The narrow UDP surface NAPI_HOST gives the shim; no other host operation is used. */
export interface UdpBinding {
    id: number;
    port: number;
    address: string;
    family: string;
}

export interface UdpHost {
    bind(family: string, address: string, port: number, onMessage: (bytes: Uint8Array, address: string, port: number) => void): UdpBinding;
    send(binding: UdpBinding, address: string, port: number, bytes: Uint8Array): boolean;
    close(binding: UdpBinding): void;
    /** Gateway-aware guest name resolution; IP literals may answer immediately. */
    lookup(name: string, family: number, cb: (error: unknown, host: string | null, family: number) => void): void;
}

export interface BufferConstructor {
    allocUnsafe(size: number): Uint8Array;
}

export interface NapiHost {
    readonly Buffer: BufferConstructor;
    readonly udp: UdpHost;
}

/** A JS callback as the native binding holds it, invoked with .call(ctx, ...). */
export type Callback = (...args: unknown[]) => unknown;

/**
 * One-shot guest macrotasks. Every id is remembered until it fires and can be
 * cancelled when the state that owns it closes, so no timer outlives its owner.
 */
export class Deferred {
    private readonly pending = new Map<ReturnType<typeof setTimeout>, () => void>();

    later(fn: () => void): void {
        this.after(0, fn);
    }

    /** One-shot guest macrotask with a bounded delay (used to re-elicit ACKs). */
    after(ms: number, fn: () => void): void {
        const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
            this.pending.delete(timer);
            fn();
        }, ms);
        this.pending.set(timer, fn);
    }

    clear(): void {
        for (const timer of this.pending.keys()) clearTimeout(timer);
        this.pending.clear();
    }

    /** Run every pending macrotask now: an ack or send completion must not die with its owner. */
    flush(): void {
        const tasks = [...this.pending.values()];
        this.clear();
        for (const fn of tasks) fn();
    }
}

export interface UdxState {
    /** The UDX-wide message buffer shared by socket 'message' and stream 'message'. */
    messageBuffer: Uint8Array;
    /** All streams of this UDX instance, including ones not connected yet. */
    streamsById: Map<number, StreamState>;
    timers: Deferred;
}

export interface SocketState {
    udx: UdxState;
    ctx: unknown;
    onsend: Callback;
    onmessage: Callback;
    onclose: Callback;
    reallocMessage: Callback;
    binding: UdpBinding | null;
    host: string;
    family: number;
    port: number;
    ttl: number;
    recvBufferSize: number;
    sendBufferSize: number;
    /** Streams connected through this socket, keyed by local stream id. */
    streams: Map<number, StreamState>;
    closed: boolean;
    timers: Deferred;
}

export interface StreamCallbacks {
    ondata: Callback;
    onend: Callback;
    ondrain: Callback;
    onack: Callback;
    onsend: Callback;
    onmessage: Callback;
    onclose: Callback;
    onfirewall: Callback;
    onremotechanged: Callback;
    reallocData: Callback;
    reallocMessage: Callback;
}

export interface PendingWrite {
    /** Number of DATA packets of this write request still unacked by the peer. */
    remaining: number;
    type: number;
}

export interface QueuedWrite {
    rid: number;
    type: number;
    payload: Uint8Array;
    /** Bytes of payload already packetized for this write request. */
    at: number;
}

export interface StreamState {
    udx: UdxState;
    ctx: unknown;
    id: number;
    framed: boolean;
    cb: StreamCallbacks;
    /** The stream's current data buffer, set by recv_start and by _ondata's return. */
    dataBuffer: Uint8Array;
    socket: SocketState | null;
    remoteId: number;
    remoteHost: string;
    remotePort: number;
    remoteFamily: number;
    /** Our next outbound DATA packet sequence (native stream->seq). */
    seq: number;
    /** Our next expected inbound DATA packet sequence (native stream->ack). */
    ack: number;
    /** Last inbound header seq observed (native stream->send_wl1). */
    remoteSeq: number;
    /** Peer's advertised receive window in bytes (native stream->send_rwnd). */
    rwnd: number;
    /** Highest ack the peer has reported for our DATA (native remote_acked). */
    remoteAcked: number;
    /** Bytes of our DATA sent but not yet acked; bounded by rwnd. */
    inflightBytes: number;
    /** Outbound DATA packet seq -> write request id and payload size. */
    packets: Map<number, { rid: number; size: number }>;
    pending: Map<number, PendingWrite>;
    /** Writes held back by the peer's rwnd, in order. */
    queued: QueuedWrite[];
    /** Inbound DATA/END packets received ahead of `ack`, keyed by seq. */
    outOfOrder: Map<number, Frame>;
    /** True once any inbound DATA/END packet has been seen (initial ack adoption). */
    received: boolean;
    /** True while a pure ACK is a pending Deferred macrotask. */
    ackScheduled: boolean;
    /** True while a HEARTBEAT re-elicitation is a pending Deferred macrotask. */
    heartbeatScheduled: boolean;
    /** True once connect() or change_remote() chose the association explicitly. */
    associated: boolean;
    /** The stream udx_napi_stream_relay_to() forwards inbound datagrams to (libudx relay_to). */
    relayTo: StreamState | null;
    /** True once _onclose has been scheduled: it fires exactly once. */
    closed: boolean;
    timers: Deferred;
}

export interface WatcherState {
    ctx: unknown;
    onevent: Callback;
    onclose: Callback;
    started: boolean;
    closed: boolean;
    timers: Deferred;
}

export interface Registry {
    udx: WeakMap<object, UdxState>;
    sockets: WeakMap<object, SocketState>;
    streams: WeakMap<object, StreamState>;
    watchers: WeakMap<object, WatcherState>;
}

export function createRegistry(): Registry {
    return {
        udx: new WeakMap<object, UdxState>(),
        sockets: new WeakMap<object, SocketState>(),
        streams: new WeakMap<object, StreamState>(),
        watchers: new WeakMap<object, WatcherState>(),
    };
}

export function handleOf(value: unknown): object {
    return value as object;
}
