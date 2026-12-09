# Compatibility

## npm global installs

Global `npm install -g` (and `--location=global`) installs into the VFS prefix `<PREFIX>/lib/node_modules` and links bins into `<PREFIX>/bin`, which is on `PATH`; nothing is written into the cwd. `npm ls -g` roots at `<PREFIX>/lib`, and `npm uninstall -g`, `npm root -g`, `npm prefix -g` and `npm config get globalconfig` are implemented. Global modules are **NOT** on `require()` resolution from an unrelated cwd. See [npm global installs](reference/npm-global.md) for every measured case. The archived compatibility-notes.md line 118 saying "Global installs are refused" is **SUPERSEDED**; that archive is verbatim and intentionally unedited.


Compatibility in this project is a **measurement**, not a claim of identity with Node.

## The target

- **Host Node v24.15.0.** `NODE_VERSION` in `packages/core/src/process/executors/node/runtime/guest/globals.ts` is `v24.15.0`; the differential batteries in the [compatibility notes archive](reference/compatibility-notes.md) were run against host Node 24.15 on the same machine.
- **Differential stdout / stderr / exit code.** Each case runs the same script on the host and in one fresh container process, at two memory points, and compares the three outputs. A case counts as agreeing when all three match. Many rows also record witness counts such as "14 of 14 labels agree with host node v24.15.0 at two memory points".
- **Engine baseline.** The guest engine is QuickJS via `quickjs-emscripten` `^0.32.0`, which implements the ECMAScript language specification (ECMA-262). The **Minimum Common Web API** is **ECMA-429, 1st edition, December 2025** (Ecma International), which defines the shared web-API surface expected of ECMAScript runtimes beyond the browser. Some residuals are the pinned engine's own behaviour: chained `Iterator.prototype` helpers throw in bare QuickJS 0.32, and the `Intl` shim exposes eight names where host Node 24.15 has twelve (`Intl.Locale`, `DisplayNames`, `Segmenter` and `DurationFormat` are absent).
- **URL baseline.** WPT `url/resources/urltestdata.json` — 1011 fixture entries, **896 cases, 879 run**. The WPT URL work is recorded on `origin/main` in ten `closes/wpt-url-*.txt` records and in the project's PRD ledger; the ledger's WPT rows report 97 residual divergences falling to **26 after the URL fixes: 6 host-wrong and 20 documented IDNA cases**.

## Measured conformance from the compatibility swarm

These are the compatibility swarm's measured case counts, supplied with the documentation brief. They are reported measurements, not figures derivable from a checked-in CI suite or from a file on `origin/main`:

| Surface | Cases measured |
| --- | --- |
| npm packages | 31 |
| Toolchains | 24 |
| Web globals | 47 |
| Module-resolution cases | 35 |

An additional arbitrary-package corpus of **349 real npm packages** was measured against host Node 24.15 on the same scripts with stdout, stderr and exit code captured on both sides: **318 of 349 entries (91.1%)** were byte-identical, eight more failed identically on both sides with only the printed root differing, and seven more differed only in the wording QuickJS and V8 use for one `TypeError`. Sixteen entries really diverged (the `parse5` ESM path, `events.addAbortListener`, `graceful-fs` re-exports, `jsonpath`, `string-width`/`wrap-ansi` interop, and a handful of differing export surfaces). See the corpus section of the [archive](reference/compatibility-notes.md) for the full breakdown.

The >=95 percent finish line is **not met**: `docs/reference/compatibility-notes.md:2039-2043`
derives it as PASS on at least 95% of entries that are not native-dependent, against the archived
349-entry measurement. 318 of 349 were byte-identical (91.1%); counting either the eight
root-path-only OR the seven TypeError-wording-only families as identical gives 326 or 325 of 349
(93.4% or 93.1%). Counting BOTH would give 333 of 349 (95.4%), but the archive marks all fifteen
explicitly non-identical, so neither family is a pass. No checked-in
corpus manifest, per-entry exercise scripts or host/guest triples exist in this tree, so the
number is a historical measurement, not a reproducible CI gate. The threshold is ceil(0.95 * 349) = 332 entries (95.129%), so building that gate requires the
corpus artifacts and at least 14 of the 31 non-identical entries becoming byte-identical at that
fixed denominator; changing the denominator is a metric change, not a pass.

Known softer edges are recorded rather than hidden: `node:util` exposes 22 of the host's 35 names in that measurement, `fs.glob`/`globSync` are absent, and the `vm` `timeout` is enforced for JavaScript loops but not for time inside a native built-in. The `owc-published-tree-typescript-errors` row in the project's PRD ledger records six `tsc --noEmit` errors on a fresh export of `packages/core` (TypeScript 5.6.3); that row is closed with the fix published on `origin/main`, so a fresh export typechecks with exit 0.

## CI is bounded, not a corpus re-measurement

W27 added `.github/workflows/owc-uplink-gate.yml`, whose one job runs dependency-free generated-protocol and witness-ledger checks on pushes to `main`; green Actions runs are recorded in `docs/VALIDATION_WITNESSES.md` W27. That job does NOT build or re-measure the differential corpus below. Every number on this page comes from live differential measurements recorded by the compatibility swarm and in the archived notes, not from a corpus CI badge. Treat them as a snapshot of the tree they were measured on. The repository root's `test` script is `"echo \"Error: no test specified\" && exit 1"`.

## Reading the numbers

- A "host-identical" result means stdout, stderr and exit code agreed for that case on that tree. It is not a guarantee for other cases or a later commit.
- "Fixed at HEAD" in the archive means the fix was measured at the commit named there.
- Six host-Node deviations from WPT and 20 documented IDNA cases remain open; see [Known limitations](known-limitations.md).
- Reported swarm measurements follow the convention stated at `docs/compatibility.md:19`: they are supplied with the documentation brief as reported measurements, not figures derivable from a checked-in CI suite or from a file on `origin/main`; a measured result that was never published is therefore not a broken documentation promise.

## Next

- [Known limitations](known-limitations.md) for what this means for applications.
- [Architecture](architecture.md) for why the boundaries exist.
- [Architecture diagrams](architecture.md#diagrams) and [State machines](reference/state-machines.md) for the maintained system visualizations and lifecycle machines.
- [Development](development.md) for the scripts available locally.
