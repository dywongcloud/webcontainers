/**
 * owc-gw.v1: the wire protocol between a container (the client, in a browser worker) and a gateway (the server, a Node process).
 *
 * One WebSocket carries many streams. Every message is one binary frame:
 *
 *     u8 type | u32 stream (little endian) | payload
 *
 * Stream 0 is the session itself (WELCOME, PING, PONG, session errors). The client opens streams with even ids (2, 4, 6, ...), the
 * server with odd ids (1, 3, 5, ...), so neither side ever has to ask the other for an id. A stream is one TCP connection, one DNS
 * query, one HTTP exchange, or one inbound connection to something the container exposed.
 *
 * Flow control is per stream and per direction, counted in payload bytes: a receiver grants a window (WELCOME announces the initial
 * one for both directions) and sends CREDIT frames as it consumes data; a sender never has more than the granted bytes in flight. A
 * slow reader therefore stalls only its own stream (no head-of-line blocking of the others), and memory on both sides is bounded by
 * window x streams, not by what a fast writer pushes.
 *
 * This file is isomorphic (no Node APIs) and is the single source of truth: packages/core copies it (scripts/build-uplink-protocol.mjs)
 * and a check fails when the copies differ.
 */

export const SUBPROTOCOL = 'owc-gw.v1';
/** A bearer token travels as a second subprotocol, `owc-token.<token>`, so it never appears in a URL or a log line. */
export const TOKEN_SUBPROTOCOL_PREFIX = 'owc-token.';

/**
 * Raw body cap of the buffered fetch endpoint, shared by both ends. The endpoint answers JSON with a
 * base64 body: 4/3 of 11 MiB plus bounded headers and URL fits inside MAX_FETCH_JSON_BYTES, so a
 * response the endpoint accepts can never be refused by the guest's JSON reader. The guest checks
 * the same constant before it sends a request body.
 */
export const MAX_FETCH_BODY_BYTES = 11 * 1024 * 1024;
/** Hard cap on one JSON fetch request or answer, enforced on both sides of the endpoint. */
export const MAX_FETCH_JSON_BYTES = 16 * 1024 * 1024;
/** Hard cap on one FETCH or FETCH_HEAD JSON payload on the streaming wire path. */
export const MAX_FETCH_HEAD_BYTES = 64 * 1024;
/** Hard cap on one relay head (RELAY_OPENED, RELAY_REFRESHED, UDP_CANDIDATE) JSON payload. */
export const MAX_RELAY_HEAD_BYTES = 4096;
export const MAX_RELAY_CANDIDATES = 8;
export const MAX_RELAY_CANDIDATE_UPDATES = 8;
export const MAX_RELAY_PERMISSIONS = 8;
/** Bounded cumulative client capability list; the gateway evicts LIVE permissions at 8. */
export const MAX_RELAY_CHANNELS = 64;
export const MAX_RELAY_STREAMS_PER_PARENT = 1;
export const RELAY_LIFETIME_MIN_MS = 30_000;
export const RELAY_LIFETIME_MAX_MS = 600_000;
export const RELAY_PERMISSION_LIFETIME_MS = 300_000;
export const RELAY_CHANNEL_LIFETIME_MS = 600_000;
export const RELAY_CHANNEL_MIN = 0x4000;
export const RELAY_CHANNEL_MAX = 0x7ffe;
export const RELAY_COMPONENT = 1;
/** Informational bound for an ICE checklist; no gateway decision reads one. */
export const MAX_ICE_PAIRS = 64;

export const Type = {
	// session
	Welcome: 0x81,
	Ping: 0x7e,
	Pong: 0x7f,
	// tcp
	Connect: 0x02,
	Connected: 0x82,
	Data: 0x03,
	Credit: 0x04,
	End: 0x05,
	Close: 0x06,
	Fail: 0x83,
	// dns
	Resolve: 0x10,
	Resolved: 0x90,
	// http: one streaming HTTP exchange. The buffered JSON endpoint at <path>/fetch is a SEPARATE
	// unary route and stays for peers that do not advertise the `fetch` feature. A client opens an
	// even stream with FETCH, sends its request body as DATA frames and then END; the gateway
	// answers FETCH_HEAD once the upstream headers arrive, then the body as DATA frames, then END
	// and a terminal CLOSE(Ok). FAIL(reason, detail) ends either phase. Both directions obey the
	// WELCOME window and CREDIT, so a slow reader stalls only its own exchange.
	Fetch: 0x20,
	FetchHead: 0xa0,
	// udp: one policy-judged UDP association per even stream. The gateway resolves the host ONCE,
	// judges every resolved address, and sends each datagram only to the address it approved. DATA
	// frames carry one outbound datagram each, with the usual window/CREDIT; UDP_FROM carries one
	// inbound datagram together with the remote address and port it came from. No name is re-resolved
	// per datagram, and a reply from an address the policy did not approve is dropped.
	UdpOpen: 0x40,
	UdpOpened: 0xc0,
	UdpFrom: 0xc1,
	// A TURN-like relay allocation is a CHILD of an existing open UDP_OPEN association: it uses
	// the parent's single bound socket and a NEW even stream. 0x41 is reserved for the holepunch
	// lane's UDP_DATA_TTL; the relay open byte is 0x44. Client frames carry only a parent id, a
	// bounded lifetime, an opaque gateway-minted channel and datagram bytes. Candidate priority,
	// foundation and pair priority are INFORMATIONAL data (RFC 8445 5.1.2.2), never authority.
	UdpCandidate: 0xc2,
	RelayOpened: 0xc3,
	RelayFrom: 0xc4,
	RelayRefreshed: 0xc5,
	RelaySend: 0x42,
	RelayRefresh: 0x43,
	RelayOpen: 0x44,
	// inbound
	Expose: 0x30,
	Exposed: 0xb0,
	Unexpose: 0x31,
	Inbound: 0xb1,
	Accept: 0x32,
} as const;

/** Reasons carried by CLOSE and FAIL. The client turns each into the errno code a Node program expects. */
export const Reason = {
	Ok: 0,
	Unknown: 1,
	Voluntary: 2,
	NetworkError: 3,
	Refused: 4,
	Unreachable: 5,
	Timeout: 6,
	NotFound: 7,
	Policy: 8,
	Limit: 9,
	Reset: 10,
	Protocol: 11,
	Unsupported: 12,
	AddressInUse: 13,
	BadRequest: 14,
} as const;

export const ERRNO_CODE: Record<number, string> = {
	[Reason.Unknown]: 'ECONNRESET',
	[Reason.NetworkError]: 'ECONNRESET',
	[Reason.Refused]: 'ECONNREFUSED',
	[Reason.Unreachable]: 'EHOSTUNREACH',
	[Reason.Timeout]: 'ETIMEDOUT',
	[Reason.NotFound]: 'ENOTFOUND',
	[Reason.Policy]: 'EACCES',
	[Reason.Limit]: 'ENOBUFS',
	[Reason.Reset]: 'ECONNRESET',
	[Reason.Protocol]: 'EPROTO',
	[Reason.Unsupported]: 'ENOTSUP',
	[Reason.AddressInUse]: 'EADDRINUSE',
	[Reason.BadRequest]: 'EINVAL',
};

export interface Frame {
	type: number;
	stream: number;
	payload: Uint8Array;
}

/** Limits the server announces in WELCOME. The client must respect them; the server enforces them regardless. */
export interface Welcome {
	version: 1;
	session: string;
	/** Bytes a sender may have in flight on one stream before it waits for CREDIT (both directions). */
	window: number;
	/** Largest DATA payload in one frame. */
	maxFrame: number;
	maxStreams: number;
	features: string[];
	/** What the policy lets through, for display and for error messages; never used for enforcement on the client. */
	policy: { allowClasses: string[]; aliases: string[] };
	/** How the gateway names exposed servers, or null when it cannot (no public host name is configured). */
	publicBase: { scheme: string; domain: string; port: number | null } | null;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeFrame(type: number, stream: number, payload?: Uint8Array | string | object): Uint8Array {
	const body = payload === undefined ? new Uint8Array(0) : payload instanceof Uint8Array ? payload : encoder.encode(typeof payload === 'string' ? payload : JSON.stringify(payload));
	const out = new Uint8Array(5 + body.length);
	out[0] = type;
	new DataView(out.buffer).setUint32(1, stream >>> 0, true);
	out.set(body, 5);
	return out;
}

export function decodeFrame(bytes: Uint8Array): Frame | null {
	if (bytes.length < 5) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return { type: bytes[0], stream: view.getUint32(1, true), payload: bytes.subarray(5) };
}

export function json<T = unknown>(payload: Uint8Array): T {
	return JSON.parse(decoder.decode(payload)) as T;
}

export function text(payload: Uint8Array): string {
	return decoder.decode(payload);
}

/** CONNECT payload: u16 port (LE) | u8 flags | utf8 host. Flags: bit 0 = IPv4 only, bit 1 = IPv6 only. */
export function encodeConnect(host: string, port: number, family: 0 | 4 | 6 = 0): Uint8Array {
	const name = encoder.encode(host);
	const out = new Uint8Array(3 + name.length);
	new DataView(out.buffer).setUint16(0, port, true);
	out[2] = family === 4 ? 1 : family === 6 ? 2 : 0;
	out.set(name, 3);
	return out;
}

export function decodeConnect(payload: Uint8Array): { host: string; port: number; family: 0 | 4 | 6 } | null {
	if (payload.length < 4) return null;
	const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
	const flags = payload[2];
	return { port: view.getUint16(0, true), family: flags & 1 ? 4 : flags & 2 ? 6 : 0, host: decoder.decode(payload.subarray(3)) };
}

/** CONNECTED payload: JSON {family, remoteAddress, remotePort, localAddress, localPort}. */
export interface Connected {
	family: 4 | 6;
	remoteAddress: string;
	remotePort: number;
	localAddress: string;
	localPort: number;
}

/**
 * UDP_OPEN payload: u16 port (LE) | u8 family (4 or 6) | utf8 host. The gateway resolves this host
 * once and judges every resolved address before creating its own datagram socket.
 */
export interface UdpOpen {
	host: string;
	port: number;
	family: 4 | 6;
}

export function encodeUdpOpen(host: string, port: number, family: 4 | 6): Uint8Array {
	const name = encoder.encode(host);
	const out = new Uint8Array(3 + name.length);
	new DataView(out.buffer).setUint16(0, port, true);
	out[2] = family;
	out.set(name, 3);
	return out;
}

export function decodeUdpOpen(payload: Uint8Array): UdpOpen | null {
	if (payload.length < 4) return null;
	const family = payload[2];
	const host = decoder.decode(payload.subarray(3));
	const port = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(0, true);
	if ((family !== 4 && family !== 6) || port < 1 || port > 65535) return null;
	if (host.length < 1 || host.length > 253 || /[\u0000- \u007f/\\@#?]/.test(host)) return null;
	return { host, port, family };
}

/** UDP_OPENED payload: JSON with the gateway-minted local endpoint of the association. */
export interface UdpOpened {
	address: string;
	port: number;
	family: 4 | 6;
	/** STUN-discovered public reflexive endpoint, when the operator configured a STUN server. */
	reflexive?: { address: string; port: number; family: 4 | 6 };
}

/** UDP_FROM payload: u16 remote port (LE) | u8 address length | utf8 address | one datagram. */
export interface UdpFrom {
	address: string;
	port: number;
	bytes: Uint8Array;
}

export function encodeUdpFrom(address: string, port: number, bytes: Uint8Array): Uint8Array {
	/* Addresses are IP literals or ASCII DNS names. A u8 length must count BYTES, never code
	   units, and a non-ASCII address would otherwise wrap and mis-frame its own datagram. */
	if (!/^[\x20-\x7e]{1,253}$/.test(address)) throw new Error('invalid UDP_FROM address');
	const name = encoder.encode(address);
	const out = new Uint8Array(3 + name.length + bytes.length);
	new DataView(out.buffer).setUint16(0, port, true);
	out[2] = name.length;
	out.set(name, 3);
	out.set(bytes, 3 + name.length);
	return out;
}

export function decodeUdpFrom(payload: Uint8Array): UdpFrom | null {
	if (payload.length < 4) return null;
	const length = payload[2];
	if (length < 1 || length > 253 || 3 + length > payload.length) return null;
	const addressBytes = payload.subarray(3, 3 + length);
	for (let i = 0; i < addressBytes.length; i++) {
		if (addressBytes[i] < 0x20 || addressBytes[i] > 0x7e) return null;
	}
	return {
		port: new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(0, true),
		address: decoder.decode(addressBytes),
		bytes: payload.subarray(3 + length),
	};
}

/** CREDIT payload: u32 (LE) bytes the sender of this frame is ready to receive in addition. */
export function encodeCredit(bytes: number): Uint8Array {
	const out = new Uint8Array(4);
	new DataView(out.buffer).setUint32(0, bytes >>> 0, true);
	return out;
}

export function decodeCredit(payload: Uint8Array): number | null {
	/* A CREDIT frame is exactly 4 bytes; trailing garbage and a short frame are protocol
	   violations, not a silent grant of zero (which made the above-window guard vacuous). */
	return payload.length === 4 ? new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true) : null;
}

/** CLOSE and FAIL payload: u8 reason | utf8 detail. */
export function encodeReason(reason: number, detail = ''): Uint8Array {
	const text = encoder.encode(detail.slice(0, 240));
	const out = new Uint8Array(1 + text.length);
	out[0] = reason;
	out.set(text, 1);
	return out;
}

export function decodeReason(payload: Uint8Array): { reason: number; detail: string } {
	return { reason: payload.length > 0 ? payload[0] : Reason.Unknown, detail: payload.length > 1 ? decoder.decode(payload.subarray(1)) : '' };
}

/** RESOLVE payload: u16 record type (LE) | utf8 name. Record types: 0 = addresses (A and AAAA, like dns.lookup with all), else the DNS type number. */
export function encodeResolve(rrtype: number, name: string): Uint8Array {
	const text = encoder.encode(name);
	const out = new Uint8Array(2 + text.length);
	new DataView(out.buffer).setUint16(0, rrtype, true);
	out.set(text, 2);
	return out;
}

export function decodeResolve(payload: Uint8Array): { rrtype: number; name: string } | null {
	if (payload.length < 3) return null;
	return { rrtype: new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(0, true), name: decoder.decode(payload.subarray(2)) };
}

/**
 * The streaming HTTP path. FETCH opens one exchange on an even client stream, its request body
 * follows as DATA frames and END; FETCH_HEAD answers on that same stream once the upstream headers
 * arrive, and the response body follows as DATA frames, END and CLOSE(Ok). The same policy judging
 * and redirect rules as the buffered endpoint apply (see the gateway's fetch.ts); only the
 * transport differs. `body: false` starts the exchange at once, with no END required from the
 * client; a DATA frame after such a start is a protocol violation.
 */
export interface FetchRequest {
	method: string;
	url: string;
	headers: Array<[string, string]>;
	body: boolean;
	redirect: 'manual' | 'follow';
	timeoutMs?: number;
}

export interface FetchHead {
	status: number;
	statusText: string;
	headers: Array<[string, string]>;
	url: string;
	redirected: boolean;
}

/** JSON in, strict shape out. A malformed FETCH is refused before any policy judging or dialling. */
export function decodeFetchRequest(payload: Uint8Array): FetchRequest | null {
	if (payload.length > MAX_FETCH_HEAD_BYTES) return null;
	let value: unknown;
	try { value = JSON.parse(decoder.decode(payload)); } catch { return null; }
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
	const raw = value as Record<string, unknown>;
	if (typeof raw.method !== 'string' || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(raw.method)) return null;
	if (typeof raw.url !== 'string' || raw.url.length === 0 || raw.url.length > 1024 * 1024 || /[\r\n\0]/.test(raw.url)) return null;
	if (!Array.isArray(raw.headers)) return null;
	const headers: Array<[string, string]> = [];
	for (const entry of raw.headers) {
		if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') return null;
		if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(entry[0]) || /[\r\n\0]/.test(entry[1])) return null;
		headers.push([entry[0], entry[1]]);
	}
	if (typeof raw.body !== 'boolean') return null;
	if (raw.redirect !== 'manual' && raw.redirect !== 'follow') return null;
	const timeoutMs = raw.timeoutMs;
	if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0)) return null;
	const request: FetchRequest = { method: raw.method, url: raw.url, headers, body: raw.body, redirect: raw.redirect };
	if (typeof timeoutMs === 'number') request.timeoutMs = Math.trunc(timeoutMs);
	return request;
}

export function encodeFetchHead(head: FetchHead): Uint8Array {
	return encoder.encode(JSON.stringify(head));
}

/** FETCH_HEAD is untrusted input from the gateway: every field is checked before the guest sees it. */
export function decodeFetchHead(payload: Uint8Array): FetchHead | null {
	if (payload.length > MAX_FETCH_HEAD_BYTES) return null;
	let value: unknown;
	try { value = JSON.parse(decoder.decode(payload)); } catch { return null; }
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
	const raw = value as Record<string, unknown>;
	if (!Number.isInteger(raw.status) || (raw.status as number) < 100 || (raw.status as number) > 599) return null;
	if (typeof raw.statusText !== 'string' || typeof raw.url !== 'string' || typeof raw.redirected !== 'boolean') return null;
	if (!Array.isArray(raw.headers)) return null;
	const headers: Array<[string, string]> = [];
	for (const entry of raw.headers) {
		if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') return null;
		if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(entry[0]) || /[\r\n\0]/.test(entry[1])) return null;
		headers.push([entry[0], entry[1]]);
	}
	return { status: raw.status as number, statusText: raw.statusText, headers, url: raw.url, redirected: raw.redirected };
}

export interface ExposeRequest {
	/** `tcp`: the gateway binds a loopback TCP port. `http`: the gateway routes requests by a Host name it mints. */
	kind: 'tcp' | 'http';
	/** The container's own port the traffic goes to. */
	targetPort: number;
	/**
	 * Accepted for wire compatibility but IGNORED. The gateway allocates every address, port and label:
	 * echoing a client-supplied value would let the container choose its own bearer URL or bind a public port.
	 */
	bind?: string;
	port?: number;
	label?: string;
}

export interface Exposed {
	/** Gateway-allocated, never reused, valid only for the session that received it. */
	id: number;
	kind: 'tcp' | 'http';
	targetPort: number;
	/** tcp: '127.0.0.1' with the allocated port. http: the minted `<label>.localhost` host with the gateway's port. */
	host: string;
	port: number | null;
	/** http: the full URL to reach the exposure. tcp: null (clients dial host:port). */
	url: string | null;
}

export interface InboundOpen {
	exposure: number;
	kind: 'tcp' | 'http';
	targetPort: number;
	/** The original browser peer, never an internal bridge address. */
	peer: { address: string; port: number };
	/** The exact Host header the request carried; used by the guest to answer Host-routed apps. */
	host: string;
	method?: string;
	path?: string;
}

/** UNEXPOSE / exposure-id payload: exactly four bytes, u32 LE, nonzero. Returns null for any other shape. */
export function encodeExposureId(id: number): Uint8Array {
	if (!Number.isInteger(id) || id <= 0 || id > 0xffffffff) throw new Error(`invalid exposure id ${String(id)}`);
	const out = new Uint8Array(4);
	new DataView(out.buffer).setUint32(0, id, true);
	return out;
}

export function decodeExposureId(payload: Uint8Array): number | null {
	if (payload.length !== 4) return null;
	const id = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true);
	return id === 0 ? null : id;
}

/** Aliases kept so both ends can name the field by its frame or by its value. */
export const encodeUnexpose = encodeExposureId;
export const decodeUnexpose = decodeExposureId;

/* ------------------------------------------------------------------------------------------ *
 * Bounded TURN-like allocation / permission / channel frames and informational ICE candidate
 * data. These codecs are isomorphic, total (Uint8Array|null / object|null) and build fresh
 * objects: an unknown JSON key, a wrong byte length or an out-of-range number fails closed.
 * ------------------------------------------------------------------------------------------ */

export type UdpCandidateType = 'host' | 'srflx' | 'relay' | 'prflx';

/** An ICE candidate is DATA shown to the guest, never an address a gateway decision trusts. */
export interface UdpCandidate {
	type: UdpCandidateType;
	address: string;
	port: number;
	family: 4 | 6;
	/** RFC 8445 5.1.2.2, recomputed by the decoder; informational only. */
	priority: number;
	foundation: string;
	component: number;
	base?: string;
	generation?: number;
}

export interface RelayOpened {
	/** The gateway-minted relayed endpoint: the parent association's one bound socket. */
	relay: { address: string; port: number; family: 4 | 6 };
	channel: number;
	lifetimeMs: number;
	expiresAtMs: number;
	candidates: UdpCandidate[];
}

export interface RelayFrom {
	channel: number;
	address: string;
	port: number;
	bytes: Uint8Array;
}

export interface RelayRefreshed {
	lifetimeMs: number;
	expiresAtMs: number;
}

/** Recommended RFC 8445 5.1.2.2 type preferences, used only to compute informational priorities. */
const TYPE_PREFERENCE: Record<UdpCandidateType, number> = { host: 126, prflx: 110, srflx: 100, relay: 0 };
const ICE_LOCAL_PREFERENCE = 65535;
const FOUNDATION_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function candidateTypePreference(type: string): number | null {
	return Object.prototype.hasOwnProperty.call(TYPE_PREFERENCE, type) ? TYPE_PREFERENCE[type as UdpCandidateType] : null;
}

/** priority = 2^24 * typePreference + 2^8 * localPreference + (256 - componentId). Total. */
export function candidatePriority(typePreference: number, localPreference: number, componentId: number): number | null {
	if (!Number.isInteger(typePreference) || typePreference < 0 || typePreference > 126
		|| !Number.isInteger(localPreference) || localPreference < 0 || localPreference > 65535
		|| !Number.isInteger(componentId) || componentId < 1 || componentId > 256) return null;
	return 2 ** 24 * typePreference + 2 ** 8 * localPreference + (256 - componentId);
}

/** One component and one local candidate per type, so localPreference is fixed at 65535. */
export function candidatePriorityFor(type: UdpCandidateType, componentId = RELAY_COMPONENT): number | null {
	const preference = candidateTypePreference(type);
	return preference === null ? null : candidatePriority(preference, ICE_LOCAL_PREFERENCE, componentId);
}

/** RFC 8445 6.1.2.3 pair priority exceeds 2^53: computed with BigInt, returned as a DECIMAL STRING. */
export function pairPriority(controlling: number, controlled: number): string | null {
	if (!Number.isInteger(controlling) || !Number.isInteger(controlled) || controlling < 1 || controlling > 0xffffffff
		|| controlled < 1 || controlled > 0xffffffff) return null;
	const g = BigInt(controlling);
	const d = BigInt(controlled);
	const low = g < d ? g : d;
	const high = g < d ? d : g;
	return (2n ** 32n * low + 2n * high + (g > d ? 1n : 0n)).toString(10);
}

/** Pure deterministic FNV-1a foundation of (type, base, transport, server); no ambient machine state. */
export function candidateFoundation(...parts: string[]): string {
	let hash = 0x811c9dc5;
	for (const part of parts) {
		for (const byte of encoder.encode(part)) {
			hash ^= byte;
			hash = Math.imul(hash, 0x01000193) >>> 0;
		}
		hash ^= 0xff;
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	let out = '';
	let value = hash;
	for (let i = 0; i < 8; i++) {
		out += FOUNDATION_ALPHABET[value & 63];
		value = Math.floor(value / 64);
	}
	return out;
}

const ASCII_TEXT = /^[\x20-\x7e]*$/;

function asciiText(value: unknown, min: number, max: number): string | null {
	return typeof value === 'string' && value.length >= min && value.length <= max && ASCII_TEXT.test(value) ? value : null;
}

function integer(value: unknown, min: number, max: number): number | null {
	return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/** Strict exact key set with bounded optional keys; JSON.parse never yields getters, but the check is explicit. */
function exactKeys(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
	const raw = value as Record<string, unknown>;
	const allowed = new Set([...required, ...optional]);
	for (const key of Object.keys(raw)) if (!allowed.has(key)) return null;
	for (const key of required) if (!Object.prototype.hasOwnProperty.call(raw, key)) return null;
	return raw;
}

/** A pure IPv4/IPv6 literal check: the isomorphic protocol has no node:net. */
function ipLiteral(text: string): 4 | 6 | null {
	if (typeof text !== 'string' || text.length < 1 || text.length > 45 || !/^[0-9A-Fa-f:.]+$/.test(text)) return null;
	const dotted = text.split('.');
	if (dotted.length === 4) {
		for (const part of dotted) {
			if (!/^\d{1,3}$/.test(part) || (part.length > 1 && part.startsWith('0')) || Number(part) > 255) return null;
		}
		return 4;
	}
	if (!text.includes(':') || text.split('::').length > 2) return null;
	const halves = text.split('::');
	const head = halves[0] === '' ? [] : halves[0].split(':');
	const tail = halves.length === 2 ? (halves[1] === '' ? [] : halves[1].split(':')) : [];
	const groups = [...head, ...tail];
	if (halves.length === 1 ? groups.length !== 8 : groups.length >= 8) return null;
	for (const group of groups) if (!/^[0-9A-Fa-f]{1,4}$/.test(group)) return null;
	return 6;
}

function relayChannel(value: unknown): number | null {
	return integer(value, RELAY_CHANNEL_MIN, RELAY_CHANNEL_MAX);
}

function strictJson(payload: Uint8Array, cap: number): unknown | null {
	if (payload.length > cap) return null;
	try { return JSON.parse(decoder.decode(payload)) as unknown; } catch { return null; }
}

function encodeStrictObject(value: unknown, cap: number, validate: (bytes: Uint8Array) => unknown | null): Uint8Array | null {
	let text: string;
	try { text = JSON.stringify(value); } catch { return null; }
	const bytes = encoder.encode(text);
	if (bytes.length > cap || validate(bytes) === null) return null;
	return bytes;
}

/** UDP_CANDIDATE payload: strict JSON one UdpCandidate; informational, never authority. */
export function decodeUdpCandidate(payload: Uint8Array): UdpCandidate | null {
	if (payload.length > MAX_RELAY_HEAD_BYTES) return null;
	let value: unknown;
	try { value = JSON.parse(decoder.decode(payload)); } catch { return null; }
	const raw = exactKeys(value, ['type', 'address', 'port', 'family', 'priority', 'foundation', 'component'], ['base', 'generation']);
	if (raw === null) return null;
	const type = raw.type;
	const preference = typeof type === 'string' ? candidateTypePreference(type) : null;
	if (preference === null) return null;
	const address = asciiText(raw.address, 1, 253);
	const port = integer(raw.port, 1, 65535);
	const component = integer(raw.component, 1, 256);
	const foundation = typeof raw.foundation === 'string' && /^[A-Za-z0-9+/]{1,32}$/.test(raw.foundation) ? raw.foundation : null;
	const priority = integer(raw.priority, 1, 0xffffffff);
	const expected = component === null ? null : candidatePriority(preference, ICE_LOCAL_PREFERENCE, component);
	if (address === null || port === null || component === null || foundation === null
		|| (raw.family !== 4 && raw.family !== 6) || priority === null || priority !== expected) return null;
	const out: UdpCandidate = {
		type: type as UdpCandidateType, address, port, family: raw.family, priority, foundation, component,
	};
	if (Object.prototype.hasOwnProperty.call(raw, 'base')) {
		const base = asciiText(raw.base, 1, 253);
		if (base === null) return null;
		out.base = base;
	}
	if (Object.prototype.hasOwnProperty.call(raw, 'generation')) {
		const generation = integer(raw.generation, 0, 65535);
		if (generation === null) return null;
		out.generation = generation;
	}
	return out;
}

export function encodeUdpCandidate(candidate: UdpCandidate): Uint8Array | null {
	return encodeStrictObject(candidate, MAX_RELAY_HEAD_BYTES, decodeUdpCandidate);
}

/** RELAY_OPEN payload: EXACT 8 bytes, u32 parent stream | u32 lifetime (0 = operator default). */
export function encodeRelayOpen(parentStream: number, lifetimeMs: number): Uint8Array | null {
	if (!Number.isInteger(parentStream) || parentStream === 0 || parentStream % 2 !== 0 || parentStream > 0xfffffffe
		|| !Number.isInteger(lifetimeMs) || lifetimeMs < 0 || lifetimeMs > RELAY_LIFETIME_MAX_MS) return null;
	const out = new Uint8Array(8);
	const view = new DataView(out.buffer);
	view.setUint32(0, parentStream, true);
	view.setUint32(4, lifetimeMs, true);
	return out;
}

export function decodeRelayOpen(payload: Uint8Array): { parentStream: number; lifetimeMs: number } | null {
	if (payload.length !== 8) return null;
	const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
	const parentStream = view.getUint32(0, true);
	const lifetimeMs = view.getUint32(4, true);
	if (parentStream === 0 || parentStream % 2 !== 0 || parentStream > 0xfffffffe || lifetimeMs > RELAY_LIFETIME_MAX_MS) return null;
	return { parentStream, lifetimeMs };
}

/** RELAY_OPENED payload: strict JSON, gateway-minted endpoint and channel, bounded candidates. */
export function decodeRelayOpened(payload: Uint8Array): RelayOpened | null {
	if (payload.length > MAX_RELAY_HEAD_BYTES) return null;
	let value: unknown;
	try { value = JSON.parse(decoder.decode(payload)); } catch { return null; }
	const raw = exactKeys(value, ['relay', 'channel', 'lifetimeMs', 'expiresAtMs', 'candidates']);
	if (raw === null) return null;
	const relay = exactKeys(raw.relay, ['address', 'port', 'family']);
	const address = relay === null ? null : asciiText(relay.address, 1, 45);
	const family = relay === null ? null : ipLiteral(address ?? '');
	const port = relay === null ? null : integer(relay.port, 1, 65535);
	const channel = relayChannel(raw.channel);
	const lifetimeMs = integer(raw.lifetimeMs, RELAY_LIFETIME_MIN_MS, RELAY_LIFETIME_MAX_MS);
	const expiresAtMs = integer(raw.expiresAtMs, 1, Number.MAX_SAFE_INTEGER);
	if (relay === null || address === null || port === null || family === null
		|| (relay.family !== family) || channel === null || lifetimeMs === null || expiresAtMs === null
		|| !Array.isArray(raw.candidates) || raw.candidates.length > MAX_RELAY_CANDIDATES) return null;
	const candidates: UdpCandidate[] = [];
	for (const value of raw.candidates) {
		const bytes = encodeStrictObject(value, MAX_RELAY_HEAD_BYTES, decodeUdpCandidate);
		if (bytes === null) return null;
		const candidate = decodeUdpCandidate(bytes);
		if (candidate === null) return null;
		candidates.push(candidate);
	}
	return { relay: { address, port, family }, channel, lifetimeMs, expiresAtMs, candidates };
}

export function encodeRelayOpened(opened: RelayOpened): Uint8Array | null {
	return encodeStrictObject(opened, MAX_RELAY_HEAD_BYTES, decodeRelayOpened);
}

/** RELAY_SEND payload: u16 channel | ONE datagram. No address, port or family is ever carried. */
export function encodeRelaySend(channel: number, bytes: Uint8Array, maxFrame = 65536): Uint8Array | null {
	if (relayChannel(channel) === null || !Number.isInteger(maxFrame) || maxFrame < 3
		|| bytes.length < 1 || 2 + bytes.length > maxFrame) return null;
	const out = new Uint8Array(2 + bytes.length);
	new DataView(out.buffer).setUint16(0, channel, true);
	out.set(bytes, 2);
	return out;
}

export function decodeRelaySend(payload: Uint8Array, maxFrame = 65536): { channel: number; bytes: Uint8Array } | null {
	if (payload.length < 3 || payload.length > maxFrame || !Number.isInteger(maxFrame)) return null;
	const channel = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint16(0, true);
	const bytes = payload.subarray(2);
	if (relayChannel(channel) === null || bytes.length < 1 || 2 + bytes.length > maxFrame) return null;
	return { channel, bytes };
}

/** RELAY_FROM payload: u16 channel | u16 peer port | u8 address length | ASCII address | datagram. */
export function encodeRelayFrom(channel: number, address: string, port: number, bytes: Uint8Array, maxFrame = 65536): Uint8Array | null {
	if (relayChannel(channel) === null || !Number.isInteger(port) || port < 1 || port > 65535
		|| !Number.isInteger(maxFrame) || !ASCII_TEXT.test(address) || address.length < 1 || address.length > 253
		|| bytes.length < 1) return null;
	const name = encoder.encode(address);
	if (name.length > 253 || 5 + name.length + bytes.length > maxFrame) return null;
	const out = new Uint8Array(5 + name.length + bytes.length);
	const view = new DataView(out.buffer);
	view.setUint16(0, channel, true);
	view.setUint16(2, port, true);
	out[4] = name.length;
	out.set(name, 5);
	out.set(bytes, 5 + name.length);
	return out;
}

export function decodeRelayFrom(payload: Uint8Array, maxFrame = 65536): RelayFrom | null {
	if (payload.length < 6 || payload.length > maxFrame || !Number.isInteger(maxFrame)) return null;
	const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
	const channel = view.getUint16(0, true);
	const port = view.getUint16(2, true);
	const length = payload[4];
	if (relayChannel(channel) === null || port < 1 || port > 65535
		|| length < 1 || length > 253 || 5 + length >= payload.length) return null;
	const name = payload.subarray(5, 5 + length);
	for (const byte of name) if (byte < 0x20 || byte > 0x7e) return null;
	return { channel, port, address: decoder.decode(name), bytes: payload.subarray(5 + length) };
}

/** RELAY_REFRESH / RELAY_REFRESHED: exact 4 bytes in, strict 2-key JSON out. */
export function encodeRelayRefresh(lifetimeMs: number): Uint8Array | null {
	if (!Number.isInteger(lifetimeMs) || lifetimeMs < 0 || lifetimeMs > RELAY_LIFETIME_MAX_MS) return null;
	const out = new Uint8Array(4);
	new DataView(out.buffer).setUint32(0, lifetimeMs, true);
	return out;
}

export function decodeRelayRefresh(payload: Uint8Array): { lifetimeMs: number } | null {
	if (payload.length !== 4) return null;
	const lifetimeMs = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true);
	return lifetimeMs > RELAY_LIFETIME_MAX_MS ? null : { lifetimeMs };
}

export function decodeRelayRefreshed(payload: Uint8Array): RelayRefreshed | null {
	const value = strictJson(payload, MAX_RELAY_HEAD_BYTES);
	if (value === null) return null;
	const raw = exactKeys(value, ['lifetimeMs', 'expiresAtMs']);
	if (raw === null) return null;
	const lifetimeMs = integer(raw.lifetimeMs, RELAY_LIFETIME_MIN_MS, RELAY_LIFETIME_MAX_MS);
	const expiresAtMs = integer(raw.expiresAtMs, 1, Number.MAX_SAFE_INTEGER);
	if (lifetimeMs === null || expiresAtMs === null) return null;
	return { lifetimeMs, expiresAtMs };
}

export function encodeRelayRefreshed(refreshed: RelayRefreshed): Uint8Array | null {
	return encodeStrictObject(refreshed, MAX_RELAY_HEAD_BYTES, decodeRelayRefreshed);
}
