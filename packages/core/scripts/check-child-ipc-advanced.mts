/*
 * Bounded host-vs-guest differential (16 checks) (9 checks) for child_process IPC with serialization:'advanced'.
 *
 * Host Node 24 V8 serialization is PER FRAME: it preserves cycles and repeated object identity
 * for plain objects, arrays, Map and Set, and keeps an own enumerable '__proto__' key as an OWN
 * key (no prototype pollution). The guest's frame-scoped '#' reference table must answer the
 * same. Both directions are exercised: the parent sends the cyclic message and the child sends
 * its report back over the advanced channel. The 'json' channel keeps its host behaviour:
 * a circular message throws synchronously, while an ordinary message still arrives.
 *
 * No browser, gateway, network, native addon or published dist bundle: each guest case boots one
 * Node-hosted container from src/index (which loads src/generated/worker-code.ts), so the two-step
 * BUILD_TARGET=worker tsup rebuild must precede this suite on a fresh tree.
 */
import { spawn } from 'node:child_process';
import { OpenWebContainer } from '../src/index';

const failures: string[] = [];
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (ok) passed++;
    else failures.push(name);
}

/** The same cyclic/shared/__proto__ message on BOTH sides. */
const MESSAGE = `
const shared = { tag: 'shared' };
const m = { name: 'root', shared1: shared, shared2: shared, arr: [], map: new Map(), set: new Set() };
m.self = m;
m.arr.push(m.arr);
m.arr.push(m);
m.map.set('k', m);
m.set.add(m.set);
m.set.add(m);
const tagged = { $t: '#', tag: 1 };
tagged.self = tagged;
m.tagged = tagged;
const arrExtras = [shared];
arrExtras.extra = shared;
arrExtras.self = arrExtras;
Object.defineProperty(arrExtras, '__proto__', { value: { amarker: 9 }, enumerable: true, writable: true, configurable: true });
m.arrExtras = arrExtras;
const late = { z: 1 };
const forward = [late];
forward.extra = late;
m.forward = forward;
const bigKey = [1];
bigKey['4294967296'] = 'KEEP';
m.bigKey = bigKey;
const sparse = new Array(3);
sparse[1] = 7;
m.sparse = sparse;
m.invalidDate = new Date(NaN);
m.negZero = -0;
const trap = [1];
trap.$t = '#';
trap.id = 14;
trap.v = 0;
m.trap = trap;
m.collision = [7, 8];
Object.defineProperty(m, '__proto__', { value: { marker: 7 }, enumerable: true, writable: true, configurable: true });
`;
const REPORT = `
function report(m) {
  return {
    keys: Object.keys(m).join(','),
    same: m.self === m,
    arrCycle: m.arr[0] === m.arr,
    arrBack: m.arr[1] === m,
    mapCycle: m.map.get('k') === m,
    setCycle: m.set.has(m.set),
    setBack: m.set.has(m),
    shared: m.shared1 === m.shared2,
    hasProto: Object.prototype.hasOwnProperty.call(m, '__proto__'),
    protoIsDefault: Object.getPrototypeOf(m) === Object.prototype,
    protoMarker: Object.prototype.hasOwnProperty.call(m, '__proto__') ? m.__proto__.marker : null,
    taggedCycle: m.tagged.self === m.tagged,
    taggedKey: m.tagged.$t,
    taggedKeys: Object.keys(m.tagged).join(','),
    taggedDefault: Object.getPrototypeOf(m.tagged) === Object.prototype,
    arrExtraShared: m.arrExtras.extra === m.arrExtras[0],
    arrExtraRoot: m.arrExtras.extra === m.shared1,
    arrExtraSelf: m.arrExtras.self === m.arrExtras,
    arrExtraProto: Object.prototype.hasOwnProperty.call(m.arrExtras, '__proto__'),
    arrExtraDefault: Object.getPrototypeOf(m.arrExtras) === Array.prototype,
    arrExtraMarker: Object.prototype.hasOwnProperty.call(m.arrExtras, '__proto__') ? m.arrExtras.__proto__.amarker : null,
    forwardSame: m.forward[0] === m.forward.extra,
    forwardZ: m.forward[0] === undefined ? null : m.forward[0].z,
    bigKey: m.bigKey['4294967296'],
    bigKeyKeys: Object.keys(m.bigKey).join(','),
    sparseHole: !Object.prototype.hasOwnProperty.call(m.sparse, '0'),
    sparseLength: m.sparse.length,
    sparseOne: m.sparse[1],
    invalidDate: m.invalidDate instanceof Date && Number.isNaN(m.invalidDate.getTime()),
    negZero: Object.is(m.negZero, -0),
    collisionIsArray: Array.isArray(m.collision),
    collisionKeys: Object.keys(m.collision).join(','),
    collisionLen: m.collision.length,
    trapKeys: Object.keys(m.trap).join(','),
    trapT: m.trap.$t,
    trapId: m.trap.id,
    trapV: m.trap.v
  };
}
`;
const HOST_CHILD = REPORT + `
process.on('message', (m) => { process.send(report(m)); });
`;
const GUEST_CHILD = REPORT + `
process.on('message', (m) => { process.send(report(m)); });
`;
const GUEST_PARENT_ADVANCED = MESSAGE + `
const { fork } = require('child_process');
const c = fork('/app/child.js', [], { serialization: 'advanced' });
c.on('message', (r) => {
  console.log('RESULT ' + JSON.stringify(r));
  console.log('GUEST_DONE');
  c.disconnect();
});
c.send(m);
`;
const GUEST_PARENT_JSON_OK = `
const { fork } = require('child_process');
const c = fork('/app/child-json.js', [], { serialization: 'json' });
c.on('message', (r) => { console.log('RESULT ' + JSON.stringify(r)); console.log('GUEST_DONE'); });
c.send({ a: 1, d: new Date(0), bytes: new Uint8Array([1, 2, 3]) });
`;
const GUEST_CHILD_JSON = `
process.on('message', (m) => { process.send({ a: m.a, keys: Object.keys(m).join(','), date: m.d, bytes: m.bytes }); });
`;
const GUEST_PARENT_JSON_CYCLE = MESSAGE + `
const { fork } = require('child_process');
const c = fork('/app/child-json.js', [], { serialization: 'json' });
try { c.send(m); console.log('RESULT NO_THROW'); } catch (e) {
  console.log('RESULT THREW ' + String(e && e.message).includes('Converting circular structure to JSON'));
}
console.log('GUEST_DONE');
`;

/** One real Node-hosted container. Prints RESULT and GUEST_DONE from the guest parent. */
async function guest(files: Record<string, string>, entry: string, bound = 90000): Promise<string> {
    const out: string[] = [];
    const container = new OpenWebContainer({ guestBudgetMs: bound + 60000 });
    container.onOutput((chunk: string) => { out.push(chunk); });
    for (const [path, content] of Object.entries(files)) {
        const parts = path.split('/').slice(1, -1);
        let dir = '';
        for (const part of parts) { dir += '/' + part; try { container.createDirectory(dir); } catch { /* already there */ } }
        container.writeFile(path, content);
    }
    await container.spawn('node', [entry]);
    const end = Date.now() + bound;
    while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await new Promise((resolve) => setTimeout(resolve, 100));
    await container.dispose();
    return out.join('');
}
const resultOf = (text: string): Record<string, unknown> | null => {
    const line = /RESULT (.+)$/m.exec(text);
    if (line === null) return null;
    try { return JSON.parse(line[1]); } catch { return null; }
};

async function hostAdvanced(): Promise<Record<string, unknown> | null> {
    return await new Promise((resolve) => {
        const child = spawn(process.execPath, ['-e', HOST_CHILD], {
            serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        });
        const timer = setTimeout(() => { child.kill(); resolve(null); }, 10000);
        child.on('message', (r: Record<string, unknown>) => { clearTimeout(timer); child.kill(); resolve(r); });
        child.on('error', () => { clearTimeout(timer); resolve(null); });
        const shared = { tag: 'shared' };
        const m: any = { name: 'root', shared1: shared, shared2: shared, arr: [], map: new Map(), set: new Set() };
        m.self = m; m.arr.push(m.arr); m.arr.push(m); m.map.set('k', m); m.set.add(m.set); m.set.add(m);
        const tagged: any = { $t: '#', tag: 1 };
        tagged.self = tagged;
        m.tagged = tagged;
        const arrExtras: any = [shared];
        arrExtras.extra = shared;
        arrExtras.self = arrExtras;
        Object.defineProperty(arrExtras, '__proto__', { value: { amarker: 9 }, enumerable: true, writable: true, configurable: true });
        m.arrExtras = arrExtras;
        const late = { z: 1 };
        const forward: any = [late];
        forward.extra = late;
        m.forward = forward;
        const bigKey: any = [1];
        bigKey['4294967296'] = 'KEEP';
        m.bigKey = bigKey;
        const sparse: any = new Array(3);
        sparse[1] = 7;
        m.sparse = sparse;
        m.invalidDate = new Date(NaN);
        m.negZero = -0;
        const trap: any = [1];
        trap.$t = '#';
        trap.id = 14;
        trap.v = 0;
        m.trap = trap;
        m.collision = [7, 8];
        Object.defineProperty(m, '__proto__', { value: { marker: 7 }, enumerable: true, writable: true, configurable: true });
        child.send(m);
    });
}

async function main(): Promise<void> {
    const host = await hostAdvanced();
    check('host Node advanced-serialization baseline preserves cycles, shared identity and own __proto__',
        host !== null && host.same === true && host.arrCycle === true && host.mapCycle === true
        && host.setCycle === true && host.shared === true && host.hasProto === true
        && host.protoIsDefault === true && host.protoMarker === 7
        && host.taggedCycle === true && host.taggedKey === '#' && host.taggedDefault === true
        && host.arrExtraShared === true && host.arrExtraRoot === true && host.arrExtraSelf === true
        && host.arrExtraProto === true && host.arrExtraDefault === true && host.arrExtraMarker === 9
        && host.forwardSame === true && host.forwardZ === 1 && host.bigKey === 'KEEP'
        && host.sparseHole === true && host.sparseLength === 3 && host.sparseOne === 7
        && host.invalidDate === true && host.negZero === true
        && host.collisionIsArray === true && host.collisionKeys === '0,1' && host.collisionLen === 2
        && host.trapKeys === '0,$t,id,v' && host.trapT === '#' && host.trapId === 14 && host.trapV === 0,
        JSON.stringify(host));

    const advanced = await guest({ '/app/parent.js': GUEST_PARENT_ADVANCED, '/app/child.js': GUEST_CHILD }, '/app/parent.js');
    const got = resultOf(advanced);
    check('guest advanced IPC returns a full report without aborting the VM',
        got !== null && /GUEST_DONE/.test(advanced), `done=${/GUEST_DONE/.test(advanced)} result=${String(got)}`);
    check('guest advanced IPC agrees with the host baseline field for field',
        got !== null && host !== null && Object.keys(host).every((key) => got[key] === host[key]),
        `host=${JSON.stringify(host)} guest=${JSON.stringify(got)}`);
    check('guest cycle identity: self, array, Map and Set back-references resolve to the same objects',
        got?.same === true && got?.arrCycle === true && got?.arrBack === true && got?.mapCycle === true
        && got?.setCycle === true && got?.setBack === true,
        `same=${String(got?.same)} arr=${String(got?.arrCycle)},${String(got?.arrBack)} map=${String(got?.mapCycle)} set=${String(got?.setCycle)},${String(got?.setBack)}`);
    check('guest repeated non-circular identity is preserved', got?.shared === true, `shared=${String(got?.shared)}`);
    check('guest own __proto__ key survives as an OWN key with the default prototype unchanged',
        got?.hasProto === true && got?.protoIsDefault === true && got?.protoMarker === 7
        && typeof got?.keys === 'string' && (got.keys as string).includes('__proto__'),
        `keys=${String(got?.keys)} hasProto=${String(got?.hasProto)} protoIsDefault=${String(got?.protoIsDefault)} marker=${String(got?.protoMarker)}`);
    check('guest cycle through an own $t key survives the tagged-object wrapper',
        got?.taggedCycle === true && got?.taggedKey === '#' && got?.taggedDefault === true
        && typeof got?.taggedKeys === 'string' && (got.taggedKeys as string).includes('self'),
        `cycle=${String(got?.taggedCycle)} key=${String(got?.taggedKey)} keys=${String(got?.taggedKeys)} default=${String(got?.taggedDefault)}`);

    check('guest arrays keep own non-index keys, their shared/cyclic identity and an own __proto__',
        got?.arrExtraShared === true && got?.arrExtraRoot === true && got?.arrExtraSelf === true
        && got?.arrExtraProto === true && got?.arrExtraDefault === true && got?.arrExtraMarker === 9,
        `shared=${String(got?.arrExtraShared)} root=${String(got?.arrExtraRoot)} self=${String(got?.arrExtraSelf)} proto=${String(got?.arrExtraProto)} default=${String(got?.arrExtraDefault)} marker=${String(got?.arrExtraMarker)}`);

    check('guest forward # reference resolves to the object defined later in the frame',
        got?.forwardSame === true && got?.forwardZ === 1,
        `same=${String(got?.forwardSame)} z=${String(got?.forwardZ)}`);
    check('guest oversized numeric own array key survives the canonical-index bound',
        got?.bigKey === 'KEEP' && typeof got?.bigKeyKeys === 'string' && (got.bigKeyKeys as string).includes('4294967296'),
        `key=${String(got?.bigKey)} keys=${String(got?.bigKeyKeys)}`);
    check('guest sparse array keeps its holes, length and present index',
        got?.sparseHole === true && got?.sparseLength === 3 && got?.sparseOne === 7,
        `hole=${String(got?.sparseHole)} length=${String(got?.sparseLength)} one=${String(got?.sparseOne)}`);
    check('guest Invalid Date is not resurrected as the epoch', got?.invalidDate === true,
        `invalidDate=${String(got?.invalidDate)}`);
    check('guest -0 is preserved through the JSON capability frame', got?.negZero === true,
        `negZero=${String(got?.negZero)}`);

    check('guest # tag collision in an extras key map cannot forge a definition',
        got?.collisionIsArray === true && got?.collisionKeys === '0,1' && got?.collisionLen === 2
        && got?.trapKeys === '0,$t,id,v' && got?.trapT === '#' && got?.trapId === 14 && got?.trapV === 0,
        `isArray=${String(got?.collisionIsArray)} keys=${String(got?.collisionKeys)} len=${String(got?.collisionLen)} trap=${String(got?.trapKeys)}`);

    const cycle = await guest({ '/app/parent.js': GUEST_PARENT_JSON_CYCLE, '/app/child-json.js': GUEST_CHILD_JSON }, '/app/parent.js');
    check('json channel still refuses a circular message synchronously', /RESULT THREW true/.test(cycle),
        cycle.slice(-300).replace(/\n/g, ' | '));
    const normal = await guest({ '/app/parent.js': GUEST_PARENT_JSON_OK, '/app/child-json.js': GUEST_CHILD_JSON }, '/app/parent.js');
    const plain = resultOf(normal);
    check('json channel still delivers an ordinary Date/Uint8Array message',
        plain !== null && plain.a === 1 && /GUEST_DONE/.test(normal), `result=${String(plain)} out=${normal.slice(-500).replace(/\n/g, ' | ')}`);

    console.log(`CHECKS ${String(passed)} / ${String(passed + failures.length)} passed`);
    if (failures.length > 0) { console.error(`failed checks: ${failures.join(', ')}`); process.exit(1); }
    console.log('VERDICT ADVANCED_IPC_PARITY_GREEN');
}
void main().catch((error) => { console.log('WITNESS_THREW ' + String(error)); process.exit(1); });
