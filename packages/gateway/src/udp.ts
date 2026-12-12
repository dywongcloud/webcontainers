/**
 * One policy-judged UDP association on an even owc-gw.v1 stream (see protocol.ts).
 *
 * UDP_OPEN resolves and judges the destination ONCE. Every DATA frame then becomes one datagram to
 * the address the policy approved, never the name again; every incoming datagram from an approved
 * address becomes one UDP_FROM frame carrying the ACTUAL remote source address and port. Both
 * directions count bytes against the WELCOME window and grant CREDIT when they have consumed them,
 * so a slow reader stalls only this association and a remote that floods it is bounded (excess
 * datagrams are dropped, as UDP does). All state lives on the stream: the session, policy, socket
 * factory and upstream accounting are passed in explicitly, with no module-level registry.
 */
import type { RemoteInfo, Socket as DgramSocket } from 'node:dgram';
import { isIP } from 'node:net';
import { randomFillSync } from 'node:crypto';
import { CreditBatcher } from './inbound.js';
import { classifyAddress, type Candidate, type Policy } from './policy.js';
import * as P from './protocol.js';
import type { Limits, Stream } from './server.js';

/** The injectable socket factory; the default is `dgram.createSocket`. */
export type DatagramFactory = (type: 'udp4' | 'udp6') => DgramSocket;

/** The gateway's judged surfaces one association needs; everything is explicit, nothing is global. */
export interface UdpDeps {
	readonly policy: Policy;
	/** Resolves the name with THIS session's lookup owner, once per association. */
	resolveForConnect(host: string, family: 4 | 6, signal?: AbortSignal): Promise<Candidate[]>;
	createDatagram(type: 'udp4' | 'udp6'): DgramSocket;
	/** Operator-supplied STUN server, or null when no reflexive discovery is configured. */
	readonly stun: { host: string; port: number } | null;
	reserve(destination: string): boolean;
	unreserve(destination: string): void;
	/** Masks error text the container may see. */
	detail(full: string, generic: string): string;
}

/** The bit of a session one association needs. */
export interface UdpSession {
	readonly id: string;
	readonly limits: Limits;
	send(type: number, stream: number, payload?: Uint8Array | string): void;
	forget(id: number): void;
	violation(stream: number, detail: string): void;
	congested(): boolean;
	whenDrained(resume: () => void): void;
	log(event: Record<string, unknown>): void;
	udpDeps(): UdpDeps;
	/** Releases the session's count of live associations, exactly once per association. */
	releaseUdp(): void;
}

interface Reply {
	/** The remote address the datagram really came from, never the gateway's own bound address. */
	address: string;
	port: number;
	bytes: Uint8Array;
}

function sameAddress(a: string, b: string): boolean {
	const strip = (value: string) => value.split('%')[0].replace(/^::ffff:/i, '').toLowerCase();
	return strip(a) === strip(b);
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function reasonOf(error: unknown): number {
	switch ((error as { code?: string } | null)?.code) {
		case 'EPOLICY':
		case 'EACCES':
		case 'EPERM': return P.Reason.Policy;
		case 'ENOBUFS':
		case 'EMSGSIZE': return P.Reason.Limit;
		case 'ETIMEDOUT': return P.Reason.Timeout;
		case 'ENOTFOUND':
		case 'ENODATA':
		case 'EAI_NONAME': return P.Reason.NotFound;
		case 'ECONNREFUSED': return P.Reason.Refused;
		case 'EADDRINUSE': return P.Reason.AddressInUse;
		case 'EINVAL': return P.Reason.BadRequest;
		default: return P.Reason.NetworkError;
	}
}

const STUN_COOKIE = 0x2112a442;
const STUN_BINDING_REQUEST = 0x0001;
const STUN_XOR_MAPPED_ADDRESS = 0x0020;
const STUN_TIMEOUT_MS = 1500;

/** RFC 5389 Binding Request: 20-byte header (type, length, magic cookie, transaction id). */
function stunRequest(id: Uint8Array): Uint8Array {
	const out = new Uint8Array(20);
	const view = new DataView(out.buffer);
	view.setUint16(0, STUN_BINDING_REQUEST);
	view.setUint16(2, 0);
	view.setUint32(4, STUN_COOKIE);
	out.set(id, 8);
	return out;
}

/** Reads XOR-MAPPED-ADDRESS (0x0020), the only attribute this bounded client needs. */
export function stunReflexive(bytes: Uint8Array, id: Uint8Array): P.UdpOpened['reflexive'] | null {
	if (bytes.length < 20) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint16(0) !== 0x0101 || view.getUint32(4) !== STUN_COOKIE) return null;
	if (view.getUint16(2) + 20 > bytes.length) return null;
	for (let i = 0; i < 12; i++) if (bytes[8 + i] !== id[i]) return null;
	let at = 20;
	while (at + 4 <= bytes.length) {
		const type = view.getUint16(at);
		const size = view.getUint16(at + 2);
		const value = at + 4;
		if (value + size > bytes.length) return null;
		if (type === STUN_XOR_MAPPED_ADDRESS && size >= 8) {
			const family = bytes[value + 1] === 0x02 ? 6 : bytes[value + 1] === 0x01 ? 4 : 0;
			if (family === 0) return null;
			const port = view.getUint16(value + 2) ^ (STUN_COOKIE >>> 16);
			const length = family === 4 ? 4 : 16;
			if (size < 4 + length) return null;
			/* RFC 5389 15.2: IPv4 XORs with the magic cookie, IPv6 with cookie || transaction id. */
			const mask = new Uint8Array(16);
			mask.set([0x21, 0x12, 0xa4, 0x42], 0);
			mask.set(id, 4);
			const address = new Uint8Array(length);
			for (let i = 0; i < length; i++) address[i] = bytes[value + 4 + i] ^ mask[i];
			const text = family === 4
				? [...address].join('.')
				: [...address].reduce((parts, _, i) => (i % 2 === 0 ? [...parts, ((address[i] << 8) | address[i + 1]).toString(16)] : parts), [] as string[]).join(':');
			return { address: text, port, family };
		}
		at = value + size + ((4 - (size % 4)) % 4);
	}
	return null;
}

/** One bounded STUN exchange on the association's own socket; the signal cancels its timer on destroy. */
function discoverReflexive(
	socket: DgramSocket,
	stun: { host: string; port: number },
	sources: readonly string[],
	signal: AbortSignal
): Promise<P.UdpOpened['reflexive']> {
	return new Promise((resolve) => {
		const id = new Uint8Array(12);
		randomFillSync(id);
		const done = (value: P.UdpOpened['reflexive']) => {
			clearTimeout(timer);
			socket.off('message', onMessage);
			signal.removeEventListener('abort', onAbort);
			resolve(value);
		};
		const onAbort = () => done(undefined);
		/* The reflexive answer is DATA, but it must come from the operator's STUN endpoint. */
		const onMessage = (bytes: Uint8Array, rinfo: RemoteInfo) => {
			if (rinfo.port !== stun.port || !sources.some((address) => sameAddress(rinfo.address, address))) return;
			const found = stunReflexive(bytes, id);
			if (found !== null) done(found);
		};
		const timer = setTimeout(() => done(undefined), STUN_TIMEOUT_MS);
		signal.addEventListener('abort', onAbort, { once: true });
		socket.on('message', onMessage);
		if (signal.aborted) return done(undefined);
		try { socket.send(stunRequest(id), stun.port, sources[0] ?? stun.host); }
		catch { done(undefined); }
	});
}

export class UdpStream implements Stream {
	private state: 'opening' | 'open' | 'closed' = 'opening';
	private socket: DgramSocket | null = null;
	/** Addresses the policy approved for this association; only the one we dial may reply. */
	private readonly approved: string[] = [];
	private target = '';
	private slot: string | null = null;
	private readonly abort = new AbortController();
	private readonly credit: CreditBatcher;
	/** DATA bytes the client sent that this side has not yet granted CREDIT for. */
	private unflushed = 0;
	/** Datagram bytes the client may still take in UDP_FROM frames. */
	private sendCredit: number;
	private readonly queue: Reply[] = [];
	private queued = 0;
	private waitingDrain = false;
	private released = false;
	private dropLogged = 0;
	/** The gateway-minted endpoint of this association's ONE bound socket, shared with one child relay. */
	private opened: P.UdpOpened | null = null;
	/** At most one relay child: its sink is invoked by the SAME 'message' listener, never a second one. */
	private relaySink: ((bytes: Uint8Array, rinfo: RemoteInfo) => boolean) | null = null;
	private relayTeardown: (() => void) | null = null;
	/** A bind in flight is settled by destroy(), so start() never waits on a socket that is gone. */
	private bindCleanup: (() => void) | null = null;
	private bindDone: (() => void) | null = null;

	constructor(private readonly session: UdpSession, readonly id: number, private readonly request: P.UdpOpen) {
		this.sendCredit = session.limits.window;
		this.credit = new CreditBatcher((bytes) => {
			if (this.state !== 'closed') this.session.send(P.Type.Credit, this.id, P.encodeCredit(bytes));
		});
	}

	/** Read through a method: the state changes while start() awaits, and the compiler would narrow a field read. */
	private isClosed(): boolean {
		return this.state === 'closed';
	}

	async start(): Promise<void> {
		const { host, port, family } = this.request;
		const deps = this.session.udpDeps();
		try {
			const portVerdict = deps.policy.checkPort(port);
			if (portVerdict !== null && !portVerdict.ok) return this.refuse(portVerdict.reason);
			const candidates = await deps.resolveForConnect(host, family, this.abort.signal);
			if (this.isClosed()) return;
			const verdict = deps.policy.evaluate(host, port, candidates);
			if (!verdict.ok) return this.refuse(verdict.reason);
			const approved = verdict.candidates.filter((candidate) => candidate.family === family);
			if (approved.length === 0) return this.refuse(`no approved address of family ${String(family)} for ${host}:${port}`);
			const target = approved[0];
			const slot = `${target.address.toLowerCase()}:${port}`;
			if (!deps.reserve(slot)) return this.fail(P.Reason.Limit, 'too many connections open through the gateway');
			this.slot = slot;
			this.target = target.address;
			for (const candidate of approved) this.approved.push(candidate.address);
			const socket = deps.createDatagram(family === 6 ? 'udp6' : 'udp4');
			this.socket = socket;
			/* A loopback destination needs only a loopback listener; other destinations need the
			   wildcard one. Neither choice lets an unapproved sender's replies through the filter. */
			const loopback = classifyAddress(target.address) === 'loopback';
			const bindAddress = loopback ? (family === 6 ? '::1' : '127.0.0.1') : family === 6 ? '::' : '0.0.0.0';
			await this.bind(socket, bindAddress);
			if (this.isClosed()) return;
			socket.on('error', (error: Error) => this.onError(error));
			socket.on('message', (bytes: Uint8Array, rinfo: RemoteInfo) => this.onDatagram(bytes, rinfo));
			const info = socket.address();
			let reflexive: P.UdpOpened['reflexive'];
			if (deps.stun !== null) {
				/* A STUN server may be named: resolve it with the gateway's own resolver and accept a
				   reflexive answer only from one of the addresses that name resolved to. */
				const sources = (await deps.resolveForConnect(deps.stun.host, 4, this.abort.signal)).map((candidate) => candidate.address);
				if (!this.isClosed()) reflexive = await discoverReflexive(socket, deps.stun, sources, this.abort.signal);
			}
			if (this.isClosed()) return;
			const opened: P.UdpOpened = { address: info.address, port: info.port, family };
			if (reflexive !== undefined) {
				opened.reflexive = reflexive;
				this.session.log({ event: 'stun-reflexive', session: this.session.id, stream: this.id, address: reflexive.address, port: reflexive.port, family: reflexive.family });
			}
			this.state = 'open';
			this.opened = opened;
			this.session.send(P.Type.UdpOpened, this.id, JSON.stringify(opened));
			this.session.log({ event: 'udp-connect', session: this.session.id, stream: this.id, host, port, address: target.address, family, localPort: opened.port });
		} catch (error) {
			if (this.isClosed()) return;
			return this.fail(reasonOf(error), deps.detail(messageOf(error), 'the udp association could not be opened'));
		}
	}

	/** Binds an ephemeral local endpoint; the promise settles even when the association is torn down mid-bind. */
	private bind(socket: DgramSocket, address: string): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			const onListening = () => done();
			const onError = (error: Error) => done(error);
			const cleanup = () => {
				socket.removeListener('listening', onListening);
				socket.removeListener('error', onError);
			};
			const done = (error?: Error): void => {
				if (this.bindCleanup === null) return;
				this.bindCleanup = null;
				this.bindDone = null;
				cleanup();
				if (error === undefined) resolve();
				else reject(error);
			};
			socket.once('listening', onListening);
			socket.once('error', onError);
			this.bindCleanup = cleanup;
			this.bindDone = () => done();
			try { socket.bind(0, address); }
			catch (error) { done(error as Error); }
		});
	}

	/** A policy refusal carries one FAIL; the reason is masked for the container as the operator asked. */
	private refuse(reason: string): void {
		const { host, port } = this.request;
		this.session.log({ event: 'udp-refused', session: this.session.id, stream: this.id, host, port, reason });
		this.fail(P.Reason.Policy, this.session.udpDeps().detail(reason, 'blocked by the gateway policy'));
	}

	private onError(error: Error): void {
		if (this.isClosed()) return;
		this.fail(reasonOf(error), this.session.udpDeps().detail(messageOf(error), 'the udp association failed'));
	}

	onFrame(frame: P.Frame): void {
		if (this.isClosed()) return;
		switch (frame.type) {
			case P.Type.Data: {
				if (this.state !== 'open' || this.socket === null) return this.session.violation(this.id, 'data before the udp association opened');
				const length = frame.payload.length;
				if (length > this.session.limits.maxFrame) return this.session.violation(this.id, 'data frame larger than maxFrame');
				if (this.unflushed + length > this.session.limits.window) return this.session.violation(this.id, 'more data in flight than the window granted');
				/* One frame, one datagram, one policy-approved address: no name is ever re-resolved. */
				const bytes = new Uint8Array(frame.payload);
				const socket = this.socket;
				this.unflushed += length;
				try {
					socket.send(bytes, this.request.port, this.target, (error) => {
						this.unflushed -= length;
						if (this.isClosed()) return;
						this.credit.add(length);
						if (error !== null && error !== undefined) this.onError(error);
					});
				} catch (error) {
					this.unflushed -= length;
					this.onError(error as Error);
				}
				return;
			}
			case P.Type.Credit: {
				const granted = P.decodeCredit(frame.payload);
				if (granted === null) return this.session.violation(this.id, 'malformed CREDIT frame');
				if (this.sendCredit + granted > this.session.limits.window) return this.session.violation(this.id, 'credit above the window');
				this.sendCredit += granted;
				this.flushQueue();
				return;
			}
			case P.Type.End:
				return this.session.violation(this.id, 'end on a udp association');
			case P.Type.Close:
			case P.Type.Fail: {
				const reason = P.decodeReason(frame.payload).reason;
				this.destroy(reason === P.Reason.Reset ? P.Reason.Reset : P.Reason.Voluntary, '', false);
				return;
			}
			default:
				return;
		}
	}

	/** A relay child reads the association's gateway-minted endpoint, never mints one of its own. */
	relayEndpoint(): P.UdpOpened | null {
		if (this.state !== 'open' || this.socket === null || this.opened === null) return null;
		const endpoint: P.UdpOpened = { address: this.opened.address, port: this.opened.port, family: this.opened.family };
		const reflexive = this.opened.reflexive;
		if (reflexive !== undefined) endpoint.reflexive = { ...reflexive };
		return endpoint;
	}

	/** The destination already judged at UDP_OPEN; a relay re-judges it before granting anything. */
	judgedTarget(): { address: string; port: number; family: 4 | 6 } | null {
		return this.state === 'open' ? { address: this.target, port: this.request.port, family: this.request.family } : null;
	}

	/** Exactly one relay child may claim the ONE 'message' listener; cleared on either destroy. */
	setRelaySink(sink: (bytes: Uint8Array, rinfo: RemoteInfo) => boolean, teardown?: () => void): boolean {
		if (this.state !== 'open' || this.socket === null || this.relaySink !== null) return false;
		this.relaySink = sink;
		this.relayTeardown = teardown ?? null;
		return true;
	}

	clearRelaySink(sink: (bytes: Uint8Array, rinfo: RemoteInfo) => boolean): void {
		if (this.relaySink === sink) {
			this.relaySink = null;
			this.relayTeardown = null;
		}
	}

	/** The child sends through THIS socket: no second bind, no second 'message' listener. */
	sendFromRelay(bytes: Uint8Array, port: number, address: string, done: (error: Error | null) => void): boolean {
		const socket = this.socket;
		if (this.state !== 'open' || socket === null) return false;
		try { socket.send(bytes, port, address, (error) => done(error ?? null)); }
		catch { return false; }
		return true;
	}

	/** A reply is taken from the judged destination, or from a source the policy judges afresh. */
	private onDatagram(bytes: Uint8Array, rinfo: RemoteInfo): void {
		if (this.state !== 'open') return;
		/* A STUN Binding Response belongs to the association's own discovery, not a remote peer. */
		if (bytes.length >= 20 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4) === STUN_COOKIE) return;
		/* The relay child reuses this single listener; when it consumed the datagram the association
		   does not also answer UDP_FROM on the same bytes. STUN_COOKIE is never bypassed. */
		const sink = this.relaySink;
		if (sink !== null && sink(bytes, rinfo)) return;
		const judgedDestination = sameAddress(this.target, rinfo.address) && rinfo.port === this.request.port;
		if (!judgedDestination && !this.approvedSource(rinfo)) {
			/* Bounded diagnostic: every refusal is dropped, the first few are logged so a
			   zero-trust negative witness can see them without a flooding source spamming logs. */
			if (this.dropLogged < 8) {
				this.dropLogged++;
				this.session.log({ event: 'udp-refused', session: this.session.id, stream: this.id, host: rinfo.address, port: rinfo.port, reason: 'reply from an address or port the policy did not approve' });
			}
			return;
		}
		const addressBytes = new TextEncoder().encode(rinfo.address.slice(0, 253)).length;
		if (rinfo.address.length > 253 || 3 + addressBytes + bytes.length > this.session.limits.maxFrame) return;
		if (this.queued + bytes.length > this.session.limits.window) return;
		this.queue.push({ address: rinfo.address, port: rinfo.port, bytes: new Uint8Array(bytes) });
		this.queued += bytes.length;
		this.flushQueue();
	}

	/**
	 * An inbound datagram from a different peer (a remote Hyperswarm node opening a UDX stream to
	 * the gateway-minted endpoint) has no "reply" identity: judge its SOURCE address and port with
	 * the same policy, once per datagram, before it reaches the guest. No blanket verdict is cached.
	 */
	private approvedSource(rinfo: RemoteInfo): boolean {
		const deps = this.session.udpDeps();
		const portVerdict = deps.policy.checkPort(rinfo.port);
		if (portVerdict !== null && !portVerdict.ok) return false;
		const family = isIP(rinfo.address.replace(/^::ffff:/i, '')) === 6 ? 6 : 4;
		const verdict = deps.policy.evaluate(rinfo.address, rinfo.port, [{ address: rinfo.address, family }]);
		return verdict.ok && verdict.candidates.length > 0;
	}

	/** Sends whole datagrams only, as CREDIT and the WebSocket queue allow; a frame is never part of a datagram. */
	private flushQueue(): void {
		if (this.state !== 'open') return;
		if (this.queue.length > 0 && this.session.congested()) {
			if (!this.waitingDrain) {
				this.waitingDrain = true;
				this.session.whenDrained(() => { this.waitingDrain = false; this.flushQueue(); });
			}
			return;
		}
		while (this.queue.length > 0) {
			const head = this.queue[0];
			if (head.bytes.length > this.sendCredit) return;
			this.queue.shift();
			this.queued -= head.bytes.length;
			this.sendCredit -= head.bytes.length;
			this.session.send(P.Type.UdpFrom, this.id, P.encodeUdpFrom(head.address, head.port, head.bytes));
			this.session.log({ event: 'udp-response', session: this.session.id, stream: this.id, host: head.address, port: head.port });
		}
	}

	private release(): void {
		if (this.released) return;
		this.released = true;
		this.session.releaseUdp();
		if (this.slot !== null) {
			this.session.udpDeps().unreserve(this.slot);
			this.slot = null;
		}
	}

	/** One FAIL ends an association that never opened, or one that died on the socket; no CLOSE follows it. */
	private fail(reason: number, detail: string): void {
		if (this.isClosed()) return;
		this.destroy(reason, detail, false);
		this.session.send(P.Type.Fail, this.id, P.encodeReason(reason, detail));
	}

	destroy(reason: number, detail = '', notify = true): void {
		if (this.isClosed()) return;
		this.state = 'closed';
		this.abort.abort();
		this.bindDone?.();
		this.queue.length = 0;
		this.queued = 0;
		this.unflushed = 0;
		this.opened = null;
		/* Closing the parent association tears down its single child allocation before
		   the socket (and therefore every inbound datagram / onFrame checkExpiry) goes away. */
		const teardown = this.relayTeardown;
		this.relaySink = null;
		this.relayTeardown = null;
		teardown?.();
		this.release();
		const socket = this.socket;
		this.socket = null;
		if (socket !== null) {
			socket.removeAllListeners('message');
			socket.removeAllListeners('listening');
			socket.on('error', () => {});
			try { socket.close(); } catch { /* a socket that never bound is already closed */ }
		}
		if (notify) this.session.send(P.Type.Close, this.id, P.encodeReason(reason, detail));
		this.session.forget(this.id);
	}
}
