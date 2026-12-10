/* Dependency-free CI check: the witness ledger must name its witnesses, its gate,
   the CURRENT floors of the W28 witness suites and only files that exist on this tree. */
import { readFileSync, existsSync } from 'node:fs';
const text = readFileSync('docs/PENDING_VALIDATION.md', 'utf8');
const gate = readFileSync('packages/core/scripts/check-uplink-gate.mjs', 'utf8');
function fail(message) {
  console.error(message);
  process.exit(1);
}
if (!text.includes('Witnesses:') || !text.includes('check-uplink-gate.mjs')) {
  fail('witness ledger is missing its witnesses line');
}
const escape = (name) => name.replace(/\./g, '\\.');
const witnessLine = text.split('\n').find((line) => line.startsWith('W28 primitives:')) ?? '';
const floors = [];
/* The W28 witness line is load-bearing: the CI job must catch its own count drift. */
for (const script of ['check-gateway-relay.mts', 'check-ipv6-udx.mts', 'check-uplink-ice.mts']) {
  const floor = gate.match(new RegExp("script: 'scripts/" + escape(script) + "', floor: (\\d+)"));
  const count = witnessLine.match(new RegExp('`' + escape(script) + '` \\((\\d+) checks\\)'));
  if (floor === null || count === null || Number(count[1]) !== Number(floor[1])) {
    fail('witness/gate floor drift for ' + script + ': ledger ' + (count?.[1] ?? 'missing')
      + ', gate ' + (floor?.[1] ?? 'missing'));
  }
  floors.push(script + '=' + floor[1]);
}
const rows = [...text.matchAll(/^- `([^`]+)` \| /gm)].map((m) => m[1]);
const missing = rows.filter((path) => !existsSync(path));
if (missing.length > 0) fail('ledger rows name files absent from this tree: ' + missing.join(', '));
/* Structural parse of EVERY SUITES entry (single-line and multi-line), so a floor cannot drift
   silently just because its entry wraps onto a second line. OWC_LIVE has two pinned branches.
   Historical rows may name an OLDER first-green count; the CURRENT floor must be among them. */
const ledgerCounts = new Map();
for (const line of text.split('\n')) {
  const row = /^- `([^`]+\.mts)` \|[^|]*\| .*\((\d+) checks/.exec(line);
  if (row !== null) {
    const base = row[1].split('/').pop();
    const counts = ledgerCounts.get(base) ?? [];
    counts.push(Number(row[2]));
    ledgerCounts.set(base, counts);
  }
}
const suites = [...gate.matchAll(/\{ name: '[^']+', cwd: [^,]+, script: 'scripts\/([^']+\.mts)',\s*floor: ([^,]+),/g)];
if (suites.length !== 35) fail('expected 35 gate SUITES entries, found ' + suites.length);
let annotated = 0;
for (const [, script, expression] of suites) {
  const counts = ledgerCounts.get(script) ?? [];
  const branches = expression.trim().startsWith('process.env.OWC_LIVE')
    ? [...expression.matchAll(/\b(\d+)\b/g)].map((m) => Number(m[1]))
    : [Number(expression.trim())];
  if (branches.length === 0 || branches.some((n) => !Number.isInteger(n))
      || !counts.includes(branches[branches.length - 1])) {
    fail('gate floor drift: ' + script + ' ledger ' + counts.join('/') + ', gate ' + expression.trim());
  }
  annotated++;
}
if (!/OWC_LIVE === '1' \? 10 : 9/.test(gate)) fail('OWC_LIVE floor branches are not pinned');
console.log('ledger present; ' + rows.length + ' rows exist; floors ' + floors.join(',')
  + '; ' + annotated + ' declared floors match ledger counts (0 rows unannotated)');
