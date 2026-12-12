/*
 * Bounded OFFLINE host-vs-guest differential on three archived-corpus divergence SHAPES.
 *
 * These are SHAPES of entries named in docs/reference/compatibility-notes.md:1968-1995, not a
 * re-measurement of the 349-entry corpus: no registry install, no manifest, no 349 triples and
 * no claim that the 318/349 numerator moved. Each case boots one fresh Node-hosted container
 * (src/index -> src/generated/worker-code.ts), so the two-step worker rebuild must come first.
 *
 *  1. es-errors shape: Error.captureStackTrace is a NON-enumerable own property on host V8.
 *  2. winston-transport shape: util.inherits' super_ is NON-enumerable on host Node 24.15.
 *  3. parse5/js-yaml ESM shape: braced `case <expr>:` label walk with duplicate declarations.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { OpenWebContainer } from '../src/index';

const failures: string[] = [];
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (ok) passed++; else failures.push(name);
}

const SHAPES = `const util = require('util');
function C() {} function D() {}
util.inherits(D, C);
const ct = Object.getOwnPropertyDescriptor(Error, 'captureStackTrace');
const sp = Object.getOwnPropertyDescriptor(D, 'super_');
const report = {
  errorKeys: Object.keys(Error).join(','),
  captureEnumerable: ct === undefined ? 'absent' : String(ct.enumerable),
  captureWritable: ct === undefined ? 'absent' : String(ct.writable),
  captureConfigurable: ct === undefined ? 'absent' : String(ct.configurable),
  ctorKeys: Object.keys(D).join(','),
  superEnumerable: sp === undefined ? 'absent' : String(sp.enumerable),
  superWritable: sp === undefined ? 'absent' : String(sp.writable),
  superConfigurable: sp === undefined ? 'absent' : String(sp.configurable),
  superValue: typeof (sp && sp.value)
};
console.log('SHAPE_RESULT ' + JSON.stringify(report));
console.log('GUEST_DONE');
`;

const cases: string[] = [];
for (let i = 0; i < 29; i++) cases.push('  case ' + i + ': { const token = ' + i + '; out += token + 1; break; }');
const BRACED_SOURCE = 'export function run(v) { let out = 0; switch (v) {\n' + cases.join('\n') + '\n  default: out = 100; } return out; }\n';
const BRACED_RUN = `import { run } from './braced.mjs';
console.log('BRACED_RESULT ' + String(run(7)) + ' ' + String(run(99)));
console.log('GUEST_DONE');
`;

async function guest(files: Record<string, string>, entry: string, scriptName: string, bound = 90000): Promise<string> {
    const out: string[] = [];
    const container = new OpenWebContainer({ guestBudgetMs: bound + 60000 });
    container.onOutput((chunk: string) => { out.push(chunk); });
    for (const [path, content] of Object.entries(files)) {
        const parts = path.split('/').slice(1, -1);
        let dir = '';
        for (const part of parts) { dir += '/' + part; try { container.createDirectory(dir); } catch { /* exists */ } }
        container.writeFile(path, content);
    }
    await container.spawn('node', [entry, scriptName].filter(Boolean));
    const end = Date.now() + bound;
    while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await new Promise((r) => setTimeout(r, 100));
    await container.dispose();
    return out.join('');
}

async function main(): Promise<void> {
    const host = spawnSync(process.execPath, ['-e', SHAPES], { encoding: 'utf8' });
    const hostReport = /SHAPE_RESULT (\{[^}]*\})/.exec(host.stdout ?? '');
    const guestOut = await guest({ '/app/shapes.js': SHAPES }, '/app/shapes.js', '');
    const guestReport = /SHAPE_RESULT (\{[^}]*\})/.exec(guestOut);
    const h = hostReport ? JSON.parse(hostReport[1]) : null;
    const g = guestReport ? JSON.parse(guestReport[1]) : null;
    check('host baseline: captureStackTrace and super_ are non-enumerable own properties',
        host.status === 0 && h !== null && h.captureEnumerable === 'false' && h.superEnumerable === 'false'
        && h.captureWritable === 'true' && h.captureConfigurable === 'true'
        && h.superWritable === 'true' && h.superConfigurable === 'true'
        && h.superValue === 'function', JSON.stringify(h));
    check('guest Error.captureStackTrace key list and descriptor flags match host (es-errors shape)',
        g !== null && h !== null && g.errorKeys === h.errorKeys && g.captureEnumerable === h.captureEnumerable
        && g.captureWritable === h.captureWritable && g.captureConfigurable === h.captureConfigurable,
        `host=${String(h?.errorKeys)}/${String(h?.captureEnumerable)}/${String(h?.captureWritable)}/${String(h?.captureConfigurable)} guest=${String(g?.errorKeys)}/${String(g?.captureEnumerable)}/${String(g?.captureWritable)}/${String(g?.captureConfigurable)}`);
    check('guest util.inherits super_ key list and descriptor flags match host (winston-transport shape)',
        g !== null && h !== null && g.ctorKeys === h.ctorKeys && g.superEnumerable === h.superEnumerable
        && g.superWritable === h.superWritable && g.superConfigurable === h.superConfigurable
        && g.superValue === h.superValue,
        `host=${String(h?.ctorKeys)}/${String(h?.superEnumerable)}/${String(h?.superWritable)}/${String(h?.superConfigurable)} guest=${String(g?.ctorKeys)}/${String(g?.superEnumerable)}/${String(g?.superWritable)}/${String(g?.superConfigurable)}`);

    const bracedOut = await guest({ '/app/braced.mjs': BRACED_SOURCE, '/app/run-braced.mjs': BRACED_RUN }, '', '/app/run-braced.mjs');
    const guestBraced = /BRACED_RESULT (\S+ \S+)/.exec(bracedOut);
    const hostDir = mkdtempSync('/tmp/owc-braced-');
    writeFileSync(hostDir + '/braced.mjs', BRACED_SOURCE);
    writeFileSync(hostDir + '/run.mjs', BRACED_RUN.replace('GUEST_DONE', 'HOST_DONE'));
    const hostBraced = spawnSync(process.execPath, [hostDir + '/run.mjs'], { encoding: 'utf8' });
    const hostResult = /BRACED_RESULT (\S+ \S+)/.exec(hostBraced.stdout ?? '');
    check('guest braced case-expression ESM label shape matches host stdout/exit',
        hostBraced.status === 0 && hostResult !== null && guestBraced !== null
        && guestBraced[1] === hostResult[1] && guestBraced[1] === '8 100',
        `host=${hostResult?.[1] ?? 'none'} guest=${guestBraced?.[1] ?? 'none'} exit=${String(hostBraced.status)}`);

    console.log(`CHECKS ${String(passed)} / ${String(passed + failures.length)} passed`);
    if (failures.length > 0) { console.error(`failed checks: ${failures.join(', ')}`); process.exit(1); }
    console.log('VERDICT CORPUS_SHAPE_PARITY_GREEN');
}
void main().catch((error) => { console.log('WITNESS_THREW ' + String(error)); process.exit(1); });
