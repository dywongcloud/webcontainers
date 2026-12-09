/**
 * The REAL native UDX packet format (libudx `include/udx.h`, `src/udx.c:286-330`
 * `udx_write_header`, `src/udx.c:1690-1830` `process_packet`). A datagram that
 * belongs to a UDX stream starts with this 20-byte header, little endian:
 *
 *   0      magic 0xff
 *   1      version 0x01
 *   2      type bitmask (DATA 1 | END 2 | SACK 4 | MESSAGE 8 | DESTROY 16 | HEARTBEAT 32)
 *   3      data_offset (u8): bytes of SACK extension / in-band padding at the
 *          start of the payload; DATA/MESSAGE payload follows them
 *   4..7   remote_id: the DESTINATION stream's local id (the sender's own id
 *          is NOT on the wire; native looks up `local_id = remote_id`)
 *   8..11  rwnd: the sender's advertised receive window, in bytes
 *   12..15 seq: the sender's next DATA packet sequence (current packet for DATA)
 *   16..19 ack: the sender's next expected inbound DATA sequence
 *
 * `seq`/`ack` are u32 sequence numbers with wrapping comparisons. Every DATA
 * packet (including an END packet, whose payload may be empty) consumes exactly
 * one seq; pure ACK, SACK, MESSAGE, DESTROY and HEARTBEAT packets do not.
 * SACK extension bytes are pairs of u32 (start, end) at the start of the
 * payload, bounded by `data_offset` (or by the whole payload when a pure SACK
 * packet carries them with data_offset 0, as native `send_ack` does).
 *
 * A datagram without the magic/version is a raw dht-rpc message and goes to the
 * socket's own 'message' event untouched. `MAX_FRAME_PAYLOAD` bounds ONE frame;
 * the shim fails closed with ERR_OWC_UDX_FRAME_TOO_LARGE instead of dropping it.
 *
 * `buildFrame` keeps W22's argument list as a compatibility helper for the
 * offline shim checks; `source` is accepted but is NOT encodable (native has no
 * source id field), and ACK/RWND can be supplied through `options`.
 */

export const MAGIC = 0xff;
export const VERSION = 1;
/** Legacy W22 names, retained as data about the magic bytes. */
export const MAGIC_0 = MAGIC;
export const MAGIC_1 = VERSION;
export const MAGIC_2 = 0;
export const MAGIC_3 = 0;

export const HEADER_SIZE = 20;
/** Bound on one frame's payload: larger payloads are refused, never silently dropped. */
export const MAX_FRAME_PAYLOAD = 1024 * 1024;

export const TYPE_DATA = 0x01;
export const TYPE_END = 0x02;
export const TYPE_SACK = 0x04;
export const TYPE_MSG = 0x08;
export const TYPE_CLOSE = 0x10; // DESTROY
export const TYPE_HEARTBEAT = 0x20;
export const TYPE_ACK = 0; // native sends a pure ACK as type 0 (or SACK)

/** UDX_DEFAULT_RWND_MAX, the receive window native advertises by default. */
export const DEFAULT_RWND_MAX = 4 * 1024 * 1024;
/** libudx UDX_MAX_SACKS = 50 (src/internal.h:10); a SACK-only ACK carries them with data_offset 0. */
export const MAX_SACK_PAIRS = 50;
/** 1200 - (20 IPv4 + 8 UDP + 20 UDX), the base-MTU DATA payload room. */
export const MAX_DATA_PAYLOAD = 1152;

export interface SackRange {
    start: number;
    end: number;
}

export interface Frame {
    type: number;
    /** remote_id: the receiving stream's local id. */
    destination: number;
    /** Not on the wire. Kept for the W22 offline helper's signature. */
    source: number;
    seq: number;
    ack: number;
    rwnd: number;
    dataOffset: number;
    sacks: SackRange[];
    length: number;
    payload: Uint8Array;
}

export interface Packet {
    type: number;
    destination: number;
    seq: number;
    ack: number;
    rwnd: number;
    /** SACK ranges; when present on a DATA/MESSAGE packet, data_offset is set. */
    sacks?: readonly SackRange[];
    payload?: Uint8Array;
}

/** A non-copying Uint8Array view of a typed array, DataView or ArrayBuffer. */
export function bytesOf(value: unknown): Uint8Array {
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return new Uint8Array(0);
}

/** A typed array the JS callback returned; null when it returned no view. */
export function bufferOf(value: unknown): Uint8Array | null {
    if (!ArrayBuffer.isView(value)) return null;
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

/** Native `seq_diff`: u32 subtraction interpreted as a signed 32-bit difference. */
export function seqDiff(a: number, b: number): number {
    return (a - b) | 0;
}

/** Native `seq_compare`: wrapping u32 order. */
export function seqCompare(a: number, b: number): number {
    const d = seqDiff(a, b);
    return d < 0 ? -1 : d > 0 ? 1 : 0;
}

export function isFramed(bytes: Uint8Array): boolean {
    return bytes.byteLength >= HEADER_SIZE && bytes[0] === MAGIC && bytes[1] === VERSION;
}

export function decodeFrame(bytes: Uint8Array): Frame | null {
    if (!isFramed(bytes)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const type = bytes[2];
    const dataOffset = bytes[3];
    const payload = bytes.subarray(HEADER_SIZE);
    const sacks: SackRange[] = [];
    if (type & TYPE_SACK) {
        /* native: header_len = (data_offset > 0 && data_offset < payload_len)
           ? data_offset : payload_len; nsack_blocks = header_len / 8 */
        const headerLen = dataOffset > 0 && dataOffset < payload.byteLength
            ? dataOffset
            : payload.byteLength;
        const count = Math.min(Math.floor(headerLen / 8), MAX_SACK_PAIRS);
        for (let i = 0; i < count; i++) {
            sacks.push({ start: view.getUint32(HEADER_SIZE + i * 8, true), end: view.getUint32(HEADER_SIZE + i * 8 + 4, true) });
        }
    }
    /* native: `if (data_offset) { if (data_offset > buf_len) return 1; buf += data_offset; }` */
    if (dataOffset > payload.byteLength) return null;
    const body = dataOffset > 0 ? payload.subarray(dataOffset) : payload;
    return {
        type,
        destination: view.getUint32(4, true),
        source: 0,
        seq: view.getUint32(12, true),
        ack: view.getUint32(16, true),
        rwnd: view.getUint32(8, true),
        dataOffset,
        sacks,
        length: body.byteLength,
        payload: body,
    };
}

/** Encode one native UDX datagram. Callers enforce MAX_FRAME_PAYLOAD. */
export function buildPacket(packet: Packet): Uint8Array {
    const sacks = (packet.sacks ?? []).slice(0, MAX_SACK_PAIRS);
    const ext = sacks.length * 8;
    const payload = packet.payload ?? new Uint8Array(0);
    /* Pure SACK ACKs use data_offset 0, as native send_ack() does. */
    const dataOffset = ext > 0 && (packet.type & (TYPE_DATA | TYPE_END | TYPE_MSG)) !== 0 ? ext : 0;
    const frame = new Uint8Array(HEADER_SIZE + ext + payload.byteLength);
    frame[0] = MAGIC;
    frame[1] = VERSION;
    frame[2] = packet.type & 0xff;
    frame[3] = dataOffset;
    const view = new DataView(frame.buffer);
    view.setUint32(4, packet.destination >>> 0, true);
    view.setUint32(8, packet.rwnd >>> 0, true);
    view.setUint32(12, packet.seq >>> 0, true);
    view.setUint32(16, packet.ack >>> 0, true);
    for (let i = 0; i < sacks.length; i++) {
        view.setUint32(HEADER_SIZE + i * 8, sacks[i].start >>> 0, true);
        view.setUint32(HEADER_SIZE + i * 8 + 4, sacks[i].end >>> 0, true);
    }
    frame.set(payload, HEADER_SIZE + ext);
    return frame;
}

/** W22-compatible helper: source is accepted but not encoded (no such field). */
export function buildFrame(
    type: number,
    destination: number,
    source: number,
    seq: number,
    payload: Uint8Array,
    options: { ack?: number; rwnd?: number } = {},
): Uint8Array {
    void source;
    return buildPacket({
        type,
        destination,
        seq,
        ack: options.ack ?? 0,
        rwnd: options.rwnd ?? DEFAULT_RWND_MAX,
        payload,
    });
}

export function joinBuffers(buffers: readonly unknown[]): Uint8Array {
    let size = 0;
    const views: Uint8Array[] = [];
    for (let i = 0; i < buffers.length; i++) {
        const view = bytesOf(buffers[i]);
        views.push(view);
        size += view.byteLength;
    }
    const joined = new Uint8Array(size);
    let at = 0;
    for (let i = 0; i < views.length; i++) {
        joined.set(views[i], at);
        at += views[i].byteLength;
    }
    return joined;
}
