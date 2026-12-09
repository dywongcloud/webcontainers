/* Dependency-free CI check: the witness ledger must name its witnesses and the current gate. */
import { readFileSync } from 'node:fs';
const text = readFileSync('docs/PENDING_VALIDATION.md', 'utf8');
if (!text.includes('Witnesses:') || !text.includes('check-uplink-gate.mjs')) {
  console.error('witness ledger is missing its witnesses line');
  process.exit(1);
}
console.log('ledger present');
