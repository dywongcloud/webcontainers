# Pending validation

One line per changed file: `file | row | witness`. Literal outputs of every witness named below are
recorded in `docs/VALIDATION_WITNESSES.md`; `AGENTS.md` and `docs/workflows.md` carry the swarm record.
The witnesses are the checks in `packages/core/scripts/` and `packages/gateway/scripts/`; this ledger
names them, it is not itself a check. W3 is a Node-hosted container with no page at all, so it
witnesses `configureGateway()` reconnecting the same container. W10 is a bounded browser
no-reload witness for a gateway-ONLY restart: its page origin is a harness-only Vite config and
it does NOT cover restarting the published Vite plugin. W2's browser runs used a stale worker
bundle through two wrong workspace links; W9 is the corrected-bundle re-run to cite.

Witnesses: W1 `node scripts/check-uplink-gate.mjs` (40 suites from W30, default offline; W13 quotes the earlier 22-suite and W17 the 24-suite stdout verbatim; one `OWC_LIVE=1` run of the 22-suite gate was green on this host but its stdout is NOT quoted in this ledger);
W2 real Chrome on :5173 (PG_OK, REDIS_OK, DENIED, TLS_OK, REST_OK, EXPOSE :3000, host-side 200, /info 421; pre-link-correction bundle);
W3 `check-container-bridge.mts` (container.expose + gateway restart with a new token in a Node-hosted container);
W4 `tsc --noEmit` for gateway, core, api, playground app and playground node;
W5 two-step `BUILD_TARGET=worker tsup` then `tsup`, `settleIO=1`, generated-file checks current;
W6 shadowed-openssl mutation (check-uplink-tls exits 1, gate exits 1);
W7 historical docs grep for the RESERVED-streaming, "five measured", OWC_LIVE and phantom-FETCH claims of the published tree (superseded by W13's implemented path);
W8 byte-compare the 51 feature-commit blobs against this tree;
W9 corrected-bundle full real-Chrome re-run after both workspace links were repointed;
W10 gateway-only restart with distinct BEFORE_PONG/AFTER_PONG markers on the corrected bundle;
W11 `check-tls-throughput.mts` (15 checks: binary AEAD parity, size/AAD/prototype-key bounds, within-run boundary ratio, 4 MiB bulk hash; 19 with the optional two-tree A/B) and `check-tls-bridge-bound.mts` (bridge bound before the host copy) and `check-tls-fallback.mts` (mixed-bridge fallback);
W12 real Chrome on :5173 (small TLS handshake, 64 KiB/256 KiB/1 MiB round trips on both trees, rebuilt-bundle markers);
W13 streaming FETCH/FETCH_HEAD offline: `check-gateway-fetch-stream.mts` (37), `check-uplink-fetch.mts` (21), `check-http-wire-route.mts` (15), W1's 22-suite gate and the recursive swarm `wf_fd0f8ac9-541` (read-only research);
W14 `check-redis-driver.mts` (13, real ioredis in a Node-hosted guest against an in-process RESP fixture; needs `OWC_DB_PACKAGES`, NOT in the gate);
W15 `check-virtual-nic.mts` (29), `examples/virtual-nic/live-nic.mts` (6), `check-cluster-namespace.mts` (15) and the bounded Rust/WASM measurement (no Rust code added);
W16 real-Chrome witnesses on the published-tree clone: a browser-tab navigation to the gateway-minted NIC hostname, a page-realm streaming FETCH/FETCH_HEAD round trip, the rebuilt worker bundle loaded by Chrome, and one offline 22-suite gate run;
W17 Rust/WASM AES-GCM: `check-aead-wasm.mts` (18), `build-aead-wasm.mjs --check`, the 24-suite gate, two eight-run 4 MiB TLS A/B controls, a real-Chrome WASM parity micro-witness, W4/W5 and the recursive swarm `wf_102272a8-a76`;
W18 swarm-critic follow-ups: `wf_102272a8-a76` completed (67 agents), discovery dedup fix, ABI v1 manifest + 10 license notices with `--check` cross-checks, and an aes-256-gcm capability re-pricing; the critic's held browser/backend-marker modalities are named in W18;
W19 reduced-stack WASM (3 pages/196608 B), 24-check footprint suite, lookup-signal disjointness fix with a published-tree control, deterministic check-wire cap burst, two 4 MiB A/B controls, and the recursive optimization swarm `wf_584d3f30-5b7`;
W20 QUIC/HTTP3 presence: `check-quic-present.mts` (12 checks, two authority forms), `build-quic-guest.mjs --check`, the localhost UDP-family fix and the recursive swarm `wf_8fdd1bd1-fff`;
W21 Web3: `check-web3.mts` (33 checks), the `owc:internal/web3` guest built-in, Ethereum/Solana JSON-RPC and Chainlink/REST oracle fixtures through a real gateway, and the recursive swarm `wf_4af7be8a-27f`.
W22 Hyperswarm: `check-hyperswarm.mts` (26 checks), `check-udx-shim.mts` (5 checks), the `udx-native` and extended sodium Node-API shims, an offline JS/JSON-only npm fixture and three local HyperDHT nodes with a two-way Noise/secretstream payload in one real container.
W23 remote hyperswarm: `check-remote-hyperswarm.mts` (31 checks), the policy-judged `owc-gw.v1` UDP association (`UdpOpen`/`UdpOpened`/`UdpFrom`), gateway/host `dgram` relay, hub external `sendUdp` branch, `udx_napi_lookup` DNS path and the offline LAN-address UDP fixture.
W24 remote peer: `check-remote-peer.mts` (23 checks), native UDX wire + libsodium secretstream in the guest shims, gateway inbound-source re-judgment, committed host-side native addon fixtures, and a witnessed encrypted guest<->remote native Hyperswarm connection with a two-way payload, plus the recursive agent swarm `wf_215f4943-f25`.
W25 public simulation: `check-public-hyperswarm.mts` (33 checks), gateway STUN reflexive discovery, IPv6 UDP6 association, public-bootstrap DNS alias, three native peers, reverse proxy, and the orient swarm `wf_c06e3214-3b8`.
W26 live internet: bounded public STUN/DNS/bootstrap test (`live-3.log`), named-STUN resolution fix with an offline regression (`check-public-hyperswarm.mts` 34 checks), and the W26 live-test ceilings.
W27 ceilings: bounded public-DHT rendezvous attempt (`rendezvous-1.log`, no connection event), real CI run `48223982876` with the `.github/workflows/owc-uplink-gate.yml` workflow, headful Chrome `:5173` page witness, and exact held-item causes.
W28 primitives: `check-gateway-relay.mts` (65 checks), `check-ipv6-udx.mts` (30 checks), `check-uplink-ice.mts` (37 checks), `udx_napi_stream_relay_to` native-id rewrite, TURN-like relay frames, informational ICE checklist, and the recursive swarm `wf_1f6bab42-beb` (3/3 REFUTED at revision level).

## Changed files

- `AGENTS.md` | owc-aaa-claims-closure, owc-tls-throughput | W1 gate + W4 tsc + W7 docs grep + W8 blob compare + W11/W12 + full audit (29942 bytes at c2f08a46; 29958 at W16; 29984 at W17)
- `Readme.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `apps/playground/src/App.tsx` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `apps/playground/src/hooks/useContainer.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `docs/README.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `docs/api.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `docs/architecture.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `docs/external-databases.md` | owc-aaa-claims-closure, owc-tls-throughput | W1 gate + W7 docs grep + W8 blob compare + W11/W12 ratios
- `docs/known-limitations.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `docs/reference/isolation-boundaries.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `docs/workflows.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `packages/api/src/container/container.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/api/src/container/types.ts` | owc-aaa-http-rest | W1 gate + W2 real Chrome (REST_OK/BROWSER_ROUTE_FAIL) + W4 tsc + W5 dist
- `packages/api/src/gateway.ts` | owc-aaa-http-rest | W1 gate + W2 real Chrome (REST_OK/BROWSER_ROUTE_FAIL) + W4 tsc + W5 dist
- `packages/api/src/worker/types.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/core/package.json` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist
- `packages/core/scripts/build-ca-roots.mjs` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist
- `packages/core/scripts/check-container-bridge.mts` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist | (7 checks)
- `packages/core/scripts/check-uplink-fixes.mts` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist | (17 checks)
- `packages/core/scripts/check-uplink-gate.mjs` | owc-aaa-session-continuity, owc-tls-throughput | W1 gate (17 suites, 0 failed, 0 held) + W3 T3 + W4 tsc + W5 dist
- `packages/core/scripts/check-uplink-inbound.mts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist | (49 checks)
- `packages/core/scripts/check-uplink-tls.mts` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist | (9 checks)
- `packages/core/src/container.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/core/src/network/uplink/client.ts` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist
- `packages/core/src/network/uplink/protocol.ts` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist
- `packages/core/src/network/uplink/types.ts` | owc-aaa-session-continuity | W1 gate + W3 full-container bridge (T3) + W4 tsc + W5 dist
- `packages/core/src/network/virtual/host-http.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/core/src/network/virtual/hub.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/core/src/process/executors/node/runtime/capabilities/http.ts` | owc-aaa-http-rest | W1 gate + W2 real Chrome (REST_OK/BROWSER_ROUTE_FAIL) + W4 tsc + W5 dist
- `packages/core/src/process/executors/node/runtime/services.ts` | owc-aaa-http-rest | W1 gate + W2 real Chrome (REST_OK/BROWSER_ROUTE_FAIL) + W4 tsc + W5 dist
- `packages/core/src/worker-code.d.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/core/src/worker-entry.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/README.md` | owc-aaa-claims-closure | W7 docs grep + W8 published blob compare + W1 gate
- `packages/gateway/package.json` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/scripts/check-gateway-fetch.mts` | owc-aaa-http-rest | W1 gate + W2 real Chrome (REST_OK/BROWSER_ROUTE_FAIL) + W4 tsc + W5 dist | (28 checks)
- `packages/gateway/scripts/check-gateway-fixes.mts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist | (34 checks)
- `packages/gateway/scripts/check-inbound.mts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist | (32 checks)
- `packages/gateway/src/cli.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/config.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/fetch.ts` | owc-aaa-http-rest | W1 gate + W2 real Chrome (REST_OK/BROWSER_ROUTE_FAIL) + W4 tsc + W5 dist
- `packages/gateway/src/inbound.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/index.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/policy.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/protocol.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/server.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist
- `packages/gateway/src/vite.ts` | owc-aaa-inbound-exposure | W1 gate + W2 real Chrome + W3 full-container bridge + W4 tsc + W5 dist

- `packages/gateway/scripts/check-gateway-fetch-bounds.mts` | owc-aaa-http-rest | W1 gate + W4 tsc | (6 checks)
- `docs/VALIDATION_WITNESSES.md` | owc-aaa-claims-closure, owc-tls-throughput | W1..W12 literal outputs

- `.claude/workflows/owc-aaa-recursive-swarm.js` | owc-aaa-claims-closure | W7 docs grep + W1 gate
- `.claude/workflows/owc-aaa-swarm-cell.js` | owc-aaa-claims-closure | W7 docs grep + W1 gate
- `docs/PENDING_VALIDATION.md` | owc-aaa-claims-closure, owc-tls-throughput | W7 docs grep + W8 blob compare + W11/W12 ledger

- `packages/core/src/process/executors/node/runtime/capabilities/types.ts` | owc-tls-throughput | W1 gate + W4 tsc + W11 parity
- `packages/core/src/process/executors/node/runtime/capabilities/tls-crypto.ts` | owc-tls-throughput | W1 gate + W4 tsc + W11 parity / error paths
- `packages/core/src/process/executors/node/runtime/capabilities/index.ts` | owc-tls-throughput | W1 gate + W4 tsc + W11 registry isolation
- `packages/core/src/process/executors/node/runtime/capabilities/dispatch.ts` | owc-tls-throughput | W1 gate + W4 tsc + W11 unknown-op refusal
- `packages/core/src/process/executors/node/runtime/host-bridge.ts` | owc-tls-throughput | W1 gate + W4 tsc + W5 dist + W11 binary answer
- `packages/core/src/process/executors/node/process.ts` | owc-tls-throughput | W1 gate + W4 tsc + W5 dist + W11 binary answer
- `packages/core/src/process/executors/node/runtime/guest/spine.ts` | owc-tls-throughput | W1 gate + W4 tsc + W5 dist + W11 guest helper
- `packages/core/src/process/executors/node/runtime/guest/modules/tls-engine.ts` | owc-tls-throughput | W1 gate + W4 tsc + W5 dist + W11 A/B + check-uplink-tls 6 MiB hash
- `packages/core/src/process/executors/node/runtime/guest/modules/tls.ts` | owc-tls-throughput | W1 gate + W4 tsc + W5 dist + W11 A/B
- `packages/core/scripts/check-tls-throughput.mts` | owc-tls-throughput | W1 gate (15 checks) + W11 A/B control
- `packages/core/scripts/check-tls-bridge-bound.mts` | owc-tls-throughput | W1 gate + W11 bridge bound | (2 checks)
- `packages/core/scripts/check-tls-fallback.mts` | owc-tls-throughput | W1 gate + W11 mixed-bridge fallback | (3 checks)

## Streaming FETCH, virtual NIC, cluster and driver witnesses (owc-aaa-streaming-nic)

- `AGENTS.md` | owc-aaa-streaming-nic | W1 gate + W4 tsc + W13/W15 + full audit (< 30000 bytes)
- `docs/PENDING_VALIDATION.md` | owc-aaa-streaming-nic | W1 gate + W7 historical docs grep + W13/W14/W15
- `docs/VALIDATION_WITNESSES.md` | owc-aaa-streaming-nic | W1 gate + W13/W14/W15 literal lines
- `docs/external-databases.md` | owc-aaa-streaming-nic | W1 gate + W7 + W13/W14/W15
- `docs/known-limitations.md` | owc-aaa-streaming-nic | W1 gate + W7 + W13
- `docs/architecture.md` | owc-aaa-streaming-nic | W7 + W13 (transport paragraph)
- `docs/workflows.md` | owc-aaa-streaming-nic | W13 swarm run record (read-only research, no endorsement claim)
- `packages/gateway/README.md` | owc-aaa-streaming-nic | W1 gate + W7 + W13
- `packages/gateway/src/protocol.ts` | owc-aaa-streaming-nic | W1 generated-copy check + W13 decoders/caps
- `packages/gateway/src/fetch-stream.ts` | owc-aaa-streaming-nic | W13 (37 checks: both directions, CREDIT, guards, teardown)
- `packages/gateway/src/server.ts` | owc-aaa-streaming-nic | W1 gate + W13 WELCOME/dispatch/limits
- `packages/gateway/src/fetch.ts` | owc-aaa-streaming-nic | W1 gate + W13 stale RESERVED header comment removed
- `packages/gateway/scripts/check-gateway-fetch-stream.mts` | owc-aaa-streaming-nic | W13 (37 checks)
- `packages/gateway/scripts/check-gateway-fixes.mts` | owc-aaa-streaming-nic | W1 gate (phantom-frame regressions updated to the implemented path) | (34 checks)
- `packages/core/src/network/uplink/protocol.ts` | owc-aaa-streaming-nic | W1 generated-copy check
- `packages/core/src/network/uplink/client.ts` | owc-aaa-streaming-nic | W1 gate + W13 (21 checks)
- `packages/core/src/network/uplink/types.ts` | owc-aaa-streaming-nic | W4 tsc + W13 (optional fetch keeps typed legacy uplinks valid)
- `packages/core/src/index.ts` | owc-aaa-streaming-nic | W4 tsc + W13 (streaming types exported)
- `packages/core/src/process/executors/node/runtime/capabilities/http.ts` | owc-aaa-streaming-nic | W13 (15 checks: wire arm + unchanged buffered fallback)
- `packages/core/scripts/check-uplink-fetch.mts` | owc-aaa-streaming-nic | W13 (21 checks)
- `packages/core/scripts/check-http-wire-route.mts` | owc-aaa-streaming-nic | W13 (15 checks)
- `packages/core/scripts/check-uplink-gate.mjs` | owc-aaa-streaming-nic | W1 (22 suites, 0 failed, 0 held)
- `packages/core/src/network/virtual/nic.ts` | owc-aaa-streaming-nic | W15 (29 checks)
- `packages/core/src/network/virtual/hub.ts` | owc-aaa-streaming-nic | W1 gate + W15 attachNic
- `packages/core/src/network/manager.ts` | owc-aaa-streaming-nic | W1 gate + W15 passthrough
- `packages/core/scripts/check-virtual-nic.mts` | owc-aaa-streaming-nic | W15 (29 checks)
- `examples/virtual-nic/README.md` | owc-aaa-streaming-nic | W15 (live example steps, no real-Chrome claim)
- `examples/virtual-nic/live-nic.mts` | owc-aaa-streaming-nic | W15 (6 checks, host-side request to the minted hostname)
- `packages/core/src/process/executors/node/runtime/guest/modules/child.ts` | owc-aaa-streaming-nic | W15 cluster Worker casing
- `packages/core/scripts/check-cluster-namespace.mts` | owc-aaa-streaming-nic | W15 (15 checks)
- `packages/core/scripts/check-redis-driver.mts` | owc-aaa-streaming-nic | W14 (13 checks, HELD when the offline package tree is absent)

## W16 documentation / claim-ceiling updates (owc-aaa-streaming-nic)

- `AGENTS.md` | owc-aaa-streaming-nic | W16 (W9-W16 pointer; 29985 bytes, under 30000)
- `docs/PENDING_VALIDATION.md` | owc-aaa-streaming-nic | W16 witness line + ledger
- `docs/VALIDATION_WITNESSES.md` | owc-aaa-streaming-nic | W16 literal `bsk` outputs and ceilings
- `docs/external-databases.md` | owc-aaa-streaming-nic | W16 held-item wording
- `docs/known-limitations.md` | owc-aaa-streaming-nic | W16 claim ceiling
- `docs/api.md` | owc-aaa-streaming-nic | W4 tsc + pinned `packages/api/src/container/types.ts` anchors
- `docs/architecture.md` | owc-aaa-streaming-nic | binary-answer channel diagram + text alternative
- `packages/gateway/README.md` | owc-aaa-streaming-nic | W16 witness pointer
- `docs/README.md` | owc-aaa-streaming-nic | W16 Mermaid render-witness ceiling (one altered block)

## W17 Rust/WASM files (owc-rust-wasm-aead)

- `AGENTS.md` | owc-rust-wasm-aead | W17 (W9-W17 pointer; kept under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | owc-rust-wasm-aead | W1/W17 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | owc-rust-wasm-aead | W17 complete gate/Chrome stdout + A/B ceilings
- `docs/external-databases.md` | owc-rust-wasm-aead | W17 TLS throughput paragraph
- `docs/known-limitations.md` | owc-rust-wasm-aead | W17 capability pointer
- `docs/architecture.md` | owc-rust-wasm-aead | W17 prose only (no fenced Mermaid block changed)
- `packages/core/scripts/check-uplink-gate.mjs` | owc-rust-wasm-aead | W17 (24 suites, floor 18)
- `packages/core/scripts/build-aead-wasm.mjs` | owc-rust-wasm-aead | W17 generated check
- `packages/core/scripts/check-aead-wasm.mts` | owc-rust-wasm-aead | W17 (18 checks)
- `packages/core/rust/owc-aead-wasm/Cargo.toml` | owc-rust-wasm-aead | W17 generator + A/B
- `packages/core/rust/owc-aead-wasm/Cargo.lock` | owc-rust-wasm-aead | W17 pinned offline crates
- `packages/core/rust/owc-aead-wasm/src/lib.rs` | owc-rust-wasm-aead | W17 no_std crate, -D warnings
- `packages/core/rust/owc-aead-wasm/owc-aead.wasm` | owc-rust-wasm-aead | W17 checked-in 22116-byte artifact
- `packages/core/src/process/executors/node/runtime/capabilities/aead-wasm.ts` | owc-rust-wasm-aead | W17 lazy per-process capability
- `packages/core/src/process/executors/node/runtime/capabilities/aead-wasm-bytes.ts` | owc-rust-wasm-aead | W17 generated embedding
- `packages/core/src/process/executors/node/runtime/capabilities/tls-crypto.ts` | owc-rust-wasm-aead | W17 byte-exact parity + fixed-text refusals
- `packages/core/src/process/executors/node/runtime/capabilities/types.ts` | owc-rust-wasm-aead | W17 optional explicit capability
- `packages/core/src/process/executors/node/process.ts` | owc-rust-wasm-aead | W17 context wiring, W4 tsc, W5 dist

## W18 critic follow-up files (owc-rust-wasm-aead)

- `.claude/workflows/owc-aaa-recursive-swarm.js` | owc-rust-wasm-aead | W18 key+claim discovery dedup
- `docs/PENDING_VALIDATION.md` | owc-rust-wasm-aead | W18 witness line + ledger
- `docs/VALIDATION_WITNESSES.md` | owc-rust-wasm-aead | W18 critic gaps, fixes and held modalities
- `docs/workflows.md` | owc-rust-wasm-aead | W18 dedup note
- `packages/core/scripts/build-aead-wasm.mjs` | owc-rust-wasm-aead | W18 generated ABI/notice check
- `packages/core/rust/owc-aead-wasm/NOTICE.md` | owc-rust-wasm-aead | W18 crate attributions
- `packages/core/rust/owc-aead-wasm/ABI.md` | owc-rust-wasm-aead | W18 ABI v1 layout/status contract
- `packages/core/rust/owc-aead-wasm/licenses/aes-gcm-0.10.3.LICENSE-MIT` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/aes-gcm-0.10.3.LICENSE-APACHE` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/aes-0.8.4.LICENSE-MIT` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/aes-0.8.4.LICENSE-APACHE` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/ghash-0.5.1.LICENSE-MIT` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/ghash-0.5.1.LICENSE-APACHE` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/ctr-0.9.2.LICENSE-MIT` | owc-rust-wasm-aead | W18 exact crate notice
- `packages/core/rust/owc-aead-wasm/licenses/ctr-0.9.2.LICENSE-APACHE` | owc-rust-wasm-aead | W18 exact crate notice

## W19 footprint / concurrency files (owc-rust-wasm-aead)

- `AGENTS.md` | owc-rust-wasm-aead | W19 (25-suite pointer, W9-W19; under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | owc-rust-wasm-aead | W1/W19 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | owc-rust-wasm-aead | W19 complete gate stdout + ceilings
- `docs/workflows.md` | owc-rust-wasm-aead | W19 recursive-swarm / panel run records
- `docs/external-databases.md` | owc-rust-wasm-aead | W19 gate/footprint wording
- `packages/core/scripts/check-uplink-gate.mjs` | owc-rust-wasm-aead | W19 (25 suites, floors 24 and 8)
- `packages/core/scripts/build-aead-wasm.mjs` | owc-rust-wasm-aead | W19 memory-section/ABI/flag checks
- `packages/core/scripts/check-aead-wasm.mts` | owc-rust-wasm-aead | W19 (24 checks)
- `packages/core/rust/owc-aead-wasm/owc-aead.wasm` | owc-rust-wasm-aead | W19 22114-byte 3-page artifact
- `packages/core/rust/owc-aead-wasm/ABI.md` | owc-rust-wasm-aead | W19 build-footprint contract
- `packages/core/src/process/executors/node/runtime/capabilities/aead-wasm-bytes.ts` | owc-rust-wasm-aead | W19 generated embedding
- `packages/gateway/src/server.ts` | owc-rust-wasm-aead | W19 disjoint shared lookup, 25-suite gate
- `packages/gateway/scripts/check-gateway-lookup-disjoint.mts` | owc-rust-wasm-aead | W19 (8 checks)
- `packages/gateway/scripts/check-wire.mts` | owc-rust-wasm-aead | W19 deterministic cap burst (floor 60 unchanged) | (60 checks)

## W20 QUIC presence files (owc-quic-tls12)

- `AGENTS.md` | owc-quic-tls12 | W20 (W9-W20 pointer, under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | owc-quic-tls12 | W1/W20 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | owc-quic-tls12 | W20 complete gate stdout + ceilings
- `docs/workflows.md` | owc-quic-tls12 | W20 swarm run record
- `docs/external-databases.md` | owc-quic-tls12 | W20 QUIC presence paragraph
- `packages/core/scripts/check-uplink-gate.mjs` | owc-quic-tls12 | W20 (28 suites, floors 12 and 20, quic-guest generated check)
- `packages/core/scripts/check-quic-present.mts` | owc-quic-tls12 | W20 (12 checks)
- `packages/core/src/network/quic/guest-entry.ts` | owc-quic-tls12 | W20 localhost UDP-family dial fix
- `packages/core/src/process/executors/node/runtime/guest/modules/quic.ts` | owc-quic-tls12 | W20 regenerated 296106-byte guest script
- `packages/core/src/process/executors/node/runtime/guest/modules/tls-engine.ts` | owc-quic-tls12 | W20 opt-in TLS 1.2 client subset
- `packages/core/src/process/executors/node/runtime/guest/modules/tls.ts` | owc-quic-tls12 | W20 version/cipher/API plumbing
- `packages/core/scripts/check-tls12-handshake.mts` | owc-quic-tls12 | W20 (20 checks)
- `docs/known-limitations.md` | owc-quic-tls12 | W20 scoped TLS 1.2 ceilings
- `docs/reference/compatibility-notes.md` | owc-quic-tls12 | W20 scoped TLS 1.2 / QUIC notes

## W21 Web3 files (owc-web3)

- `AGENTS.md` | owc-web3 | W21 (29-suite / W9-W21 pointers, under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | owc-web3 | W1/W21 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | owc-web3 | W21 complete gate stdout + ceilings
- `docs/external-databases.md` | owc-web3 | W21 Web3 section
- `docs/workflows.md` | owc-web3 | W21 swarm run record
- `packages/core/scripts/check-uplink-gate.mjs` | owc-web3 | W21 (29 suites, floor 33)
- `packages/core/scripts/check-web3.mts` | owc-web3 | W21 (33 checks)
- `packages/core/src/process/executors/node/runtime/guest/modules/web3.ts` | owc-web3 | W21 guest Web3 built-in
- `packages/core/src/process/executors/node/runtime/guest/modules/index.ts` | owc-web3 | W21 MODULE_SRCS registration

W21 forward commit (on published `b3d1413`, not a rewrite): the inline-credential refusal fixture
composes its placeholder at runtime; the same 33 checks and 29-suite gate stay green, and the
whole-tree `check-staged-secrets.mjs` certification against `17d750a` passes on the final diff.

## W22 Hyperswarm files (get-hyperswarm-working-end-to-end)

- `AGENTS.md` | get-hyperswarm-working-end-to-end | W22 (31-suite / W9-W22 pointers, under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | get-hyperswarm-working-end-to-end | W1/W22 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | get-hyperswarm-working-end-to-end | W22 complete gate stdout + ceilings
- `docs/known-limitations.md` | get-hyperswarm-working-end-to-end | W22 in-container UDP scope
- `docs/workflows.md` | get-hyperswarm-working-end-to-end | W22 panel run record
- `packages/core/scripts/check-uplink-gate.mjs` | get-hyperswarm-working-end-to-end | W22 (32 suites, check-hyperswarm floor 26, check-udx-shim floor 5, napi-guest generated check)
- `packages/core/scripts/check-hyperswarm.mts` | get-hyperswarm-working-end-to-end | W22 (26 checks)
- `packages/core/scripts/check-udx-shim.mts` | get-hyperswarm-working-end-to-end | W22 (5 edge-state checks) | (7 checks)
- `packages/core/scripts/fixtures/hyperswarm-deps.json` | get-hyperswarm-working-end-to-end | W22 offline npm JS/JSON fixture
- `packages/core/scripts/fixtures/hyperswarm-notice.md` | get-hyperswarm-working-end-to-end | W22 license notices for 60 vendored packages
- `packages/core/src/napi/registry.ts` | get-hyperswarm-working-end-to-end | W22 udx-native shim registration
- `packages/core/src/napi/udx-native/index.ts` | get-hyperswarm-working-end-to-end | W22 createAddon entry
- `packages/core/src/napi/udx-native/constants.ts` | get-hyperswarm-working-end-to-end | W22 69 numeric exports
- `packages/core/src/napi/udx-native/frames.ts` | get-hyperswarm-working-end-to-end | W22 OWCU framing
- `packages/core/src/napi/udx-native/state.ts` | get-hyperswarm-working-end-to-end | W22 handle-identity registry
- `packages/core/src/napi/udx-native/runtime.ts` | get-hyperswarm-working-end-to-end | W22 33 binding functions
- `packages/core/src/napi/sodium/index.ts` | get-hyperswarm-working-end-to-end | W22 noclamp + secretstream bindings
- `packages/core/src/napi/sodium/support.ts` | get-hyperswarm-working-end-to-end | W22 sodium-native 5 AEAD nsec normalization
- `packages/core/src/napi/sodium/secretstream.ts` | get-hyperswarm-working-end-to-end | W22 self-consistent secretstream state
- `packages/core/src/process/executors/node/runtime/guest/globals.ts` | get-hyperswarm-working-end-to-end | W22 NAPI_HOST.udp surface
- `packages/core/src/process/executors/node/runtime/guest/modules/napi.ts` | get-hyperswarm-working-end-to-end | W22 12 shims
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-udx-native.ts` | get-hyperswarm-working-end-to-end | W22 generated udx-native guest module
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-sodium.ts` | get-hyperswarm-working-end-to-end | W22 regenerated sodium guest module
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-canvas.ts` | get-hyperswarm-working-end-to-end | W22 regenerated header (script bytes unchanged)
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-sharp.ts` | get-hyperswarm-working-end-to-end | W22 regenerated header (script bytes unchanged)

## W23 remote hyperswarm files (connect-with-remote-hyperswarm-nodes-seamlessly)

- `AGENTS.md` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 (33-suite / W9-W23 pointers, under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | connect-with-remote-hyperswarm-nodes-seamlessly | W1/W23 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 complete gate stdout + ceilings
- `docs/known-limitations.md` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 scoped UDP boundary
- `docs/workflows.md` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 panel run record
- `packages/gateway/src/protocol.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 UdpOpen/UdpOpened/UdpFrom + strict codecs
- `packages/gateway/src/udp.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 policy-judged UdpStream
- `packages/gateway/src/server.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 dispatch, limits, WELCOME feature, datagram hook
- `packages/core/src/network/uplink/protocol.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 generated protocol copy
- `packages/core/src/network/uplink/types.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 Uplink.udp contract
- `packages/core/src/network/uplink/client.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 GatewayClient.udp arm
- `packages/core/src/network/virtual/hub.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 external sendUdp branch + association ownership
- `packages/core/src/process/executors/node/runtime/guest/globals.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 NAPI_HOST.udp.lookup
- `packages/core/src/napi/udx-native/state.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 UdpHost.lookup
- `packages/core/src/napi/udx-native/runtime.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 udx_napi_lookup DNS path
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-udx-native.ts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 regenerated shim bundle
- `packages/core/scripts/check-remote-hyperswarm.mts` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 (31 checks)
- `packages/core/scripts/check-uplink-gate.mjs` | connect-with-remote-hyperswarm-nodes-seamlessly | W23 (33 suites, check-remote-hyperswarm floor 33)

## W24 remote peer files (establish-seamless-encrypted-connections-to-remote-hyperswarm-pe)

- `AGENTS.md` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 (34-suite / W9-W24 pointers, under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W1/W24 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 complete gate stdout + ceilings
- `docs/known-limitations.md` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 scoped native-wire boundary
- `docs/workflows.md` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 swarm/panel run record
- `packages/core/scripts/check-uplink-gate.mjs` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 (34 suites, check-remote-peer floor 23)
- `packages/core/scripts/check-remote-peer.mts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 (23 checks)
- `packages/core/scripts/check-hyperswarm.mts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 libsodium counter-wrap rekey check | (26 checks)
- `packages/core/scripts/fixtures/remote-peer-addons.json` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 test-only native addon fixture
- `packages/core/scripts/fixtures/remote-peer-notice.md` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 license notice
- `packages/core/src/napi/udx-native/index.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 header scope
- `packages/core/src/napi/udx-native/frames.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 native UDX header
- `packages/core/src/napi/udx-native/runtime.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 UDX transport
- `packages/core/src/napi/udx-native/state.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 stream state
- `packages/core/src/napi/sodium/secretstream.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 libsodium-exact secretstream
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-sodium.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 regenerated sodium guest module
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-udx-native.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 regenerated UDX guest module
- `packages/gateway/src/udp.ts` | establish-seamless-encrypted-connections-to-remote-hyperswarm-pe | W24 inbound-source policy re-judgment

## W25 public simulation files (public-internet-hyperswarm-reachability-nat-traversal-multiple-p)

- `AGENTS.md` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 (35-suite / W9-W25 pointers, under 30000 bytes)
- `docs/PENDING_VALIDATION.md` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W1/W25 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 complete gate stdout + dimension grades
- `docs/known-limitations.md` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 held dimensions
- `docs/workflows.md` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 swarm/panel run record
- `packages/core/scripts/check-uplink-gate.mjs` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 (35 suites, floor 33)
- `packages/core/scripts/check-public-hyperswarm.mts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 (31 checks)
- `packages/gateway/src/protocol.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 UdpOpened.reflexive
- `packages/core/src/network/uplink/protocol.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 generated protocol copy
- `packages/core/src/network/uplink/client.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 reflexive shape validation
- `packages/gateway/src/udp.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 STUN discovery
- `packages/gateway/src/server.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 stun config, 16 associations
- `packages/core/src/napi/udx-native/runtime.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 explicit IPv6 bind, TTL record
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-udx-native.ts` | public-internet-hyperswarm-reachability-nat-traversal-multiple-p | W25 regenerated shim

## W26 live test files (test-w25-over-the-public-internet)

- `docs/workflows.md` | test-w25-over-the-public-internet | W26 live-test record
- `docs/PENDING_VALIDATION.md` | test-w25-over-the-public-internet | W1/W26 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | test-w25-over-the-public-internet | W26 verbatim live log + complete gate stdout + ceilings
- `docs/known-limitations.md` | test-w25-over-the-public-internet | W26 live-test boundaries
- `packages/core/scripts/check-public-hyperswarm.mts` | test-w25-over-the-public-internet | W26 named-STUN regression (34 checks)
- `packages/core/scripts/check-uplink-gate.mjs` | test-w25-over-the-public-internet | W26 floor 34
- `packages/gateway/src/udp.ts` | test-w25-over-the-public-internet | W26 resolved STUN source check

## W27 CI + ceiling files (close-remaining-end-to-end-public-peer-and-infrastructure-ceilin)

- `docs/PENDING_VALIDATION.md` | close-remaining-end-to-end-public-peer-and-infrastructure-ceilin | W1/W27 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | close-remaining-end-to-end-public-peer-and-infrastructure-ceilin | W27 verbatim rendezvous/CI/Chrome witnesses + gate fence + held causes
- `docs/known-limitations.md` | close-remaining-end-to-end-public-peer-and-infrastructure-ceilin | W27 held dimensions
- `.github/workflows/owc-uplink-gate.yml` | close-remaining-end-to-end-public-peer-and-infrastructure-ceilin | W27 real CI workflow (run 48223982876)
- `scripts/check-ledger-shape.mjs` | close-remaining-end-to-end-public-peer-and-infrastructure-ceilin | W27 dependency-free CI check

## W28 primitives files (finish-all-held-aaa-items)

- `AGENTS.md` | finish-all-held-aaa-items | W28 (38-suite / W9-W28 pointers)
- `docs/PENDING_VALIDATION.md` | finish-all-held-aaa-items | W1/W28 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | finish-all-held-aaa-items | W28 verbatim witnesses + complete gate stdout + ceilings
- `docs/compatibility.md` | finish-all-held-aaa-items | W28 scoped CI prose + corpus criterion
- `docs/known-limitations.md` | finish-all-held-aaa-items | W28 held dimensions
- `docs/workflows.md` | finish-all-held-aaa-items | W28 swarm/panel record
- `packages/gateway/src/protocol.ts` | finish-all-held-aaa-items | W28 relay/candidate codecs
- `packages/gateway/src/relay.ts` | finish-all-held-aaa-items | W28 RelayPermissions + RelayStream
- `packages/gateway/src/server.ts` | finish-all-held-aaa-items | W28 dispatch/features/limits
- `packages/gateway/src/udp.ts` | finish-all-held-aaa-items | W28 setRelaySink
- `packages/gateway/scripts/check-gateway-relay.mts` | finish-all-held-aaa-items | W29 (62 checks incl. empty-datagram, CREDIT and parent-teardown regressions)
- `packages/core/src/network/uplink/protocol.ts` | finish-all-held-aaa-items | W28 generated protocol copy
- `packages/core/src/network/uplink/client.ts` | finish-all-held-aaa-items | W28 GatewayClient.relay
- `packages/core/src/network/uplink/types.ts` | finish-all-held-aaa-items | W28 Uplink.relay
- `packages/core/src/network/uplink/ice.ts` | finish-all-held-aaa-items | W28 informational ICE checklist
- `packages/core/scripts/check-uplink-ice.mts` | finish-all-held-aaa-items | W29 ICE checklist suite (37 checks, codec-recomputed priority)
- `packages/core/scripts/check-ipv6-udx.mts` | finish-all-held-aaa-items | W29 (30 checks incl. 31-pair DATA SACK cap and relay close parity)
- `packages/core/src/napi/udx-native/runtime.ts` | finish-all-held-aaa-items | W28 relay_to + forwardRelay
- `packages/core/src/napi/udx-native/state.ts` | finish-all-held-aaa-items | W28 StreamState.relayTo
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-udx-native.ts` | finish-all-held-aaa-items | W28 regenerated shim
- `packages/core/scripts/check-uplink-gate.mjs` | finish-all-held-aaa-items | W28 (40 suites, floors 62/37/30/53/10)

## W29 fan-out fixes (finish-all-held-aaa-items)

- `AGENTS.md` | finish-all-held-aaa-items | W29 (39-suite / W9-W29 pointers)
- `docs/PENDING_VALIDATION.md` | finish-all-held-aaa-items | W1/W29 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | finish-all-held-aaa-items | W29 verbatim witnesses + complete gate stdout + ceilings
- `docs/workflows.md` | finish-all-held-aaa-items | W29 fan-out record
- `docs/known-limitations.md` | finish-all-held-aaa-items | W29 held work queue
- `docs/external-databases.md` | finish-all-held-aaa-items | W29 inbound-Upgrade citation
- `packages/gateway/src/protocol.ts` | finish-all-held-aaa-items | W29 empty RELAY_FROM codec guard
- `packages/gateway/src/relay.ts` | finish-all-held-aaa-items | W29 zero-length datagram drop + parent teardown
- `packages/gateway/src/udp.ts` | finish-all-held-aaa-items | W29 relayTeardown on parent destroy
- `packages/gateway/scripts/check-gateway-relay.mts` | finish-all-held-aaa-items | W29 (62 checks incl. empty-datagram, CREDIT, parent-teardown)
- `packages/core/src/network/uplink/ice.ts` | finish-all-held-aaa-items | W29 codec-recomputed priority parity
- `packages/core/src/network/uplink/protocol.ts` | finish-all-held-aaa-items | W29 generated protocol copy
- `packages/core/src/napi/udx-native/runtime.ts` | finish-all-held-aaa-items | W29 DATA SACK cap + relay close/destroy parity
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-udx-native.ts` | finish-all-held-aaa-items | W29 regenerated shim
- `packages/core/scripts/check-ipv6-udx.mts` | finish-all-held-aaa-items | W29 (30 checks incl. 31-pair DATA SACK cap and relay close parity)
- `packages/core/scripts/check-uplink-ice.mts` | finish-all-held-aaa-items | W29 ICE checklist suite (37 checks, codec-recomputed priority)
- `packages/core/scripts/check-uplink-gate.mjs` | finish-all-held-aaa-items | W29 (40 suites, floors 62/37/30/53/10)
- `scripts/check-ledger-shape.mjs` | finish-all-held-aaa-items | W29 CI floor/row-parity check

## W30 advanced-IPC identity (finish-all-held-aaa-items)

- `AGENTS.md` | finish-all-held-aaa-items | W30 (40-suite / W9-W30 pointers)
- `docs/PENDING_VALIDATION.md` | finish-all-held-aaa-items | W1/W30 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | finish-all-held-aaa-items | W30 verbatim witnesses + complete gate stdout + ceilings
- `docs/workflows.md` | finish-all-held-aaa-items | W30 recursive-swarm record
- `docs/known-limitations.md` | finish-all-held-aaa-items | W30 held work queue
- `docs/compatibility.md` | finish-all-held-aaa-items | W30 exact 332/349 corpus threshold
- `packages/core/src/process/executors/node/runtime/guest/modules/child.ts` | finish-all-held-aaa-items | W30 frame-scoped reference table + own __proto__
- `packages/core/scripts/check-child-ipc-advanced.mts` | finish-all-held-aaa-items | W34 (16 checks, advanced IPC incl. # tag-collision guard)
- `packages/core/scripts/check-uplink-gate.mjs` | finish-all-held-aaa-items | W30 (40 suites, floors 62/37/30/53/10)

- `packages/core/scripts/build-napi-guest.mjs` | finish-all-held-aaa-items | W30 regenerated path-independent header
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-sodium.ts` | finish-all-held-aaa-items | W30 regenerated path-independent header
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-canvas.ts` | finish-all-held-aaa-items | W30 regenerated path-independent header
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-sharp.ts` | finish-all-held-aaa-items | W30 regenerated path-independent header
- `packages/core/src/process/executors/node/runtime/guest/modules/napi-rocksdb.ts` | finish-all-held-aaa-items | W30 regenerated path-independent header

## W33 snappy-experience fixes (finish-all-held-aaa-items)
- `AGENTS.md` | finish-all-held-aaa-items | W33 current cpEncode residuals + 40-suite pointers
- `packages/core/src/process/executors/node/runtime/guest/modules/child.ts` | finish-all-held-aaa-items | W33 five advanced-IPC codec parity fixes
- `packages/core/scripts/check-child-ipc-advanced.mts` | finish-all-held-aaa-items | W33 (16 checks, six codec differentials)
- `packages/core/scripts/check-uplink-gate.mjs` | finish-all-held-aaa-items | W33 (40 suites, advanced-IPC floor 16)
- `scripts/check-ledger-shape.mjs` | finish-all-held-aaa-items | W33 structural 35-floor CI parity

- `docs/PENDING_VALIDATION.md` | finish-all-held-aaa-items | W1/W33 witness lines + ledger
- `docs/VALIDATION_WITNESSES.md` | finish-all-held-aaa-items | W33 verbatim witnesses + complete gate stdout + ceilings
- `docs/workflows.md` | finish-all-held-aaa-items | W33 three-parallel-swarm record
- `apps/playground/src/persist/samePorts.ts` | finish-all-held-aaa-items | W33 identity-preserving active-server poll
- `apps/playground/src/hooks/useContainer.ts` | finish-all-held-aaa-items | W33 samePorts state updater
- `apps/playground/src/persist/editor.ts` | finish-all-held-aaa-items | W33 empty-editor diff
- `apps/playground/src/App.tsx` | finish-all-held-aaa-items | W33 editorDiff handleEditorChange
- `apps/playground/scripts/check-persist.mts` | finish-all-held-aaa-items | W33 (57 PASS lines incl. samePorts/editorDiff/commitSave)
- `packages/core/scripts/check-next-runtime.mts` | finish-all-held-aaa-items | W33 load-independent strict-scan check (53) | (53 checks)

- `packages/gateway/scripts/check-gateway.mts` | finish-all-held-aaa-items | W33 floor parity (202 checks)
- `packages/core/scripts/check-uplink.mts` | finish-all-held-aaa-items | W33 floor parity (16 checks)
- `packages/core/scripts/check-uplink-guest.mts` | finish-all-held-aaa-items | W33 floor parity (18 checks)

## W34 correctness and corpus-shape increments (finish-all-held-aaa-items)
- `packages/gateway/scripts/check-wire.mts` | finish-all-held-aaa-items | W34 non-null CREDIT accumulator assertion
- `packages/gateway/scripts/check-gateway-fetch-stream.mts` | finish-all-held-aaa-items | W34 non-null CREDIT accumulator assertion

- `packages/gateway/src/protocol.ts` | finish-all-held-aaa-items | W34 strict 4-byte CREDIT codec
- `packages/core/src/network/uplink/protocol.ts` | finish-all-held-aaa-items | W34 generated strict CREDIT copy
- `packages/gateway/src/fetch-stream.ts` | finish-all-held-aaa-items | W34 malformed-CREDIT violation
- `packages/gateway/src/inbound.ts` | finish-all-held-aaa-items | W34 malformed-CREDIT violation
- `packages/gateway/src/relay.ts` | finish-all-held-aaa-items | W34 strict CREDIT + non-consuming drop paths
- `packages/gateway/src/udp.ts` | finish-all-held-aaa-items | W34 malformed-CREDIT violation
- `packages/core/src/network/uplink/client.ts` | finish-all-held-aaa-items | W34 malformed-CREDIT close paths
- `packages/gateway/scripts/check-gateway-relay.mts` | finish-all-held-aaa-items | W34 (65 checks: strict CREDIT, drop-fallthrough, violation)
- `apps/playground/src/persist/editor.ts` | finish-all-held-aaa-items | W34 stale-apply token
- `apps/playground/src/App.tsx` | finish-all-held-aaa-items | W34 latestEditorContent ref
- `apps/playground/scripts/check-persist.mts` | finish-all-held-aaa-items | W34 (59 PASS lines incl. stale-apply race)
- `scripts/check-ledger-shape.mjs` | finish-all-held-aaa-items | W34 current-floor max + all OWC_LIVE branches + witness fence
- `packages/core/src/process/executors/node/runtime/guest/globals.ts` | finish-all-held-aaa-items | W34 non-enumerable captureStackTrace
- `packages/core/src/process/executors/node/runtime/guest/util-assert.ts` | finish-all-held-aaa-items | W34 non-enumerable super_
- `packages/core/scripts/check-corpus-shapes.mts` | finish-all-held-aaa-items | W34 (4 checks, corpus-shape host/guest differential)
- `packages/core/scripts/check-uplink-gate.mjs` | finish-all-held-aaa-items | W34 (41 suites, relay floor 65, corpus-shapes floor 4)
- `docs/PENDING_VALIDATION.md` | finish-all-held-aaa-items | W1/W34 witness lines + ledger

## Out of reach (held, not rows)

- QuickJS ALS invariant, a complete TLS 1.2 stack beyond W20's bounded client subset, UDP, hosted public exposure, >=95% corpus gate,
  Fast Refresh `/_next/hmr`, hidden/throttled-tab timer modality and production `next build`
  with Tailwind pieces remain open; see `docs/known-limitations.md`.

- `ccn-*` and `csig-*` PRD rows are unrelated to this work and were left untouched.
