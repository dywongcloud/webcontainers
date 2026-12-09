/**
 * The 33 functions of udx-native 1.22.3's Node-API binding (binding.cc:1798-1830)
 * in JavaScript, over the UDP surface of NAPI_HOST (bind/send/close/lookup).
 *
 * Scope: UDP over the guest hub, with names resolved by the guest's DNS path. Raw datagrams (dht-rpc) go straight to
 * the UDXSocket 'message' event. Datagrams with the OWCU magic carry this shim's
 * own stream framing (see frames.ts); both ends of a stream are this shim, so
 * there is NO native UDX wire interop, congestion control, retransmission,
 * holepunching or relay. The guest UDP hub is lossless, so an ack callback is
 * deferred after a send instead of being driven by a received packet.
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
    HEADER_SIZE,
    MAX_FRAME_PAYLOAD,
    TYPE_CLOSE,
    TYPE_DATA,
    TYPE_END,
    TYPE_MSG,
    bufferOf,
    buildFrame,
    bytesOf,
    decodeFrame,
    isFramed,
    joinBuffers,
    type Frame,
} from './frames';
import {
    Deferred,
    createRegistry,
    handleOf,
    type Callback,
    type NapiHost,
    type SocketState,
    type StreamCallbacks,
    type StreamState,
    type UdxState,
    type WatcherState,
} from './state';

export type BindingFunction = (...args: unknown[]) => unknown;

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
        const error = new Error('OWCU frame exceeds the bounded in-container payload size');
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
            /* A destination the loopback hub has no route to (or an unbound sender)
               is a dropped datagram, as UDP is; never throw out of a capability. */
            return false;
        }
    }

    function sendFrame(stream: StreamState, type: number, payload: Uint8Array): boolean {
        const socket = stream.socket;
        if (socket === null || payload.byteLength > MAX_FRAME_PAYLOAD) return false;
        stream.seq++;
        const frame = buildFrame(type, stream.remoteId, stream.id, stream.seq, payload);
        return sendDatagram(socket, stream.remoteHost || '127.0.0.1', stream.remotePort, frame);
    }

    /** Removes the stream from every registry, then schedules _onclose exactly once. */
    function closeStream(stream: StreamState, err: number | Error): void {
        if (stream.closed) return;
        stream.closed = true;
        if (stream.socket !== null) {
            stream.socket.streams.delete(stream.id);
            stream.socket = null;
        }
        stream.udx.streamsById.delete(stream.id);
        /* Ack and send completions are pending macrotasks on this same Deferred. Run them before
           teardown so lib/stream.js frees its write requests and settles flush()/send() promises;
           cancelling them here would leave those promises hanging. */
        stream.timers.flush();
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
    }

    /**
     * A frame for a stream that has not connected yet: hyperdht's firewall hook
     * is what calls stream.connect(), so adopt the sender's rinfo first, then let
     * _onfirewall decide (1 blocks, 0 allows), then deliver the frame through
     * whichever socket connect() selected.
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

    function deliverFrame(socket: SocketState, frame: Frame, address: string, port: number, family: number): void {
        const udx = socket.udx;
        const stream = udx.streamsById.get(frame.destination);
        if (stream === undefined || stream.closed) return;
        if (stream.remoteId !== 0 && stream.remoteId !== frame.source) return;
        if (stream.socket === null) {
            if (!adoptBeforeConnect(stream, socket, frame, address, port, family)) return;
        } else if (stream.socket !== socket) {
            /* The stream was connected on another socket; only its own socket delivers. */
            return;
        }
        const len = frame.length;
        if (len > MAX_FRAME_PAYLOAD) {
            closeStream(stream, frameTooLarge());
            return;
        }
        switch (frame.type) {
            case TYPE_DATA: {
                if (len === 0) break;
                ensureData(stream, len);
                stream.dataBuffer.set(frame.payload, 0);
                adoptData(stream, stream.cb.ondata.call(stream.ctx, len), len);
                break;
            }
            case TYPE_END: {
                if (len > 0) {
                    ensureData(stream, len);
                    stream.dataBuffer.set(frame.payload, 0);
                }
                stream.cb.onend.call(stream.ctx, len);
                adoptData(stream, undefined);
                closeStream(stream, 0);
                break;
            }
            case TYPE_MSG: {
                ensureMessage(udx, len, stream.ctx, stream.cb.reallocMessage);
                udx.messageBuffer.set(frame.payload, 0);
                adoptMessage(udx, stream.cb.onmessage.call(stream.ctx, len), stream.ctx, stream.cb.reallocMessage, len);
                break;
            }
            case TYPE_CLOSE: {
                closeStream(stream, 0);
                break;
            }
            default: {
                /* ACK and HELLO are reserved: the lossless hub needs no ack path. */
                break;
            }
        }
    }

    /** The onMessage callback host.udp.bind delivers on a host macrotask. */
    function onSocketMessage(socket: SocketState, bytes: Uint8Array, address: string, port: number): void {
        if (socket.closed) return;
        const from = typeof address === 'string' ? address : '127.0.0.1';
        const family = from.indexOf(':') >= 0 ? 6 : 4;
        try {
            if (isFramed(bytes)) {
                const frame = decodeFrame(bytes);
                if (frame !== null) deliverFrame(socket, frame, from, port, family);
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

        /* Returns the actual (hub-assigned) port. lib/socket.js tries '::'/6 first
           and catches, then binds '0.0.0.0'/4; refusing IPv6 keeps that fallback. */
        udx_napi_socket_bind(socketHandle, port, address, family, flags) {
            const socket = socketState(socketHandle);
            if (socket === null) throw new Error('Socket not initialized');
            const hostText = text(address);
            if (number(family) === 6 || hostText.indexOf(':') >= 0) {
                throw new Error('EAFNOSUPPORT: IPv6 UDP is not available in this container');
            }
            const binding = host.udp.bind('IPv4', hostText, number(port), (bytes, from, fromPort) => {
                onSocketMessage(socket, bytesOf(bytes), from, fromPort);
            });
            socket.binding = binding;
            socket.host = hostText;
            socket.family = 4;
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
            /* The loopback hub has no multicast groups. */
            return 0;
        },

        udx_napi_socket_send_ttl(socketHandle, reqHandle, id, buffer, port, address, family, ttl) {
            const socket = socketState(socketHandle);
            const rid = number(id);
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
                associated: false,
                closed: false,
                timers: new Deferred(),
            };
            reg.streams.set(handleOf(streamHandle), state);
            udx.streamsById.set(localId, state);
        },

        udx_napi_stream_set_seq(streamHandle, seq) {
            const stream = streamState(streamHandle);
            if (stream) stream.seq = number(seq) >>> 0;
        },

        udx_napi_stream_set_ack(streamHandle, ack) {
            const stream = streamState(streamHandle);
            if (stream) stream.ack = number(ack) >>> 0;
        },

        udx_napi_stream_set_keepalive() {
            /* No keepalive: the hub has no loss and no idle timeout. */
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

        udx_napi_stream_relay_to() {
            /* Relaying is not on the witnessed direct path; bounded no-op. */
            return 0;
        },

        udx_napi_stream_send(streamHandle, reqHandle, id, buffer) {
            const stream = streamState(streamHandle);
            if (stream === null) return 0;
            const rid = number(id);
            if (!stream.closed && !sendFrame(stream, TYPE_MSG, bytesOf(buffer))) { closeStream(stream, frameTooLarge()); return 0; }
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
            const rid = number(id);
            if (!stream.closed && !sendFrame(stream, TYPE_DATA, bytesOf(buffer))) { closeStream(stream, frameTooLarge()); return 1; }
            stream.timers.later(() => stream.cb.onack.call(stream.ctx, rid));
            return 1;
        },

        udx_napi_stream_writev(streamHandle, reqHandle, id, buffers) {
            const stream = streamState(streamHandle);
            if (stream === null) return 1;
            const rid = number(id);
            const payload = joinBuffers(Array.isArray(buffers) ? buffers : []);
            if (!stream.closed && !sendFrame(stream, TYPE_DATA, payload)) { closeStream(stream, frameTooLarge()); return 1; }
            stream.timers.later(() => stream.cb.onack.call(stream.ctx, rid));
            return 1;
        },

        udx_napi_stream_write_sizeof(size) {
            const count = Math.max(1, Math.floor(number(size)) || 1);
            return HEADER_SIZE + 8 * count;
        },

        udx_napi_stream_write_end(streamHandle, reqHandle, id, buffer) {
            const stream = streamState(streamHandle);
            if (stream === null) return 1;
            const rid = number(id);
            if (!stream.closed && !sendFrame(stream, TYPE_END, bytesOf(buffer))) { closeStream(stream, frameTooLarge()); return 1; }
            stream.timers.later(() => stream.cb.onack.call(stream.ctx, rid));
            return 1;
        },

        udx_napi_stream_destroy(streamHandle) {
            const stream = streamState(streamHandle);
            if (stream === null) return 0;
            if (!stream.closed) sendFrame(stream, TYPE_CLOSE, new Uint8Array(0));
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
