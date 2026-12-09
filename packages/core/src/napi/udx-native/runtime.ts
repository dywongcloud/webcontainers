/**
 * The 33 functions of udx-native 1.22.3's Node-API binding (binding.cc:1798-1830)
 * in JavaScript, over the UDP surface of NAPI_HOST (bind/send/close/lookup).
 *
 * Wire scope: REAL native UDX packets (libudx `udx_write_header` /
 * `process_packet`), so a stream here can talk to a host-side udx-native peer
 * through the gateway's policy-judged UDP association. Raw datagrams (dht-rpc)
 * go straight to the UDXSocket 'message' event. Per-stream seq/ack/remoteSeq/
 * rwnd drive DATA, pure ACK/SACK, END, DESTROY, HEARTBEAT and MESSAGE, with an
 * ack-driven `_onack` and a bounded out-of-order queue. A relay_to stream forwards
 * the inbound datagram byte-for-byte with only the destination id rewritten, as
 * libudx `relay_packet` does. NOT implemented: BBR congestion control,
 * retransmission, in-band checksums, MTU probing, path migration, relay
 * keepalive timers; reciprocal relay pairs ARE implemented (blind-relay's two-stream pair), with seq and DESTROY parity bounded to the forwarded datagram; see the witness ceilings.
 *
 * Callback receivers: the native binding keeps a persistent reference to the
 * `ctx` passed at init and calls each callback with that object as `this`. Every
 * callback here is invoked as callback.call(ctx, ...).
 *
 * All state lives in the Registry made by this createFunctions() call, whose
 * keys are the typed-array handles the JS side allocated. Macrotasks are one-shot
 * guest setTimeout calls tracked by Deferred and cancelled when their owner
 * closes; a delivery from host.udp never runs inside a capability call.
 */
import {
    MESSAGE_BUFFER_SIZE,
    RECV_BUFFER_SIZE,
    SEND_BUFFER_SIZE,
} from './constants';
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
    TYPE_MSG,
    TYPE_SACK,
    bufferOf,
    buildPacket,
    bytesOf,
    decodeFrame,
    isFramed,
    joinBuffers,
    seqCompare,
    seqDiff,
    type Frame,
    type SackRange,
} from './frames';
import {
    Deferred,
    createRegistry,
    handleOf,
    type Callback,
    type NapiHost,
    type QueuedWrite,
    type SocketState,
    type StreamCallbacks,
    type StreamState,
    type UdxState,
    type WatcherState,
} from './state';

export type BindingFunction = (...args: unknown[]) => unknown;

/** Bounded state, so one hostile peer cannot grow the guest without limit. */
const MAX_OUT_OF_ORDER = 64;
const MAX_ACK_SCAN = 4096;
const MAX_HEARTBEATS = 8;
/** Bound on the relay_to chain walked when refusing cycles (native uses a cirbuf). */
const MAX_RELAY_CHAIN = 64;
/* A DATA/END/MSG packet carries its SACK extension in the u8 data_offset (255 bytes),
   so at most 31 pairs fit; a pure SACK-only ACK uses data_offset = 0 and may carry 50. */
const MAX_DATA_SACK_PAIRS = 31;
/** Opaque scratch space for lib/stream.js's write request allocator, NOT the wire header size. */
const WRITE_HANDLE_SIZE = 32;

/** lib/ip.js's IPv4 pattern, plus a bounded IPv6 literal check. */
function ipFamily(text: string): number {
    if (/^(?:[0-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-5])(?:\.(?:[0-9]|[1-9][0-9]|1[0-9][0-9]|2[0-4][0-9]|25[0-5])){3}$/.test(text)) return 4;
    if (/^[0-9a-fA-F:.]+$/.test(text) && text.indexOf(':') >= 0) return 6;
    return 0;
}

/** getaddrinfo's EAI_NONAME, with the underlying DNS failure's text retained for the caller. */
function lookupNoname(name: string, cause?: unknown): Error {
    const detail = cause instanceof Error ? cause.message : cause === undefined || cause === null ? '' : String(cause);
    const error = new Error('EAI_NONAME: ' + name + (detail === '' ? '' : ' (' + detail + ')'));
    (error as Error & { code: string }).code = 'EAI_NONAME';
    return error;
}

/** IPv4-mapped IPv6 addresses name the same peer as their IPv4 suffix. */
function normalizedHost(value: string): string {
    if (value.startsWith('::ffff:')) return value.slice(7);
    return value;
}

export function createFunctions(host: NapiHost): Record<string, BindingFunction> {
    const reg = createRegistry();

    /** A fresh buffer of the same class the UDX/stream JS side allocates, sized for the frame. */
    function freshMessage(size = MESSAGE_BUFFER_SIZE): Uint8Array {
        const wanted = Math.max(MESSAGE_BUFFER_SIZE, Math.min(size, MAX_FRAME_PAYLOAD));
        const ctor = host.Buffer;
        if (ctor && typeof ctor.allocUnsafe === 'function') {
            const view = bufferOf(ctor.allocUnsafe(wanted));
            if (view && view.byteLength >= wanted) return view;
        }
        return new Uint8Array(wanted);
    }

    /** A named error that reaches streamx through _onclose instead of a swallowed RangeError. */
    function frameTooLarge(): Error {
        const error = new Error('UDX frame exceeds the bounded in-container payload size');
        (error as Error & { code: string }).code = 'ERR_OWC_UDX_FRAME_TOO_LARGE';
        return error;
    }

    function udxState(handle: unknown): UdxState {
        const key = handleOf(handle);
        let state = reg.udx.get(key);
        if (state === undefined) {
            state = { messageBuffer: freshMessage(), streamsById: new Map(), timers: new Deferred() };
            reg.udx.set(key, state);
        }
        return state;
    }
    const socketState = (handle: unknown): SocketState | null => reg.sockets.get(handleOf(handle)) ?? null;
    const streamState = (handle: unknown): StreamState | null => reg.streams.get(handleOf(handle)) ?? null;
    const watcherState = (handle: unknown): WatcherState | null => reg.watchers.get(handleOf(handle)) ?? null;
    const callback = (value: unknown): Callback => (typeof value === 'function' ? value as Callback : () => undefined);
    const number = (value: unknown): number => typeof value === 'number' && isFinite(value) ? value : 0;
    const text = (value: unknown): string => typeof value === 'string' ? value : String(value);

    /** Ensures the UDX-wide message buffer has room, using the JS realloc callback. */
    function ensureMessage(udx: UdxState, size: number, ctx: unknown, realloc: Callback): void {
        if (udx.messageBuffer.byteLength >= size) return;
        const next = bufferOf(realloc.call(ctx));
        udx.messageBuffer = next && next.byteLength >= size ? next : freshMessage(size);
    }

    /** Adopts the buffer a message callback returned (native reads res.data/size). */
    function adoptMessage(udx: UdxState, returned: unknown, ctx: unknown, realloc: Callback, size = MESSAGE_BUFFER_SIZE): void {
        const next = bufferOf(returned);
        if (next && next.byteLength > 0) {
            udx.messageBuffer = next;
            return;
        }
        const fresh = bufferOf(realloc.call(ctx));
        udx.messageBuffer = fresh && fresh.byteLength >= size ? fresh : freshMessage(size);
    }

    function ensureData(stream: StreamState, size: number): void {
        if (stream.dataBuffer.byteLength >= size) return;
        const next = bufferOf(stream.cb.reallocData.call(stream.ctx));
        stream.dataBuffer = next && next.byteLength >= size ? next : freshMessage(size);
    }

    function adoptData(stream: StreamState, returned: unknown, size = MESSAGE_BUFFER_SIZE): void {
        const next = bufferOf(returned);
        if (next && next.byteLength > 0) {
            stream.dataBuffer = next;
            return;
        }
        const fresh = bufferOf(stream.cb.reallocData.call(stream.ctx));
        stream.dataBuffer = fresh && fresh.byteLength >= size ? fresh : freshMessage(size);
    }

    function sendDatagram(socket: SocketState | null, address: unknown, port: unknown, bytes: Uint8Array): boolean {
        if (socket === null || socket.binding === null || socket.closed) return false;
        try {
            return !!host.udp.send(socket.binding, text(address), number(port), bytes);
        } catch (error) {
            /* A destination the UDP association has no route to (or an unbound
               sender) is a dropped datagram, as UDP is; never throw out of a
               capability call. */
            return false;
        }
    }

    /** One native UDX datagram. `seq` is the field the caller wants on the wire. */
    function sendPacket(stream: StreamState, seq: number, type: number, payload: Uint8Array, sacks: readonly SackRange[] = []): boolean {
        const socket = stream.socket;
        if (socket === null || stream.closed) return false;
        /* Native send_ack emits SACK-only ACKs with data_offset = 0 and up to UDX_MAX_SACKS
           (50) pairs; the u8 data_offset bound of 255 applies only to packets carrying data. */
        const sacksOnly = payload.byteLength === 0 && (type & (TYPE_DATA | TYPE_END | TYPE_MSG)) === 0;
        if (payload.byteLength > MAX_FRAME_PAYLOAD || (!sacksOnly && sacks.length * 8 > 255)) return false;
        const bytes = buildPacket({
            type: sacks.length > 0 ? type | TYPE_SACK : type,
            destination: stream.remoteId,
            seq,
            ack: stream.ack,
            rwnd: DEFAULT_RWND_MAX,
            sacks,
            payload,
        });
        return sendDatagram(socket, stream.remoteHost || '127.0.0.1', stream.remotePort, bytes);
    }

    /** Contiguous ranges of inbound seqs held ahead of `ack`, as native SACK blocks. */
    function sackRanges(stream: StreamState): SackRange[] {
        const seqs: number[] = [];
        for (const seq of stream.outOfOrder.keys()) {
            const distance = seqDiff(seq, stream.ack);
            if (distance > 0 && distance < MAX_OUT_OF_ORDER) seqs.push(seq);
        }
        seqs.sort((a, b) => seqDiff(a, b));
        const ranges: SackRange[] = [];
        for (const seq of seqs) {
            const last = ranges[ranges.length - 1];
            if (last !== undefined && last.end === seq >>> 0) last.end = (seq + 1) >>> 0;
            else if (ranges.length < MAX_SACK_PAIRS) ranges.push({ start: seq >>> 0, end: (seq + 1) >>> 0 });
        }
        return ranges.slice(0, MAX_SACK_PAIRS);
    }

    /** A pure ACK (or a SACK-only ACK), exactly what native send_ack() emits. */
    function sendAck(stream: StreamState): void {
        if (stream.closed || stream.socket === null || stream.relayTo !== null) return;
        sendPacket(stream, stream.seq, 0, new Uint8Array(0), sackRanges(stream));
    }

    /** Prompt ACK as a one-shot guest macrotask; native's retransmit timers need it. */
    function scheduleAck(stream: StreamState): void {
        if (stream.closed || stream.ackScheduled) return;
        stream.ackScheduled = true;
        stream.timers.later(() => {
            stream.ackScheduled = false;
            sendAck(stream);
        });
    }

    /** A HEARTBEAT elicits a pure ACK from native even if its delayed ACK was lost. */
    function scheduleHeartbeat(stream: StreamState, budget = MAX_HEARTBEATS): void {
        if (stream.closed || stream.pending.size === 0 || budget <= 0 || stream.heartbeatScheduled) return;
        stream.heartbeatScheduled = true;
        stream.timers.after(50, () => {
            stream.heartbeatScheduled = false;
            if (stream.closed || stream.pending.size === 0) return;
            sendPacket(stream, stream.seq, TYPE_HEARTBEAT, new Uint8Array(0));
            scheduleHeartbeat(stream, budget - 1);
        });
    }

    /** Fires _onack for one DATA packet the peer acknowledged (ack field or SACK). */
    function ackSeq(stream: StreamState, seq: number): void {
        const packet = stream.packets.get(seq);
        if (packet === undefined) return;
        stream.packets.delete(seq);
        stream.inflightBytes = Math.max(0, stream.inflightBytes - packet.size);
        const pending = stream.pending.get(packet.rid);
        if (pending !== undefined) {
            pending.remaining--;
            if (pending.remaining <= 0) {
                stream.pending.delete(packet.rid);
                const rid = packet.rid;
                stream.timers.later(() => stream.cb.onack.call(stream.ctx, rid));
            }
        }
    }

    /** Send queued writes while they fit the peer's advertised rwnd. */
    function pumpWrites(stream: StreamState): void {
        if (stream.closed || stream.socket === null) return;
        let guard = 0;
        while (stream.queued.length > 0 && guard++ < MAX_ACK_SCAN) {
            const write = stream.queued[0];
            const size = Math.min(MAX_DATA_PAYLOAD, write.payload.byteLength - write.at);
            /* Native bounds inflight by min(cwnd, rwnd / max_payload); we bound
               the bytes in flight by the peer's advertised byte window. */
            if (size > stream.rwnd - stream.inflightBytes) break;
            const last = write.at + size >= write.payload.byteLength;
            const type = (size > 0 ? TYPE_DATA : 0) | (last ? write.type & TYPE_END : 0);
            const seq = stream.seq;
            const chunk = write.payload.subarray(write.at, write.at + size);
            const sacks = sackRanges(stream);
            const carriesData = chunk.byteLength > 0 || (type & (TYPE_DATA | TYPE_END | TYPE_MSG)) !== 0;
            /* Never let the SACK extension bound fail a DATA write: send a separate
               50-pair SACK-only ACK via sendAck, and cap the piggybacked pairs here. */
            if (!sendPacket(stream, seq, type, chunk, carriesData ? sacks.slice(0, MAX_DATA_SACK_PAIRS) : sacks)) break;
            stream.seq = (stream.seq + 1) >>> 0;
            stream.packets.set(seq, { rid: write.rid, size });
            stream.inflightBytes += size;
            write.at += size;
            if (write.at >= write.payload.byteLength) stream.queued.shift();
        }
        if (stream.pending.size > 0 && stream.queued.length === 0) scheduleHeartbeat(stream);
    }

    /** Queue a stream write, split into base-MTU DATA packets with one seq each. */
    function queueWrite(stream: StreamState, rid: number, type: number, payload: Uint8Array): boolean {
        if (payload.byteLength > MAX_FRAME_PAYLOAD) return false;
        const packets = Math.max(1, Math.ceil(payload.byteLength / MAX_DATA_PAYLOAD));
        stream.pending.set(rid, { remaining: packets, type });
        const write: QueuedWrite = { rid, type, payload, at: 0 };
        stream.queued.push(write);
        pumpWrites(stream);
        return true;
    }

    /** Removes the stream from every registry, then schedules _onclose exactly once. */
    function closeStream(stream: StreamState, err: number | Error): void {
        if (stream.closed) return;
        stream.closed = true;
        /* libudx close_stream clears stream->relay_to and sets relay_to = NULL on
           every stream in destination->relaying_streams before destroying them. */
        stream.relayTo = null;
        for (const other of stream.udx.streamsById.values()) {
            /* Native close_stream_internal destroys every stream in the destination's
               relaying_streams; those relayed streams emit no DESTROY of their own. */
            if (other.relayTo === stream) {
                other.relayTo = null;
                closeStream(other, 0);
            }
        }
        /* native clear_outgoing_packets() cancels outstanding writes; do the same
           so lib/stream.js frees its write requests and flush() settles. */
        for (const rid of [...stream.pending.keys()]) {
            stream.timers.later(() => stream.cb.onack.call(stream.ctx, rid));
        }
        stream.pending.clear();
        stream.packets.clear();
        stream.queued.length = 0;
        /* Ack and send completions are pending macrotasks on this same Deferred.
           Run them before teardown; cancelling them here would leave promises
           hanging. The socket is still attached so a pending pure ACK can go out. */
        stream.timers.flush();
        if (stream.socket !== null) {
            stream.socket.streams.delete(stream.id);
            stream.socket = null;
        }
        stream.udx.streamsById.delete(stream.id);
        stream.outOfOrder.clear();
        stream.timers.later(() => stream.cb.onclose.call(stream.ctx, err));
    }

    /** Associates a stream with a socket, as connect() and change_remote() do. */
    function associate(stream: StreamState, socket: SocketState, remoteId: number, port: number, address: string, family: number): void {
        if (stream.socket !== null && stream.socket !== socket) stream.socket.streams.delete(stream.id);
        stream.socket = socket;
        stream.remoteId = remoteId;
        stream.remotePort = port;
        stream.remoteHost = address;
        stream.remoteFamily = family;
        stream.associated = true;
        socket.streams.set(stream.id, stream);
        pumpWrites(stream);
    }

    /**
     * A packet for a stream that has not connected yet: hyperdht's firewall hook
     * is what calls stream.connect(), so adopt the sender's rinfo first, then let
     * _onfirewall decide (1 blocks, 0 allows), then deliver the packet through
     * whichever socket connect() selected. Native has NO source id on the wire;
     * the remote_id comes from connect(), not from the packet.
     */
    function adoptBeforeConnect(stream: StreamState, socket: SocketState, frame: Frame, address: string, port: number, family: number): boolean {
        stream.socket = socket;
        stream.remoteId = frame.source;
        stream.remotePort = port;
        stream.remoteHost = address;
        stream.remoteFamily = family;
        socket.streams.set(stream.id, stream);
        const blocked = stream.cb.onfirewall.call(stream.ctx, socket.ctx, port, address, family);
        if (blocked === 1 || blocked === true) {
            if (!stream.associated && stream.socket === socket) {
                stream.socket = null;
                socket.streams.delete(stream.id);
                stream.remoteId = 0;
                stream.remotePort = 0;
                stream.remoteHost = '';
                stream.remoteFamily = 0;
            }
            return false;
        }
        return true;
    }

    /** The peer's ack field and SACK extension acknowledge our DATA packets. */
    function processAck(stream: StreamState, frame: Frame): boolean {
        /* native: `if (seq_compare(stream->seq, ack) < 0) return 1;` */
        if (seqCompare(stream.seq, frame.ack) < 0) return false;
        if (seqCompare(frame.ack, stream.remoteAcked) >= 0) stream.rwnd = frame.rwnd;
        for (let seq = stream.remoteAcked, n = 0;
            seqCompare(seq, frame.ack) < 0 && n < MAX_ACK_SCAN;
            seq = (seq + 1) >>> 0, n++) {
            ackSeq(stream, seq);
        }
        if (seqCompare(frame.ack, stream.remoteAcked) > 0) stream.remoteAcked = frame.ack;
        for (let i = 0, n = 0; i < frame.sacks.length; i++) {
            const range = frame.sacks[i];
            if (seqDiff(range.end, stream.seq) > 0 || seqDiff(range.start, range.end) >= 0) continue;
            for (let seq = range.start; seqCompare(seq, range.end) < 0 && n++ < MAX_ACK_SCAN; seq = (seq + 1) >>> 0) {
                ackSeq(stream, seq);
            }
        }
        pumpWrites(stream);
        return true;
    }

    /** Deliver one in-order inbound DATA/END packet to streamx. */
    function deliverInbound(stream: StreamState, frame: Frame, udx: UdxState): void {
        const len = frame.length;
        if ((frame.type & (TYPE_DATA | TYPE_END)) !== 0) stream.ack = (stream.ack + 1) >>> 0;
        if ((frame.type & TYPE_END) !== 0) {
            if (len > 0) {
                ensureData(stream, len);
                stream.dataBuffer.set(frame.payload, 0);
            }
            stream.cb.onend.call(stream.ctx, len);
            adoptData(stream, undefined);
            /* ACK the EOF before detaching, as native send_ack() does. */
            sendAck(stream);
            closeStream(stream, 0);
            return;
        }
        if ((frame.type & TYPE_DATA) !== 0 && len > 0) {
            ensureData(stream, len);
            stream.dataBuffer.set(frame.payload, 0);
            adoptData(stream, stream.cb.ondata.call(stream.ctx, len), len);
        }
        void udx;
    }

    /** Deliver contiguous packets held out of order. */
    function drainOutOfOrder(stream: StreamState, udx: UdxState): void {
        for (let n = 0; n < MAX_OUT_OF_ORDER; n++) {
            const frame = stream.outOfOrder.get(stream.ack);
            if (frame === undefined) return;
            stream.outOfOrder.delete(stream.ack);
            deliverInbound(stream, frame, udx);
            if (stream.closed) return;
        }
    }

    /**
     * libudx process_packet (:1750) calls relay_packet (:1598-1634) before any
     * ack or data handling. relay_packet rewrites ONLY the header's remote_id
     * (bytes 4..7, `uint32_t *h; h[1] = ...relay->remote_id`) and sends the same
     * datagram from relay->socket to relay->remote_addr. seq, ack, rwnd,
     * data_offset, the SACK extension and the payload stay byte-identical; the
     * relaying stream's ack is not advanced and no ACK is emitted. Like libudx's
     * relay_packet, its outbound packet seq is raised to the forwarded seq.
     */
    function forwardRelay(stream: StreamState, frame: Frame, bytes: Uint8Array): void {
        const relay = stream.relayTo;
        if (relay === null) return;
        if (frame.length > MAX_FRAME_PAYLOAD || bytes.byteLength > HEADER_SIZE + MAX_FRAME_PAYLOAD) {
            closeStream(stream, frameTooLarge());
            return;
        }
        if (relay.closed || relay.socket === null || relay.socket.closed) return;
        if (seqCompare(frame.seq, stream.seq) > 0) stream.seq = frame.seq;
        const forwarded = bytes.slice();
        new DataView(forwarded.buffer).setUint32(4, relay.remoteId >>> 0, true);
        sendDatagram(relay.socket, relay.remoteHost || '127.0.0.1', relay.remotePort, forwarded);
        if ((frame.type & TYPE_CLOSE) !== 0) closeStream(stream, 0);
    }

    function deliverFrame(socket: SocketState, frame: Frame, bytes: Uint8Array, address: string, port: number, family: number): void {
        const udx = socket.udx;
        /* native process_packet: `udx_stream_entry_get(udx, local_id)` where
           local_id is the header's remote_id. There is no source id to check. */
        const stream = udx.streamsById.get(frame.destination);
        if (stream === undefined || stream.closed) return;
        if (stream.relayTo !== null) {
            /* Before the socket/sender identity checks, as native does. */
            forwardRelay(stream, frame, bytes);
            return;
        }
        if (stream.socket === null) {
            if (!adoptBeforeConnect(stream, socket, frame, address, port, family)) return;
        } else if (stream.socket !== socket) {
            /* The stream was connected on another socket; only its own socket delivers. */
            return;
        }
        /* The sender's address must be the stream's associated remote. */
        if (normalizedHost(address) !== normalizedHost(stream.remoteHost) || number(port) !== stream.remotePort) return;
        const len = frame.length;
        if (len > MAX_FRAME_PAYLOAD) {
            closeStream(stream, frameTooLarge());
            return;
        }
        const isData = (frame.type & (TYPE_DATA | TYPE_END)) !== 0;
        const firstPacket = isData && !stream.received;
        stream.remoteSeq = frame.seq;
        if (isData) stream.received = true;
        if ((frame.type & TYPE_HEARTBEAT) !== 0) {
            /* native: `if (is_probe) { send_ack(stream); return 1; }` */
            sendAck(stream);
            return;
        }
        if ((frame.type & TYPE_MSG) !== 0) {
            ensureMessage(udx, len, stream.ctx, stream.cb.reallocMessage);
            udx.messageBuffer.set(frame.payload, 0);
            adoptMessage(udx, stream.cb.onmessage.call(stream.ctx, len), stream.ctx, stream.cb.reallocMessage, len);
        }
        if ((frame.type & TYPE_CLOSE) !== 0) {
            /* native: close_stream(stream, UV_ECONNRESET) on DESTROY. */
            closeStream(stream, 0);
            return;
        }
        if ((frame.type & (TYPE_DATA | TYPE_END)) !== 0) {
            const order = seqCompare(frame.seq, stream.ack);            if (order > 0 && firstPacket && stream.ack === 0 && stream.outOfOrder.size === 0) {
                /* Native lets a resumed/holepunched stream start at a negotiated
                   ack (`udx_stream_set_ack`), so adopt the first observed seq
                   rather than inventing a gap we never saw. Later gaps are SACKed. */
                stream.ack = frame.seq;
            }
            if (order < 0 || (order > 0 && stream.outOfOrder.size >= MAX_OUT_OF_ORDER)) {
                /* Duplicate or a gap we cannot buffer: a prompt ACK (with SACK
                   ranges) makes the peer retransmit instead of spinning its RTO. */
                scheduleAck(stream);
            } else if (order > 0) {
                if (!stream.outOfOrder.has(frame.seq)) stream.outOfOrder.set(frame.seq, frame);
                drainOutOfOrder(stream, udx);
                scheduleAck(stream);
            } else {
                deliverInbound(stream, frame, udx);
                if (!stream.closed) drainOutOfOrder(stream, udx);
                if (!stream.closed) scheduleAck(stream);
            }
        }
        if (stream.closed) return;
        /* native process_packet handles the peer's ack / SACK extension after the
           DATA, END, MESSAGE and DESTROY paths (:1836-1945). */
        processAck(stream, frame);
    }

    /** The onMessage callback host.udp.bind delivers on a host macrotask. */
    function onSocketMessage(socket: SocketState, bytes: Uint8Array, address: string, port: number): void {
        if (socket.closed) return;
        const from = typeof address === 'string' ? address : '127.0.0.1';
        const family = from.indexOf(':') >= 0 ? 6 : 4;
        try {
            if (isFramed(bytes)) {
                const frame = decodeFrame(bytes);
                if (frame !== null) deliverFrame(socket, frame, bytes, from, port, family);
                return;
            }
            const udx = socket.udx;
            const len = bytes.byteLength;
            if (len > MAX_FRAME_PAYLOAD) return;
            ensureMessage(udx, len, socket.ctx, socket.reallocMessage);
            udx.messageBuffer.set(bytes, 0);
            adoptMessage(udx, socket.onmessage.call(socket.ctx, len, port, from, family), socket.ctx, socket.reallocMessage, len);
        } catch (error) {
            /* A throwing JS callback must not escape the host delivery target. */
        }
    }

    const functions: Record<string, BindingFunction> = {
        udx_napi_init(udxHandle, buffer) {
            const state = udxState(udxHandle);
            state.messageBuffer = bufferOf(buffer) ?? freshMessage();
            state.streamsById.clear();
            state.timers.clear();
        },

        udx_napi_socket_init(udxHandle, socketHandle, ctx, onsend, onmessage, onclose, reallocMessage) {
            const udx = udxState(udxHandle);
            const state: SocketState = {
                udx,
                ctx,
                onsend: callback(onsend),
                onmessage: callback(onmessage),
                onclose: callback(onclose),
                reallocMessage: callback(reallocMessage),
                binding: null,
                host: '',
                family: 0,
                port: 0,
                ttl: 0,
                recvBufferSize: RECV_BUFFER_SIZE,
                sendBufferSize: SEND_BUFFER_SIZE,
                streams: new Map(),
                closed: false,
                timers: new Deferred(),
            };
            reg.sockets.set(handleOf(socketHandle), state);
        },

        /* Returns the actual (hub-assigned) port. lib/socket.js tries '::'/6 first and falls back
           to '0.0.0.0'/4 when IPv6 is unavailable; the virtual hub and the gateway UDP6 arm
           both support IPv6, so the family is honoured instead of refused. */
        udx_napi_socket_bind(socketHandle, port, address, family, flags) {
            const socket = socketState(socketHandle);
            if (socket === null) throw new Error('Socket not initialized');
            const hostText = text(address);
            const familyValue = number(family) === 6 || hostText.indexOf(':') >= 0 ? 6 : 4;
            /* lib/socket.js probes '::'/6 before falling back to '0.0.0.0'/4; refuse only that
               wildcard probe so the guest's normal IPv4 DHT socket keeps its existing path.
               An explicit IPv6 literal (::1, a ULA/global address) binds the IPv6 arm. */
            if (familyValue === 6 && (hostText === '::' || hostText === '')) {
                throw new Error('EAFNOSUPPORT: the IPv6 wildcard has no route in this container');
            }
            const binding = host.udp.bind(familyValue === 6 ? 'IPv6' : 'IPv4', hostText, number(port), (bytes, from, fromPort) => {
                onSocketMessage(socket, bytesOf(bytes), from, fromPort);
            });
            socket.binding = binding;
            socket.host = hostText;
            socket.family = familyValue;
            socket.port = binding.port;
            return socket.port;
        },

        udx_napi_socket_set_ttl(socketHandle, ttl) {
            const socket = socketState(socketHandle);
            if (socket) socket.ttl = number(ttl);
        },

        udx_napi_socket_get_recv_buffer_size(socketHandle) {
            const socket = socketState(socketHandle);
            return socket ? socket.recvBufferSize : RECV_BUFFER_SIZE;
        },

        udx_napi_socket_set_recv_buffer_size(socketHandle, size) {
            const socket = socketState(socketHandle);
            if (socket) socket.recvBufferSize = number(size);
            return number(size);
        },

        udx_napi_socket_get_send_buffer_size(socketHandle) {
            const socket = socketState(socketHandle);
            return socket ? socket.sendBufferSize : SEND_BUFFER_SIZE;
        },

        udx_napi_socket_set_send_buffer_size(socketHandle, size) {
            const socket = socketState(socketHandle);
            if (socket) socket.sendBufferSize = number(size);
            return number(size);
        },

        udx_napi_socket_set_membership() {
            /* The UDP association has no multicast groups. */
            return 0;
        },

        udx_napi_socket_send_ttl(socketHandle, reqHandle, id, buffer, port, address, family, ttl) {
            const socket = socketState(socketHandle);
            const rid = number(id);
            /* TTL is recorded for parity; the browser WebSocket relay has no IP TTL to set. */
            if (socket) socket.ttl = number(ttl);
            const sent = sendDatagram(socket, address, port, bytesOf(buffer));
            if (socket) socket.timers.later(() => socket.onsend.call(socket.ctx, rid, sent ? 0 : -1));
        },

        udx_napi_socket_close(socketHandle) {
            const socket = socketState(socketHandle);
            if (socket === null || socket.closed) return;
            socket.closed = true;
            if (socket.binding !== null) {
                try { host.udp.close(socket.binding); } catch (error) { /* already released */ }
                socket.binding = null;
            }
            socket.streams.clear();
            /* Pending send callbacks still fire (with their recorded status) so a
               socket.send() promise is never left unresolved; they are one-shot
               and Deferred drops each id as it fires. */
            socket.timers.later(() => socket.onclose.call(socket.ctx));
        },

        udx_napi_stream_init(udxHandle, streamHandle, id, framed, ctx, ...callbacks) {
            const udx = udxState(udxHandle);
            const cb: StreamCallbacks = {
                ondata: callback(callbacks[0]),
                onend: callback(callbacks[1]),
                ondrain: callback(callbacks[2]),
                onack: callback(callbacks[3]),
                onsend: callback(callbacks[4]),
                onmessage: callback(callbacks[5]),
                onclose: callback(callbacks[6]),
                onfirewall: callback(callbacks[7]),
                onremotechanged: callback(callbacks[8]),
                reallocData: callback(callbacks[9]),
                reallocMessage: callback(callbacks[10]),
            };
            const localId = number(id) >>> 0;
            const state: StreamState = {
                udx,
                ctx,
                id: localId,
                framed: number(framed) !== 0,
                cb,
                dataBuffer: freshMessage(),
                socket: null,
                remoteId: 0,
                remoteHost: '',
                remotePort: 0,
                remoteFamily: 0,
                seq: 0,
                ack: 0,
                remoteSeq: 0,
                rwnd: DEFAULT_RWND_MAX,
                remoteAcked: 0,
                inflightBytes: 0,
                packets: new Map(),
                pending: new Map(),
                queued: [],
                outOfOrder: new Map(),
                received: false,
                ackScheduled: false,
                heartbeatScheduled: false,
                associated: false,
                relayTo: null,
                closed: false,
                timers: new Deferred(),
            };
            reg.streams.set(handleOf(streamHandle), state);
            udx.streamsById.set(localId, state);
        },

        udx_napi_stream_set_seq(streamHandle, seq) {
            const stream = streamState(streamHandle);
            if (stream) {
                stream.seq = number(seq) >>> 0;
                /* native udx_stream_set_seq also sets remote_acked. */
                stream.remoteAcked = stream.seq;
            }
        },

        udx_napi_stream_set_ack(streamHandle, ack) {
            const stream = streamState(streamHandle);
            if (stream) stream.ack = number(ack) >>> 0;
        },

        udx_napi_stream_set_keepalive() {
            /* Keepalive probes are not needed on the witnessed path: a pure ACK
               is sent for every inbound DATA and every HEARTBEAT. */
        },

        udx_napi_stream_get_bw() {
            return 0;
        },

        udx_napi_stream_set_mode() {
            /* Interactive/non-interactive framing modes are one mode here. */
        },

        udx_napi_stream_connect(streamHandle, socketHandle, remoteId, port, address, family) {
            const stream = streamState(streamHandle);
            const socket = socketState(socketHandle);
            if (stream === null || socket === null) return;
            associate(stream, socket, number(remoteId) >>> 0, number(port), text(address), number(family));
        },

        udx_napi_stream_change_remote(streamHandle, socketHandle, remoteId, port, address, family) {
            const stream = streamState(streamHandle);
            const socket = socketState(socketHandle);
            if (stream === null || socket === null) return;
            associate(stream, socket, number(remoteId) >>> 0, number(port), text(address), number(family));
            stream.timers.later(() => stream.cb.onremotechanged.call(stream.ctx));
        },

        udx_napi_stream_relay_to(streamHandle, destinationHandle) {
            const stream = streamState(streamHandle);
            const destination = streamState(destinationHandle);
            if (stream === null || destination === null) return 0;
            /* libudx udx_stream_relay_to (:2820-2831) refuses a stream that is
               already relaying and a closed destination. Self-relay and chains
               longer than a reciprocal pair are refused so a forwarded datagram
               cannot loop; blind-relay/index.js:307 pairs exactly two streams
               (A -> B and B -> A), which is the one cycle that is allowed. */
            if (stream === destination || stream.closed || destination.closed || stream.relayTo !== null) return 0;
            if (destination.relayTo !== stream) {
                let at: StreamState | null = destination;
                for (let n = 0; at !== null && n < MAX_RELAY_CHAIN; n++) {
                    if (at === stream || at.closed) return 0;
                    at = at.relayTo;
                }
                if (at !== null) return 0;
            }
            stream.relayTo = destination;
            return 0;
        },

        udx_napi_stream_send(streamHandle, reqHandle, id, buffer) {
            const stream = streamState(streamHandle);
            if (stream === null) return 0;
            const rid = number(id);
            const payload = bytesOf(buffer);
            if (payload.byteLength > MAX_FRAME_PAYLOAD) { closeStream(stream, frameTooLarge()); return 0; }
            /* native udx_stream_send: MESSAGE header, no seq consumed. */
            if (!stream.closed) sendPacket(stream, stream.seq, TYPE_MSG, payload);
            stream.timers.later(() => stream.cb.onsend.call(stream.ctx, rid, 0));
            return 0;
        },

        udx_napi_stream_recv_start(streamHandle, buffer) {
            const stream = streamState(streamHandle);
            if (stream) stream.dataBuffer = bufferOf(buffer) ?? freshMessage();
        },

        udx_napi_stream_write(streamHandle, reqHandle, id, buffer) {
            const stream = streamState(streamHandle);
            if (stream === null) return 1;
            if (!stream.closed && !queueWrite(stream, number(id), TYPE_DATA, bytesOf(buffer))) {
                closeStream(stream, frameTooLarge());
            }
            return 1;
        },

        udx_napi_stream_writev(streamHandle, reqHandle, id, buffers) {
            const stream = streamState(streamHandle);
            if (stream === null) return 1;
            const payload = joinBuffers(Array.isArray(buffers) ? buffers : []);
            if (!stream.closed && !queueWrite(stream, number(id), TYPE_DATA, payload)) {
                closeStream(stream, frameTooLarge());
            }
            return 1;
        },

        udx_napi_stream_write_sizeof(size) {
            const count = Math.max(1, Math.floor(number(size)) || 1);
            return WRITE_HANDLE_SIZE + 8 * count;
        },

        udx_napi_stream_write_end(streamHandle, reqHandle, id, buffer) {
            const stream = streamState(streamHandle);
            if (stream === null) return 1;
            if (!stream.closed && !queueWrite(stream, number(id), TYPE_END, bytesOf(buffer))) {
                closeStream(stream, frameTooLarge());
            }
            return 1;
        },

        udx_napi_stream_destroy(streamHandle) {
            const stream = streamState(streamHandle);
            if (stream === null) return 0;
            if (!stream.closed && stream.relayTo === null) {
                /* native udx_stream_destroy writes the header with the current
                   seq, then increments it; DESTROY consumes a seq but no DATA.
                   A relayed stream is closed locally with NO DESTROY and NO seq bump. */
                const seq = stream.seq;
                sendPacket(stream, seq, TYPE_CLOSE, new Uint8Array(0));
                stream.seq = (stream.seq + 1) >>> 0;
            }
            closeStream(stream, 0);
            return 0;
        },

        /* IP literals still resolve locally; a hostname is resolved by host.udp.lookup, the
           guest's gateway-aware DNS path. A name DNS cannot answer keeps getaddrinfo's
           EAI_NONAME refusal rather than turning into an unhandled rejection. */
        udx_napi_lookup(udxHandle, req, hostname, family, ctx, onlookup) {
            const cb = callback(onlookup);
            const timers = udxState(udxHandle).timers;
            const name = text(hostname);
            const wanted = number(family);
            const literal = ipFamily(name);
            if (literal !== 0 && (wanted === 0 || wanted === literal)) {
                timers.later(() => cb.call(ctx, null, name, wanted !== 0 ? wanted : literal));
                return;
            }
            if (literal !== 0) {
                /* A literal of the wrong family is not a name the resolver can answer. */
                timers.later(() => cb.call(ctx, lookupNoname(name), null, 0));
                return;
            }
            try {
                host.udp.lookup(name, wanted, (error, resolvedHost, resolvedFamily) => {
                    const failure = error === null || error === undefined ? null : lookupNoname(name, error);
                    /* The same one-shot guest macrotask discipline as every other callback. */
                    timers.later(() => cb.call(ctx, failure, resolvedHost, resolvedFamily));
                });
            } catch (error) {
                timers.later(() => cb.call(ctx, lookupNoname(name, error), null, 0));
            }
        },

        udx_napi_interface_event_init(udxHandle, handle, ctx, onevent, onclose) {
            const state: WatcherState = {
                ctx,
                onevent: callback(onevent),
                onclose: callback(onclose),
                started: false,
                closed: false,
                timers: new Deferred(),
            };
            reg.watchers.set(handleOf(handle), state);
        },

        udx_napi_interface_event_start(handle) {
            const watcher = watcherState(handle);
            if (watcher) watcher.started = true;
        },

        udx_napi_interface_event_stop(handle) {
            const watcher = watcherState(handle);
            if (watcher) {
                watcher.started = false;
                /* A close already scheduled must still fire for events.once(). */
                if (!watcher.closed) watcher.timers.clear();
            }
        },

        udx_napi_interface_event_close(handle) {
            const watcher = watcherState(handle);
            if (watcher === null || watcher.closed) return;
            watcher.closed = true;
            watcher.started = false;
            watcher.timers.clear();
            /* After events.once(this, 'close') in network-interfaces.js destroy(). */
            watcher.timers.later(() => watcher.onclose.call(watcher.ctx));
        },

        udx_napi_interface_event_get_addrs() {
            return [{ name: 'lo', host: '127.0.0.1', family: 4, internal: true }];
        },
    };

    return functions;
}
