# Host-side native addon fixture for the remote-peer witness

`remote-peer-addons.json` is an OFFLINE TEST FIXTURE of four published native addon prebuilds,
vendored only for `scripts/check-remote-peer.mts`. Each value is base64 of zlib-deflateRaw
bytes; each key is the path (relative to a temporary npm tree) where `require-addon` resolves it.
The check inflates them into a host-side temporary directory and resolves them with a scoped
`createRequire` rooted there, for that one process; they are NEVER planted into the guest
filesystem, bundled into the worker, shipped in the playground or used as a product dependency. The guest continues to use the pure-JavaScript
`udx-native` and `sodium-native` shims.

| Package | Version | Licence | Platforms |
| --- | --- | --- | --- |
| udx-native | 1.22.3 | Apache-2.0 | darwin-arm64, linux-x64 |
| sodium-native | 5.2.2 | MIT | darwin-arm64, linux-x64 |

These are the SAME published prebuilds the offline npm tree of the W22 hyperswarm fixture
installed. They let a real host-side Hyperswarm/HyperDHT peer (native UDX + libsodium
secretstream) act as the remote node in the witness, so an encrypted guest-to-remote connection
is not faked with a shim-to-shim peer. Only these two platforms are covered; a gate run on
another platform has no matching addon and is a held modality, not a claim of support.
