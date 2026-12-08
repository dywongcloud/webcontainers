/**
 * The in-container framing the shim puts on UDP datagrams that belong to a UDX
 * stream. Both ends of a connection are this shim, so this is NOT the native
 * UDX wire format and no interop with a real udx-native peer is claimed.
 *
 * Layout, little endian, 32-byte header:
 *   0..3   magic 'OWCU'
 *   4      version (1)
 *   5      type (DATA/ACK/END/MSG/CLOSE/HELLO)
 *   6..7   flags, reserved
 *   8..11  destination id (the receiving stream's local id)
 *   12..15 source id (the sending stream's local id)
 *   16..19 seq (informational; the hub is lossless)
 *   20..23 payload length
 *   24..31 reserved
 *   32..   payload
 *
 * A datagram without the magic is a raw dht-rpc message and goes to the socket's
 * own 'message' event untouched. The hub is a lossless loopback hub, so ACK,
 * HELLO and retransmission state are not needed: those type values are reserved
 * and received as no-ops.
 */

export const MAGIC_0 = 0x4f; // O
export const MAGIC_1 = 0x57; // W
export const MAGIC_2 = 0x43; // C
export const MAGIC_3 = 0x55; // U

export const VERSION = 1;
export const HEADER_SIZE = 32;
/** Bound on one in-container frame: larger payloads are refused, never silently dropped. */
export const MAX_FRAME_PAYLOAD = 1024 * 1024;

export const TYPE_DATA = 1;
export const TYPE_ACK = 2;
export const TYPE_END = 3;
export const TYPE_MSG = 4;
export const TYPE_CLOSE = 5;
export const TYPE_HELLO = 6;

export interface Frame {
    type: number;
    destination: number;
    source: number;
    seq: number;
    length: number;
    payload: Uint8Array;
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

export function isFramed(bytes: Uint8Array): boolean {
    return bytes.byteLength >= HEADER_SIZE &&
        bytes[0] === MAGIC_0 && bytes[1] === MAGIC_1 &&
        bytes[2] === MAGIC_2 && bytes[3] === MAGIC_3 &&
        bytes[4] === VERSION;
}

export function decodeFrame(bytes: Uint8Array): Frame | null {
    if (!isFramed(bytes)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const length = view.getUint32(20, true);
    if (length !== bytes.byteLength - HEADER_SIZE) return null;
    return {
        type: bytes[5],
        destination: view.getUint32(8, true),
        source: view.getUint32(12, true),
        seq: view.getUint32(16, true),
        length,
        payload: bytes.subarray(HEADER_SIZE),
    };
}

export function buildFrame(
    type: number,
    destination: number,
    source: number,
    seq: number,
    payload: Uint8Array,
): Uint8Array {
    const frame = new Uint8Array(HEADER_SIZE + payload.byteLength);
    frame[0] = MAGIC_0;
    frame[1] = MAGIC_1;
    frame[2] = MAGIC_2;
    frame[3] = MAGIC_3;
    frame[4] = VERSION;
    frame[5] = type;
    const view = new DataView(frame.buffer);
    view.setUint32(8, destination >>> 0, true);
    view.setUint32(12, source >>> 0, true);
    view.setUint32(16, seq >>> 0, true);
    view.setUint32(20, payload.byteLength, true);
    frame.set(payload, HEADER_SIZE);
    return frame;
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
