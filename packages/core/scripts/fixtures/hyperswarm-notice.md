# Hyperswarm offline test fixture: vendored npm packages

This directory is an OFFLINE TEST FIXTURE of published npm packages, vendored only for
`scripts/check-hyperswarm.mts`. It is NOT shipped container code, NOT part of the guest
runtime bundle, NOT installed into the playground, and NOT a product dependency.
The `.node` files planted by the check are tiny text placeholders, not native binaries.
All loopback network traffic in the check stays inside one OpenWebContainer instance;
no public DHT bootstrap node or external network is used.

Installed with `npm install hyperswarm@4.17.2 --ignore-scripts` (host darwin-arm64
prebuilds omitted); the JSON fixture is a base64-of-zlib-deflateRaw map of JS/JSON files.

Package | Version | Licence (from package.json)
--- | --- | ---
@hyperswarm/secret-stream | 6.9.2 | Apache-2.0
adaptive-timeout | 1.0.1 | Apache-2.0
b4a | 1.9.1 | Apache-2.0
bare-addon-resolve | 1.12.0 | Apache-2.0
bare-ansi-escapes | 2.2.4 | Apache-2.0
bare-assert | 1.3.0 | Apache-2.0
bare-buffer | 3.7.4 | Apache-2.0
bare-events | 2.10.3 | Apache-2.0
bare-fs | 4.8.8 | Apache-2.0
bare-host-parser | 1.0.0 | Apache-2.0
bare-inspect | 3.1.11 | Apache-2.0
bare-module-resolve | 1.12.6 | Apache-2.0
bare-path | 3.1.3 | Apache-2.0
bare-semver | 1.1.0 | Apache-2.0
bare-stream | 2.13.4 | Apache-2.0
bare-type | 1.6.0 | Apache-2.0
bare-url | 2.7.0 | Apache-2.0
bits-to-bytes | 1.3.0 | ISC
blind-relay | 1.6.1 | Apache-2.0
bogon | 1.3.0 | MIT
compact-encoding | 3.7.1 | Apache-2.0
compact-encoding-bitfield | 1.1.0 | Apache-2.0
compact-encoding-net | 1.3.0 | Apache-2.0
dht-rpc | 6.31.0 | MIT
events-universal | 1.0.1 | Apache-2.0
fast-fifo | 1.3.2 | MIT
generate-object-property | 2.0.1 | MIT
generate-string | 1.0.2 | MIT
hypercore-crypto | 3.7.0 | MIT
hypercore-id-encoding | 1.3.0 | Apache-2.0
hyperdht | 6.37.0 | MIT
hyperdht-address | 1.1.1 | Apache-2.0
hyperschema | 1.26.2 | Apache-2.0
hyperswarm | 4.17.2 | MIT
kademlia-routing-table | 1.0.7 | Apache-2.0
nanoassert | 2.0.0 | ISC
nat-sampler | 1.0.1 | MIT
noise-curve-ed | 2.1.0 | ISC
noise-handshake | 4.2.1 | Apache-2.0
protomux | 3.13.1 | MIT
queue-tick | 1.0.1 | MIT
record-cache | 1.2.0 | MIT
require-addon | 1.3.0 | Apache-2.0
safety-catch | 1.0.3 | MIT
shuffled-priority-queue | 2.1.0 | MIT
signal-promise | 1.0.3 | MIT
sodium-native | 5.2.2 | MIT
sodium-secretstream | 1.2.0 | MIT
sodium-universal | 5.0.1 | MIT
streamx | 2.28.1 | MIT
teex | 1.0.1 | MIT
text-decoder | 1.2.7 | Apache-2.0
time-ordered-set | 2.0.1 | MIT
timeout-refresh | 2.0.1 | MIT
udx-native | 1.22.3 | Apache-2.0
unordered-set | 2.0.1 | MIT
unslab | 1.3.1 | Apache-2.0
which-runtime | 1.4.0 | Apache-2.0
xache | 1.3.0 | MIT
z32 | 1.1.0 | MIT
