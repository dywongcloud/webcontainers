/*
 * Host-side Rust/WASM AES-GCM capability for the TLS 1.3 record path.
 *
 * The module is a fixed 64 KiB linear-memory window with no imports and no allocator
 * (packages/core/rust/owc-aead-wasm). Every value is passed explicitly: the WASM instance is
 * created lazily by createAeadWasm and owned by the ONE capability context that holds this object;
 * there is no module-level instance, cache or ambient token. A shape the module cannot serve, or
 * a runtime without WebAssembly SIMD128, is `unavailable` and the caller uses the unchanged noble
 * path. An authentication failure is `refused`, never a silent fallback.
 */
import { base64ToBytes } from '../../../../../network/virtual/host-http';
import { AEAD_WASM_BASE64, AEAD_WASM_BYTES } from './aead-wasm-bytes';

/** Fixed layout that matches `src/lib.rs` in the Rust crate. */
const KEY_OFF = 0;
const NONCE_OFF = 32;
const AAD_OFF = 44;
const DATA_OFF = 108;
const AAD_MAX = 64;
const TAG = 16;

export interface AeadWasmResult {
    readonly kind: 'ok' | 'unavailable' | 'refused';
    readonly bytes?: Uint8Array;
    /** Stable, fixed-text error code for a refused call; never carries payload data. */
    readonly code?: 'ERR_TLS_INVALID_ARG' | 'ERR_TLS_BAD_RECORD_MAC';
}

export interface AeadWasmCapability {
    /** 0 = aes-128-gcm, 1 = aes-256-gcm. */
    seal(alg: 0 | 1, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, data: Uint8Array): AeadWasmResult;
    open(alg: 0 | 1, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, data: Uint8Array): AeadWasmResult;
    /** Byte size of the embedded module, for witness output; never the module's contents. */
    readonly moduleBytes: number;
}

interface Exports {
    memory: WebAssembly.Memory;
    owc_buffer(): number;
    owc_capacity(): number;
    owc_data_offset(): number;
    owc_seal(alg: number, keyLen: number, aadLen: number, dataLen: number): number;
    owc_open(alg: number, keyLen: number, aadLen: number, dataLen: number): number;
}

const UNAVAILABLE: AeadWasmResult = { kind: 'unavailable' };
const REFUSED_ARG: AeadWasmResult = { kind: 'refused', code: 'ERR_TLS_INVALID_ARG' };

/** Explicit capability factory; a malformed module or a runtime without SIMD128 returns null. */
export function createAeadWasm(base64: string = AEAD_WASM_BASE64): AeadWasmCapability | null {
    let instance: { exports: Exports } | null = null;
    let attempted = false;
    const load = (): { exports: Exports } | null => {
        if (attempted) return instance;
        attempted = true;
        try {
            const bytes = base64ToBytes(base64);
            const mod = new WebAssembly.Module(bytes);
            const inst = new WebAssembly.Instance(mod, {});
            const ex = inst.exports as unknown as Exports;
            if (typeof ex.owc_seal !== 'function' || typeof ex.owc_open !== 'function'
                || typeof ex.owc_buffer !== 'function' || typeof ex.owc_capacity !== 'function'
                || typeof ex.owc_data_offset !== 'function' || !(ex.memory instanceof WebAssembly.Memory)) return null;
            if (ex.owc_buffer() < 0 || ex.owc_data_offset() !== DATA_OFF || ex.owc_capacity() < DATA_OFF + TAG) return null;
            instance = { exports: ex };
        } catch {
            instance = null;
        }
        return instance;
    };
    const shape = (alg: 0 | 1, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, data: Uint8Array, sealing: boolean) => {
        if (key.length !== (alg === 0 ? 16 : 32) || nonce.length !== 12 || aad.length > AAD_MAX) return false;
        return data.length <= exCapacity(load()) - DATA_OFF - (sealing ? TAG : 0);
    };
    const exCapacity = (loaded: { exports: Exports } | null) => loaded === null ? 0 : loaded.exports.owc_capacity();
    const run = (alg: 0 | 1, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, data: Uint8Array, sealing: boolean): AeadWasmResult => {
        if (!shape(alg, key, nonce, aad, data, sealing)) return UNAVAILABLE;
        const loaded = load();
        if (loaded === null) return UNAVAILABLE;
        const ex = loaded.exports;
        let view: Uint8Array;
        try { view = new Uint8Array(ex.memory.buffer, ex.owc_buffer(), ex.owc_capacity()); }
        catch { return UNAVAILABLE; }
        view.set(key, KEY_OFF);
        view.set(nonce, NONCE_OFF);
        view.set(aad, AAD_OFF);
        view.set(data, DATA_OFF);
        let rc: number;
        try {
            rc = sealing ? ex.owc_seal(alg, key.length, aad.length, data.length)
                : ex.owc_open(alg, key.length, aad.length, data.length);
        } catch {
            /* An unexpected WASM trap fails closed; it never downgrades the cipher for these bytes. */
            return REFUSED_ARG;
        }
        if (rc === -6) return { kind: 'refused', code: 'ERR_TLS_BAD_RECORD_MAC' };
        if (rc === -1 || rc === -2 || rc === -4 || rc === -5) return REFUSED_ARG;
        /* An unknown status is a protocol defect in the module, not a shape to retry on noble. */
        if (rc !== 0) return REFUSED_ARG;
        const length = sealing ? data.length + TAG : data.length - TAG;
        const out = new Uint8Array(length);
        out.set(view.subarray(DATA_OFF, DATA_OFF + length));
        return { kind: 'ok', bytes: out };
    };
    return {
        seal: (alg, key, nonce, aad, data) => run(alg, key, nonce, aad, data, true),
        open: (alg, key, nonce, aad, data) => run(alg, key, nonce, aad, data, false),
        moduleBytes: AEAD_WASM_BYTES
    };
}
