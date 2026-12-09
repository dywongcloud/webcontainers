/**
 * Informational ICE candidate / checklist DATA (RFC 8445 5.1.2.2 and 6.1.2.3).
 *
 * This is NOT a full RFC 8445 ICE agent. There are no sockets, timers, clock, connectivity
 * checks, nomination, consent freshness, trickle or state machine. Every exported helper is
 * pure and total: it validates its arguments, builds fresh bounded values, answers null or an
 * empty result for bad input, and never throws on untrusted data. There is no module-level
 * mutable state; every checklist is one value owned by its caller.
 *
 * NO gateway decision reads a priority or a foundation. The gateway's Policy.checkPort /
 * Policy.evaluate stay the only judging surfaces: the pairs below are informational data a
 * caller may display or log, never an address, route, permission or peer selection. The
 * owc-gw.v1 codecs in ./protocol are the single source of truth for wire shapes and type
 * preferences; this module re-uses their pure functions and re-implements the pair-priority
 * formula with BigInt because a pair priority exceeds 2^53. RFC 8445 6.1.2.3 ordering is
 * applied to order that data only: no pruning, triggered checks, timers or state transitions.
 */
import * as P from './protocol';
import type { UdpCandidate, UdpCandidateType } from './protocol';

/** Hard cap on the pairs of one checklist; matches the informational wire-protocol bound. */
export const MAX_ICE_PAIRS = 64;
/** Hard cap on the candidates gathered from one side before any pair is made. */
export const MAX_ICE_CANDIDATES = 64;

const PRIORITY_MAX = 0xffffffff;
const CANDIDATE_KEYS: readonly string[] = Object.freeze([
    'type', 'address', 'port', 'family', 'priority', 'foundation', 'component',
]);
const OPTIONAL_KEYS: readonly string[] = Object.freeze(['base', 'generation']);
const ASCII_TEXT = /^[\x20-\x7e]*$/;
const FOUNDATION_TEXT = /^[A-Za-z0-9+/]{1,32}$/;

/** One ordered candidate pair; the priority is a DECIMAL STRING made with BigInt. */
export interface IcePair {
    readonly local: UdpCandidate;
    readonly remote: UdpCandidate;
    readonly priority: string;
    /** The pair foundation: a bounded FNV hash of both candidate foundations (8 ice-chars). */
    readonly foundation: string;
}

/** A bounded, freshly built, informational view. truncated says that data was left out. */
export interface IceChecklist {
    readonly pairs: IcePair[];
    readonly truncated: boolean;
}

function asciiText(value: unknown, min: number, max: number): string | null {
    return typeof value === 'string' && value.length >= min && value.length <= max && ASCII_TEXT.test(value) ? value : null;
}

function integer(value: unknown, min: number, max: number): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/**
 * RFC 8445 5.1.2.2: priority = 2^24 * typePreference + 2^8 * localPreference + (256 - componentId).
 * Delegates to the isomorphic codec so both ends cannot disagree; total for any argument.
 */
export function candidatePriority(typePreference: number, localPreference: number, componentId: number): number | null {
    const priority = P.candidatePriority(typePreference, localPreference, componentId);
    return integer(priority, 0, PRIORITY_MAX);
}

/**
 * RFC 8445 6.1.2.3: 2^32 * MIN(G,D) + 2 * MAX(G,D) + (G>D ? 1 : 0).
 * G is the controlling-side candidate priority, D the controlled-side one. BigInt keeps the
 * full 64-bit value; the decimal string is sorted by BigInt, never by a floating point number.
 */
export function pairPriority(controlling: number, controlled: number): string | null {
    if (integer(controlling, 1, PRIORITY_MAX) === null || integer(controlled, 1, PRIORITY_MAX) === null) return null;
    const g = BigInt(controlling);
    const d = BigInt(controlled);
    const low = g < d ? g : d;
    const high = g < d ? d : g;
    return (2n ** 32n * low + 2n * high + (g > d ? 1n : 0n)).toString(10);
}

/**
 * Pure deterministic FNV-1a foundation of bounded ASCII parts (RFC 8445 5.1.1.3: type, base,
 * transport, server). Delegates to the codec; returns null for anything it cannot safely hash.
 */
export function foundationOf(...parts: string[]): string | null {
    if (parts.length < 1 || parts.length > 8) return null;
    for (const part of parts) if (asciiText(part, 1, 253) === null) return null;
    const foundation = P.candidateFoundation(...parts);
    return FOUNDATION_TEXT.test(foundation) ? foundation : null;
}

/** Strict exact key set with bounded optional keys; a throwing getter is a refusal, not an exception. */
function readCandidate(value: unknown): UdpCandidate | null {
    try {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
        const raw = value as Record<string, unknown>;
        for (const key of Object.keys(raw)) if (!CANDIDATE_KEYS.includes(key) && !OPTIONAL_KEYS.includes(key)) return null;
        for (const key of CANDIDATE_KEYS) if (!Object.prototype.hasOwnProperty.call(raw, key)) return null;
        const type = raw.type;
        if (typeof type !== 'string' || P.candidateTypePreference(type) === null) return null;
        const address = asciiText(raw.address, 1, 253);
        const port = integer(raw.port, 1, 65535);
        const family = raw.family === 4 || raw.family === 6 ? raw.family : null;
        const component = integer(raw.component, 1, 256);
        const priority = integer(raw.priority, 1, PRIORITY_MAX);
        const foundation = typeof raw.foundation === 'string' && FOUNDATION_TEXT.test(raw.foundation) ? raw.foundation : null;
        /* The generated UDP_CANDIDATE codec is the single source of truth: it recomputes
           the RFC 8445 priority from type preference and component. A fabricated priority
           must not order this informational checklist. */
        if (address === null || port === null || family === null || component === null
            || priority === null || foundation === null
            || priority !== P.candidatePriorityFor(type as UdpCandidateType, component)) return null;
        const out: UdpCandidate = {
            type: type as UdpCandidateType, address, port, family, priority, foundation, component,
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
    } catch {
        return null;
    }
}

interface Gathered {
    readonly list: UdpCandidate[];
    /** True when the input held more candidates than MAX_ICE_CANDIDATES. */
    readonly dropped: boolean;
}

function gatherOf(input: unknown): Gathered | null {
    if (!Array.isArray(input)) return null;
    const list: UdpCandidate[] = [];
    let dropped = false;
    try {
        for (let i = 0; i < input.length; i++) {
            if (i >= MAX_ICE_CANDIDATES) { dropped = true; break; }
            const candidate = readCandidate(input[i]);
            if (candidate === null) return null;
            list.push(candidate);
        }
    } catch {
        return null;
    }
    return { list, dropped };
}

/**
 * Candidate gathering as DATA: accept an array of wire-shaped candidate objects, refuse the
 * whole array if one shape is bad, and return at most MAX_ICE_CANDIDATES fresh validated copies.
 * Nothing is discovered, resolved, timed or sent; the gateway mints every real address.
 */
export function gather(input: unknown): UdpCandidate[] {
    return gatherOf(input)?.list ?? [];
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Data-only tie break so equal pair priorities have one engine-independent order. */
function tieKey(pair: IcePair): string {
    const l = pair.local;
    const r = pair.remote;
    return [
        l.foundation, r.foundation, l.address, r.address,
        String(l.port), String(r.port), String(l.component), String(r.component),
        l.type, r.type, String(l.priority), String(r.priority),
    ].join('|');
}

interface Ranked {
    readonly pair: IcePair;
    readonly key: bigint;
    readonly tie: string;
}

/**
 * Make a bounded informational checklist from two candidate arrays. Pairs are all local x remote
 * combinations, ordered by decreasing RFC 8445 6.1.2.3 pair priority (then a deterministic data
 * tie break), and capped at MAX_ICE_PAIRS. truncated reports that some pair was left out. No
 * candidate pair is ever checked, nominated, pruned by base, or handed to a gateway decision.
 */
export function checklist(local: unknown, remote: unknown): IceChecklist {
    const a = gatherOf(local);
    const b = gatherOf(remote);
    if (a === null || b === null) return { pairs: [], truncated: false };
    const ranked: Ranked[] = [];
    for (const l of a.list) {
        for (const r of b.list) {
            const priority = pairPriority(l.priority, r.priority);
            if (priority === null) continue;
            const pair: IcePair = {
                local: l, remote: r, priority,
                foundation: P.candidateFoundation(l.foundation, r.foundation),
            };
            ranked.push({ pair, key: BigInt(priority), tie: tieKey(pair) });
        }
    }
    ranked.sort((x, y) => x.key > y.key ? -1 : x.key < y.key ? 1 : compareText(x.tie, y.tie));
    const pairs = ranked.slice(0, MAX_ICE_PAIRS).map((entry) => entry.pair);
    return { pairs, truncated: a.dropped || b.dropped || ranked.length > MAX_ICE_PAIRS };
}
