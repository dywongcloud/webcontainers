# Third-party notices for `owc-aead.wasm`

The checked-in WASM artifact is built offline from four RustCrypto crates pinned by `Cargo.lock`.
Each is dual-licensed `MIT OR Apache-2.0`; their exact license texts are in `licenses/` beside this
file, copied from the cached crates used by the `--offline --locked` build:

| Crate | Version | SPDX | License texts |
| --- | --- | --- | --- |
| `aes-gcm` | 0.10.3 | `MIT OR Apache-2.0` | `licenses/aes-gcm-0.10.3.LICENSE-MIT`, `.LICENSE-APACHE` |
| `aes` | 0.8.4 | `MIT OR Apache-2.0` | `licenses/aes-0.8.4.LICENSE-MIT`, `.LICENSE-APACHE` |
| `ghash` | 0.5.1 | `MIT OR Apache-2.0` | `licenses/ghash-0.5.1.LICENSE-MIT`, `.LICENSE-APACHE` |
| `ctr` | 0.9.2 | `MIT OR Apache-2.0` | `licenses/ctr-0.9.2.LICENSE-MIT`, `.LICENSE-APACHE` |

Transitive RustCrypto crates resolved by `Cargo.lock` (`aead`, `cipher`, `crypto-common`, `inout`,
`polyval`, `subtle`, `universal-hash`) carry the same dual license; their texts are available from
the same offline registry cache used by `--rebuild`. No crate source is vendored: the build resolves
from the pinned lockfile and the local cargo registry cache. The repository root `LICENSE` and
`packages/core/package.json`'s `ISC` declaration cover the project's own code, not these crates;
their notices are carried here so distributing the checked-in `.wasm` keeps the attributions with
the artifact.

`ABI.md` in this directory is the versioned layout and status-code contract shared by `src/lib.rs`,
`aead-wasm.ts` and `scripts/build-aead-wasm.mjs --check`.
