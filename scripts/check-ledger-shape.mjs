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
/* Every ledger row that names a CHECK count must equal that suite's CURRENT gate floor.
   Historical rows without a count are reported, not guessed at. */
const ledgerCounts = new Map();
for (const line of text.split('\n')) {
  const row = /^- `([^`]+\.mts)` \|[^|]*\| .*\((\d+) checks/.exec(line);
  if (row !== null) ledgerCounts.set(row[1], Number(row[2]));
}
let annotated = 0;
let unannotated = 0;
for (const [, script, floor] of gate.matchAll(/script: 'scripts\/([^']+\.mts)', floor: (\d+)/g)) {
  const key = 'packages/core/scripts/' + script;
  const gatewayKey = 'packages/gateway/scripts/' + script;
  const named = ledgerCounts.get(key) ?? ledgerCounts.get(gatewayKey);
  if (named === undefined) { unannotated++; continue; }
  if (named !== Number(floor)) fail('gate floor drift: ' + script + ' ledger ' + named + ', gate ' + floor);
  annotated++;
}
console.log('ledger present; ' + rows.length + ' rows exist; floors ' + floors.join(',')
  + '; ' + annotated + ' declared floors match ledger counts (' + unannotated + ' rows unannotated)');
