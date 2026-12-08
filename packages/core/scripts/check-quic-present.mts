/*
 * Bounded offline witness that QUIC v1 and HTTP/3 are PRESENT and reachable inside the container.
 *
 * Two real OpenWebContainer guest scripts require both internal built-ins, start an HTTP/3 server
 * over the in-container UDP loopback, connect to it with (1) the documented https://localhost URL
 * authority and (2) an explicit IPv4 object authority, and make one request each. No gateway,
 * browser or external network: the QUIC packets never leave the container.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OpenWebContainer } from '../src/index.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}

const dir = mkdtempSync(path.join(tmpdir(), 'owc-quic-'));
const file = (name: string) => path.join(dir, name);
try {
    writeFileSync(file('ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=OWC QUIC Test CA\n[v3]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n');
    writeFileSync(file('leaf.cnf'), '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=localhost\n');
    writeFileSync(file('leaf.ext'), 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost\n');
    const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
    openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key');
    openssl('req', '-x509', '-new', '-key', 'ca.key', '-sha256', '-days', '30', '-config', 'ca.cnf', '-out', 'ca.pem');
    openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'leaf.key');
    openssl('req', '-new', '-key', 'leaf.key', '-config', 'leaf.cnf', '-out', 'leaf.csr');
    openssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '30', '-sha256', '-extfile', 'leaf.ext', '-out', 'leaf.pem');
} catch (error) {
    check('openssl can make the QUIC check fixture', false, (error as Error).message.split('\n')[0]);
    process.exit(1);
}
const ca = readFileSync(file('ca.pem'), 'utf8');
const key = readFileSync(file('leaf.key'), 'utf8');
const cert = readFileSync(file('leaf.pem'), 'utf8');

function guestSource(connectLine: string): string {
    return `
const fs = require('fs');
const quic = require('owc:internal/quic');
const http3 = require('owc:internal/http3');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const key = fs.readFileSync('/t/key.pem', 'utf8');
const cert = fs.readFileSync('/t/cert.pem', 'utf8');
console.log('QUIC_PRESENT', typeof quic.createServer === 'function', typeof quic.connect === 'function', typeof http3.createSecureServer === 'function', typeof http3.connect === 'function');
const server = http3.createSecureServer({ key: key, cert: cert, ca: ca }, function (req, res) {
  console.log('H3_SERVER_REQUEST', req.headers[':path']);
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('QUIC_H3_OK');
});
server.on('error', function (e) { console.log('H3_SERVER_ERROR', e.code, e.message); });
server.listen(4433, '127.0.0.1', function () {
  const a = server.address();
  console.log('H3_LISTENING', a && a.address, a && a.port);
  const trace = function (e) { if (e && e.type) console.log('QUIC_TRACE', e.type); };
  const session = ${connectLine};
  session.on('error', function (e) { console.log('H3_CLIENT_ERROR', e.code, e.message); });
  session.on('connect', function () {
    console.log('H3_CONNECTED', session.getProtocol ? session.getProtocol() : 'quic');
    const req = session.request({ ':path': '/ping', ':method': 'GET', ':scheme': 'https', ':authority': 'localhost' });
    let body = '';
    req.on('response', function (headers) { console.log('H3_STATUS', headers[':status']); });
    req.on('data', function (chunk) { body += chunk.toString(); });
    req.on('end', function () {
      console.log('H3_BODY', body);
      session.close();
      server.close(function () { console.log('GUEST_DONE'); });
    });
    req.on('error', function (e) { console.log('H3_REQUEST_ERROR', e.code, e.message); console.log('GUEST_DONE'); });
    req.end();
  });
});
`;
}

async function runGuest(source: string): Promise<string> {
    const out: string[] = [];
    const container = new OpenWebContainer({ guestBudgetMs: 150000 });
    container.onOutput((chunk: string) => { out.push(chunk); });
    container.createDirectory('/t');
    container.writeFile('/t/ca.pem', ca);
    container.writeFile('/t/key.pem', key);
    container.writeFile('/t/cert.pem', cert);
    container.writeFile('/t/main.js', source);
    try {
        await container.spawn('node', ['/t/main.js']);
        const end = Date.now() + 120000;
        while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await new Promise((r) => setTimeout(r, 50));
    } finally {
        await container.dispose();
    }
    return out.join('').replace(/\r/g, '');
}

const forms: Array<{ label: string; line: string }> = [
    { label: 'URL authority', line: "http3.connect('https://localhost:' + (a ? a.port : 4433), { ca: ca, trace: trace, quic: { trace: trace } })" },
    { label: 'IPv4 object authority', line: "http3.connect({ host: '127.0.0.1', port: a ? a.port : 4433 }, { ca: ca, servername: 'localhost', trace: trace, quic: { trace: trace } })" },
];
for (const form of forms) {
    const text = await runGuest(guestSource(form.line));
    const lines = text.split('\n');
    const find = (prefix: string) => lines.find((line) => line.startsWith(prefix)) ?? '';
    check(`${form.label}: QUIC/HTTP3 internal built-ins are present in a real container`,
        find('QUIC_PRESENT') === 'QUIC_PRESENT true true true true', find('QUIC_PRESENT') || text.slice(0, 240));
    check(`${form.label}: an HTTP/3 server binds the in-container UDP loopback`,
        /^H3_LISTENING 127\.0\.0\.1 \d+/.test(find('H3_LISTENING')), find('H3_LISTENING'));
    check(`${form.label}: an HTTP/3 client completes the QUIC handshake`,
        find('H3_CONNECTED').startsWith('H3_CONNECTED'), find('H3_CONNECTED') || find('H3_CLIENT_ERROR'));
    check(`${form.label}: the HTTP/3 server receives the request`,
        find('H3_SERVER_REQUEST') === 'H3_SERVER_REQUEST /ping', find('H3_SERVER_REQUEST'));
    check(`${form.label}: the HTTP/3 request answers 200 with the exact body`,
        find('H3_STATUS') === 'H3_STATUS 200' && find('H3_BODY') === 'H3_BODY QUIC_H3_OK', `${find('H3_STATUS')} | ${find('H3_BODY')}`);
    check(`${form.label}: the guest script finishes`, /GUEST_DONE/.test(text), text.slice(-240));
}
if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
