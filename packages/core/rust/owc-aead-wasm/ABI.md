# `owc-aead` ABI v1

This is the versioned contract between the Rust/WASM module (`src/lib.rs`), its TypeScript host
(`packages/core/src/process/executors/node/runtime/capabilities/aead-wasm.ts`) and the generator
(`packages/core/scripts/build-aead-wasm.mjs`). `scripts/build-aead-wasm.mjs --check` asserts that
every constant below agrees with the Rust source, the TypeScript host and the checked-in module's
export set; a change to any of them must bump `ABI_VERSION` and update all three.

| Field | v1 value |
| --- | --- |
| `ABI_VERSION` | `1` |
| `CAP` | `65536` (linear-memory window) |
| `KEY_OFF` | `0` |
| `NONCE_OFF` | `32` |
| `AAD_OFF` | `44` |
| `DATA_OFF` | `108` |
| `AAD_MAX` | `64` |
| `TAG` | `16` |
| Key lengths | `16` (`alg=0`, aes-128-gcm), `32` (`alg=1`, aes-256-gcm) |
| Nonce length | `12` |
| `owc_seal(alg, key_len, aad_len, data_len)` | encrypts `data_len` bytes at `DATA_OFF`, appends `TAG` bytes, returns `0` |
| `owc_open(alg, key_len, aad_len, data_len)` | authenticates the trailing `TAG` bytes, decrypts `data_len - TAG` bytes in place, returns `0` |

Status codes (fixed text in the host, never derived from payload data):

| Code | Meaning | Host mapping |
| --- | --- | --- |
| `0` | success | `ok` |
| `-1` | unknown algorithm | `ERR_TLS_INVALID_ARG` |
| `-2` | wrong key length | `ERR_TLS_INVALID_ARG` |
| `-4` | AAD over `AAD_MAX` | `ERR_TLS_INVALID_ARG` |
| `-5` | data out of the bounded window, or shorter than `TAG` on open | `ERR_TLS_INVALID_ARG` |
| `-6` | tag authentication failure | `ERR_TLS_BAD_RECORD_MAC` |
| other / trap | module protocol defect (fail closed) | `ERR_TLS_INVALID_ARG` |

Exports: `memory`, `owc_buffer`, `owc_capacity`, `owc_data_offset`, `owc_seal`, `owc_open`; exactly
zero imports, one non-shared linear memory, no allocator and no threads. The three fixed-status
checks run before any copy into linear memory: key/nonce/AAD bounds in `params`, and the data bound
before `from_raw_parts_mut`. `aead-wasm.ts` repeats the shape check before `view.set`, so a host
caller cannot make the module read outside its window.
