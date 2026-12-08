/*
 * The crypto_secretstream_xchacha20poly1305_* bindings the hyperswarm/hyperdht crypto path calls
 * through sodium-secretstream. The stream state lives entirely in the caller-owned 52-byte buffer:
 *
 *   key(32) || header[0..16) || counter(4 LE)
 *
 * The header is 24 random bytes; only its first 16 are carried in the state. Each message is sealed
 * with @noble/ciphers/chacha's xchacha20poly1305 under the state key and the 24-byte nonce
 * header[0..16) || counter || zeros(4), with additional data tag || ad, and is written as
 * tag(1) || MAC(16) || ciphertext(m). The counter advances by one after every successful push or
 * pull, sodium_increment-style over its four little-endian bytes.
 *
 * THIS IS SELF-CONSISTENT BETWEEN TWO SHIM PEERS, NOT libsodium WIRE-COMPATIBLE: libsodium derives
 * its key and nonce from the header, encrypts the tag byte and appends its MAC, and rekeys on the
 * TAG_REKEY/TAG_FINAL transitions. A ciphertext from the real add-on does not open here, and a
 * ciphertext made here does not open in the real add-on. The offline in-container flow only ever
 * pairs two guests running this shim.
 */
import { aeadOpen, aeadSeal, generichash, randomValues } from './primitives';
import {
    argv,
    assertLength,
    assertMinLength,
    throws,
    typedArray,
    uint32,
    write
} from './support';

const KEYBYTES = 32;
const HEADERBYTES = 24;
const HEADER_PREFIX_BYTES = 16;
const COUNTERBYTES = 4;
const COUNTER_OFFSET = KEYBYTES + HEADER_PREFIX_BYTES;
const STATEBYTES = KEYBYTES + HEADER_PREFIX_BYTES + COUNTERBYTES;
const ABYTES = 17;
const TAGBYTES = 1;
const MACBYTES = 16;
const NPUBBYTES = 24;
const MAX_MESSAGEBYTES = 0xffffffff;

const STATEBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_STATEBYTES';
const HEADERBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_HEADERBYTES';
const KEYBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_KEYBYTES';
const ABYTES_NAME = 'crypto_secretstream_xchacha20poly1305_ABYTES';
const TAGBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_TAGBYTES';

/** The additional-data argument the wrapper passes as an empty typed array and callers may pass as null. */
function optionalAd(value: unknown): Uint8Array {
    return value === null || value === undefined ? new Uint8Array(0) : typedArray(value, 'ad');
}

function checkedState(value: unknown): Uint8Array {
    const state = typedArray(value, 'state');
    assertLength(state.length, STATEBYTES, 'state', STATEBYTES_NAME);
    return state;
}

/** sodium_increment over the four counter bytes of the state, with the carry dropped at overflow. */
function incrementCounter(state: Uint8Array): void {
    let carry = 1;
    for (let i = COUNTER_OFFSET; i < COUNTER_OFFSET + COUNTERBYTES && carry; i++) {
        const sum = state[i] + carry;
        state[i] = sum & 0xff;
        carry = sum >> 8;
    }
}

/** Refuse the last counter value: the nonce must never repeat under the same state key. */
function counterFull(state: Uint8Array): boolean {
    for (let i = COUNTER_OFFSET; i < COUNTER_OFFSET + COUNTERBYTES; i++) {
        if (state[i] !== 0xff) return false;
    }
    return true;
}

/** The 24-byte XChaCha20 nonce for the message at the state's current counter. */
function nonceOf(state: Uint8Array): Uint8Array {
    const nonce = new Uint8Array(NPUBBYTES);
    nonce.set(state.subarray(KEYBYTES, COUNTER_OFFSET), 0);
    nonce.set(state.subarray(COUNTER_OFFSET, COUNTER_OFFSET + COUNTERBYTES), HEADER_PREFIX_BYTES);
    // The trailing four bytes stay zero, so the counter is the only changing part of the nonce.
    return nonce;
}

/** The AEAD additional data is the cleartext tag byte followed by the caller's ad. */
function aeadAd(tag: number, ad: Uint8Array): Uint8Array {
    const joined = new Uint8Array(TAGBYTES + ad.length);
    joined[0] = tag;
    joined.set(ad, TAGBYTES);
    return joined;
}

function keygen(args: IArguments): undefined {
    argv(args, 1, 'crypto_secretstream_xchacha20poly1305_keygen');
    const k = typedArray(args[0], 'k');
    assertLength(k.length, KEYBYTES, 'k', KEYBYTES_NAME);
    k.set(randomValues(KEYBYTES));
    return undefined;
}

function initPush(args: IArguments): number {
    argv(args, 3, 'crypto_secretstream_xchacha20poly1305_init_push');
    const state = checkedState(args[0]);
    const header = typedArray(args[1], 'header');
    const k = typedArray(args[2], 'k');
    assertLength(header.length, HEADERBYTES, 'header', HEADERBYTES_NAME);
    assertLength(k.length, KEYBYTES, 'k', KEYBYTES_NAME);
    const generated = randomValues(HEADERBYTES);
    write(header, generated);
    write(state.subarray(0, KEYBYTES), k);
    write(state.subarray(KEYBYTES, COUNTER_OFFSET), generated.subarray(0, HEADER_PREFIX_BYTES));
    state.fill(0, COUNTER_OFFSET, COUNTER_OFFSET + COUNTERBYTES);
    return 0;
}

function initPull(args: IArguments): number {
    argv(args, 3, 'crypto_secretstream_xchacha20poly1305_init_pull');
    const state = checkedState(args[0]);
    const header = typedArray(args[1], 'header');
    const k = typedArray(args[2], 'k');
    assertLength(header.length, HEADERBYTES, 'header', HEADERBYTES_NAME);
    assertLength(k.length, KEYBYTES, 'k', KEYBYTES_NAME);
    write(state.subarray(0, KEYBYTES), k);
    write(state.subarray(KEYBYTES, COUNTER_OFFSET), header.subarray(0, HEADER_PREFIX_BYTES));
    state.fill(0, COUNTER_OFFSET, COUNTER_OFFSET + COUNTERBYTES);
    return 0;
}

function push(args: IArguments): number {
    argv(args, 5, 'crypto_secretstream_xchacha20poly1305_push');
    const state = checkedState(args[0]);
    const c = typedArray(args[1], 'c');
    const m = typedArray(args[2], 'm');
    const ad = optionalAd(args[3]);
    const tag = uint32(args[4], 'tag') & 0xff;
    throws(c.length !== m.length + ABYTES, "c must 'm.byteLength + " + ABYTES_NAME + "' bytes");
    throws(m.length > MAX_MESSAGEBYTES, 'm.byteLength must be a 32bit integer');
    /* At most 2^32 - 1 messages per state; failing closed here, rather than wrapping the
       counter, is what keeps every (key, nonce) pair unique between two shim peers. */
    if (counterFull(state)) return -1;
    const sealed = aeadSeal('xchacha20poly1305', m, aeadAd(tag, ad), nonceOf(state), state.subarray(0, KEYBYTES));
    c[0] = tag;
    c.set(sealed.subarray(m.length), TAGBYTES);
    c.set(sealed.subarray(0, m.length), TAGBYTES + MACBYTES);
    incrementCounter(state);
    return 0;
}

function pull(args: IArguments): number {
    argv(args, 5, 'crypto_secretstream_xchacha20poly1305_pull');
    const state = checkedState(args[0]);
    const m = typedArray(args[1], 'm');
    const tag = typedArray(args[2], 'tag');
    const c = typedArray(args[3], 'c');
    const ad = optionalAd(args[4]);
    assertLength(tag.length, TAGBYTES, 'tag', TAGBYTES_NAME);
    assertMinLength(c.length, ABYTES, 'c', ABYTES_NAME);
    throws(m.length !== c.length - ABYTES, "m must 'c.byteLength - " + ABYTES_NAME + "' bytes");
    throws(m.length > MAX_MESSAGEBYTES, 'm.byteLength must be a 32bit integer');
    const tagByte = c[0];
    const joined = new Uint8Array(m.length + MACBYTES);
    joined.set(c.subarray(TAGBYTES + MACBYTES), 0);
    joined.set(c.subarray(TAGBYTES, TAGBYTES + MACBYTES), m.length);
    let opened: Uint8Array;
    if (counterFull(state)) return -1;
    try {
        opened = aeadOpen(
            'xchacha20poly1305', joined, aeadAd(tagByte, ad), nonceOf(state), state.subarray(0, KEYBYTES)
        );
    } catch {
        // The wrapper throws 'pull failed' for any negative status. A rejected MAC leaves the
        // message, the tag buffer and the counter alone so the peer stays in sync.
        return -1;
    }
    write(m, opened);
    tag[0] = tagByte;
    incrementCounter(state);
    return 0;
}

/** A deterministic key rotation both peers can apply at the same message: no wire-compatible rekey. */
function rekey(args: IArguments): number {
    argv(args, 1, 'crypto_secretstream_xchacha20poly1305_rekey');
    const state = checkedState(args[0]);
    const next = generichash(state.subarray(0, COUNTER_OFFSET + COUNTERBYTES), new Uint8Array(0), KEYBYTES);
    write(state.subarray(0, KEYBYTES), next);
    state.fill(0, COUNTER_OFFSET, COUNTER_OFFSET + COUNTERBYTES);
    return 0;
}

/** The bindings the shim computes for this family, by export name. */
export const SECRETSTREAM_BINDINGS: Readonly<Record<string, (args: IArguments) => unknown>> = {
    crypto_secretstream_xchacha20poly1305_init_pull: initPull,
    crypto_secretstream_xchacha20poly1305_init_push: initPush,
    crypto_secretstream_xchacha20poly1305_keygen: keygen,
    crypto_secretstream_xchacha20poly1305_pull: pull,
    crypto_secretstream_xchacha20poly1305_push: push,
    crypto_secretstream_xchacha20poly1305_rekey: rekey
};
