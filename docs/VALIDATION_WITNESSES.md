# Validation witnesses

W1, W11 and W12 quote WHOLE lines verbatim from the named `verify/*.log` files. W2, W3, W9 and
W10 are ABRIDGED composites of earlier-session browser/driver logs: timestamps, gateway-minted
URLs and host suffixes are shortened for readability, and `...` marks an elision. They are
per-run summaries, not literal transcripts. No token, credential, environment value or personal
detail appears here. Some runs predate the final published revision; each section says which tree
it came from. The final revision's own gate, typechecks, A/B, hardening checks and browser
re-witness are recorded in W1 and W11/W12. The suites themselves are in
`packages/core/scripts/` and `packages/gateway/scripts/`; their floors are in
`scripts/check-uplink-gate.mjs`.

## W1 — `node scripts/check-uplink-gate.mjs` (packages/core, 17 suites)

Verbatim, complete stdout of one default (offline) run, `verify/tls-final-gate.log`. The `OWC_LIVE=1`
and shadowed-openssl paragraphs below name their own runs. Default (offline):

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 17 suites, 0 failed, 0 held
all uplink checks ran and passed
```

With `OWC_LIVE=1` the gate is green: `check-uplink-tls` passes 10 checks against floor 10
and the gate reports 17 suites with 0 failed, 0 held. Verbatim, whole lines from
`verify/tls-final-gate-live.log`:

```
PASS check-uplink-tls exit=0 pass=10 (floor 10) fail=0 held=0
uplink gate: 17 suites, 0 failed, 0 held
```

A `PATH` prefixed with a fake `openssl` that exits 127 makes `check-uplink-tls` print
`CHECK FAIL openssl can make the TLS check fixture` and the gate fail. Verbatim, whole lines
from `verify/tls-final-gate-shadowed.log`:

```
FAIL check-uplink-tls exit=1 pass=0 (floor 9) fail=1 held=0
FAIL check-tls-throughput exit=1 pass=14 (floor 15) fail=0 held=0
uplink gate: 17 suites, 2 failed, 0 held
```

A missing prerequisite is still a failing suite, never a silent pass.

## W2 — real Chrome on :5173 (the fixed tree, before the workspace-link correction)

The W2 and W8 runs below used the published playground/API sources but an OLDER core worker
bundle: two absolute workspace links under `apps/playground/node_modules` and
`packages/api/node_modules` still pointed at the pre-swarm `impl` checkout. An adversarial
refuter found this after publication. The published source bytes were NOT changed (W8's 51-file
blob comparison passed), but the browser worker lacked `CONTROL_TIMEOUT_MS`,
`MAX_FETCH_BODY_BYTES`, `inboundHigh`, `openingGeneration` and `reconnectSeq` and still carried
`inboundIds`. W9 and W10 are the re-runs on the corrected, published bundle; they are the
browser witnesses to cite. Nothing here is a claim about a clean published build.

```
GATEWAY_BADGE True
ROOTS 145
PG_OK [{"two":2,"n":4}]
REDIS_OK from-chrome
DENIED EACCES connect EACCES 10.1.2.3:5432 (10.1.2.3 is a private address and no allow rule covers 10.1.2.3:5432)
TLS_OK true TLSv1.3
REST_OK 200 REST_GATEWAY_OK
BROWSER_ROUTE_FAIL ENOTFOUND fetch failed
GUEST_SERVER True
EXPOSURE_HREFS ["http://up7sx6hjqtezyviw.localhost:5173/"]
HOST_TO_EXPOSURE status= 200 body= EXPOSED_FROM_GUEST host= up7sx6hjqtezyviw.localhost:5173
EXPOSURE_HOST_CONTROL_INFO status= 421 body=
DONE
```

`BROWSER_ROUTE_FAIL` is the control: without the forced gateway signal the same URL fails with
`ENOTFOUND`, so `REST_OK` is not the browser fetch path succeeding.

A second clean full run on the same revision, after the gateway process had been restarted with
a fresh token (:5173, Vite pid 10882), printed the same set of markers:

```
GATEWAY_BADGE True
ROOTS 145
PG_OK [{"two":2,"n":4}]
REDIS_OK from-chrome
DENIED EACCES connect EACCES 10.1.2.3:5432 (10.1.2.3 is a private address and no allow rule covers 10.1.2.3:5432)
TLS_OK true TLSv1.3
REST_OK 200 REST_GATEWAY_OK
BROWSER_ROUTE_FAIL ENOTFOUND fetch failed
GUEST_SERVER True
EXPOSURE_HREFS ["http://tjes7a2u443hkgo4.localhost:5173/"]
HOST_TO_EXPOSURE status= 200 body= EXPOSED_FROM_GUEST host= tjes7a2u443hkgo4.localhost:5173
EXPOSURE_HOST_CONTROL_INFO status= 421 body=
DONE
```

A separate browser token-rotation run is PARTIAL, not a witness of a page surviving a gateway
restart: it printed `NO_RELOAD_MARKER T3_NO_RELOAD_MARKER`,
`INFO_AFTER_RESTART True` and `GATEWAY_BADGE_AFTER_RESTART True`, but the subsequent
`tcp-after-rotated-token` step returned no `TCP_OK`/`TCP_FAIL` within its 180 s bound, and a
later probe of that tab found `marker: null`. Restarting the Vite process that hosts the
published `owcGateway` plugin always replaces the page: Vite injects `/@vite/client` even with
`server.hmr: false`, and that client reloads on "server connection lost". Two further bounded
runs confirmed this (`MARKER_AT_END None`, no post-restart query). W10 is the route that DOES
hold: restart only the standalone gateway process.

## W3 — `tsx scripts/check-container-bridge.mts` (Node-hosted container)

```
CHECK PASS full container: the guest HTTP server started
CHECK PASS full container: EXPOSE returned a gateway-minted http URL
CHECK PASS full container: a host-side request reaches the guest server -- 200 BRIDGE_FROM_GUEST:...
CHECK PASS full container: the guest sees the exposure Host name
CHECK PASS full container: control routes stay refused on the exposure Host -- 421
CHECK PASS T3: the same container re-EXPOSEs after the gateway restart
CHECK PASS T3: a host request reaches the guest through the NEW token -- 200 BRIDGE_FROM_GUEST:...
```

The gateway in W3 was replaced between the first and second EXPOSE with a different token; the
same `OpenWebContainer` reconnected through `configureGateway` without being recreated. This is a
Node-hosted container witness; the bounded browser no-reload witness is W10, not W3.

## W4 / W5 — types and bundles

`tsc --noEmit` for `packages/gateway`, `packages/core`, `packages/api`,
`apps/playground/tsconfig.app.json` and `apps/playground/tsconfig.node.json` printed no errors.
From one revision: `BUILD_TARGET=worker tsup` then `tsup` produced `dist/worker.global.js`
(13.25 MB), `dist/index.js` and `dist/worker-code.js`; `dist/worker.global.js` contains exactly
one `function settleIO(` and carries `CONTROL_TIMEOUT_MS`, `MAX_FETCH_BODY_BYTES` and
`inboundHigh`. `node scripts/build-uplink-protocol.mjs --check` printed
`uplink protocol copy is current`; `node scripts/build-ca-roots.mjs --check` printed
`ca roots are current (145 roots, Node v24.15.0)`.

## W6 / W7 / W8

W6 is the shadowed-openssl mutation in W1. W7 is a grep over the docs for present-tense
streaming claims, `five measured`, forced `OWC_LIVE` and phantom `FETCH` claims; the corrected
files are in this commit. W8 is a byte comparison of the 51 blobs of the feature commit
`eac404a928bb` against the tested tree, performed immediately after that commit was created;
the `closes/*.txt` commits that follow it add only gm row-close records.

## W9 — the corrected published bundle, full real-Chrome witness

An adversarial refuter found the two stale workspace links described in W2. Both were repointed
at the published `final` packages, Vite was restarted with `--force`, and `require.resolve` of
`@open-web-container/core/worker-code` from `packages/api` returned
`final/packages/core/dist/worker-code.cjs` (14,185,719 bytes, with `CONTROL_TIMEOUT_MS=2`,
`MAX_FETCH_BODY_BYTES=2`, `inboundHigh=7`, `reconnectSeq=4`, `inboundIds=0`). Vite's `/@fs/`
response for that module carried the same markers. The full witness was then re-run on the
published Vite config:

```
GATEWAY_BADGE True
ROOTS 145
PG_OK [{"two":2,"n":4}]
REDIS_OK from-chrome
DENIED EACCES connect EACCES 10.1.2.3:5432 (10.1.2.3 is a private address and no allow rule covers 10.1.2.3:5432)
TLS_OK true TLSv1.3
REST_OK 200 REST_GATEWAY_OK
BROWSER_ROUTE_FAIL ENOTFOUND fetch failed
GUEST_SERVER True
EXPOSURE_HREFS ["http://g7pr7yq55ntr6yc2.localhost:5173/"]
HOST_TO_EXPOSURE status= 200 body= EXPOSED_FROM_GUEST host= g7pr7yq55ntr6yc2.localhost:5173
EXPOSURE_HOST_CONTROL_INFO status= 421 body=
DONE
```

## W10 — gateway-only restart (bounded, harness-only page origin)

`owc-gateway` can run as its OWN process instead of a Vite plugin. A harness-only Vite config
(not part of the published tree) disabled HMR, removed the plugin and proxied
`/__owc/gateway` to a standalone CLI gateway on `127.0.0.1:8877`. Only that gateway process
was killed and restarted; Vite's pid stayed `41924`. The two RESP PING commands carry distinct
markers, so the second `AFTER_PONG` cannot be a replay of the first:

```
MARKER_SET T3_FINAL_MARKER BADGE True
BEFORE_PONG +PONG
GATEWAY_OLD_PID 91490 VITE_PID_UNCHANGED 41924
GATEWAY_NEW_PID 54352
INFO_AFTER True TOKEN_ROTATED True
NO_RELOAD_MARKER T3_FINAL_MARKER BADGE_AFTER True
AFTER_PONG +PONG
MARKER_AT_END T3_FINAL_MARKER
DONE
```

`TOKEN_ROTATED` compares two 12-hex SHA-256 digests of the `/info` token; no raw token value is
printed, logged or persisted by the driver. The Vite `/@fs/` check above confirms this run used
the corrected published worker bundle. Ceilings: this is NOT a stock published Vite config, NOT
a restart of the published `owcGateway` plugin, NOT a production build, and NOT a claim that
no token exists in runtime memory. `BADGE` is the driver's substring check for `gateway on` in
the page header, not a printed header. `VITE_PID_UNCHANGED` is a single pid-file read. An
adversarial panel (`wf_01cf7c46-066`, 3 refuters + judge) returned 1 refuted / 2 not refuted on
the earlier mixed-bundle run and kept only this bounded claim; the refuted scope (stale worker
bundle) was then fixed and re-witnessed as W9/W10.

## W11 — TLS record crypto throughput (binary AEAD channel)

The old path sent each 16 KiB record across the capability boundary as canonical base64 in JSON, in
both directions: guest `b64enc(plaintext)` -> host `decodeBase64` -> noble AES-GCM -> host
`bytesToBase64` -> guest `b64dec`. `tls.aead.sealBytes`/`tls.aead.openBytes` carry the record body
as an `ArrayBuffer` and return one, so only the algorithm, key, nonce and AAD (tens of bytes) stay
in JSON. `docs/external-databases.md` had recorded about 1 MB/s for bulk TLS.

Verbatim, complete stdout of ONE offline run of `check-tls-throughput.mts`
(`verify/tls-final-portable-run.log`, 15 checks, floor 15). Absolute times differ between runs
with machine load, so no value below is a floor or a peak:

```
CHECK PASS the binary AEAD ops are reachable only through the binary registry
CHECK PASS binary seal answers raw bytes -- {"ok":true,"bytes":{"0":249,"1":109,"2":43,"3":245,"4":31,"5":148,"6":61,"7":55,"8":125,"9
CHECK PASS binary and base64 seal produce the identical ciphertext -- legacy=16400 binary=16400
CHECK PASS binary open returns the exact plaintext
CHECK PASS a corrupted tag is refused with the TLS error code
CHECK PASS a shorter-than-tag record is refused
CHECK PASS an oversize record is refused before the cipher runs
CHECK PASS a wrong-length key is refused
CHECK PASS an ordinary capability cannot be reached through the bytes channel
CHECK PASS a prototype-key operation name is refused -- {"ok":false,"code":"ERR_UNKNOWN_CAPABILITY","message":"unknown binary capability"}
CHECK PASS an oversize AAD is refused before decodeBase64 allocates -- {"ok":false,"code":"ERR_TLS_INVALID_ARG","message":"aad exceeds the size limit"}
CHECK PASS a normal 5-byte AAD still seals
BOUNDARY base64=222.2 ms binary=53.0 ms N=200 RATIO=4.188
CHECK PASS the boundary ratio is at least 1.5x in the same process -- base64=222.2 ms binary=53.0 ms ratio=4.188
CHECK PASS both boundary paths produce the identical ciphertext
RUN binary-aead BULK 4194304 bytes in 566 ms, waited 15 hash 890d2e20d123b9ec
CHECK PASS binary-aead: 4 MiB round trip completes with the same hash and byte count -- ms=566 hash=890d2e20d123b9ec want=890d2e20d123b9ec received=4194304 total=4194304

all checks passed
```

Verbatim, complete stdout of `check-tls-bridge-bound.mts`
(`verify/tls-final-bridge-bound.log`, 2 checks, floor 2):

```
CHECK PASS the bridge refuses an oversize binary payload before copying it -- code=ERR_TLS_INVALID_ARG capabilityReached=0
CHECK PASS the bridge refuses oversize JSON metadata before parsing it -- code=ERR_TLS_INVALID_ARG
```

Verbatim, complete stdout of `check-tls-fallback.mts`
(`verify/tls-final-fallback.log`, 3 checks, floor 3):

```
CHECK PASS a host without capBytesOut falls back to the base64 capability -- bytes=16400
CHECK PASS a host with capBytesOut uses the ArrayBuffer path -- calls=1
CHECK PASS codec and spine snippets contain no backtick or template interpolation
```

End-to-end A/B, both source trees imported into ONE Node process against the SAME TLS echo server
and gateway, alternating order so a warming machine cannot favour one side. Verbatim `RUN`/`MEDIAN`
lines from `verify/tls-final-ab.log` (19 checks with `OWC_TLS_BASELINE_TREE`):

```
RUN published BULK 4194304 bytes in 8716 ms, waited 15 hash 890d2e20d123b9ec
RUN binary-aead BULK 4194304 bytes in 882 ms, waited 15 hash 890d2e20d123b9ec
RUN binary-aead BULK 4194304 bytes in 777 ms, waited 15 hash 890d2e20d123b9ec
RUN published BULK 4194304 bytes in 7498 ms, waited 15 hash 890d2e20d123b9ec
MEDIAN published=8107 ms binary-aead=829.5 ms RATIO=9.773
```

Five A/B runs gave 10.887x, 12.599x, 13.006x, 10.437x and, on the final hardened tree, 9.773x
(`MEDIAN published=8107 ms binary-aead=829.5 ms`). All five had the same SHA-256
`890d2e20d123b9ec`. Absolute times move with machine load (the published side ranged from
5027 ms to 8107 ms), so the ratio moves with it: no single ratio is claimed as a peak.
`check-uplink-tls.mts`'s 6 MiB round trip went from 8307 ms on the published tree to 624 ms with
`OWC_LIVE=1` on the fixed tree, with the same SHA-256. Ceilings: these are within-run ratios on a
loaded machine (load average 80 during the baseline), not peak throughput, not a latency claim,
and not a browser witness.

An adversarial panel (`wf_0dd8235d-caf`, 3 refuters + judge) returned 2 REFUTED / 1 not
refuted and KILLED the frozen dry-run revision (which was never published). One refuted lens was
security, with four concrete gaps; the other was witness transcription (an abridged W11 line, a
stale count, two W12 overreads). All are fixed and witnessed before publication: the bridge bounds the payload
BEFORE copying the guest ArrayBuffer into the host heap (`MAX_BYTES_OUT_PAYLOAD`,
`check-tls-bridge-bound.mts`); AAD is bounded before `decodeBase64` allocates; the binary registry
uses `hasOwnProperty`, so a prototype-key op is refused; the guest falls back to the base64
capability when an older host bridge lacks `capBytesOut` (`check-tls-fallback.mts` runs the real
codec and spine snippets against both host shapes); the JSON metadata is bounded before
`JSON.parse`; and the binary path's refusal messages are fixed text rather than echoes of
guest-controlled names or operation strings. A second confirming panel (`wf_3ffd4037-4ea`) was stopped after one refuter returned REFUTED:
W11's fenced block mixed truncated lines from three suites and two runs while calling them
verbatim, the W1/W6 shadowed-gate literal used an earlier revision's floor, and the ledger quoted
a stale AGENTS.md byte count. Every quoted block in W1/W11/W12 is now whole lines verbatim from a
named log, the stale literals are corrected, and the AGENTS.md audit note says 29942 bytes (that figure is
historical to c2f08a46; the W16 tree was 29958 bytes and W17 is 29984). The
tree was edited during that panel, so its verdict is not a judgement of this final revision. The QUIC guest bundle still uses the base64 `tls.aead.seal`/`open` ops and is NOT sped
up. TLS 1.2 is still refused; `OWC_LIVE=1` printed
`live registry.npmjs.org error ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION`. No claim about a green Next.js
dev/build follows from this.

## W12 — real Chrome on :5173 (the rebuilt worker bundle)

`:5173` served `packages/core/dist/worker-code.js`. Four real-Chrome sweeps are quoted below,
each from its own named `verify/*-rows.log`. No bundle-marker count is claimed for the
intermediate sweeps: the source was edited and rebuilt between them. The FINAL served bundle was
checked with a `/@fs/` fetch and had `capBytesOut` (`7`), `tls.aead.sealBytes` (`3`),
`typeof host.capBytesOut` (`3`), `MAX_BYTES_OUT_ARGS` (`2`) and exactly one
`function settleIO(`; the published tree's control bundle had zero binary markers. The playground
was restarted `--force` with the gateway on and a TLS 1.3 echo server on
`host.docker.internal:5592`; every run used the same command and the same fixture. The browser
driver joins xterm rows onto one `FULL_TERM` line with ` | ` in the original
`verify/tls-browser-*.log` files; the `*-rows.log` files extract those rows one per line (the
flattened logs remain).
Verbatim, whole lines from `verify/tls-browser-sizes-rows.log` (the rebuilt bundle):

```
ZZSIZE 65536 in 70 ms hash 510b126e1d4ced49
ZZSIZE 262144 in 84 ms hash fc605e6085911250
ZZSIZE 1048574 in 243 ms hash d4b2d87a63f8d35b
ZZALLDONE
```

Verbatim, whole lines from `verify/tls-browser-sizes-baseline-rows.log` (the published tree):

```
ZZSIZE 65536 in 110 ms hash 510b126e1d4ced49
ZZSIZE 262144 in 285 ms hash fc605e6085911250
ZZSIZE 1048574 in 1072 ms hash d4b2d87a63f8d35b
ZZALLDONE
```

Same hashes on both trees; 1 MiB round trip 1072 -> 243 ms (4.4x) in real Chrome. Verbatim, whole lines from `verify/tls-browser-sizes-hardened-rows.log` (after the first hardening
pass):

```
ZZSIZE 65536 in 187 ms hash 510b126e1d4ced49
ZZSIZE 262144 in 135 ms hash fc605e6085911250
ZZSIZE 1048574 in 426 ms hash d4b2d87a63f8d35b
ZZALLDONE
```

Verbatim, whole lines from `verify/tls-browser-final-rows.log` (the final two-step-rebuilt bundle,
after the fixed-text errors and the JSON metadata bound):

```
ZZSIZE 65536 in 77 ms hash 510b126e1d4ced49
ZZSIZE 262144 in 93 ms hash fc605e6085911250
ZZSIZE 1048574 in 289 ms hash d4b2d87a63f8d35b
ZZALLDONE
```

The three hashes are identical in all four sweeps. Absolute times move with machine load; the
published-tree control was not re-run in either hardened pass, so no hardened/browser ratio is
claimed. A small `tls.connect` with
`rejectUnauthorized:false` printed
`ZZSECURE TLSv1.3 | ZZECHO ping | ZZFINISHED` on the rebuilt bundle, so the TLS 1.3 handshake and
record path work in the browser. `rejectUnauthorized:false` DISABLES certificate verification, so
this is NOT a certificate-validation witness; `check-uplink-tls.mts` (with a CA) is that witness.

HELD, and a pre-existing failure rather than a regression: a 4 MiB round trip in the browser ends
with `ZZERROR ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC decryption failed or bad record mac` on
BOTH trees. The published tree's bundle has zero binary AEAD markers, so the failure cannot come
from this change; the fixture's cumulative receive counter logged `CONN received=8388624`
across several connections before the inbound record error, so outbound bytes did reach the
server. That counter is cumulative, not a per-connection byte count. The 6 MiB and 4 MiB Node-hosted round trips in W11 and
`check-uplink-tls.mts` pass with the same hash, so this is specific to a large in-browser transfer
and is filed, not fixed. No 4 MiB real-Chrome throughput claim is made.

## Swarm runs (in-repo record)

Two adversarial verification swarms plus the recursive implementation/research parents ran on frozen trees:

- `wf_fdd3c8ba-0d7` (first recursive cell), `wf_ff9dd1bd-746` (parent research: STOPPED after 8 orient lanes
  and 56 nested-cell votes; its judge panel got 2 of 3 approaches and its discovery rounds and completeness
  critic did NOT run). `wf_f2659e76-3a4` (implementation: STOPPED after 5 writers and 30 refuters; its critic
  did NOT run and the page wiring was finished by the main thread.
- `wf_691eaaf5-9a2`: 6/6 lanes, 43 agents, 11 confirmed claims, 1 killed, 0 unverified. All 11 were fixed
  forward and guarded by three new regression suites.
- `wf_903c0fc0-9f5`: 6/6 lanes, 49 agents, 13 confirmed claims, 1 killed, 0 unverified. All 13 were fixed
  forward; the killed claim (stale `protocol.ts:NNN` anchors) was re-pinned anyway. Neither parent's
  judge/discovery/critic phases ran in full; no swarm is claimed exhaustive.

## W13: streaming FETCH/FETCH_HEAD, offline

The recursive agent-swarm workflow `wf_fd0f8ac9-541` (7 orient lanes, nested three-lens
verification cells, 3 independent design approaches and 3 judges, 4 discovery angles, critic)
researched this surface READ-ONLY on the published tree `c2f08a46`. Its design judges ranked a
separate loopback-ingress design highest on operability; that design keeps `FETCH`/`FETCH_HEAD`
RESERVED. The user's literal request was to implement those frames, so the shipped route is the
authenticated-wire design instead. No swarm verdict is claimed as an endorsement of the shipped
route, and no swarm agent edited the implementation tree.

`node scripts/check-uplink-gate.mjs` in `packages/core` on the implementation tree (complete
stdout, every line verbatim):

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 22 suites, 0 failed, 0 held
all uplink checks ran and passed
```

`tsx scripts/check-gateway-fetch-stream.mts` in `packages/gateway` (whole lines, abridged selection
of its 37 checks; the full log is the check's own stdout):

```
CHECK PASS WELCOME: the fetch feature is advertised
CHECK PASS FETCH_HEAD: one head frame with a decodable FetchHead
CHECK PASS CREDIT stall: at most one window of DATA arrives before CREDIT -- bytes=2048
CHECK PASS CREDIT: full 120 KiB body arrives byte-identically after grants
CHECK PASS request body: 32 KiB sent over the CREDIT window
CHECK PASS request body: upstream echoed the exact request bytes
CHECK PASS redirect: every hop is re-judged (a 302 to the metadata address is refused)
CHECK PASS early CLOSE: the unanswered upstream requests are aborted -- before=2 after=0
CHECK PASS coexistence: the buffered JSON endpoint still answers 200
```

`tsx scripts/check-uplink-fetch.mts` in `packages/core` (whole lines, abridged selection of its 21
checks):

```
CHECK PASS CREDIT stall: no more than one window is delivered without consumed() -- bytes=2048
CHECK PASS CREDIT: consumed() releases the rest of a 100 KiB body -- bytes=102400
CHECK PASS duplex: 40 KiB request body was streamed over CREDIT and echoed byte-identically -- bytes=40960
CHECK PASS policy: a blocked address closes as EACCES with no head -- {"code":"EACCES","message":"EPOLICY the fetch could not be completed"}
CHECK PASS session replacement: the live exchange fails exactly once -- {"code":"ECONNRESET","message":"the gateway configuration changed"}
```

`tsx scripts/check-http-wire-route.mts` in `packages/core` (whole lines, abridged selection of its
15 checks):

```
CHECK PASS wire arm: the buffered POST endpoint was NOT used -- calls=0
CHECK PASS wire arm: a 64 KiB streaming request body is echoed byte-identically
CHECK PASS forced:tls-options stays a gateway decision and reaches the wire arm -- status=200 endpointCalls=0
CHECK PASS fallback: an old session uses the buffered POST endpoint exactly once -- delta=1
CHECK PASS EACCES invariant: a gateway decision with no config is still EACCES -- EACCES
```

Claim ceilings: these are OFFLINE, Node-hosted checks over real loopback sockets and a real
gateway/WebSocket. W13 itself claims no real-Chrome streaming witness; W16 adds a bounded PAGE-REALM one. `executeFetch` still buffers the
upstream response at `MAX_FETCH_BODY_BYTES` before streaming it over the wire, so unbounded
upstream response streaming is NOT claimed. Request-body CREDIT is granted when bytes are
BUFFERED into a bounded cap (`min(MAX_FETCH_BODY_BYTES, maxFetchBodyBytes)`, 11 MiB by default),
not on consumed-driven backpressure; a `body: true` FETCH that never sends END is failed as
Timeout by `fetchRequestTimeoutMs`. The buffered endpoint, the route decision's EACCES
invariant and the existing 17 suites are unchanged.

## W14: Redis/ioredis driver, offline

`tsx scripts/check-redis-driver.mts` in `packages/core` installs the offline `ioredis` 6.1.0 tree
into a Node-hosted guest, drives a real gateway and an in-process RESP fixture (whole lines,
abridged selection of its 13 checks):

```
CHECK PASS the offline ioredis package tree is installed into the guest by explicit path -- files=83 packages=7
CHECK PASS PING over guest net -> real gateway -> RESP fixture answers PONG -- PING PONG
CHECK PASS a 200-command ioredis pipeline returns 200 ordered results -- PIPE 200 true
CHECK PASS SUBSCRIBE is acknowledged by the RESP3 push frame -- SUBSCRIBE 1
CHECK PASS a refused private address is EACCES with the policy reason and never reaches the fixture -- DENIED EACCES reason
```

This is an in-process RESP fixture, NOT a real Redis 8 engine and NOT a real-Chrome run; W2's
`REDIS_OK from-chrome` is a prior published witness. No new driver code was written: `pg`,
`ioredis` and `nats` already run through guest `net` -> uplink -> gateway. The suite needs the
offline `OWC_DB_PACKAGES` tree and prints `HELD` with exit code 2 when it is absent, so it is
deliberately NOT registered in the reproducible gate.

## W15: virtual NIC, cluster namespace, Rust/WASM measurement

`tsx scripts/check-virtual-nic.mts` gives 29 checks; `examples/virtual-nic/live-nic.mts` gives a
live gateway-minted `<label>.localhost` hostname, a NIC-bound proxy and one host-side HTTP request
to that hostname (6 checks). Neither is a real-Chrome tab request; the example's README carries the
exact browser-side navigation steps. `tsx scripts/check-cluster-namespace.mts` gives 15 checks
against host Node 24.15.0's `node:cluster` namespace and prints two residual gaps honestly: the
preserved historical `worker` key leaves the guest one key longer than the host, and the guest
`Worker` aliases the parent-side `cpChildClass()` constructor (name/arity differ; a child's
`cluster.worker` is not an instance of it). This fixes the casing residual only, not the wider
`owc-esm-builtin-namespace-surface` row.

A READ-ONLY Rust/WASM lane measured a 418-byte `no_std` wasm32 header codec against the existing
JS `encodeFrame` in one Node process (`N=200000`, 16 KiB body): JS header 356.5 ns/op, WASM call
20.9 ns/op, but the realistic WASM boundary (copy in, call, copy out) 5033.1 ns/op vs JS full
encode 4733.9 ns/op; initial linear memory 1 MiB. At W15 time the repo had no Cargo.toml, Rust
source, .wasm artifact or Rust build/CI step; W17 later shipped all four for a different, measured
hot path. W15 verdict: NOT faster and not more efficient end to end for that wire frame codec, so no
Rust code was added in that increment. These are load-dependent within-run numbers on a loaded host, NOT peak throughput
and NOT browser/QuickJS timings; W15 did not measure the host-side noble AES-GCM (W17 did).

## W16: real-Chrome witnesses on the published tree

Setup (all local, no external network): a clean clone of `origin/main` at
`135b59af827d` with `pnpm install --offline --frozen-lockfile` (562 packages
reused, 0 downloaded), the two-step `BUILD_TARGET=worker tsup` then `tsup` build
with `settleIO=1`, `tsc` in `packages/api` to emit its `dist`, and
`vite --host 127.0.0.1 --port 5173 --strictPort --force` with `OWC_GATEWAY=1`
and `OWC_GATEWAY_ALLOW=127.0.0.1:*` (a harness-only allow rule for the loopback
fixture). This is NOT the stock playground configuration. The token from
`/__owc/gateway/info` is never printed or quoted; only the safe fields
`features ['tcp','dns','inbound','fetch']`, `window 262144` and
`fetchPath /__owc/gateway/fetch` are reported. `bsk network --json` has exactly
one worker-bundle response, `http://127.0.0.1:5173/@fs/private/tmp/owc-aaa-continue-1796677099/published/packages/core/dist/worker-code.js`
with `200 text/javascript`, and the page's VOM contained `Network: gateway on`.

The NIC example's `--hold` run minted `http://3m2bfwehxqzdjajg.localhost:59239/`
and printed `200 LIVE_NIC:/ping:3m2bfwehxqzdjajg.localhost:59239` for its own
host-side request. `bsk navigate` in an Agent Window (complete stdout):

```
{
  "tab_id": 425932208,
  "url": "http://3m2bfwehxqzdjajg.localhost:59239/ping",
  "final_url": "http://3m2bfwehxqzdjajg.localhost:59239/ping",
  "reached": "load"
}
```

`bsk read --json` (verbatim transcript copy `bsk-read-nic.json` in the harness directory) returned the body
text `LIVE_NIC:/ping:3m2bfwehxqzdjajg.localhost:59239`, and `bsk network --json` has
`sequence 61 response GET http://3m2bfwehxqzdjajg.localhost:59239/ping 200 OK text/plain`.
This is a real browser-tab HTTP navigation to the gateway-minted resolvable
hostname through the proxy bound to that tab's VirtualNic, NOT a cross-origin
fetch (the gateway sets no CORS headers).

A page-realm WebSocket client then spoke the streaming wire directly: a strict
FetchRequest on even stream 2, 8192 request-body bytes as DATA + END,
FETCH_HEAD, then response DATA with CREDIT grants until END and CLOSE(Ok).
`bsk evaluate --json` (complete stdout):

```
{
  "ok": true,
  "tab_id": 425932208,
  "value": {
    "closeReason": 0,
    "creditFromGateway": 1,
    "creditSent": 614400,
    "dataFrames": 10,
    "endFrames": 1,
    "headRedirected": false,
    "headStatus": 200,
    "headStatusText": "OK",
    "headUrl": "http://127.0.0.1:49321/large",
    "maxFrame": 65536,
    "requestBytes": 8192,
    "responseBytes": 614400,
    "welcomeFeatures": [
      "tcp",
      "dns",
      "inbound",
      "fetch"
    ],
    "window": 262144
  }
}
```

Claim ceilings: this is a PAGE-REALM WebSocket witness of the wire frames, not
the guest `http.fetch` capability path. A terminal attempt to run guest
`node -e "fetch(...)"` ended in a guest error whose tail was
`at [eval]:1:1 Node.js v24.15.0`; the full text scrolled out of the terminal, so
no guest-path witness or diagnosis is claimed. The fixture is an in-process
loopback echo server on port 49321, not an external host; the gateway allow rule
is harness-only. `executeFetch` still buffers the upstream response at
`MAX_FETCH_BODY_BYTES`, request-body CREDIT is granted on buffering, and no
production `vite build`, hidden tab, two-tab or gateway-restart-mid-stream
witness is claimed. W4/W5 on the published clone: five `tsc --noEmit` exit-0 rows (transcript copy `tsc-exits.txt`
in the harness directory; core dist and api dist were built first), and an offline gate run ended with
the whole line `uplink gate: 22 suites, 0 failed, 0 held`.

## W17: Rust/WASM AES-GCM on the TLS 1.3 record path

The user asked for an adversarial recursive-swarm review and a Rust→WASM rewrite where it makes
sense. The chosen surface is the host-side AES-GCM called by `tls.aead.sealBytes`/`openBytes`:
`@noble/ciphers` (pure JS) was the remaining CPU cost after W11's base64→binary channel. The Rust
crate `packages/core/rust/owc-aead-wasm` (no_std, `aes-gcm 0.10.3`, `aes 0.8.4`, `ghash 0.5.1`,
`ctr 0.9.2`, pinned Cargo.lock, `-D warnings`, `+simd128,+bulk-memory`) builds a 22116-byte WASM
module with exactly 6 exports and 0 imports. It is checked in as `owc-aead.wasm`, with its base64
embedding generated into `aead-wasm-bytes.ts` by `scripts/build-aead-wasm.mjs`; a fresh clone
needs NO Rust toolchain to build, check or run the container. `createAeadWasm()` returns one lazy
instance owned by ONE process's capability context; there is no module-level WASM instance. The
binary registry, wire, argument shape, guest TLS engine and QUIC guest bundle are unchanged.
AES-GCM outside the module's bounded window, `chacha20-poly1305`, an older runtime without the
WASM feature and a null capability all answer through the unchanged noble path. A WASM trap or an
unknown status fails closed with the fixed-text `ERR_TLS_INVALID_ARG`; `-6` maps only to
`ERR_TLS_BAD_RECORD_MAC`, so argument and authentication errors are never swapped.

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 24 suites, 0 failed, 0 held
all uplink checks ran and passed
```

`tsx scripts/check-aead-wasm.mts` gives 18 checks: embedding/generator parity, byte-exact
aes-128/256 seal and open parity with noble (SHA-256
`f611b882c070a71a46feb01f82c2f8aa949a8f12f69564593ac666c865000172` for aes-128),
corrupted-tag/short-record/wrong-key/unknown-algorithm/oversize-AAD refusals, AAD-over-window
and record-over-window noble fallbacks, chacha20-poly1305 unchanged, null capability unchanged,
and a capability-level A/B reported without a load-sensitive speedup gate (one observed run
`WASM_AB noble=49.8 ms wasm=36.8 ms N=200 RATIO=1.355`); the suite asserts byte identity only.

Raw AEAD A/B in ONE Node process (same key/nonce/AAD/16 KiB record, N=200, alternating warm-up):
the SIMD128 build measured `jsSealMs 63.3`, `jsOpenMs 59.9`, `wasmSealMs 36.5`,
`wasmOpenMs 31.3`, `sealRatio 1.734`, `openRatio 1.912`, `bothRatio 1.816`, with
`parity true`, `openParity true`, `tagRefusal true`, `parity256 true` and the same SHA-256 as
noble. The non-SIMD build was `27202` bytes and only `bothRatio 1.320`, so the checked-in module
is the SIMD128 one.

End-to-end 4 MiB TLS round trip, two-tree eight-run alternating A/B in ONE Node process each
against the same TLS echo server and gateway (published `4b3275b` noble baseline vs this tree):
`AB_MEDIAN published=399 ms rust-wasm=335.5 ms RATIO=1.189` with
`AB_RUNS {"published":[484,400,398,349],"binary-aead":[292,329,350,342]}`, and a second run
`AB_MEDIAN published=407 ms rust-wasm=320.5 ms RATIO=1.270` with
`AB_RUNS {"published":[454,440,368,374],"binary-aead":[319,389,308,322]}`. Every run had the
same SHA-256 and byte count. These are load-dependent within-run ratios, NOT peak throughput:
one earlier four-run control of the same pair gave `MEDIAN published=415 ms binary-aead=493 ms
RATIO=0.842`, and the stock `check-tls-throughput.mts` two-tree control keeps its historical
`ratio >= 1.5` floor for the base64→binary pair, so that control is NOT green for this pair;
the portable 15-check suite (no baseline) is green in the gate.

Real Chrome on the Vite `--force` build of this tree (page realm, WASM bytes served by a local
CORS fixture, NO claim about the guest TLS path in Chrome): `bsk evaluate --json` complete stdout:

```
{
  "ok": true,
  "tab_id": 425932237,
  "value": {
    "N": 200,
    "badTagRc": -6,
    "cap": 65536,
    "dataOff": 108,
    "exports": [
      "memory",
      "owc_buffer",
      "owc_capacity",
      "owc_data_offset",
      "owc_open",
      "owc_seal"
    ],
    "hash": "f611b882c070a71a46feb01f82c2f8aa949a8f12f69564593ac666c865000172",
    "imports": 0,
    "moduleBytes": 22116,
    "origin": "http://127.0.0.1:5174",
    "sealMs": 101.4,
    "sealNsPerOp": 507125
  }
}
```

W4/W5 on this tree: five `tsc --noEmit` runs clean, two-step `BUILD_TARGET=worker tsup` then
`tsup` with `settleIO=1`, and `worker-code.js` carrying the generated embedding. The W16
real-Chrome wire and NIC-tab witnesses are prior published facts, not re-run here.

Claim ceilings: no peak-throughput claim, no end-to-end speedup claim from a single run, no
side-channel/constant-time audit of the RustCrypto soft backend (only byte parity, tag refusal
and bounds are witnessed), no CI run id (no `.github/workflows` YAML). The W11/W12 TLS 1.3
ratios, the QUIC guest bundle's base64 ops, TLS 1.2 absence, the 4 MiB real-Chrome failure held
pre-existing on both trees and the >=95% corpus gate are unchanged; W17 adds NO Next.js witness
(the tree's own AGENTS.md and known-limitations.md witness green dev/build through async lowering,
so no absolute 'no green dev/build' claim is made here). A `cargo --offline` rebuild needs the same rustc 1.98.1 and cached crates;
`--check` needs only Node.

## W18: recursive-swarm critic follow-ups

`wf_102272a8-a76` COMPLETED with 67 agents: 6 orient lanes, 42 nested-cell agents, 3 design
approaches + 3 judges, 3 discovery rounds of 4 angles (12 agents), and 1 completeness critic.
Its design judges ranked the "smallest honest first release" at 8.6/8.6 and the
"reuse-binary-transport" approach at 8.5 on the security lens; both describe the design shipped
in W17. The critic returned `NOT READY as a fully witnessed increment` and named four gaps. This
section records exactly which are fixed and which remain held.

Fixed forward in this increment: (1) discovery dedup used `item.key` alone, so 15 of 36 distinct
claims were dropped when two lenses reused a label; `.claude/workflows/owc-aaa-recursive-swarm.js`
now dedups on `key + short(claim, 180)` and suffixes a repeated label (`#2`, ...), with
`seenClaims` tracked separately. (2) The four cached RustCrypto crates are `MIT OR Apache-2.0`
while the root `LICENSE` is MIT and `packages/core/package.json` says ISC; ten notices now sit with
the artifact (`NOTICE.md`, `ABI.md` and eight exact `licenses/*.LICENSE-{MIT,APACHE}` texts), and
`build-aead-wasm.mjs --check` asserts all ten. (3) No versioned ABI tied `src/lib.rs` offsets and
status codes to `aead-wasm.ts`; `ABI.md` (ABI v1) now lists the layout, the status mapping and the
6-export/0-import contract, and `--check` cross-checks every constant against the Rust source, the
TypeScript host and the manifest. Its whole stdout line is
`aead wasm embedding is current (22116 bytes, 6 exports, 0 imports, ABI v1, 10 notices)`;
`check-aead-wasm.mts` still gives 18 checks and `check-uplink-gate.mjs` still gives 24 suites.

The critic also asked to re-price the actual default cipher: the design lanes measured noble
aes-128-gcm at 222.7 us/op while `guest/modules/tls-engine.ts` puts TLS_AES_256_GCM_SHA384 first.
A bounded re-pricing through the real capability dispatch (N=200, 16 KiB, two alternating passes
in ONE process) gave `AES256_PARITY true` and
`AES256_CAPABILITY_AB {"noble":112.208958,"wasm":87.9658740000001,"ratio":1.2755964659658798,"N":200,"SIZE":16384}`.
This is a within-run ratio, NOT peak throughput; W17's raw 1.816x figure is explicitly the
aes-128-gcm workload. The claim that the WASM arm only ever runs in a unit check is refuted by
`check-uplink-tls.mts` (9 checks, real `OpenWebContainer`) and the two eight-run 4 MiB TLS A/B
controls (also real containers), all of which go through `process.ts`'s capability context; the
floored `check-tls-throughput.mts` deliberately keeps `context = {}` as a noble-only control.

Still HELD (the critic's `missing` list, named not fixed): no W16-equivalent real-Chrome sweep on
this tree (no W12 65536/262144/1048574 size sweep, no gateway/fetch/NIC re-run, no `capBytesOut`
or `tls.aead.sealBytes` bundle marker, no re-filing of the 4 MiB real-Chrome failure); the only
Chrome witness is W17's page-realm WASM parity micro-witness on :5174 with bytes from a local CORS
fixture, and Vite refused the `/@fs/` capability probe (403). No backend-selection marker check,
no cold-start/zeroization witness, no per-phase browser CPU profile, and no reproducible-build
claim (the WASM embeds a machine-specific debug path). The two 1/3-refuted design claims keep the
cell's rule (two refutations kill, three lenses voted); no fourth lens is claimed. The generator's
`--check` proves embedding-to-binary, manifest and notices, NOT that the `.wasm` was built from the
Rust source. No NEW Next.js witness (the tree already witnesses green dev/build through async
lowering), no >=95% corpus gate, no TLS 1.2, no UDP change.

## W19: footprint, cold start and lookup disjointness

The optimization swarm `wf_584d3f30-5b7` was launched on the frozen `ab433f8` tree with seven
read-only lanes (WASM footprint, AEAD boundary, gateway IO, worker bundle, concurrency, an
adversarial refuter and the docs ledger); its nested cells and design judges are read separately.
Its `opt-wasm-footprint` lane derived that 16 of the 18 initial pages (1179648 B in total) were
rustc's wasm-lld default `-z stack-size=1048576 --stack-first` stack; the remaining two carry
the crate's 64 KiB `static mut BUF` and a 168-byte data segment (the claim that the default stack
alone accounted for all 18 was refuted by the lane's cell). It also found that `--check` never
instantiated the module, so a corrupted memory minimum would silently degrade to noble. Both the
footprint and the drift guard are fixed here. `CARGO_ENCODED_RUSTFLAGS` is a second possible flag
site, so no "sole flag site" claim is made.

The maintainer-only offline build now adds `-C link-arg=-zstack-size=65536` and
`-C link-arg=--stack-first` to the SIMD128 flags. The checked-in artifact is 22114 bytes (was
22116) with exactly 6 exports, 0 imports, 3 initial pages (196608 B, was 18/1179648 B), and
`owc_buffer()` at 65704 (was 1048744): a 6x per-process footprint cut. `build-aead-wasm.mjs
--check` now parses the WASM memory and global sections, instantiates the module, refuses more
than 3 pages, asserts `owc_capacity() === 65536`, `owc_data_offset() === 108`,
`0 < owc_buffer() + 65536 <= memory.buffer.byteLength` and one `__stack_pointer` initializer
within [8192, 65536], plus the ABI v1 footprint rows and the rebuild flags. `initialPages` is a
total MVP memory-section parser (LEB128 count, exactly one memory, maximum validation, section
end); its whole stdout line is
`aead wasm embedding is current (22114 bytes, 6 exports, 0 imports, 3 pages/196608 B, ABI v1, 10 notices)`.
`ABI.md` gained a W19 build-footprint section and `check-aead-wasm.mts` grew from 18 to 24 checks:
module/import set, the 196608-byte bound, disjoint linear memories for two capabilities, a
report-only cold-start measurement, and 24 shapes (aes-128/256 × AAD 0/5/64 × record
0/16/16384/max) with byte-exact noble parity, round trips and `-6` tag refusals.

Within-run cold-start measurements in ONE Node process (N=200 instantiations): the published
18-page module took 57692.7 ns/op and the reduced-stack module 21493.5 ns/op in one alternating
pass, and in a second pass with reversed order 52090/36304.4 versus 25602.1/28114 ns/op. These
are load-dependent within-run numbers, NOT peak throughput. End-to-end there is NO speedup claim:
two eight-run alternating 4 MiB TLS A/B controls against `ab433f8` (same SHA-256 and byte count)
gave `W19_AB_MEDIAN published=403 ms optimized=414 ms RATIO=0.973` with
`W19_AB_RUNS {"published":[607,412,394,321],"binary-aead":[511,428,317,400]}` and
`W19_AB_MEDIAN published=415 ms optimized=396 ms RATIO=1.048` with
`W19_AB_RUNS {"published":[440,342,697,390],"binary-aead":[311,320,472,491]}`. The affine
boundary still copies the body once IN and once OUT; the swarm's `opt-aead-boundary` lane measured
those copies at 1.3-1.8% of the WASM call and ~98% crypto ONLY for the warmed 16 KiB
aes-128-gcm `kind:'ok'` arm (at 0/1024-byte sizes the copy share is 12.9-19.0%, and cold-start,
chacha20-poly1305 and fallback arms never enter RustCrypto). Metadata decode was 3-5% on the
same warm arm. No copy-removal change is justified without a different channel design.

Concurrency: `opt-concurrency` found a real disjoint-state violation. `lookupNames` baked the
FIRST caller's `AbortSignal`, deadline and Gate owner into the shared `lookupsInFlight` promise, so
one session's cancel or timeout could reject another session's connect/fetch. The Gate task now
owns NO caller signal, and each caller races the ONE shared promise with its OWN signal and
deadline; the Gate slot is still held until the underlying lookup settles. New
`check-gateway-lookup-disjoint.mts` (8 checks) joins one slow local resolver from an aborted
fetch, a surviving fetch and a TCP CONNECT with the same lookup family, asserts one resolver
call, 200 for the survivor and CONNECTED for the TCP stream, and adds a late-join arm: with
`resolveTimeoutMs: 400` and a 300 ms resolver, a joiner at 200 ms gets 200 from the SAME shared
lookup. The shared lookup has its OWN bounded budget (`resolveTimeoutMs`, from its own creation),
a neutral Gate owner and an affine refcount of interested callers: no caller's signal, absolute
deadline or session identity is baked into the promise, `doneLookup` is released on the SHARED
lookup's settle rather than on a caller abort, and the Gate slot goes back only when the LAST
caller gives up or the resolver settles. That last property is why `check-gateway-fetch-bounds.mts`
F2-1 stays green (3/3 alone); a first cut with a `2x` shared budget held slots too long and made
it flaky. The published `ab433f8` tree is the control: the survivor answered
`502 {"error":"the fetch could not be completed"}` and the TCP stream did not reach CONNECTED.

Reliability of the gate itself: `check-wire.mts`'s 40-query cap burst used the instant `localhost`
resolver, so under load 27.65 the per-session cap had already drained before the last frames; two
gate runs failed `check-wire` at 59/60 while the same suite passed alone at 60/60. A slow
`limit-` resolver is now HELD by an explicit harness promise until eight `Limit` frames
are observed (no load-dependent timer), and the fairness check is state-based (at most two
slow-lookup waves, `slowDone <= 4`, with a generous 6000 ms bound); three consecutive 60-check
runs after that change passed, and the 25-suite gate is green at 0 failed, 0 held. A harness-only negative
drift witness patched the memory minimum from 3 to 18 pages, regenerated the embedding and got
`WASM initial memory exceeds the 3-page footprint bound: 18 pages` with exit 1, so a silent noble
downgrade from a corrupted memory section cannot pass the generated check.

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 25 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: no peak throughput, no end-to-end speedup, no Chrome/browser sweep on this tree,
no side-channel or constant-time audit, no reproducible-build claim (the WASM embeds a
machine-specific debug path), and `--check` proves embedding-to-binary plus ABI/notices, not that
the `.wasm` was built from the Rust source. W17/W18 byte counts, 24-suite stdout and A/B figures
are historical. QUIC base64 ops, TLS 1.2 absence, the 4 MiB real-Chrome failure held pre-existing
on both trees, the unlowered QuickJS ALS gap, the >=95% corpus gate and the stock-config real-Chrome
`next build` without `experimental.cpus`/`staticPageGenerationTimeout` remain open; the tree already
witnesses green dev/build via async lowering, so W19 claims no new Next.js witness. No CI run id
is claimed.

## W20: QUIC/HTTP3 presence and reachability

`wf_8fdd1bd1-fff` was launched as a recursive adversarial gm agent-swarm on the frozen `d1da007`
tree with five read-only lanes (QUIC presence, TLS 1.2 state, witness design, docs ceilings and an
adversarial refuter), nested three-lens verification cells, design judges, discovery rounds and a
completeness critic. Its `quic-present` lane established that QUIC/HTTP3 is NOT absent at code
level: `packages/core/src/network/quic/` holds the v1 transport (RFC 9000/9001/9002 subset) and
HTTP/3 (RFC 9114/9204 with static-table QPACK), `QUIC_SRC` is in `MODULE_SRCS` after
`TLS_ENGINE_SRC`, and the generated guest snippet registers the internal built-ins
`owc:internal/quic` and `owc:internal/http3`. What was absent was a reproducible witness and gate
registration, plus one real reachability defect: the documented `http3.connect('https://localhost:
PORT')` form sent Initial packets forever because `localhost` resolves to `::1` in this guest while
`guest-entry.ts` created a `udp4` socket.

`guest-entry.ts` now keeps the name for SNI/identity (`servername`/`hostname`) and dials its IPv4
loopback only when `namedHost === 'localhost'` (the udp4/udp6 choice is derived afterwards);
`build-quic-guest.mjs` regenerated `quic.ts` to a 296106-byte
guest script (the generated-file `--check` is now the fourth generated check). New bounded
`check-quic-present.mts` runs TWO real `OpenWebContainer` guest scripts: each requires both internal
built-ins, starts `http3.createSecureServer` over the in-container UDP loopback with an openssl
ECDSA P-256 CA/leaf, connects with (1) the documented URL authority and (2) an explicit IPv4 object
authority, and makes one `/ping` request. Its 12 checks witness `QUIC_PRESENT true true true true`,
`H3_LISTENING 127.0.0.1 4433`, `H3_CONNECTED`, `H3_SERVER_REQUEST /ping`, `H3_STATUS 200`,
`H3_BODY QUIC_H3_OK` and `GUEST_DONE` for BOTH forms.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the final W20 increment (the QUIC-only intermediate gate was 27 suites):

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 28 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: QUIC is present as an EXISTING stack, not a new implementation; the witness is
Node-hosted and in-container loopback only (no real-Chrome QUIC, no gateway UDP frame, no external
QUIC route, no Alt-Svc/fetch/http wiring). QUIC remains TLS 1.3-only as RFC 9001 requires, and its
generated bundle still uses the base64 `tls.aead.seal`/`open` ops rather than the binary AEAD
channel. No peak-throughput, browser-speed or W16/W17/W18/W19 regression claim is made beyond the
green gate above. No CI run id is claimed.

### TLS 1.2 (bounded opt-in client subset) in W20

The swarm's `tls12-state` lane established that TLS 1.2 was excluded at BOTH the `tls.ts` version
gate (`noProtocols` when `maxVersion` is below TLSv1.3) and the TLS 1.3-only engine (three 0x13xx
suites, no PRF, no ServerKeyExchange, no CCS, no legacy record layer). Its winning design (judges
8.7/8.8/9.0) was an OPT-IN TLS 1.2 client subset over the existing TCP uplink, with no new host
crypto, no gateway datagram frame, no fetch/Alt-Svc wiring and a byte-identical default TLS 1.3
ClientHello. `OWC_TLS13`'s existing `crypto.hmac`/`crypto.digest` give the TLS 1.2 PRF and
transcript hashes; `tls.aead.sealBytes`/`openBytes` (12-byte nonce, <=256-byte AAD), x25519/p256
and ecdsa/rsa verify cover explicit-IV AEAD records, ECDHE and ServerKeyExchange signatures.

`check-tls12-handshake.mts` gives 20 checks against a local Node `tls.createServer` pinned to
min/max TLSv1.2 with `ECDHE-ECDSA-AES128-GCM-SHA256`, through a real `createGateway` and a real
`OpenWebContainer`. Whole observed lines include
`CHECK PASS TLS 1.2: secureConnect reports TLSv1.2, an ECDHE-GCM cipher and a verified identity -- secure true TLSv1.2 ECDHE-ECDSA-AES128-GCM-SHA256 TLSv1.2 localhost X25519 none`,
`... a byte-exact 16 KiB echo has the same SHA-256 -- echo 16384 ab571d12466f75ae481bdbbbfec70a0c53bf78e2849862addfa9a049d8f6fbc0`, and
`TLS 1.3: default options still answer TLSv1.3 with a TLS_AES cipher and echo -- tls13 secure true TLSv1.3 TLS_AES_256_GCM_SHA384 TLSv1.3 | tls13 echo thirteen`.
The default TLS 1.3 path is unchanged in the gate: the 20-check suite's
`TLS 1.3: default options still answer TLSv1.3 with a TLS_AES cipher and echo` check, plus the
pre-existing `check-uplink-tls` (9 checks) and `check-tls-throughput` (15 checks) suites. No
byte-identical ClientHello A/B is claimed (no such script or log ships). The four implemented suites are `ECDHE-ECDSA-AES128-GCM-SHA256`,
`ECDHE-ECDSA-AES256-GCM-SHA384` (SHA384 PRF), `ECDHE-RSA-AES128-GCM-SHA256` (P-256, RSA PKCS#1
SHA256) and `ECDHE-RSA-AES256-GCM-SHA384`; each has its own handshake and echo check. The suite
also witnesses that a `minVersion:'TLSv1.3'` floor is NOT downgraded by a TLS 1.2-only cipher
list (`floor secure true TLSv1.3 TLS_AES_256_GCM_SHA384`) and that a mixed `TLS_`/1.2 cipher list
with a TLSv1.2 ceiling negotiates 1.2, and that the same mixed list with NO ceiling keeps TLSv1.3 (`no-ceiling secure TLSv1.3 TLS_AES_128_GCM_SHA256`). It witnesses `close_notify`, `ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION` from a TLS 1.3-only server,
`ERR_TLS_CERT_ALTNAME_INVALID` for a wrong name, `getCiphers()` holding the four new names, and a
TLS 1.2-only cipher list selecting the same path without `maxVersion`.

Claim ceilings: this is a CLIENT-side TLS 1.2 subset, NOT a complete TLS 1.2 stack. Session
resumption, renegotiation, client certificates, CBC/ChaCha20 suites, DHE, TLS 1.0/1.1, a
server-side TLS 1.2 handshake and any public TLS-1.2-only host (SQL Server through `tedious`, RDS
PostgreSQL 12-15, Aurora MySQL v2, CDN-fronted hosts) are NOT witnessed. QUIC remains TLS 1.3-only
as RFC 9001 requires. No new host crypto capability, no real-Chrome TLS 1.2 witness, no peak
throughput, no reproducible build and no CI run id is claimed. The W11-W19 sentences saying
"TLS 1.2 absence" are historical to those trees; the current state is the bounded subset above,
with the >=95% corpus gate, the unlowered ALS gap and the 4 MiB real-Chrome failure still held.

## W21: Web3 RPC nodes and blockchain oracles

`wf_4af7be8a-27f` was launched as a recursive adversarial gm agent-swarm on frozen `17d750a` with
five read-only orient lanes (surfaces, RPC design, oracles, witnesses and an adversarial refuter),
nested three-lens cells, design judges, discovery rounds and a completeness critic. Its surface and
oracle lanes converged on the shipped design: one guest-side `String.raw` snippet registering
`BF['owc:internal/web3']` in `MODULE_SRCS`, reached with `require('owc:internal/web3')`, with NO new
host capability, wire frame, gateway endpoint, policy rule, dependency, route rule or ambient state.
Every call goes through the existing `callOp('http.fetch')` capability, so the pure total
`decideRoute` still chooses browser or gateway from explicit process inputs (`OWC_HTTP_ROUTE_RULES`
or a forced signal), an explicit per-container `gatewayFetch` config supplies the endpoint URL and
bearer token, and the gateway's same policy-judged `executeFetch` kernel judges the resolved address
and every redirect hop. No hardcoded RPC endpoints, chain names in error text, API keys, credentials
in URLs or tokens in logs; errors are fixed-text errno shapes.

`WEB3_SRC` provides four bounded, chain-agnostic entry points: `rpc(url, method, params, options)`,
`batch(url, calls, options)`, `oracle(url, aggregator, options)` and `oracleHttp(url, options)`. It
validates strict JSON-RPC 2.0 envelopes, correlates batch answers by id in REQUEST order (the
fixture deliberately answers batches backwards), redacts server error text to `ERR_OWC_WEB3_RPC`
with the numeric `rpcCode`, and refuses malformed shapes with `ERR_OWC_WEB3_SHAPE`. Bounds (local to
the factory instance): `MAX_BATCH` 20, `MAX_RESPONSE_BYTES` 1 MiB, `MAX_URL` 2048,
`MAX_METHOD` 96, timeout <= 300 s, `maxAgeSec` <= 31536000; zero retries. The id counter and every
bound live inside the factory closure, so two `require` sites share no implicit state.
`oracle` reads a Chainlink-style aggregator's `latestRoundData()` (`0xfeaf968c`) and `decimals()`
(`0x313ce567`) through `eth_call`, decodes the strict 160-byte ABI with EVERY word's high 24 bytes
required zero and its low 64 bits <= `Number.MAX_SAFE_INTEGER` (larger or negative int256 words are
refused, never truncated), and applies the caller's explicit staleness bound as an ADVISORY `stale`
flag. A round or timestamp more than 60 s in the future is refused with `ERR_OWC_WEB3_ABI` or
`ERR_OWC_WEB3_SHAPE` rather than being reported fresh. The selectors are literal public ABI constants; NO hashing, signature
verification or OCR attestation is performed, and the trust boundary is the policy-judged RPC
endpoint, not cryptographic price authenticity. `oracleHttp` accepts only a strict
`{price, timestamp, source}` REST shape. The envelope and answer-shape checks are VALIDATION,
not an authorization boundary: `http.fetch` stays directly callable in the guest, and the gateway
judges resolved addresses, never JSON-RPC methods or oracle truth. There is NO per-method allowlist
and NO per-method result-shape validation; `methodOf` accepts any `[A-Za-z0-9_]{1,96}` name and
`rpc` returns `parsed.result` unchanged. The Ethereum/Solana names in the fixtures are witnesses,
not a frozen shape table.

`check-web3.mts` gives 33 checks with a real `OpenWebContainer` (env
`OWC_HTTP_ROUTE_RULES='*=gateway'`, explicit `uplink.gatewayFetchUrl`), a real `createGateway` and
in-loopback Ethereum/Solana JSON-RPC, Chainlink aggregator and REST-oracle fixtures. Whole observed
lines include `ETH_BLOCK 0x1234`, `SOL_BALANCE 1000000000`, `BATCH 3 0x1234 0x1
0xde0b6b3a7640000`, `ORACLE 200000000000 8 7 false 322`, `ORACLE_STALE true`,
`ORACLE_HTTP 123.45 fixture false`, and `RPC_ERROR ERR_OWC_WEB3_RPC -32000`. It also witnesses
refusals for an envelope without a result, an oversized answer, a short ABI answer, a URL with
inline credentials, a malformed method, a batch over `MAX_BATCH`, a malformed aggregator address and
a malformed REST oracle answer. The 24 witness calls went through the gateway's buffered POST
`/fetch` endpoint (the streaming FETCH/FETCH_HEAD wire arm is NOT claimed by this suite); the same
policy-judged fetch kernel logged the connects, and no token or RPC url path appears in a gateway
log event.

A final three-refuter + judge panel `wf_ec480b01-5b9` over the frozen first commit refuted two real
defects: `word()` read only the low 64 bits of a 32-byte ABI word (a huge positive int256 was
silently truncated), and a future-dated round or timestamp bypassed the advisory staleness flag.
Both were fixed forward on this tree: the high 24 bytes are checked for every decoded word including
`startedAt`, and an age below -60 s is refused. Four new fixture checks (`BIG_INT`, `BIG_DECIMALS`,
`FUTURE_ROUND`, `FUTURE_HTTP`) witness those refutations; the panel's ledger and gate-stdout lenses
found no refutation.

A whole-tree staged-secret certification against `17d750a` then REFUSED the published first commit
for a literal `url-inline-password` shape in `check-web3.mts`'s inline-credential refusal fixture.
The fixture now composes that placeholder at runtime; the same refusal check still passes, and the
final tree's complete staged diff passes the scanner. That fix is a FORWARD commit on published
`b3d1413`, not a rewrite of it. The W21 gate fence below is byte-for-byte the final-tree
`w21-gate-critic-fix.log` stdout; its `check-web3` pass/floor 33 equals the gate registry floor.

The completed recursive swarm's critic (`wf_4af7be8a-27f`, 59 agents) returned NOT_COMPLETE for a
FULL Web3 claim and named six held modalities, all explicitly NOT claimed here: the streaming
FETCH/FETCH_HEAD wire arm and the default browser arm with Web3 traffic; `result.url` /
content-type / redirect-hop answer binding; a policy-denial (`EPOLICY`) fixture with a zero-retry
counter; teardown, short-timeout, stalled-response and composite-oracle deadlines; duplicate,
missing or unsolicited batch ids and overlapping concurrent calls; and a method allowlist with
result-shape checks. It also caught two real documentation defects, fixed forward: a stale
25-check W21 gate fence and a W17 historical fence accidentally replaced by the W21 stdout.

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 29 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: all witnesses are Node-hosted offline loopback fixtures; NO public mainnet or
hosted RPC node, real-Chrome witness, `OWC_LIVE` canary or SDK-compatibility claim (ethers, viem,
`@solana/web3.js`) is made. Signing, broadcasting, WebSocket subscriptions, keccak256,
secp256k1/ecrecover, oracle attestation or price authenticity, CORS bypass and any new gateway
surface are NOT implemented. QUIC, TLS, the >=95 percent corpus gate, the unlowered ALS gap and the
4 MiB real-Chrome failure held pre-existing are unchanged; W11-W20 historical ceilings survive
verbatim. No CI run id is claimed (no `.github/workflows` YAML).

## W22: Hyperswarm end to end in-container

The user's `node server.js` failed with `CANNOT_LOAD` / `ERR_DLOPEN_FAILED` for
`/node_modules/udx-native/prebuilds/linux-x64/udx-native.node`: `udx-native.node` was in neither
`NAPI_BINARIES` nor `NAPI_PACKAGES`. W22 registers one new Node-API shim, `udx-native`, whose
`createAddon(host)` serves all 33 binding functions, 7 sizes, 23 offsets, 2 libuv flags and 4 BBR
states of `udx-native@1.22.3`'s own `lib/{udx,socket,stream,network-interfaces}.js`. Its transport
is a narrow `NAPI_HOST.udp` surface (`bind`, `send`, `close`, `resolve`) over the EXISTING
synchronous `net.udpBind`/`net.udpSend`/`net.udpClose` capabilities of the in-container virtual
network hub: NO new wire frame, capability, gateway endpoint or policy rule. Stream data uses the
shim's own `OWCU` framing with explicit local/remote stream ids, because both ends are guests
running this shim; native UDX wire interop is NOT claimed. Socket state is keyed by handle object
identity in a `WeakMap`, callbacks are dispatched with the original `ctx` receiver, and every
send/ack/close callback is deferred so no host delivery unwinds into the guest capability call.

The sodium shim gains `crypto_scalarmult_ed25519_noclamp` (verified byte-for-byte against the real
`sodium-native` addon in host-Node control runs for valid prime-order points) and the five
`crypto_secretstream_xchacha20poly1305_{keygen,init_push,init_pull,push,pull}` bindings over the
already-bundled `@noble/ciphers` XChaCha20-Poly1305. Its 52-byte caller-owned state is
`key(32) || header[0..16) || counter(4 LE)` and each ciphertext is
`tag(1) || MAC(16) || ciphertext(m)`; this is SELF-CONSISTENT BETWEEN TWO SHIM PEERS, NOT
libsodium wire-compatible. The integration witness found a second, version-specific defect:
`sodium-native` 5.x wrappers call the AEAD binding WITHOUT the `nsec` slot
(`encrypt(c, m, ad, npub, k)`), while the shim was written against the 4.x/add-on six-argument
shape, so the Noise IK handshake died with
`crypto_aead_chacha20poly1305_ietf_encrypt requires 6 argument(s)` before any stream data.
`support.ts` now reinserts the null for exactly the eight AEAD bindings that carry that slot.
No WebAssembly, native code, Node built-in or ambient global state is added to the guest bundle;
`scripts/build-napi-guest.mjs --check` is now a generated gate check.

`check-hyperswarm.mts` gives 26 checks with a real `OpenWebContainer` and a committed, compressed
JS/JSON-only fixture of hyperswarm@4.17.2's published npm dependency tree (plus license notice).
One bootstrapper and two local HyperDHT nodes, two `Hyperswarm` instances, a 32-byte topic join and
a two-way Noise/secretstream payload are witnessed: `REQUIRED=true,true`, `KEYPAIR=32,64`,
`BOOT_READY=true`, `A_READY=true`, `B_READY=true`, `ANNOUNCED=true`, `JOINED=server,client`,
`A_CONNECTION=true`, `B_CONNECTION=true`, `ENCRYPTED_A=32,32,64`, `ENCRYPTED_B=32,32,64`,
`A_DATA=hello-from-b`, `B_DATA=hello-from-a`, `NO_ADDON_ERROR=true` and `GUEST_DONE=OK`, with no
`CANNOT_LOAD`, `ERR_DLOPEN_FAILED` or `UNEXPECTED` line. Four of its 26 checks witness the
panel's sodium edge findings (a low-order point refused without writing `q`, both detached AEAD
decrypt shapes through the 5.x wrapper, and a secretstream counter that refuses to reuse a
`(key, nonce)` pair). The pre-fix control on the same fixture printed
`CANNOT_LOAD Cannot load addon 'file:///app/node_modules/udx-native/prebuilds/linux-x64/udx-native.node'`.

`check-udx-shim.mts` gives 5 host-side checks over an in-memory UDP hub for the two UDX edge states
the small-payload hyperswarm envelope cannot reach: a destroy in the same macrotask as a write must
still fire the deferred ack (`onack 7,onclose 0`), a 70000-byte DATA frame reaches `ondata 70000`,
and a frame past the 1 MiB payload bound closes the stream with
`ERR_OWC_UDX_FRAME_TOO_LARGE` both inbound and at the sender with no ack. The final panel
`wf_76d7cb78-987` (3 refuters + judge) KILLED the frozen first revision (local `79bc995`, amended before publish; udx=REFUTED, crypto=REFUTED,
witness=not refuted, `survives=false`) and named five latent defects; all five are fixed on this tree with these bounded regression checks. The refutations were in-memory/host-Node arithmetic
outside the witnessed in-container flow, NOT a failure of that flow.

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=5 (floor 5) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 32 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: offline in-container loopback UDP only; NO public DHT bootstrap, external UDP,
real-Chrome/:5173 witness (a browser run needs the two-step dist rebuild and Vite `--force`),
native UDX wire interop, libsodium secretstream wire interop, holepunching, NAT traversal,
relayThrough, IPv6 UDX, congestion control/retransmission (the shim relies on the lossless
in-container hub), a claim that the shims are total/native-equivalent on arbitrary inputs,
SDK compatibility, CI run id or >=95 percent corpus gate. `udx_napi_lookup` accepts IP literals
only; one OWCU frame is bounded at 1 MiB. The old "UDP never leaves" boundary is unchanged;
W11-W21 historical ceilings survive verbatim.

## W23: policy-judged gateway UDP association for remote hyperswarm nodes

The W22 increment reached only the in-container virtual UDP hub. W23 adds ONE authenticated
`owc-gw.v1` UDP association: `Type.UdpOpen` (`0x40`) on an even client stream, `Type.UdpOpened`
(`0xc0`) with the gateway-minted local endpoint, and `Type.UdpFrom` (`0xc1`) with the remote
address, port and one datagram. Client datagrams are ordinary `DATA` frames under the same
window/CREDIT as every other stream; replies grant credit when the guest consumes them. WELCOME
advertises `udp`; `Uplink.udp` is optional, and the client gates on WELCOME's features when the
lazy session opens, so an older gateway answers `ENOTSUP` and the hub keeps its old silent drop. No new capability, endpoint, policy rule class or container-wide flag is added: the
token stays in the WebSocket subprotocol and `configureGateway` remains the per-container config.

The gateway resolves the host ONCE (`resolveForConnect`), calls `Policy.checkPort` and
`Policy.evaluate` on the resolved addresses, reserves the destination slot, and sends each
datagram only to the approved address. Replies from an unapproved address are dropped; the
`UdpFrom` address and port are passed through the virtual hub unchanged so a DHT reply keeps its
`from.host`/`from.port` identity (dht-rpc accepts a reply only when it matches `req.to`). The hub's
non-local `sendUdp` branch creates one association per guest UDP socket and destination, destroys
it on `closeUdp`/`releaseOwner`/uplink swap, and leaves the local loopback path byte-identical.
`udx_napi_lookup` now routes a non-literal hostname to the guest's gateway-aware `dns.lookup`
path instead of refusing it with `EAI_NONAME`; the 31-check fixture witnessed that path with the
gateway-minted DNS alias and IP literals only. The `suggestedIP@dnsFallback:port` bootstrap form,
a DNS-fallback name and public bootstrap hostnames are NOT witnessed.

`check-remote-hyperswarm.mts` gives 31 checks with a real gateway, a real host-side `node:dgram`
echo node bound to a private LAN address that is NOT local to the guest hub, a narrow
`policy.allow` rule for exactly that destination plus the minted DNS alias used to open the lazy
session, and a real `OpenWebContainer` with the explicit
`uplink` config. It witnesses WELCOME's `udp` feature, a `udp-connect`/`udp-response` log pair,
the guest marker crossing the association and the exact reply address/port, a policy-refused
second destination (`EACCES`/`udp-refused`, not a silent drop), token hygiene and the W22
hyperswarm fixture's `require` path. Observed lines: `A_BOUND=true`, `A_SEND=ok,15`, `A_ECHO=REMOTE_UDP_OK`, `A_FROM_OK=true`,
`A_GUEST_DONE=OK`, `B_REQUIRED=true,true`, `B_BOOT_READY=true`, `B_DHT_READY=true`,
`B_JOINED=server`, `B_ANNOUNCED=true`, `B_REMOTE_PING=sent`, `B_GUEST_DONE=OK`, with
`connects=2`, `responses=3`, `refusals=1`, `inbound=3` and `events=9` (no token). A disallowed
destination fails closed with `EACCES` and never reaches the host echo node (`refused=0`). The
lookup path is witnessed with the gateway-minted DNS alias (`A_ALIAS_LOOKUP=true`), NOT with a
public bootstrap hostname..

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=5 (floor 5) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 33 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: gateway-mediated UDP to a policy-judged destination, witnessed offline against a
host-side LAN-address UDP node on a host with a non-internal IPv4 interface (a loopback-only host
fails this check rather than holding it); NOT public DHT bootstrap nodes reached over the internet, native
UDX wire interop with remote peers, libsodium secretstream wire interop, holepunching/NAT
traversal, `relayThrough`/blind-relay, IPv6 UDX, congestion control/retransmission, TTL/holepunch
semantics, a claim that the shims are total/native-equivalent, real-Chrome/:5173 (needs the two-step
dist rebuild and Vite `--force`), SDK compatibility, CI run id or >=95 percent corpus gate. The
"UDP never leaves" boundary is scoped: without an `udp`-advertising, policy-judged uplink the hub
still drops non-local datagrams. W11-W22 historical ceilings survive verbatim.

## W24: a real encrypted connection to a remote native Hyperswarm peer

W23 carried guest datagrams to a policy-judged remote UDP node, but the guest's UDX stream
framing (`OWCU`, shim-to-shim only) and its self-consistent secretstream could not open an
encrypted stream with a native peer. W24 replaces both with the real wire formats. The
`udx-native` shim now emits libudx's 20-byte packet header (magic `0xff`, version 1, type
bitmask, `data_offset`, destination id, `rwnd`, `seq`, `ack`, little-endian), with DATA/END/SACK/
MESSAGE/DESTROY/HEARTBEAT semantics, one packet sequence per DATA, cumulative acks, SACK
extensions, 1152-byte base-MTU chunks, a bounded out-of-order queue and rwnd-limited in-flight
bytes. The sodium shim now implements `crypto_secretstream_xchacha20poly1305_*` exactly as
libsodium does: 52-byte state `k(32) || counter(4 LE) || inonce(8) || _pad(8)`, HChaCha20 key
derivation from the 24-byte header, ChaCha20 counters 0/1/2 for the Poly1305 key block, tag block
and ciphertext, `tag(1) || ciphertext || mac(16)` frames, MAC-driven inonce advance and rekey on
TAG_REKEY/TAG_FINAL/counter wrap. No checksum or UDX-layer encryption is claimed: native UDX has
none, and the encryption is the Noise/secretstream layer above it.

The gateway's W23 UDP association gains one bounded zero-trust rule: an inbound datagram from a
source OTHER than the judged destination (a remote peer opening a UDX stream to the
gateway-minted endpoint) is judged afresh with `Policy.checkPort` and `Policy.evaluate` on its
source address and port, once per datagram, before reaching the guest. No blanket verdict is
cached; `UdpFrom` still carries the actual remote address and port. `check-hyperswarm.mts`'s
secretstream check now asserts libsodium's rekey-on-wrap behaviour (`COUNTER_WRAP=true,1`).

`check-remote-peer.mts` gives 23 checks with a REAL host-side native Hyperswarm/HyperDHT peer
loaded from committed offline fixtures (the W22 JS/JSON npm tree plus four test-only
`darwin-arm64`/`linux-x64` addon prebuilds with a license notice), a real bootstrapper, a real
gateway with a narrow allow rule for one non-local LAN literal, and a real `OpenWebContainer`:
`REQUIRED=true,true`, `JOINED=true`, `FLUSHED=true`, `CONNECTION=32,32,64`,
`GUEST_DATA=hello-from-host`, the native peer receiving `hello-from-guest`, `GUEST_DONE=OK`,
`count=2` `udp-connect` frames, `count=8` `udp-response` frames, `events=11`, no token in any
gateway log or guest output, and no `CANNOT_LOAD`/`ERR_DLOPEN_FAILED`/socket error. A later
negative witness sends a datagram from an unapproved loopback source to the gateway-minted
endpoint and asserts `refusals=1 rogueReplies=0`. The pre-fix
control on the same fixture had 16/21 passes and five failures exactly at the encrypted-payload
stage (`GUEST_DONE=TIMEOUT`, `ETIMEDOUT`, no two-way data). Independent lane witnesses: 47/47
libsodium byte-exact differential cases against the real `sodium-native` addon (cipher, state,
tamper, rekey, counter wrap); 20/20 real-native `udx-native` loopback interop checks (framed
two-way data, flush from native ACK, zero native retransmits, END/DESTROY); 12/12 SACK/heartbeat/
rwnd gap checks; W22's 40-check stub witness and 26-check in-container hyperswarm flow; W23's
31-check judged-UDP route; a 7-check UDX shim edge suite now includes the byte-level 32-pair
native SACK-only ACK counterexample (libudx `UDX_MAX_SACKS = 50`).

The recursive agent swarm `wf_215f4943-f25` (five orient lanes, three design approaches, three
judges, three adversarial refuters, one completeness critic) ranked native-wire compatibility
over a gateway-host protocol bridge and a relay-only topology; panel `wf_f5bf5ef2-151` (3 refuters + judge) KILLED the frozen first revision (wire=REFUTED, policy=REFUTED, witness=not refuted, `survives=false`) with six must-fixes, all closed on this tree: native SACK-only ACKs now accept up to 50 pairs with a 276-byte/32-pair regression witness; inbound-source judgment is scoped to class-wide per-datagram policy (not identity-specific); the negative source-drop witness is green; gate/fence/ledger floors are synced; the witness checks and notice are corrected; and the bounded runtime gaps are named as ceilings.

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 34 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: one offline host-side native Hyperswarm peer on a private LAN literal, through a
policy-judged gateway UDP association; NOT a public DHT bootstrap reached over the internet, a
mainnet peer, holepunching/NAT traversal, `relayThrough`/blind-relay, multiple remote peers, IPv6
UDX, real-Chrome/`:5173` (needs the two-step dist rebuild and Vite `--force`), a CI run id or a
>=95 percent corpus gate. The UDX shim has no BBR congestion control, pacing, cwnd/RTT/RTO,
retransmission of its own DATA, MTU probing, zero-window probes, ack-gated path migration,
relay/keepalive timers or unbounded SACK validation; fixed 1152-byte DATA chunks, a constant
advertised rwnd, a first-observed-seq ack adoption, swallowed JS-callback/host-send errors and
bounded queues are the claimed scope. The inbound-source judgment is CLASS-WIDE per datagram
(default public-address class, explicit allow rules can narrow it), not identity-specific. The committed native prebuilds cover only `darwin-arm64` and `linux-x64`;
other platforms are held. W11-W23 historical ceilings survive verbatim.

## W25: host-provided public-internet simulation (STUN, public bootstrap, multiple peers, IPv6)

W24 witnessed ONE offline native peer on a private LAN literal. W25 adds an operator-supplied,
explicitly configured gateway STUN/ICE-style reflexive discovery and an offline host-provided
internet simulation. `GatewayOptions.stun` names a STUN server (the real host supplies internet
access); the gateway's UDP association sends an RFC 5389 Binding Request from its own socket,
reads XOR-MAPPED-ADDRESS (`0x0020`), and reports the reflexive endpoint as optional
`UdpOpened.reflexive`. The client validates that shape; the hub keeps it as bounded association
state. No ICE agent, candidate checklist, MESSAGE-INTEGRITY or connectivity check is claimed.
`maxUdpStreamsPerSession` rises from 8 to 16 to admit several associations, and the guest
`udx-native` shim now honours an explicit IPv6 UDP bind (the '::' wildcard probe still falls back
to IPv4 so the ordinary DHT socket is unchanged). A recorded-but-unapplied TTL keeps the
holepunching-shaped `socket_send_ttl` parity honest: no IP TTL crosses the browser WebSocket.

`check-public-hyperswarm.mts` gives 33 checks with a host-provided RFC 5389 STUN responder, a
`public-bootstrap.test` DNS alias standing in for a public bootstrap name, THREE host-side native
Hyperswarm/DHT peers from the committed offline fixtures, a real `udp6` association round trip
(`V6:PING6`), and an HTTP/WebSocket reverse proxy in front of the gateway endpoint. Observed:
`PUBLIC_BOOTSTRAP=true`, `CONNECTION=32,32,64`, three distinct `REMOTE_KEY` handshakes,
`count=3` host connections, `DATA_COUNT=3` distinct guest payloads, three host reads of
`hello-from-guest`, `count=6` `udp-connect` frames, `count=32` `udp-response` frames,
`upgrades=2` through the proxy, `GUEST_DONE=OK`, `refusals=1 rogueReplies=0` from the
unapproved-source negative witness, a `stun-reflexive` log event and no token in logs or guest
output. Two byte-level regressions assert the IPv6 XOR mask (cookie || transaction id) and
refusal of a non-success STUN message; one check asserts a real HTTP forward hop through the
reverse proxy (`requests=1`) and another the forwarded WebSocket upgrade (`upgrades=2`). The STUN reflexive endpoint is disclosed to the client as DATA, never as authority.

The read-only orient swarm `wf_c06e3214-3b8` (five lanes + a rank derivation) independently
chose this host-simulated route as the smallest honest increment and graded the requested
dimensions: STUN/ICE and multiple remote peers OFFLINE_WITNESS; IPv6 PARTIAL_OFFLINE_WITNESS
(udp6 association, but dht-rpc's peer encoding is IPv4-only and no IPv6 UDX stream or Noise
connection was witnessed); public bootstrap and mainnet-peer route DERIVED_REACHABILITY_PLUS_
OFFLINE_SIMULATION (the same judged UdpStream path; a public DNS alias to a LAN literal, no
public DNS or public DHT reply); TURN relay, holepunching/NAT traversal and blind relay HELD
with exact causes (no allocation/permission/channel frames; TTL never crosses the relay,
BIRTHDAY_SOCKETS 256 vs 16 associations, only loopback interface events, a fresh gateway port
per destination association, `remoteAddress()`/port-equality checks fail against the hub port;
`udx_napi_stream_relay_to` remains a bounded no-op while `blind-relay/index.js:312` is its sole
caller). final three-refuter + judge panel `wf_198f1317-ec2` KILLED the frozen first revision (3/3 REFUTED, `survives=false`) with must-fixes on the STUN IPv6 XOR mask, message-type/source checks and teardown, the reverse-proxy witness, vacuous checks, and unfilled gate/panel evidence; all are closed on this tree with two byte-level IPv6 STUN regressions, a real HTTP/WS forwarding proxy and the verbatim gate fence.

Witness certifications: five `tsc --noEmit` runs clean, two-step worker build `settleIO=1`, five
generated-check `--check` suites current, W8 clean-clone byte compare, full-tree staged-secret
PASS, `ci_status` `no_applicable_workflow`. Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 35 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: an OFFLINE host-provided internet simulation on one private LAN literal, NOT a
live public DHT bootstrap over the internet, mainnet peers, holepunching, NAT traversal, a TURN
allocation/permission/channel implementation, blind relay/relayThrough, an ICE agent, an IPv6
UDX stream or Noise connection, real-Chrome/`:5173` (needs the two-step dist rebuild and Vite
`--force`), a CI run id or a >=95 percent corpus gate. The gateway's inbound source judgment is
class-wide per datagram; the STUN server, DNS aliases, reverse proxy and native addon prebuilds
are explicit host-supplied fixture inputs (darwin-arm64/linux-x64 only). W11-W24 historical
ceilings survive verbatim.

## W26: a bounded live public-internet test

The user's /gm task was "test it over the public internet then". W25 published `fa9d45f` with an
offline host-provided simulation; W26 runs that published route against REAL public internet
services from the host: a public RFC 5389 STUN server (`stun.l.google.com:19302`), public DNS for
`node1.hyperdht.org`, and the real HyperDHT bootstrap literal `88.99.3.86:49737`. Requests carry
only a random STUN transaction id and standard dht-rpc PING bytes; no secrets, environment
values, API keys or personal details are sent to outside services. This is ONE bounded run on one
host's network, not a load or availability measurement.

The live test found a real defect in W25's STUN source check: an operator supplies a STUN
HOSTNAME, but `RemoteInfo.address` is the resolved IP, so `sameAddress(rinfo.address, stun.host)`
rejected every public STUN reply. `udp.ts` now resolves the STUN host with the gateway's own
`resolveForConnect` and accepts a reflexive answer only from one of those resolved addresses;
the STUN exchange is already cancelled by the association's AbortSignal on teardown. An offline
regression in `check-public-hyperswarm.mts` configures a named STUN server (`stun.test` policy
alias) and asserts that discovery still succeeds; the suite floor rises from 33 to 34.

Verbatim log of the bounded live run (`/tmp/owc-live-1796785900/live-3.log`):

```
LIVE_STUN_OPENED=true
LIVE_STUN_REFLEXIVE_PUBLIC=true
LIVE_PUBLIC_UDP_OPENED=true
GUEST REQUIRED=true
GUEST PUBLIC_PING=OK
GUEST PING_FROM_MATCH=true
GUEST PUBLIC_SWARM_FLUSH=OK
GUEST PUBLIC_NODES=3
GUEST GUEST_DONE=OK
LIVE_PUBLIC_CONNECT=true
LIVE_PUBLIC_RESPONSE=true
LIVE_TOKEN_FREE=true
LIVE_EVENTS=175
```

`PUBLIC_PING=OK` with `PING_FROM_MATCH=true` is a dht-rpc PING reply from the public bootstrap
node reaching the GUEST through the gateway UDP association with the exact `from.host`/`from.port`
identity; `PUBLIC_NODES=3` is a guest `new Hyperswarm()` with DEFAULT public bootstrap nodes
announcing a topic and flushing discovery (`PUBLIC_SWARM_FLUSH=OK`). `LIVE_PUBLIC_CONNECT=true`
and `LIVE_PUBLIC_RESPONSE=true` are judged gateway log events for public addresses;
`LIVE_STUN_REFLEXIVE_PUBLIC=true` is a public reflexive endpoint in `UdpOpened.reflexive`.
`LIVE_TOKEN_FREE=true` asserts no bearer token in any of the 175 gateway log events. The
pre-fix live run (`live-1.log`) had `LIVE_STUN_REFLEXIVE_PUBLIC=false` and everything else green.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 35 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: one bounded live-internet run; NO `connection` event or encrypted payload with a
third-party public/mainnet Hyperswarm peer was witnessed (only public DHT bootstrap, PING and
topic announce/flush), and no holepunching/NAT traversal, TURN allocation, ICE agent, blind relay,
IPv6 UDX stream, real-Chrome/`:5173`, CI run id or >=95 percent corpus gate. Public network
conditions are outside this repo's control; no throughput, availability or multi-run claim. W26
also fixes the named-STUN source check and names it as an offline regression; W11-W25 historical
ceilings survive verbatim.

## W27: live public-DHT rendezvous attempt, a real CI run, and held dimensions

The user's /gm task asked to "ensure end to end" and close the remaining W26 ceilings. A bounded
live rendezvous attempt ran a host-side native Hyperswarm peer with DEFAULT public bootstrap
announcing a fixed 32-byte topic, and a guest `new Hyperswarm()` with default public bootstrap
joining the same topic through a real gateway (public allow rule, no LAN-only bootstrap alias).
Verbatim `rendezvous-1.log`: `HOST_ANNOUNCED=true`, `GUEST REQUIRED=true`, `GUEST JOINED=true`,
`GUEST FLUSHED=true`, `GUEST GUEST_DONE=TIMEOUT`, `HOST_CONNECTION=false`, `HOST_DATA=`,
`PUBLIC_CONNECTS=16`, `PUBLIC_RESPONSES=77`, `TOKEN_FREE=true`. Both peers reached the public DHT
and guest discovery flushed, but NO `connection` event or encrypted payload was established. This
is a witnessed negative result, not a claim of a third-party mainnet peer connection.

A real CI run now exists: `.github/workflows/owc-uplink-gate.yml` runs dependency-free generated
protocol and witness-ledger checks (`scripts/check-ledger-shape.mjs`) on push to `main`. GitHub
Actions run `48223982876` completed `success` for `b3ad5c6937046349f7e6883584cfdb8814e16e4c`;
`gm.ci_status` reports `run_status: success`, `run_count: 1`, `job_counts.success: 1` and
`run_url https://github.com/dywongcloud/webcontainers/actions/runs/48223982876`. An earlier run
`48223881888` failed on shell quoting and was fixed by moving the check into a script file.
This is ONE bounded CI job, NOT the >=95 percent corpus gate.
A bounded real-Chrome/:5173 witness also ran: `gm.browser` on the headful CDP browser (`headless: false`) opened `http://127.0.0.1:5173/` from the Vite server started with `--force`, and `eval=document.title + "|" + document.readyState + "|" + document.querySelector("#root").children.length` answered `Vite + React + TS|complete|1`, with 46 network requests, 0 failed, three console events and no notification. That witnesses the served playground page and its rebuilt bundle load, NOT a browser-tab Hyperswarm connection.

Held with exact causes (unchanged from W25/W26, now with the live negative result): a third-party
public/mainnet peer connection (no stable NAT-mapped endpoint; one fresh gateway port per
destination association; `remoteAddress()` port-equality checks fail against the hub port;
holepunching needs low-TTL birthday sockets and a stable reflexive candidate), TURN
allocation/permission/channel frames, an ICE agent, holepunching/NAT traversal, blind
relay/relayThrough (`udx_napi_stream_relay_to` remains a bounded no-op), an IPv6 UDX stream or
Noise connection (dht-rpc peer encoding is IPv4-only), and the >=95 percent corpus gate (no
corpus exists; `docs/compatibility.md:28` names the finish line). Real-Chrome/`:5173` is reported
by its own bounded attempt below rather than inferred.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 35 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: one bounded live rendezvous attempt and one real CI run; NO public-mainnet peer
connection, NAT traversal, TURN/ICE, blind relay, IPv6 UDX stream or >=95 percent corpus gate.
Witnesses are single-run and host-network dependent; W11-W26 historical ceilings survive verbatim.

## W28: bounded relay wire, ICE checklist data, IPv6 UDX stream, and the remaining ceilings

The user's /gm task was to finish the W27 held items: a third-party public/mainnet peer
connection, holepunching/NAT traversal, TURN allocation/permission/channel, an ICE agent, blind
relay/relayThrough, an IPv6 UDX stream or Noise connection, and the >=95 percent corpus gate.
The read-only recursive swarm `wf_1f6bab42-beb` ran seven orient lanes, three design approaches,
three judges, three adversarial refuters and a completeness critic (17 agents). All three refuters
REFUTED the winning DESIGN_A, so the revision-level "finish all seven" claim is KILLED; the critic
ranked a bounded offline ordering of primitives as the narrowest honest increment and named the
frame-byte collision `0x41` (holepunch `UdpDataTtl` vs `RelayOpen`), resolved by moving `RelayOpen`
to `0x44`. Final panel `wf_016eeac5-4af` (three adversarial refuters -- wire, shim, ceilings -- and a judge)
returned 3/3 REFUTED and `survives=false`, so the revision-level "finish all seven" claim stays KILLED;
the narrowest publishable claim is the bounded offline primitives above. Its six must-fixes are closed on
this tree: the cumulative `GatewayClient` channel cap is now `MAX_RELAY_CHANNELS=64` with the gateway's
live-eviction/monotone-mint semantics documented (`client.ts:1063-1071`) and an 11-channel
`GatewayClient` churn witness; the ICE pair foundation is a
bounded FNV hash with a 32-char regression check and the gather/priority wording is scoped; the shipped
outbound SACK-only ACK bound now admits 32..50 pairs, witnessed below; `forwardRelay` advances `seq` with
`seqCompare` and closes on `TYPE_CLOSE`, matching the narrowed libudx parity comment; the shipping
placeholders and floors are filled; and the unwitnessed modalities are recorded as held ceilings below.

W28 ships those primitives. `udx_napi_stream_relay_to` now links two streams, rewrites ONLY the
native 20-byte header's destination id (bytes 4..7) and forwards the byte-identical datagram
through the destination stream's socket; self-relay and chains longer than blind-relay's
reciprocal pair are refused. A bounded TURN-like `owc-gw.v1` relay stream adds strict
`RelayOpen`/`RelayOpened`/`RelaySend`/`RelayFrom`/`RelayRefresh`/`RelayRefreshed` and
`UdpCandidate` codecs with a gateway-owned judged permission set, bounded lifetimes, an injectable
`now()`, and RFC 8445 §5.1.2.2 candidate/pair priorities as INFORMATIONAL data; no
client-installed permission, no token in URL/log, no new capability/endpoint/policy rule class.
An information-only ICE checklist module bounds candidate pairs at 64 without timers, sockets or
authority. An IPv6 UDX stream suite witnesses two guest shims exchanging native-format
DATA/ACK/SACK frames over an IPv6 hub. The stale `docs/compatibility.md` CI prose is scoped, and
the >=95 percent corpus criterion is quantified against the archived measurement.

Verbatim witness lines: `relay-witness2.log` 25/25 (`CHECK PASS forwarded datagram is
byte-identical except bytes 4..7`, `reciprocal pair forwards exactly one rewritten frame`);
`check-gateway-relay.mts` 59/59 (`OBSERVED relay events: {"relay-open":5,"relay-permission":20,
"relay-response":24,"relay-refresh":4}`, `OBSERVED candidate priorities:
[["host",2130706431],["relay",16777215]]`, `VERDICT RELAY_WITNESS_GREEN`, `GatewayClient channel churn: 9+ distinct gateway-minted channels do not fail the client -- n=11 channels=11 closes=0`);
`check-ipv6-udx.mts` 27/27 (`guest A write reaches guest B byte-exactly over IPv6`, `DATA seq
advances one per 1152-byte packet in both directions`, `an out-of-order gap elicits a real
SACK-only ACK`, `outbound SACK-only ACK carries >=32 pairs with data_offset 0 --
pairs=32 frames=1`); `check-uplink-ice.mts` 37/37 (`RFC 8445 5.1.2.2 worked priorities`, `checklist: 9x9 = 81 combinations truncate at the top 64`). Gate: floors 59/37/27, 38 suites.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-ipv6-udx exit=0 pass=27 (floor 27) fail=0 held=0
PASS check-gateway-relay exit=0 pass=59 (floor 59) fail=0 held=0
PASS check-uplink-ice exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 38 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: bounded offline primitives and informational ICE candidate gathering, NOT a
`connection` event or encrypted payload with a third-party public/mainnet peer, a full RFC 8445
ICE agent (no connectivity checks, nomination, consent freshness or trickle), an RFC 5766 TURN
server (no credentials/MESSAGE-INTEGRITY), holepunching/NAT traversal across a real NAT (P1
stable reflexive endpoint, P3 256 birthday sockets vs 16 associations, P4 interface events,
P5 low-TTL probes), a `relayThrough`/blind-relay end-to-end session (guest `relay.Client` still
needs the missing `dht.connect`), an IPv6 Noise/dht-rpc connection (dht-rpc peer encoding is
IPv4-only), or the >=95 percent corpus gate. The archived 349-package measurement is 91.1%
byte-identical (93.4% with the two softer families set aside); no corpus manifest, exercise
scripts or host/guest triples are checked in, so the finish line needs those artifacts and at
least 14 further byte-identical entries. Panel-scoped ceilings: the reciprocal relay pair's
no-loop property was witnessed against a raw no-op endpoint, not a live blind-relay session; the
IPv6 hub refuses IPv4-source sends, so IPv4-fallback delivery is unwitnessed; the 1152-byte bound
is IPv4-derived payload-only with no hub MTU budget; the over-bound fail-closed shapes used
`dataOffset=0`; the panel ran no new browser/CI relay witness, and the 9-channel churn witness used
a raw frame client for the cap-eviction path; the >8-channel `GatewayClient` churn
case is now witnessed with 11 distinct channels and zero closes. W11-W27 historical ceilings
survive verbatim.

## W29: fan-out audit fixes, tighter witnesses and the still-held work queue

The user's /gm task was to complete any remaining open things by fanning out gm subagents and fix
issues found along the way. `wf_e3466e83-b7c` ran eight orient dossiers, 24 three-lens adversarial
refuters and a completeness critic (33 agents, 680 tool uses, 0 errors). Its completeness verdict
was PARTIAL / FAIL-CLOSED: the critic's prompt was capped at 60000 characters, so it judged only
two of the eight dossiers; the shipped fixes below come from the individual dossiers and their
lens-by-lens confirmations, not from the critic's narrow `fixList`. A direct `gm.task_spawn` of
Claude agents failed with `Invalid API key · Fix external API key`; the workflow-subagent route was
the working retry after `gm.health`. The fan-out was READ-ONLY: all edits, checks and the publish
were made on the main thread.

Nine confirmed defects are closed on this tree. (1) `encodeRelayFrom`/`decodeRelayFrom` now refuse
an empty datagram, and `RelayStream.onDatagram` drops one before any permission or window charge;
the generated core protocol copy is current. (2) `ice.ts` delegates candidate priority to the
generated codec's RFC 8445 recomputation, so a fabricated priority cannot order the informational
checklist. (3) Closing the parent UDP association tears down its one child relay allocation with
CLOSE(Voluntary). (4) `sendPacket` no longer lets 32 disjoint SACK ranges stall outbound DATA:
data-carrying packets cap their piggybacked ranges at 31, while a pure SACK-only ACK keeps 50.
(5) Destroying a relaying stream emits no DESTROY and does not bump `seq`. (6) Closing a relay
destination closes its relaying streams locally, with exactly one destination DESTROY. (7) The
`CREDIT: client CREDIT is accepted` check is replaced by an awaited positive witness that a
subsequent RELAY_SEND is delivered. (8) `check-next-runtime.mts` (53 checks) is now a gate suite.
(9) The dependency-free CI ledger check now requires the W28 witness counts to equal the gate
floors and every ledger row to name an existing file; stale `docs/PENDING_VALIDATION.md:39` counts,
`docs/workflows.md` "below" pointers and two stale inbound-Upgrade citations were corrected.

Verbatim witness lines: `check-gateway-relay.mts` 62/62 (`CHECKS 62 / 62 passed`,
`VERDICT RELAY_WITNESS_GREEN`, `codec: RELAY_FROM refuses an empty datagram on both encode and
decode`, `RELAY_FROM: an empty inbound datagram grants no permission and consumes no window`,
`CREDIT: client CREDIT is applied and a subsequent RELAY_SEND is delivered`, `parent close: its
child allocation is torn down with CLOSE(Voluntary)`); `check-ipv6-udx.mts` 30/30
(`outbound SACK-only ACK carries >=32 pairs with data_offset 0 -- pairs=32 frames=1`,
`a DATA write during 40 disjoint gaps emits DATA with <=31 piggybacked SACK pairs -- data=1
sacks=31 received=1`, `destroying a relaying stream emits no DESTROY frame and closes locally`,
`closing a relay destination closes its relaying stream with no extra DESTROY`);
`check-uplink-ice.mts` 37/37 (`gather accepts only the codec-recomputed RFC 8445 priority`);
`check-next-runtime.mts` 53/53 (`ALL CHECKS PASSED`); `check-ledger-shape.mjs`
`ledger present; 299 rows exist; floors check-gateway-relay.mts=62,check-ipv6-udx.mts=30,check-uplink-ice.mts=37`.
Gate: 39 suites, floors 62/37/30/53.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-ipv6-udx exit=0 pass=30 (floor 30) fail=0 held=0
PASS check-gateway-relay exit=0 pass=62 (floor 62) fail=0 held=0
PASS check-uplink-ice exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-next-runtime exit=0 pass=53 (floor 53) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 39 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: these are offline regression fixes and a stronger gate, NOT a live third-party
mainnet peer connection, real NAT traversal, an RFC 5766 TURN server, a full ICE agent, a
blind-relay end-to-end session, an IPv6 Noise/dht-rpc connection or the >=95 percent corpus gate.
The `cpEncode` cycle guard stays HELD: host `serialization:'advanced'` preserves circular
references, so throwing a DataCloneError would break host parity; a real fix needs reference
identity on both encode and decode. The five `ccn-*`/`csig-*` PRD rows stay untouched and held on
external admin/wall-clock/owner-approval blockers. `owc-next-dev-build` stays open: its remaining
items are real-browser stock-config `next build` static generation, Fast Refresh `/_next/hmr`, the
dev `Date.now()` prerender error, the dev overlay font 403, the harness second-request
`socket hang up`, unhandledRejection ALS frame, `cpEncode` residuals and the engine-level ALS gap;
native Turbopack `createProject` is not implementable as a JS shim. The clone's `.gm` spool churn
and the open `owc-container-npm-fetch-flake` unknown are gm-daemon bookkeeping, not published
work; the primary ledger has zero open unknowns. W11-W28 historical ceilings survive verbatim.

## W30: frame-scoped advanced-IPC identity, and the AAA finish-line arithmetic

The /gm task was to keep going toward the AAA finish line with recursive gm agent swarms and fix
the remaining reachable items. `wf_1ecb7440-313` ran a recursive-style swarm (seven orient lanes,
three designs, three judges, three adversarial refuters and a completeness critic). Its orient
work included a host Node 24.15 differential: `serialization:'advanced'` PRESERVES cycles,
repeated object identity and an own enumerable `__proto__` key; a throwing `DataCloneError` cycle
guard would therefore break host parity. W29's held `cpEncode` cycle item is now closed with a
frame-scoped reference table, not a refusal.

`cpEncode`/`cpDecode` in `packages/core/src/process/executors/node/runtime/guest/modules/child.ts`
now share one identity table PER FRAME: the first occurrence of a plain object, array, Map or Set
is a `{$t:'#', id, v}` shell registered before its children are encoded, and every later
occurrence is the compact `{$t:'#', id}` back-reference. Decode registers the empty shell before
descending, so self-cycles, array/Map/Set cycles and repeated sibling identity resolve to the
same object. All plain-object writes use `Object.defineProperty`, so an own `__proto__` key is
kept as an own key with `Object.prototype` unchanged. Date, typed arrays, ArrayBuffer,
SharedArrayBuffer and MessagePort keep their existing tags and are NOT covered by the identity
claim. The deliberate top-level `toJSON()`-returning-undefined json-channel divergence is
unchanged. `src/generated/worker-code.ts` and `dist` were rebuilt in two steps from one
revision with `settleIO=1` before any JIT witness, per AGENTS.md's stale-bundle trap.

Verbatim witness lines: `check-child-ipc-advanced.mts` 10/10 (`CHECKS 10 / 10 passed`,
`VERDICT ADVANCED_IPC_PARITY_GREEN`, `guest advanced IPC agrees with the host baseline field for
field`); W33 supersedes the 10-check baseline with 15 host-vs-guest fields, whose FULL host and
guest strings are quoted verbatim in the W33 section below (the earlier 8-check host-string
fragment was truncating a longer report),
`guest cycle identity: self, array, Map and Set back-references resolve to the same objects`,
`guest own __proto__ key survives as an OWN key with the default prototype unchanged`, `guest cycle through an own $t key survives the tagged-object wrapper`,
`guest arrays keep own non-index keys, their shared/cyclic identity and an own __proto__`,
`json
channel still refuses a circular message synchronously`, `json channel still delivers an ordinary
Date/Uint8Array message`). A path-dependent generated-header issue found along the way is also
closed: `build-napi-guest.mjs` now labels external metafile inputs by their path under the last
`node_modules/` instead of a `..`-relative path, so `node scripts/build-napi-guest.mjs --check`
is current both in the implementation tree and through a symlink at a different path depth
(`deep_check=0`, no out-of-date lines); four regenerated headers changed, no bundle payload did.
Control on the UNFIXED published tree `c1e27ae` with the SAME advanced-IPC script:
`CHECKS 3 / 10 passed` and `CHECK FAIL guest advanced IPC returns a full report without aborting
the VM -- done=false result=null`; the temporary control copy was removed. Gate: 40 suites, new
floor 10.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-ipv6-udx exit=0 pass=30 (floor 30) fail=0 held=0
PASS check-gateway-relay exit=0 pass=62 (floor 62) fail=0 held=0
PASS check-uplink-ice exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-next-runtime exit=0 pass=53 (floor 53) fail=0 held=0
PASS check-child-ipc-advanced exit=0 pass=10 (floor 10) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 40 suites, 0 failed, 0 held
all uplink checks ran and passed
```

A precise-arithmetic correction found by the panel's ceilings lens: `docs/compatibility.md`
previously said setting aside BOTH the eight root-path-only and seven TypeError-wording-only
families gives 326 of 349 (93.4%); 326 = 318 + 8. It now names 326 or 325 for EITHER family and
333 (95.4%) for both, with the archive's explicit non-identical classification intact. Historical
W11-W30 ceiling prose in this file is unchanged.

A final 3-refuter panel `wf_ca927219-fa2` over the clean published clone returned 1/3 REFUTED
(parity lens) and `survives=true` with one bounded must-fix: `Array.prototype.map` dropped an
array's own enumerable non-index keys, which host Node 24.15 advanced serialization preserves.
The `{$t:'A', v, x}` array shape now carries encoded indices plus encoded extra own keys, decoded
into the SAME pre-registered shell; the tenth shipped check witnesses `shared=true root=true
self=true proto=true default=true marker=9`. The design swarm's must-fixes (identity-keyed `Map`,
shell-first registration, a shape-aware in-place fill, the `$t`-owning cycle case and a concrete
floor) are also closed by the 9th and 10th checks and the `9/9` then `10/10` witnesses; a
`3 / 10` control on `c1e27ae` still aborts the VM.

Claim ceilings: frame-scoped identity for plain objects, arrays, Map and Set within ONE IPC frame,
witnessed Node-hosted JIT against host Node 24.15; NOT full structured-clone parity (Date, views,
ArrayBuffer, SharedArrayBuffer, MessagePort identity, symbol keys, getters, proxies and custom
prototypes are unwitnessed), NOT a real-Chrome/:5173 witness of the rebuilt bundle, and NOT a
green >=95 percent corpus gate. The corpus finish line needs 332 of 349 byte-identical entries
(95.129%); the archived 318 gives 91.1%, so 14 of the 31 non-identical entries must become
genuinely identical at a fixed 349 denominator. No checked-in corpus manifest, per-entry
exercise scripts or host/guest triples exist, and none were reconstructed from prose; changing
the denominator would be a metric change, not a pass. W28's seven ceilings, `owc-next-dev-build`'s
browser-only residuals, the five external `ccn-*`/`csig-*` PRD rows and native Turbopack
`createProject` remain HELD with their W29 causes. W11-W29 historical ceilings survive verbatim.

## W33: three parallel recursive swarms, and three snappy-experience fixes

The /gm task was to keep chipping away toward the AAA finish line with parallel recursive gm
agent swarms and a high-speed, clean, crisp, snappy end-to-end experience. Three recursive
workflows ran concurrently: `wf_e41824dd-1cb` (snappy experience: five orient lanes, three
designs, three refuters, critic), `wf_e96b6f5a-da1` (AAA finish line: corpus gate, Next
residuals, W28-W32 ceilings, external rows, hygiene) and `wf_d08ce229-e12` (zero-residue
correctness: five orient lanes, fifteen three-lens refuters, critic). All lanes were READ-ONLY;
implementation ran in a separate clean clone so no lane read a half-edited tree.

The snappy swarm's top design died under 3/3 REFUTED votes (`survives=false`); its completeness
critic re-ranked the surviving items. Three bounded, load-independent increments shipped:
(1) `samePorts` returns the PREVIOUS array by identity when the 1 Hz `listActiveServers` poll
answers the same ports, so React's Object.is bailout removes the once-a-second render churn;
(2) `editorDiff` treats only `undefined` as Monaco's no-change case, so clearing an editor to
the empty string is savable (`if (!value)` used to drop it); (3) the strict-mode scan check in
`check-next-runtime.mts` no longer asserts a load-sensitive `scanMs < 250`, but a one-pass
source-structure assertion plus 4000- and 8000-mark answers. Ten pure-helper cases were added to
`apps/playground/scripts/check-persist.mts`, whose floor is now 57 PASS lines; `check-types`
is clean. The snappy panel also found that `handleSave` did not await the async container write;
`commitSave` applies saved state only after a settled write, witnessed by two rejection cases.

Verbatim witness lines: `check-persist.mts` 57/57 (`60 identical active-server polls cause no
state update`, `one changed port is exactly one new state value`, `clearing all editor content is
savable`, `undefined is no editor change`, `a rejected write keeps the dirty state and reports the failure`,
`all checks passed`); `check-next-runtime.mts` 53/53
(`strict scan: 4000 and 8000 /***/ marks are answered in one linear pass -- loops=1
chars=1011 bigger=56097`, `ALL CHECKS PASSED`); `check-child-ipc-advanced.mts` 10/10 on the
unchanged runtime (`VERDICT ADVANCED_IPC_PARITY_GREEN`). Gate: 40 suites, advanced-IPC floor 16, next-runtime floor 53 unchanged.

The correctness swarm's top finding (3/3 lenses, 3 votes) was silent advanced-IPC data
corruption in the W30/W31 codec: a forward `#` back-reference failed open to `undefined` when a
definition appeared later in decode than its first reference; a decimal-looking own array key
that is NOT a V8 array index (`4294967296`) was dropped; Invalid Date came back as the epoch
(JSON.stringify(NaN) is null); sparse holes came back as nulls; and `-0` became `+0`. All five
are fixed: `cpDecode` pre-registers every `#` shell in one bounded pre-walk and fails closed on
an unknown id; array extras skip only canonical indices below `length`; `A` shapes carry an
explicit `h` hole marker and restore sparse length; Date timestamps are strings; `-0` is tagged
like NaN. `scripts/check-ledger-shape.mjs` now structurally parses all 35 SUITES entries
(including multi-line ones and both `OWC_LIVE` branches) and requires the current floor to be
annotated: `35 declared floors match ledger counts (0 rows unannotated)`.

Verbatim 16-check lines (exact log text, one host and one guest blob): `CHECKS 16 / 16 passed`,
`VERDICT ADVANCED_IPC_PARITY_GREEN`,
`guest advanced IPC agrees with the host baseline field for field -- host={"keys":"name,shared1,shared2,arr,map,set,self,tagged,arrExtras,forward,bigKey,sparse,invalidDate,negZero,trap,collision,__proto__","same":true,"arrCycle":true,"arrBack":true,"mapCycle":true,"setCycle":true,"setBack":true,"shared":true,"hasProto":true,"protoIsDefault":true,"protoMarker":7,"taggedCycle":true,"taggedKey":"#","taggedKeys":"$t,tag,self","taggedDefault":true,"arrExtraShared":true,"arrExtraRoot":true,"arrExtraSelf":true,"arrExtraProto":true,"arrExtraDefault":true,"arrExtraMarker":9,"forwardSame":true,"forwardZ":1,"bigKey":"KEEP","bigKeyKeys":"0,4294967296","sparseHole":true,"sparseLength":3,"sparseOne":7,"invalidDate":true,"negZero":true,"collisionIsArray":true,"collisionKeys":"0,1","collisionLen":2,"trapKeys":"0,$t,id,v","trapT":"#","trapId":14,"trapV":0} guest={"keys":"name,shared1,shared2,arr,map,set,self,tagged,arrExtras,forward,bigKey,sparse,invalidDate,negZero,trap,collision,__proto__","same":true,"arrCycle":true,"arrBack":true,"mapCycle":true,"setCycle":true,"setBack":true,"shared":true,"hasProto":true,"protoIsDefault":true,"protoMarker":7,"taggedCycle":true,"taggedKey":"#","taggedKeys":"$t,tag,self","taggedDefault":true,"arrExtraShared":true,"arrExtraRoot":true,"arrExtraSelf":true,"arrExtraProto":true,"arrExtraDefault":true,"arrExtraMarker":9,"forwardSame":true,"forwardZ":1,"bigKey":"KEEP","bigKeyKeys":"0,4294967296","sparseHole":true,"sparseLength":3,"sparseOne":7,"invalidDate":true,"negZero":true,"collisionIsArray":true,"collisionKeys":"0,1","collisionLen":2,"trapKeys":"0,$t,id,v","trapT":"#","trapId":14,"trapV":0}`
`guest forward # reference resolves to the object defined later in the frame -- same=true z=1`,
`guest oversized numeric own array key survives the canonical-index bound -- key=KEEP keys=0,4294967296`,
`guest sparse array keeps its holes, length and present index -- hole=true length=3 one=7`,
`guest Invalid Date is not resurrected as the epoch -- invalidDate=true`,
`guest -0 is preserved through the JSON capability frame -- negZero=true`,
`guest # tag collision in an extras key map cannot forge a definition -- isArray=true keys=0,1
len=2 trap=0,$t,id,v`.
The final 3-refuter panel `wf_c0df96ef-e49` returned 2/3 REFUTED (`survives=false`) and found
a sixth codec defect inside the W33 claim scope: an array's encoded extras key map (or a tagged
object's inner key map) with user keys `$t:'#'`, `id:<a later container id>` and `v:<any>` could
forge a `#` reference-table definition during preregistration, silently turning a later array
into a plain object. `cpDecodePreregister` is now shape-aware: key maps are walked by VALUE and
only genuine definition positions register shells. The 16th differential check sends exactly that
message with an aligned id (`trap.id=14`) against the real host advanced-IPC baseline.

Control on the UNFIXED `2f251a4` with the 15-check script: `CHECKS 9 / 15 passed`, the six
failing checks being exactly the host-parity agreement and the five new codec cases; the
temporary control copy was removed and the control clone's source tree restored to zero dirty
files. The 16-check script run against the pre-panel `cc8f261` (which has the first five codec
fixes but not the shape-aware preregister) gives `CHECKS 14 / 16 passed`, with exactly the
host-parity agreement and the `#` tag-collision check failing (`collisionIsArray=false`); the
same script on the fixed tree gives `16 / 16`, so the sixth check is non-vacuous. Two-step `BUILD_TARGET=worker tsup` then `tsup` from one revision gave `settleIO=1` before
any JIT witness, per the stale-bundle trap.

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-ipv6-udx exit=0 pass=30 (floor 30) fail=0 held=0
PASS check-gateway-relay exit=0 pass=62 (floor 62) fail=0 held=0
PASS check-uplink-ice exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-next-runtime exit=0 pass=53 (floor 53) fail=0 held=0
PASS check-child-ipc-advanced exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 40 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: identity-preserving state updates, a correct empty-editor diff, a load-independent
CHECK and six witnessed advanced-IPC codec parity fixes, NOT a measured latency/p99/INP improvement, a real-Chrome render-churn
or first-input witness, a rebuild of the gitignored `dist` for :5173, or any AAA finish-line
claim. The >=95 percent corpus gate still needs 332 of 349 byte-identical entries (318 archived)
with no checked-in corpus artifacts; W28's seven ceilings, `owc-next-dev-build`'s browser-only
residuals and the five external `ccn-*`/`csig-*` PRD rows remain HELD with their W30-W32 causes.
W11-W30 historical ceilings survive verbatim; W31/W32 are prose continuations of the W30
section, not separate ceiling sections. `tsc -b --noEmit` on the W33 playground tree exited 0
(the check-types witness for the pure-helper claims).

## W34: two recursive swarms, three correctness fixes and three corpus-shape witnesses

The /gm task was to get across the AAA finish line with parallel workflows of recursive gm
sub-agent swarms and fix any issues found. `wf_4e895653-7f5` (corpus construction, 12 agents)
and `wf_d3502069-eae` (remaining reachable work, 17 agents) ran concurrently; both killed their
top designs (2 REFUTED votes each) and their critics ranked bounded offline increments. The
corpus swarm established a hard negative: 39/349 package names, 4/349 version pins, 0/7 chunk
memberships, 0 per-entry exercise scripts and 0 host/guest triples are recoverable from the
archive or /tmp, so a reproducible 332/349 measurement cannot be constructed by a bounded pass;
`PASS on >=95% of entries that are not native-dependent` has no checked-in exclusion list.

Three correctness fixes from the remaining-work swarm's fixList shipped. (1) `decodeCredit` is
now strict on both isomorphic protocol copies (exactly 4 bytes, `null` otherwise); all
nine production CREDIT handlers turn `null` into a protocol violation, and the two test
accumulators (`check-wire.mts`, `check-gateway-fetch-stream.mts`) assert non-null; previously a short or trailing-garbage
frame was a silent zero grant and made the above-window guard vacuous. (2) `RelayStream.onDatagram`
returns `false` on every DROP path, so `UdpStream` applies its own judged-destination /
approved-source filter instead of losing the parent datagram for the child's lifetime.
(3) `commitSave` gained a `stillCurrent` token and `onStale` callback: an edit made during the
in-flight async container write is no longer marked saved. `check-ledger-shape.mjs` now requires
the CURRENT (largest annotated) floor, checks every real `OWC_LIVE` branch and pins the
current-wave 41-suite gate witness; two negative tests (62→61 and 24→18) fail as required.

Two source-local enumerable-export divergences named in
`docs/reference/compatibility-notes.md:1993-1995` were also fixed: the guest's
`Error.captureStackTrace` shim and `util.inherits`' `super_` are now NON-enumerable own
properties, matching host Node 24.15 (the es-errors and winston-transport export-surface shapes).
A new bounded OFFLINE host-vs-guest differential, `check-corpus-shapes.mts`, witnesses those two
descriptors plus the braced `case <expr>:` ESM label shape with real stdout/stderr/exit triples
on both sides. It is a SHAPE witness, NOT a 349-entry re-measurement, and does NOT move the
318/349 numerator.

Verbatim witness lines: `check-gateway-relay.mts` 65/65 (`CHECKS 65 / 65 passed`,
`VERDICT RELAY_WITNESS_GREEN`, `codec: CREDIT is exactly 4 bytes on both protocol copies`,
`relay drop path does not consume the parent datagram -- frames=1`, `wire: a 3-byte CREDIT frame
is CLOSE(Protocol) -- close=1`); the SAME suite on unfixed `2d059de` gives
`CHECKS 62 / 65 passed` with exactly those three checks failing. `check-corpus-shapes.mts` 4/4
(`CHECKS 4 / 4 passed`, `VERDICT CORPUS_SHAPE_PARITY_GREEN`, `guest Error.captureStackTrace
key list and descriptor flags match host (es-errors shape)`, `guest util.inherits super_ key list
and descriptor flags match host (winston-transport shape)`, `guest braced case-expression ESM label shape matches host stdout/exit
-- host=8 100 guest=8 100 exit=0`); the SAME suite on unfixed `2d059de` gives `2 / 4` with the
two descriptor checks failing. `check-persist.mts` 59/59 incl.
`an edit during the write keeps the dirty state and reports a stale save`;
`check-child-ipc-advanced.mts` 16/16 and `check-next-runtime.mts` 53/53 unchanged. Two-step
`BUILD_TARGET=worker tsup` then `tsup` from one revision gave `settleIO=1` before any JIT witness.
A final 3-refuter panel `wf_14a33b19-b1b` returned 1/3 REFUTED and `survives=true` with four
bounded precision fixes, all shipped: the two test accumulators now reject `null`, the 3-byte
CREDIT check no longer carries a vacuous `capPeers[5].received.length === 0` conjunct, the relay
checks the frame/window bound BEFORE granting or evicting a permission, and the two shape checks
compare `writable`/`configurable` as well as key lists, `enumerable` and `typeof value`. The panel
also bounded the drop-path semantics: a `false` result lets the parent emit a zero-byte UDP_FROM
at zero credit charge, bounded by the parent queue and `session.congested()` (`udp.ts`
`flushQueue`); no unbounded-queue or side-effect-free claim is made. Value IDENTITY of the
host's and guest's functions is not compared (different realms), so this is key-list and
descriptor-flag parity, not full descriptor identity.

Gate: 41 suites, floors 65 (relay) and 4 (corpus shapes).

Complete stdout of `node scripts/check-uplink-gate.mjs` on the implementation tree:

```
PASS uplink-protocol exit=0
PASS ca-roots exit=0
PASS aead-wasm exit=0
PASS quic-guest exit=0
PASS napi-guest exit=0
PASS check-gateway exit=0 pass=202 (floor 202) fail=0 held=0
PASS check-wire exit=0 pass=60 (floor 60) fail=0 held=0
PASS check-inbound exit=0 pass=32 (floor 32) fail=0 held=0
PASS check-gateway-fetch exit=0 pass=28 (floor 28) fail=0 held=0
PASS check-gateway-fixes exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-gateway-lookup-disjoint exit=0 pass=8 (floor 8) fail=0 held=0
PASS check-web3 exit=0 pass=33 (floor 33) fail=0 held=0
PASS check-hyperswarm exit=0 pass=26 (floor 26) fail=0 held=0
PASS check-udx-shim exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-remote-hyperswarm exit=0 pass=31 (floor 31) fail=0 held=0
PASS check-remote-peer exit=0 pass=23 (floor 23) fail=0 held=0
PASS check-public-hyperswarm exit=0 pass=34 (floor 34) fail=0 held=0
PASS check-ipv6-udx exit=0 pass=30 (floor 30) fail=0 held=0
PASS check-gateway-relay exit=0 pass=65 (floor 65) fail=0 held=0
PASS check-uplink-ice exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-next-runtime exit=0 pass=53 (floor 53) fail=0 held=0
PASS check-child-ipc-advanced exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-corpus-shapes exit=0 pass=4 (floor 4) fail=0 held=0
PASS check-quic-present exit=0 pass=12 (floor 12) fail=0 held=0
PASS check-tls12-handshake exit=0 pass=20 (floor 20) fail=0 held=0
PASS check-gateway-fetch-stream exit=0 pass=37 (floor 37) fail=0 held=0
PASS check-uplink-fetch exit=0 pass=21 (floor 21) fail=0 held=0
PASS check-http-wire-route exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-uplink exit=0 pass=16 (floor 16) fail=0 held=0
PASS check-uplink-guest exit=0 pass=18 (floor 18) fail=0 held=0
PASS check-uplink-inbound exit=0 pass=49 (floor 49) fail=0 held=0
PASS check-uplink-fixes exit=0 pass=17 (floor 17) fail=0 held=0
PASS check-virtual-nic exit=0 pass=29 (floor 29) fail=0 held=0
PASS check-cluster-namespace exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-aead-wasm exit=0 pass=24 (floor 24) fail=0 held=0
PASS check-container-bridge exit=0 pass=7 (floor 7) fail=0 held=0
PASS check-gateway-fetch-bounds exit=0 pass=6 (floor 6) fail=0 held=0
PASS check-uplink-tls exit=0 pass=9 (floor 9) fail=0 held=0
PASS check-tls-throughput exit=0 pass=15 (floor 15) fail=0 held=0
PASS check-tls-bridge-bound exit=0 pass=2 (floor 2) fail=0 held=0
PASS check-tls-fallback exit=0 pass=3 (floor 3) fail=0 held=0
uplink gate: 41 suites, 0 failed, 0 held
all uplink checks ran and passed
```

Claim ceilings: bounded offline shape witnesses and three protocol/state correctness fixes, NOT a
332/349 corpus pass, 14 genuine byte-identical conversions, a pinned 349-entry manifest or
per-entry triples, a full CI invocation of the 41-suite gate, or any real-Chrome/latency claim.
The >=95 percent corpus gate stays HELD: 332/349 = 95.129% needed, 318/349 = 91.1% archived at
f4c59de, no corpus artifacts, no denominator change. W28's seven ceilings,
`owc-next-dev-build`'s browser-only residuals and the five external `ccn-*`/`csig-*` PRD rows
remain HELD with their W30-W33 causes. W11-W30 historical ceilings survive verbatim.

## Not witnessed here

A 4 MiB TLS round trip in real Chrome (fails on both trees, W12), a hidden or throttled browser tab, two concurrent browser tabs sharing one gateway, a
production `vite build`, a browser-driven WebSocket `101` upgrade, a raw-TCP bridge port in a
browser, a real-Chrome guest `http.fetch` streaming round trip (W16 is a page-realm WebSocket witness), a restart of the published Vite-plugin
gateway that keeps the same page (Vite's dev client reloads it; only the standalone CLI route in
W10 kept a page), a browser page with no token anywhere in runtime memory, a complete TLS 1.2 stack and public TLS 1.2-only hosts, UDP, a driver
other than `pg`/`ioredis`, the QuickJS ALS invariant (Next 16 dev/prerender), Fast Refresh
`/_next/hmr`, the dev `Date.now()` prerender error, `next build` with Tailwind pieces, and the
>=95% corpus gate. See
[known-limitations.md](known-limitations.md).
