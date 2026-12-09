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
console.log('ledger present; ' + rows.length + ' rows exist; floors ' + floors.join(','));
