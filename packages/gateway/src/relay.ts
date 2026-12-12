/**
 * A bounded TURN-like allocation on an even owc-gw.v1 stream, CHILD of one open UDP_OPEN association.
 *
 * The relay reuses the parent's single bound dgram socket (setRelaySink forwards its ONE 'message'
 * listener, never a second one), so the relayed endpoint is gateway-minted and stable for the
 * association's lifetime. The client supplies only a parent id, a bounded lifetime, an opaque
 * gateway-minted channel and datagram bytes: no address, port, family, channel minting, candidate
 * install, permission grant or expiry ever comes from a client frame.
 *
 * RelayPermissions is owned by ONE RelayStream. A permission is granted only by a gateway-judged
 * event (the parent's already-judged target at allocation, or an inbound datagram whose SOURCE just
 * passed Policy.checkPort + Policy.evaluate); the stored (address, port) is ROUTING identity only
 * and EVERY RelaySend and EVERY inbound datagram re-runs that same judgment on the literal. Expiry
 * is an absolute hard cap, purged on every access, and comes from an injected now(). All state is
 * per session / per stream; there is no module registry, ambient clock or shared AbortSignal.
 */
import type { RemoteInfo } from 'node:dgram';
import { isIP } from 'node:net';
import { CreditBatcher } from './inbound.js';
import type { Policy } from './policy.js';
import * as P from './protocol.js';
import type { Limits, Stream } from './server.js';
import type { UdpStream } from './udp.js';

/** Gateway-only identity; never put on the wire. */
export interface RelayPermission {
	channel: number;
	address: string;
	port: number;
	family: 4 | 6;
	boundAtMs: number;
	permissionExpiresAtMs: number;
	channelExpiresAtMs: number;
}

/** The explicitly injected surfaces one allocation needs; mirrors udp.ts's UdpDeps. */
export interface RelayDeps {
	readonly policy: Policy;
	now(): number;
	/** Gateway-monotone channel counter, never reused within the session. */
	mintChannel(): number | null;
}

/** The bit of a session one allocation needs. */
export interface RelaySession {
	readonly id: string;
	readonly limits: Limits;
	send(type: number, stream: number, payload?: Uint8Array | string): void;
	forget(id: number): void;
	violation(stream: number, detail: string): void;
	congested(): boolean;
	whenDrained(resume: () => void): void;
	log(event: Record<string, unknown>): void;
	/** Releases the session's count of live allocations, exactly once per allocation. */
	releaseRelay(): void;
	udpRelayDeps(): RelayDeps;
}

interface Identity {
	address: string;
	port: number;
	family: 4 | 6;
}

function identityKey(address: string, port: number): string {
	return `${address.toLowerCase()}:${port}`;
}

function clampLifetime(requested: number): number {
	const wanted = requested === 0 ? P.RELAY_LIFETIME_MIN_MS : requested;
	return Math.min(P.RELAY_LIFETIME_MAX_MS, Math.max(P.RELAY_LIFETIME_MIN_MS, wanted));
}

/** Per-stream permission set. No method here mints an authority: the caller judges BEFORE grant(). */
export class RelayPermissions {
	private readonly entries = new Map<string, RelayPermission>();
	private allocationExpiresAtMs = Number.MAX_SAFE_INTEGER;

	constructor(private readonly deps: RelayDeps) {}

	/** Called once when the gateway mints the absolute lifetime; no client frame can move this cap. */
	arm(allocationExpiresAtMs: number): void {
		this.allocationExpiresAtMs = allocationExpiresAtMs;
		this.entries.clear();
	}

	get size(): number {
		return this.entries.size;
	}

	/** Purges on every access; null means the absolute allocation lifetime is over. */
	purge(): RelayPermission[] | null {
		const now = this.deps.now();
		if (now >= this.allocationExpiresAtMs) {
			this.entries.clear();
			return null;
		}
		for (const [key, entry] of this.entries) {
			if (entry.permissionExpiresAtMs <= now || entry.channelExpiresAtMs <= now) this.entries.delete(key);
		}
		return [...this.entries.values()];
	}

	byChannel(channel: number): RelayPermission | null {
		const live = this.purge();
		return live === null ? null : live.find((entry) => entry.channel === channel) ?? null;
	}

	bySource(address: string, port: number): RelayPermission | null {
		const live = this.purge();
		if (live === null) return null;
		return this.entries.get(identityKey(address, port)) ?? null;
	}

	/** Grant from a judged event only; an existing permission is never implicitly refreshed by traffic. */
	grant(identity: Identity, channel?: number): RelayPermission | null {
		const live = this.purge();
		if (live === null) return null;
		const existing = this.entries.get(identityKey(identity.address, identity.port));
		if (existing !== undefined) return existing;
		if (live.length >= P.MAX_RELAY_PERMISSIONS) {
			let oldest: RelayPermission | null = null;
			for (const entry of live) {
				if (oldest === null || entry.permissionExpiresAtMs < oldest.permissionExpiresAtMs
					|| (entry.permissionExpiresAtMs === oldest.permissionExpiresAtMs && entry.boundAtMs < oldest.boundAtMs)) oldest = entry;
			}
			if (oldest !== null) this.entries.delete(identityKey(oldest.address, oldest.port));
		}
		const minted = channel === undefined
			? this.deps.mintChannel()
			: Number.isInteger(channel) && channel >= P.RELAY_CHANNEL_MIN && channel <= P.RELAY_CHANNEL_MAX ? channel : null;
		if (minted === null) return null;
		const now = this.deps.now();
		const entry: RelayPermission = {
			channel: minted,
			address: identity.address,
			port: identity.port,
			family: identity.family,
			boundAtMs: now,
			permissionExpiresAtMs: Math.min(now + P.RELAY_PERMISSION_LIFETIME_MS, this.allocationExpiresAtMs),
			channelExpiresAtMs: Math.min(now + P.RELAY_CHANNEL_LIFETIME_MS, this.allocationExpiresAtMs),
		};
		this.entries.set(identityKey(entry.address, entry.port), entry);
		return entry;
	}

	/** RelayRefresh re-judges every live permission; a refused one is gone, never cached as allowed. */
	rejudge(judge: (entry: RelayPermission) => boolean): RelayPermission[] | null {
		const live = this.purge();
		if (live === null) return null;
		const now = this.deps.now();
		const kept: RelayPermission[] = [];
		for (const entry of live) {
			if (!judge(entry)) {
				this.entries.delete(identityKey(entry.address, entry.port));
				continue;
			}
			const refreshed: RelayPermission = {
				...entry,
				permissionExpiresAtMs: Math.min(now + P.RELAY_PERMISSION_LIFETIME_MS, this.allocationExpiresAtMs),
				channelExpiresAtMs: Math.min(now + P.RELAY_CHANNEL_LIFETIME_MS, this.allocationExpiresAtMs),
			};
			this.entries.set(identityKey(entry.address, entry.port), refreshed);
			kept.push(refreshed);
		}
		return kept;
	}
}

interface Queued {
	channel: number;
	address: string;
	port: number;
	bytes: Uint8Array;
}

function reasonOf(error: unknown): number {
	switch ((error as { code?: string } | null)?.code) {
		case 'EPOLICY':
		case 'EACCES':
		case 'EPERM': return P.Reason.Policy;
		case 'ENOBUFS':
		case 'EMSGSIZE': return P.Reason.Limit;
		case 'EINVAL': return P.Reason.BadRequest;
		default: return P.Reason.NetworkError;
	}
}

export class RelayStream implements Stream {
	private state: 'opening' | 'open' | 'closed' = 'opening';
	private readonly permissions: RelayPermissions;
	private readonly credit: CreditBatcher;
	private readonly sink: (bytes: Uint8Array, rinfo: RemoteInfo) => boolean;
	private lifetimeMs = 0;
	private allocationExpiresAtMs = 0;
	/** Datagram bytes the client may still take in RELAY_FROM frames. */
	private sendCredit: number;
	private readonly queue: Queued[] = [];
	private queued = 0;
	/** RELAY_SEND bytes this side has not granted CREDIT for yet. */
	private unflushed = 0;
	private waitingDrain = false;
	private released = false;
	private dropLogged = 0;

	constructor(private readonly session: RelaySession, readonly id: number, private readonly parent: UdpStream,
		private readonly requestedLifetimeMs: number) {
		this.sendCredit = session.limits.window;
		this.permissions = new RelayPermissions(session.udpRelayDeps());
		this.credit = new CreditBatcher((bytes) => {
			if (this.state !== 'closed') this.session.send(P.Type.Credit, this.id, P.encodeCredit(bytes));
		});
		this.sink = (bytes, rinfo) => this.onDatagram(bytes, rinfo);
	}

	/** Synchronous: the parent socket already exists, and no name is resolved for an allocation. */
	start(): void {
		const deps = this.session.udpRelayDeps();
		const endpoint = this.parent.relayEndpoint();
		if (endpoint === null || !this.parent.setRelaySink(this.sink, () => this.destroy(P.Reason.Voluntary))) {
			return this.fail(P.Reason.Policy, 'the parent udp association is not open in this session');
		}
		const channel = deps.mintChannel();
		if (channel === null) return this.fail(P.Reason.Limit, 'the relay channel space is exhausted');
		const now = deps.now();
		this.lifetimeMs = clampLifetime(this.requestedLifetimeMs);
		this.allocationExpiresAtMs = now + this.lifetimeMs;
		this.state = 'open';
		this.permissions.arm(this.allocationExpiresAtMs);
		/* The parent's approved target was judged at UDP_OPEN; re-judge it here too, then grant. */
		const target = this.parent.judgedTarget();
		if (target !== null && this.judged(target)) this.permissions.grant(target, channel);
		const opened: P.RelayOpened = {
			relay: { address: endpoint.address, port: endpoint.port, family: endpoint.family },
			channel, lifetimeMs: this.lifetimeMs, expiresAtMs: this.allocationExpiresAtMs,
			candidates: this.candidates(endpoint),
		};
		const encoded = P.encodeRelayOpened(opened);
		if (encoded === null) return this.fail(P.Reason.Protocol, 'the relay allocation answer could not be encoded');
		this.session.send(P.Type.RelayOpened, this.id, encoded);
		/* One informational late relay candidate on the PARENT stream: DATA, never authority. */
		const relayCandidate = opened.candidates.find((candidate) => candidate.type === 'relay');
		if (relayCandidate !== undefined) {
			const bytes = P.encodeUdpCandidate(relayCandidate);
			if (bytes !== null) this.session.send(P.Type.UdpCandidate, this.parent.id, bytes);
		}
		this.session.log({ event: 'relay-open', session: this.session.id, stream: this.id,
			parent: this.parent.id, channel, lifetimeMs: this.lifetimeMs, candidates: opened.candidates.length });
	}

	/** Candidate priorities are RFC 8445 5.1.2.2 INFORMATIONAL data; no gateway decision reads one. */
	private candidates(endpoint: P.UdpOpened): P.UdpCandidate[] {
		const base = endpoint.address;
		const make = (type: P.UdpCandidateType, address: string, port: number, family: 4 | 6): P.UdpCandidate | null => {
			const priority = P.candidatePriorityFor(type, P.RELAY_COMPONENT);
			if (priority === null) return null;
			return {
				type, address, port, family, priority,
				foundation: P.candidateFoundation(type, base, 'udp', `${endpoint.address}:${endpoint.port}`),
				component: P.RELAY_COMPONENT, base, generation: 0,
			};
		};
		const list: P.UdpCandidate[] = [];
		for (const [type, address, port, family] of [
			['host', endpoint.address, endpoint.port, endpoint.family],
			['relay', endpoint.address, endpoint.port, endpoint.family],
		] as Array<[P.UdpCandidateType, string, number, 4 | 6]>) {
			const candidate = make(type, address, port, family);
			if (candidate !== null) list.push(candidate);
		}
		const reflexive = endpoint.reflexive;
		if (reflexive !== undefined) {
			const candidate = make('srflx', reflexive.address, reflexive.port, reflexive.family);
			if (candidate !== null) list.push(candidate);
		}
		return list.slice(0, P.MAX_RELAY_CANDIDATES);
	}

	/** The ONLY judging surface: a class-wide, per-datagram checkPort + evaluate on the literal. */
	private judged(identity: Identity): boolean {
		const policy = this.session.udpRelayDeps().policy;
		const portVerdict = policy.checkPort(identity.port);
		if (portVerdict !== null && !portVerdict.ok) return false;
		const verdict = policy.evaluate(identity.address, identity.port, [{ address: identity.address, family: identity.family }]);
		return verdict.ok && verdict.candidates.length > 0;
	}

	private drop(reason: string, rinfo?: RemoteInfo): void {
		if (this.dropLogged >= 8) return;
		this.dropLogged++;
		this.session.log({ event: 'relay-refused', session: this.session.id, stream: this.id,
			...(rinfo === undefined ? {} : { host: rinfo.address, port: rinfo.port }), reason });
	}

	private checkExpiry(): boolean {
		if (this.session.udpRelayDeps().now() < this.allocationExpiresAtMs) return false;
		this.destroy(P.Reason.Timeout, 'the relay allocation expired', true);
		return true;
	}

	onFrame(frame: P.Frame): void {
		if (this.state === 'closed') return;
		const limits = this.session.limits;
		switch (frame.type) {
			case P.Type.RelaySend: {
				if (this.state !== 'open') return this.session.violation(this.id, 'relay send before the allocation opened');
				const payload = P.decodeRelaySend(frame.payload, limits.maxFrame);
				if (payload === null) return this.session.violation(this.id, 'invalid RELAY_SEND');
				if (this.checkExpiry()) return;
				const permission = this.permissions.byChannel(payload.channel);
				if (permission === null) return this.session.violation(this.id, 'an unknown relay channel');
				const length = payload.bytes.length;
				if (this.unflushed + length > limits.window) return this.session.violation(this.id, 'more data in flight than the window granted');
				const bytes = new Uint8Array(payload.bytes);
				if (!this.judged(permission)) {
					this.drop('a stored permission the policy did not re-judge');
					this.credit.add(length);
					return;
				}
				this.unflushed += length;
				const sent = this.parent.sendFromRelay(bytes, permission.port, permission.address, (error) => {
					this.unflushed -= length;
					if (this.state === 'closed') return;
					this.credit.add(length);
					if (error !== null) this.onError(error);
				});
				if (!sent) {
					this.unflushed -= length;
					this.onError(new Error('the parent udp association is gone'));
				}
				return;
			}
			case P.Type.RelayRefresh: {
				if (this.state !== 'open') return this.session.violation(this.id, 'relay refresh before the allocation opened');
				const request = P.decodeRelayRefresh(frame.payload);
				if (request === null) return this.session.violation(this.id, 'invalid RELAY_REFRESH');
				if (this.checkExpiry()) return;
				const kept = this.permissions.rejudge((entry) => {
					const ok = this.judged(entry);
					if (!ok) this.drop('a permission the policy refused on refresh');
					return ok;
				});
				if (kept === null) return void this.destroy(P.Reason.Timeout, 'the relay allocation expired', true);
				const lifetimeMs = clampLifetime(request.lifetimeMs);
				const encoded = P.encodeRelayRefreshed({ lifetimeMs, expiresAtMs: this.allocationExpiresAtMs });
				if (encoded === null) return this.session.violation(this.id, 'invalid RELAY_REFRESHED');
				this.session.send(P.Type.RelayRefreshed, this.id, encoded);
				this.session.log({ event: 'relay-refresh', session: this.session.id, stream: this.id,
					lifetimeMs, permissions: kept.length });
				return;
			}
			case P.Type.Credit: {
				const granted = P.decodeCredit(frame.payload);
				if (granted === null) return this.session.violation(this.id, 'malformed CREDIT frame');
				if (this.sendCredit + granted > limits.window) return this.session.violation(this.id, 'credit above the window');
				this.sendCredit += granted;
				this.flushQueue();
				return;
			}
			case P.Type.End:
				return this.session.violation(this.id, 'end on a relay allocation');
			case P.Type.Data:
				return this.session.violation(this.id, 'data on a relay allocation');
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

	/** The parent's ONE 'message' listener forwards here before its own filter; no second listener. */
	private onDatagram(bytes: Uint8Array, rinfo: RemoteInfo): boolean {
		if (this.state !== 'open') return false;
		const limits = this.session.limits;
		if (this.checkExpiry()) return false;
		const address = rinfo.address.slice(0, 253);
		const family: 4 | 6 = isIP(rinfo.address.replace(/^::ffff:/i, '')) === 6 ? 6 : 4;
		const identity: Identity = { address, port: rinfo.port, family };
		if (rinfo.address.length > 253 || !this.judged(identity)) {
			this.drop('a source the policy did not judge', rinfo);
			return false;
		}
		/* A zero-length datagram cannot be charged to the RELAY byte window: refuse it before
		   any permission or window charge here. A false result lets the parent association
		   apply its own filter; it may emit a zero-byte UDP_FROM at zero credit charge,
		   bounded by the parent queue and session.congested() (udp.ts flushQueue). */
		if (bytes.length === 0) {
			this.drop('an empty relay datagram', rinfo);
			return false;
		}
		/* Check the frame/window bound BEFORE granting or evicting a channel: a refused
		   datagram must not mint a permission and evict the oldest binding as a side effect. */
		const addressBytes = new TextEncoder().encode(address).length;
		if (5 + addressBytes + bytes.length > limits.maxFrame || this.queued + bytes.length > limits.window) {
			this.drop('a datagram above the relay frame or window bound', rinfo);
			return false;
		}
		let permission = this.permissions.bySource(address, rinfo.port);
		if (permission === null) {
			permission = this.permissions.grant(identity);
			if (permission === null) {
				this.fail(P.Reason.Limit, 'the relay channel space is exhausted');
				return false;
			}
			this.session.log({ event: 'relay-permission', session: this.session.id, stream: this.id,
				host: address, port: rinfo.port, channel: permission.channel });
		}
		const encoded = P.encodeRelayFrom(permission.channel, address, rinfo.port, bytes, limits.maxFrame);
		if (encoded === null) {
			this.drop('a relay frame that could not be encoded', rinfo);
			return false;
		}
		this.queue.push({ channel: permission.channel, address, port: rinfo.port, bytes: new Uint8Array(bytes) });
		this.queued += bytes.length;
		this.flushQueue();
		return true;
	}

	/** Whole datagrams only; CREDIT and the WebSocket queue bound the send side. */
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
			const encoded = P.encodeRelayFrom(head.channel, head.address, head.port, head.bytes, this.session.limits.maxFrame);
			if (encoded === null) continue;
			this.sendCredit -= head.bytes.length;
			this.session.send(P.Type.RelayFrom, this.id, encoded);
			this.session.log({ event: 'relay-response', session: this.session.id, stream: this.id,
				host: head.address, port: head.port, channel: head.channel });
		}
	}

	private onError(error: Error): void {
		if (this.state === 'closed') return;
		this.fail(reasonOf(error), 'the relay datagram could not be sent');
	}

	private release(): void {
		if (this.released) return;
		this.released = true;
		this.session.releaseRelay();
	}

	/** One FAIL ends an allocation that never opened; no CLOSE follows it. */
	private fail(reason: number, detail: string): void {
		if (this.state === 'closed') return;
		this.destroy(reason, detail, false);
		this.session.send(P.Type.Fail, this.id, P.encodeReason(reason, detail));
	}

	destroy(reason: number, detail = '', notify = true): void {
		if (this.state === 'closed') return;
		this.state = 'closed';
		this.parent.clearRelaySink(this.sink);
		this.queue.length = 0;
		this.queued = 0;
		this.unflushed = 0;
		this.release();
		if (notify) this.session.send(P.Type.Close, this.id, P.encodeReason(reason, detail));
		this.session.forget(this.id);
	}
}
