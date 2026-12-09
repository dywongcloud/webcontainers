/*
 * crypto_secretstream_xchacha20poly1305_* as libsodium implements it, so a remote peer running the
 * native sodium-native add-on can open frames this shim pushes and vice versa. The 52-byte
 * caller-owned state is libsodium's struct, byte for byte:
 *
 *   k(32) || nonce(12) || _pad(8)      nonce = counter(4 LE) || inonce(8)
 *
 * init_push draws a 24-byte header, derives k with HChaCha20(key, header[0..16]), sets counter to 1
 * and takes inonce from header[16..24]; init_pull rebuilds the same state from a received header.
 * Every message uses the IETF ChaCha20 stream under (k, state.nonce): counter 0 gives the 64-byte
 * Poly1305 key block, counter 1 encrypts the 64-byte tag block and counter 2 encrypts the message.
 * The MAC covers ad || pad || tag block || ciphertext || pad || u64le(adlen) || u64le(64 + mlen),
 * and the frame is tag(1) || ciphertext(m) || mac(16). After each frame the first eight MAC bytes
 * are XORed into inonce and the counter increments; TAG_REKEY/TAG_FINAL or a counter wrap rekeys.
 */
import { hchacha } from '@noble/ciphers/chacha';
import { poly1305 } from '@noble/ciphers/_poly1305';
import { chacha20, constantTimeEqual, randomValues } from './primitives';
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
const COUNTERBYTES = 4;
const INONCEBYTES = 8;
const NONCEBYTES = COUNTERBYTES + INONCEBYTES;
const PADBYTES = 8;
const STATEBYTES = KEYBYTES + NONCEBYTES + PADBYTES;
const COUNTER_OFFSET = KEYBYTES;
const INONCE_OFFSET = COUNTER_OFFSET + COUNTERBYTES;
const HEADERBYTES = 24;
const HCHACHA_INPUTBYTES = 16;
const BLOCKBYTES = 64;
const ABYTES = 17;
const TAGBYTES = 1;
const MACBYTES = 16;
const ONETIMEAUTH_KEYBYTES = 32;
const TAG_REKEY = 2;
const MAX_MESSAGEBYTES = 0xffffffff;

const STATEBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_STATEBYTES';
const HEADERBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_HEADERBYTES';
const KEYBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_KEYBYTES';
const ABYTES_NAME = 'crypto_secretstream_xchacha20poly1305_ABYTES';
const TAGBYTES_NAME = 'crypto_secretstream_xchacha20poly1305_TAGBYTES';

/** The ChaCha20 constant "expand 32-byte k" as the four little-endian words the core loads. */
const SIGMA = new Uint32Array([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);

/** The zero padding libsodium feeds to crypto_onetimeauth_poly1305_update, never written to. */
const PAD0 = new Uint8Array(16);

/** The additional-data argument the wrapper passes as an empty typed array and callers may pass as null. */
function optionalAd(value: unknown): Uint8Array {
    return value === null || value === undefined ? new Uint8Array(0) : typedArray(value, 'ad');
}

/** Little-endian words of a byte string, whatever the host's own endianness is. */
function toWords(bytes: Uint8Array): Uint32Array {
    const words = new Uint32Array(bytes.length >>> 2);
    for (let i = 0; i < words.length; i++) {
        words[i] =
            (bytes[i * 4] | (bytes[i * 4 + 1] << 8) | (bytes[i * 4 + 2] << 16) | (bytes[i * 4 + 3] << 24)) >>> 0;
    }
    return words;
}

/** The bytes of little-endian words. */
function fromWords(words: Uint32Array): Uint8Array {
    const bytes = new Uint8Array(words.length * 4);
    for (let i = 0; i < words.length; i++) {
        bytes[i * 4] = words[i];
        bytes[i * 4 + 1] = words[i] >>> 8;
        bytes[i * 4 + 2] = words[i] >>> 16;
        bytes[i * 4 + 3] = words[i] >>> 24;
    }
    return bytes;
}

/** crypto_core_hchacha20(out, in, key, NULL): twenty rounds, no feed-forward add. */
function coreHchacha(key: Uint8Array, input: Uint8Array): Uint8Array {
    const out = new Uint32Array(8);
    hchacha(SIGMA, toWords(key), toWords(input), out);
    return fromWords(out);
}

/** STORE64_LE of a length that always fits exactly in a double. */
function u64le(value: number): Uint8Array {
    const out = new Uint8Array(8);
    let rest = value;
    for (let i = 0; i < 8; i++) {
        out[i] = rest % 256;
        rest = Math.floor(rest / 256);
    }
    return out;
}

function checkedState(value: unknown): Uint8Array {
    const state = typedArray(value, 'state');
    assertLength(state.length, STATEBYTES, 'state', STATEBYTES_NAME);
    return state;
}

/** The 12-byte IETF ChaCha20 nonce carried in the state, as a live view of the caller's buffer. */
function nonceOf(state: Uint8Array): Uint8Array {
    return state.subarray(COUNTER_OFFSET, COUNTER_OFFSET + NONCEBYTES);
}

/** _crypto_secretstream_xchacha20poly1305_counter_reset: [1, 0, 0, 0], little-endian. */
function counterReset(state: Uint8Array): void {
    state.fill(0, COUNTER_OFFSET, INONCE_OFFSET);
    state[COUNTER_OFFSET] = 1;
}

/** sodium_increment over just the four counter bytes, with the carry dropped at overflow. */
function incrementCounter(state: Uint8Array): void {
    let carry = 1;
    for (let i = COUNTER_OFFSET; i < INONCE_OFFSET && carry; i++) {
        const sum = state[i] + carry;
        state[i] = sum & 0xff;
        carry = sum >> 8;
    }
}

function counterIsZero(state: Uint8Array): boolean {
    for (let i = COUNTER_OFFSET; i < INONCE_OFFSET; i++) {
        if (state[i] !== 0) return false;
    }
    return true;
}

/** init_push / init_pull: derive k, reset the counter, load inonce and zero the struct padding. */
function initState(state: Uint8Array, k: Uint8Array, header: Uint8Array): void {
    write(state.subarray(0, KEYBYTES), coreHchacha(k, header.subarray(0, HCHACHA_INPUTBYTES)));
    state.fill(0, COUNTER_OFFSET);
    state[COUNTER_OFFSET] = 1;
    state.set(header.subarray(HCHACHA_INPUTBYTES, HEADERBYTES), INONCE_OFFSET);
}

/**
 * crypto_secretstream_xchacha20poly1305_rekey: XOR k || inonce with the ChaCha20 stream under
 * (k, state.nonce) at counter 0, then split the 40 bytes back into k and inonce.
 */
function rekeyState(state: Uint8Array): void {
    const input = new Uint8Array(KEYBYTES + INONCEBYTES);
    input.set(state.subarray(0, KEYBYTES), 0);
    input.set(state.subarray(INONCE_OFFSET, INONCE_OFFSET + INONCEBYTES), KEYBYTES);
    const next = chacha20(state.subarray(0, KEYBYTES), nonceOf(state), input, undefined, 0);
    write(state.subarray(0, KEYBYTES), next.subarray(0, KEYBYTES));
    state.set(next.subarray(KEYBYTES, KEYBYTES + INONCEBYTES), INONCE_OFFSET);
    counterReset(state);
}

/**
 * The Poly1305 MAC of one frame. libsodium's second pad length is
 * (0x10 - (sizeof block) + mlen) & 0xf, NOT the block-aligning (0x10 - (sizeof block + mlen)) & 0xf:
 * its own source comments call that out and the misaligned input is part of the wire format.
 */
function macOf(
    polyKey: Uint8Array,
    ad: Uint8Array,
    tagBlock: Uint8Array,
    ct: Uint8Array
): Uint8Array {
    const auth = poly1305.create(polyKey);
    auth.update(ad);
    auth.update(PAD0.subarray(0, (0x10 - ad.length) & 0xf));
    auth.update(tagBlock);
    auth.update(ct);
    auth.update(PAD0.subarray(0, (0x10 - BLOCKBYTES + ct.length) & 0xf));
    auth.update(u64le(ad.length));
    auth.update(u64le(BLOCKBYTES + ct.length));
    return auth.digest();
}

/** XOR_BUF(STATE_INONCE, mac) then sodium_increment, then the TAG_REKEY / wrap rekey test. */
function advanceState(state: Uint8Array, mac: Uint8Array, tag: number): void {
    for (let i = 0; i < INONCEBYTES; i++) {
        state[INONCE_OFFSET + i] ^= mac[i];
    }
    incrementCounter(state);
    if ((tag & TAG_REKEY) !== 0 || counterIsZero(state)) rekeyState(state);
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
    initState(state, k, generated);
    return 0;
}

function initPull(args: IArguments): number {
    argv(args, 3, 'crypto_secretstream_xchacha20poly1305_init_pull');
    const state = checkedState(args[0]);
    const header = typedArray(args[1], 'header');
    const k = typedArray(args[2], 'k');
    assertLength(header.length, HEADERBYTES, 'header', HEADERBYTES_NAME);
    assertLength(k.length, KEYBYTES, 'k', KEYBYTES_NAME);
    initState(state, k, header);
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
    const k = state.subarray(0, KEYBYTES);
    const nonce = nonceOf(state);
    const block0 = chacha20(k, nonce, new Uint8Array(BLOCKBYTES), undefined, 0);
    const tagBlock = new Uint8Array(BLOCKBYTES);
    tagBlock[0] = tag;
    /* crypto_stream_chacha20_ietf_xor_ic at counter 1: the encrypted 64-byte tag block. */
    const encryptedBlock = chacha20(k, nonce, tagBlock, undefined, 1);
    c[0] = encryptedBlock[0];
    const ct = chacha20(k, nonce, m, undefined, 2);
    c.set(ct, TAGBYTES);
    const mac = macOf(block0.subarray(0, ONETIMEAUTH_KEYBYTES), ad, encryptedBlock, ct);
    c.set(mac, TAGBYTES + ct.length);
    advanceState(state, mac, tag);
    return ct.length + ABYTES;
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
    const mlen = m.length;
    /* libsodium sets *tag_p = 0xff up front, before any MAC check. */
    tag[0] = 0xff;
    const k = state.subarray(0, KEYBYTES);
    const nonce = nonceOf(state);
    const block0 = chacha20(k, nonce, new Uint8Array(BLOCKBYTES), undefined, 0);
    /* XOR the zero block at counter 1, then put the received encrypted tag byte back: the MAC
       covers the encrypted tag block, not the decrypted tag. */
    const encryptedBlock = chacha20(k, nonce, new Uint8Array(BLOCKBYTES), undefined, 1);
    const clearTag = c[0] ^ encryptedBlock[0];
    encryptedBlock[0] = c[0];
    const ct = c.subarray(TAGBYTES, TAGBYTES + mlen);
    const mac = macOf(block0.subarray(0, ONETIMEAUTH_KEYBYTES), ad, encryptedBlock, ct);
    const storedMac = c.subarray(TAGBYTES + mlen, TAGBYTES + mlen + MACBYTES);
    if (!constantTimeEqual(mac, storedMac)) {
        /* A rejected MAC leaves the message and the 52-byte state untouched. */
        return -1;
    }
    write(m, chacha20(k, nonce, ct, undefined, 2));
    tag[0] = clearTag;
    advanceState(state, mac, clearTag);
    return mlen;
}

function rekey(args: IArguments): number {
    argv(args, 1, 'crypto_secretstream_xchacha20poly1305_rekey');
    const state = checkedState(args[0]);
    rekeyState(state);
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
