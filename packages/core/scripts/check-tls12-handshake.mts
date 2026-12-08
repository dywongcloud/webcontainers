/*
 * Bounded offline witness for the guest's CLIENT-side TLS 1.2 subset: a real Node TLS 1.2 echo
 * server, a real gateway on loopback, and a real OpenWebContainer running guest tls.connect.
 * `tsx scripts/check-tls12-handshake.mts` in packages/core (exit 1 with the failing check names).
 *
 * The fixture is a prerequisite, never a silent pass. Every assertion is on observed guest output
 * or on the host server's own negotiated protocol/cipher; no claim is inferred from a source read.
 */
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { OpenWebContainer } from '../src/index.ts';
import { createGateway } from '../../gateway/src/server.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- an ECDSA P-256 CA and a leaf for localhost / host.docker.internal, made with openssl
const dir = mkdtempSync(path.join(tmpdir(), 'owc-tls12-'));
const file = (name: string) => path.join(dir, name);
try {
    writeFileSync(file('ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=OWC Test CA\n[v3]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
    writeFileSync(file('leaf.cnf'), '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=localhost\n');
    writeFileSync(file('leaf.ext'), 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,DNS:host.docker.internal\n');
    writeFileSync(file('rsa.cnf'), '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=localhost\n');
    const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
    openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key');
    openssl('req', '-x509', '-new', '-key', 'ca.key', '-sha256', '-days', '30', '-config', 'ca.cnf', '-out', 'ca.pem');
    openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'leaf.key');
    openssl('req', '-new', '-key', 'leaf.key', '-config', 'leaf.cnf', '-out', 'leaf.csr');
    openssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '30', '-sha256', '-extfile', 'leaf.ext', '-out', 'leaf.pem');
    openssl('genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', 'rsa.key');
    openssl('req', '-new', '-key', 'rsa.key', '-config', 'rsa.cnf', '-out', 'rsa.csr');
    openssl('x509', '-req', '-in', 'rsa.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '30', '-sha256', '-extfile', 'leaf.ext', '-out', 'rsa.pem');
} catch (error) {
    check('openssl can make the TLS 1.2 check fixture', false, (error as Error).message.split('\n')[0]);
    console.log('\n1 check(s) failed: openssl can make the TLS 1.2 check fixture');
    process.exit(1);
}
const ca = readFileSync(file('ca.pem'), 'utf8');
const key = readFileSync(file('leaf.key'), 'utf8');
const cert = readFileSync(file('leaf.pem'), 'utf8');
const rsaKey = readFileSync(file('rsa.key'), 'utf8');
const rsaCert = readFileSync(file('rsa.pem'), 'utf8');
check('openssl can make the TLS 1.2 check fixture', /BEGIN CERTIFICATE/.test(ca) && /BEGIN CERTIFICATE/.test(cert) &&
    /BEGIN CERTIFICATE/.test(rsaCert) && /BEGIN EC PRIVATE KEY|BEGIN PRIVATE KEY/.test(key) && /PRIVATE KEY/.test(rsaKey));

// ---- servers: a TLS 1.2-only echo server and a TLS 1.3-only echo server
const TOTAL = 16 * 1024;
const expected = createHash('sha256');
const pattern = Buffer.alloc(TOTAL);
for (let index = 0; index < TOTAL; index++) pattern[index] = (index * 7 + 3) & 255;
expected.update(pattern);
const want = expected.digest('hex');
let closeNotifies = 0;
let server12Info = '';
const server12 = tls.createServer({ key, cert, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'ECDHE-ECDSA-AES128-GCM-SHA256' }, (socket) => {
    server12Info = `${socket.getProtocol()} ${socket.getCipher().name}`;
    socket.on('error', () => {});
    socket.on('end', () => { closeNotifies++; });
    socket.on('data', (chunk) => { socket.write(chunk); });
});
server12.listen(0, '127.0.0.1');
await once(server12, 'listening');
const port12 = (server12.address() as net.AddressInfo).port;
let server13Info = '';
const server13 = tls.createServer({ key, cert, minVersion: 'TLSv1.3' }, (socket) => {
    server13Info = `${socket.getProtocol()} ${socket.getCipher().name}`;
    socket.on('error', () => {});
    socket.on('data', (chunk) => { socket.write(chunk); });
});
server13.listen(0, '127.0.0.1');
await once(server13, 'listening');
const port13 = (server13.address() as net.AddressInfo).port;

// the other three suites: RSA PKCS#1 v1.5 SHA256 ServerKeyExchange signatures, P-256 ECDHE and SHA384 PRF
const echo = (socket: tls.TLSSocket) => {
    socket.on('error', () => {});
    socket.on('data', (chunk) => { socket.write(chunk); });
};
const server12rsa = tls.createServer({ key: rsaKey, cert: rsaCert, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
    ciphers: 'ECDHE-RSA-AES128-GCM-SHA256', ecdhCurve: 'prime256v1' }, echo);
server12rsa.listen(0, '127.0.0.1');
await once(server12rsa, 'listening');
const port12rsa = (server12rsa.address() as net.AddressInfo).port;
const server12sha384 = tls.createServer({ key, cert, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
    ciphers: 'ECDHE-ECDSA-AES256-GCM-SHA384' }, echo);
server12sha384.listen(0, '127.0.0.1');
await once(server12sha384, 'listening');
const port12sha384 = (server12sha384.address() as net.AddressInfo).port;
const server12rsasha384 = tls.createServer({ key: rsaKey, cert: rsaCert, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
    ciphers: 'ECDHE-RSA-AES256-GCM-SHA384', ecdhCurve: 'prime256v1' }, echo);
server12rsasha384.listen(0, '127.0.0.1');
await once(server12rsasha384, 'listening');
const port12rsasha384 = (server12rsasha384.address() as net.AddressInfo).port;

const gateway = createGateway({ policy: { allow: ['host.docker.internal:*'], aliases: { 'host.docker.internal': '127.0.0.1' } } });
const web = http.createServer((request, response) => { if (!gateway.handleRequest(request, response)) { response.writeHead(404); response.end(); } });
web.on('upgrade', (request, socket, head) => { if (!gateway.handleUpgrade(request, socket, head)) socket.destroy(); });
web.listen(0, '127.0.0.1');
await once(web, 'listening');
const gatewayPort = (web.address() as net.AddressInfo).port;

async function guest(source: string, bound = 90000): Promise<string> {
    const out: string[] = [];
    const container = new OpenWebContainer({ guestBudgetMs: 150000, uplink: { url: `ws://127.0.0.1:${gatewayPort}${gateway.path}`, token: gateway.token, retryMs: 100 } });
    container.onOutput((chunk: string) => { out.push(chunk); });
    container.createDirectory('/t');
    container.writeFile('/t/ca.pem', ca);
    container.writeFile('/t/main.js', source);
    await container.spawn('node', ['/t/main.js']);
    const end = Date.now() + bound;
    while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await sleep(50);
    await container.dispose();
    return out.join('').replace(/\r/g, '');
}
const line = (output: string, prefix: string): string => output.split('\n').find((entry) => entry.startsWith(prefix)) ?? '';

// ---- maxVersion:'TLSv1.2' negotiates TLS 1.2, verifies the peer, echoes 16 KiB byte-exactly, closes
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs'), crypto = require('crypto');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const total = ${TOTAL};
const chunk = Buffer.alloc(total); for (let i = 0; i < chunk.length; i++) chunk[i] = (i * 7 + 3) & 255;
const h = crypto.createHash('sha256'); let back = 0;
const s = tls.connect({ host: 'host.docker.internal', port: ${port12}, servername: 'localhost', ca, maxVersion: 'TLSv1.2' });
console.log('getCiphers', tls.getCiphers().indexOf('ecdhe-ecdsa-aes128-gcm-sha256') >= 0, tls.getCiphers().length);
s.on('secureConnect', () => {
  console.log('secure', s.authorized, s.getProtocol(), s.getCipher().name, s.getCipher().version,
    s.getPeerCertificate().subject.CN, s.getEphemeralKeyInfo().name, s.authorizationError || 'none');
  s.write(chunk);
});
s.on('data', (d) => { back += d.length; h.update(d); if (back === total) { console.log('echo', back, h.digest('hex')); s.end(); } });
s.on('error', (e) => { console.log('error', e.code, e.message); });
s.on('close', () => console.log('GUEST_DONE'));
`);
    check('TLS 1.2: the guest offers the four ECDHE-GCM names in getCiphers()', /^getCiphers true 7$/m.test(output), line(output, 'getCiphers'));
    check('TLS 1.2: secureConnect reports TLSv1.2, an ECDHE-GCM cipher and a verified identity',
        /^secure true TLSv1\.2 ECDHE-ECDSA-AES128-GCM-SHA256 TLSv1\.2 localhost (X25519|prime256v1) none$/m.test(output), line(output, 'secure') || output.replace(/\n/g, ' | ').slice(0, 600));
    check('TLS 1.2: a byte-exact 16 KiB echo has the same SHA-256', line(output, 'echo') === `echo ${TOTAL} ${want}`, line(output, 'echo') || output.replace(/\n/g, ' | ').slice(0, 600));
    check('TLS 1.2: the host server negotiated TLSv1.2 ECDHE-ECDSA-AES128-GCM-SHA256', server12Info === 'TLSv1.2 ECDHE-ECDSA-AES128-GCM-SHA256', server12Info);
    check('TLS 1.2: no protocol error on the verified 16 KiB handshake, echo or close', !/^error /m.test(output), line(output, 'error'));
    await sleep(150);
    check('TLS 1.2: the peer received close_notify', closeNotifies > 0, `closeNotifies=${closeNotifies}`);
}

// ---- a TLS 1.2-only cipher list selects the same path without maxVersion
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const s = tls.connect({ host: 'host.docker.internal', port: ${port12}, servername: 'localhost', ca,
  ciphers: 'ECDHE-ECDSA-AES128-GCM-SHA256' });
s.on('secureConnect', () => { console.log('cipher-list secure', s.authorized, s.getProtocol(), s.getCipher().name, s.getCipher().version); s.write('list-ok'); });
s.on('data', (d) => { console.log('cipher-list echo', String(d)); s.end(); });
s.on('error', (e) => console.log('cipher-list error', e.code, e.message));
s.on('close', () => console.log('GUEST_DONE'));
`);
    check('TLS 1.2: a TLS 1.2-only cipher list negotiates TLSv1.2 and echoes',
        /^cipher-list secure true TLSv1\.2 ECDHE-ECDSA-AES128-GCM-SHA256 TLSv1\.2$/m.test(output) && /^cipher-list echo list-ok$/m.test(output),
        output.split('\n').filter((entry) => entry.startsWith('cipher-list')).join(' | '));
    check('TLS 1.2: no protocol error on the verified handshake, echo or close', !/ (error|fail) /m.test(output),
        line(output, 'error') || line(output, 'fail'));
}

// ---- a TLSv1.3 floor must not be downgraded by a 1.2-only cipher list; a mixed list must not select nothing
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const floor = tls.connect({ host: 'host.docker.internal', port: ${port13}, servername: 'localhost', ca,
  minVersion: 'TLSv1.3', ciphers: 'ECDHE-ECDSA-AES128-GCM-SHA256' });
floor.on('secureConnect', () => { console.log('floor secure', floor.authorized === true, floor.getProtocol(), floor.getCipher().name); floor.end(); });
floor.on('error', (e) => { console.log('floor error', e.code, e.message); });
floor.on('close', () => {
  const mixed = tls.connect({ host: 'host.docker.internal', port: ${port12}, servername: 'localhost', ca,
    maxVersion: 'TLSv1.2', ciphers: 'TLS_AES_128_GCM_SHA256:ECDHE-ECDSA-AES128-GCM-SHA256' });
  mixed.on('secureConnect', () => { console.log('mixed secure', mixed.getProtocol(), mixed.getCipher().name); mixed.end(); });
  mixed.on('error', (e) => console.log('mixed error', e.code, e.message));
  mixed.on('close', () => {
    const noCeiling = tls.connect({ host: 'host.docker.internal', port: ${port13}, servername: 'localhost', ca,
      ciphers: 'TLS_AES_128_GCM_SHA256:ECDHE-ECDSA-AES128-GCM-SHA256' });
    noCeiling.on('secureConnect', () => { console.log('no-ceiling secure', noCeiling.getProtocol(), noCeiling.getCipher().name); noCeiling.end(); });
    noCeiling.on('error', (e) => console.log('no-ceiling error', e.code, e.message));
    noCeiling.on('close', () => console.log('GUEST_DONE'));
  });
});
`);
    check('TLS 1.2: a TLSv1.3 floor with a TLS 1.2-only cipher list still negotiates TLSv1.3',
        /^floor secure true TLSv1\.3 TLS_AES_/m.test(output) && !/^floor error /m.test(output), output.split('\n').filter((entry) => entry.startsWith('floor')).join(' | '));
    check('TLS 1.2: a mixed TLS_/TLS 1.2 cipher list with a TLSv1.2 ceiling negotiates TLSv1.2',
        /^mixed secure TLSv1\.2 ECDHE-ECDSA-AES128-GCM-SHA256$/m.test(output) && !/^mixed error /m.test(output), output.split('\n').filter((entry) => entry.startsWith('mixed')).join(' | '));
    check('TLS 1.2: a mixed TLS_/TLS 1.2 cipher list with NO ceiling keeps TLSv1.3',
        /^no-ceiling secure TLSv1\.3 TLS_AES_/m.test(output) && !/^no-ceiling error /m.test(output), output.split('\n').filter((entry) => entry.startsWith('no-ceiling')).join(' | '));
}

// ---- the other three suites: RSA signatures, P-256 ECDHE and the SHA384 PRF
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
function run(label, port, ciphers, curve) {
  return new Promise((resolve) => {
    const opts = { host: 'host.docker.internal', port, servername: 'localhost', ca, ciphers };
    if (curve) opts.ecdhCurve = curve;
    const s = tls.connect(opts);
    s.on('secureConnect', () => {
      console.log(label, s.authorized, s.getProtocol(), s.getCipher().name, s.getCipher().version,
        s.getEphemeralKeyInfo().name, s.authorizationError || 'none');
      s.write(label);
    });
    s.on('data', (d) => { console.log(label, 'echo', String(d)); s.end(); });
    s.on('error', (e) => { console.log(label, 'error', e.code, e.message); });
    s.on('close', () => resolve());
  });
}
(async () => {
  await run('rsa', ${port12rsa}, 'ECDHE-RSA-AES128-GCM-SHA256', 'prime256v1');
  await run('sha384', ${port12sha384}, 'ECDHE-ECDSA-AES256-GCM-SHA384');
  await run('rsasha384', ${port12rsasha384}, 'ECDHE-RSA-AES256-GCM-SHA384', 'prime256v1');
  console.log('GUEST_DONE');
})();
`);
    check('TLS 1.2: ECDHE-RSA-AES128-GCM-SHA256 with a P-256 group and an RSA PKCS#1 SHA256 signature verifies and echoes',
        /^rsa true TLSv1\.2 ECDHE-RSA-AES128-GCM-SHA256 TLSv1\.2 prime256v1 none$/m.test(output) && /^rsa echo rsa$/m.test(output),
        output.split('\n').filter((entry) => entry.startsWith('rsa ')).join(' | '));
    check('TLS 1.2: ECDHE-ECDSA-AES256-GCM-SHA384 (SHA384 PRF, AES-256-GCM) verifies and echoes',
        /^sha384 true TLSv1\.2 ECDHE-ECDSA-AES256-GCM-SHA384 TLSv1\.2 (X25519|prime256v1) none$/m.test(output) && /^sha384 echo sha384$/m.test(output),
        output.split('\n').filter((entry) => entry.startsWith('sha384')).join(' | '));
    check('TLS 1.2: ECDHE-RSA-AES256-GCM-SHA384 with a P-256 group verifies and echoes',
        /^rsasha384 true TLSv1\.2 ECDHE-RSA-AES256-GCM-SHA384 TLSv1\.2 prime256v1 none$/m.test(output) && /^rsasha384 echo rsasha384$/m.test(output),
        output.split('\n').filter((entry) => entry.startsWith('rsasha384')).join(' | '));
    check('TLS 1.2: none of the four suites reported a protocol error', !/ error /m.test(output),
        output.split('\n').filter((entry) => / error /.test(entry)).join(' | '));
}

// ---- a TLS 1.3-only server is refused when the client is capped at TLSv1.2
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const s = tls.connect({ host: 'host.docker.internal', port: ${port13}, servername: 'localhost', ca, maxVersion: 'TLSv1.2' });
s.on('secureConnect', () => { console.log('refusal secure', s.getProtocol()); s.end(); });
s.on('error', (e) => console.log('refusal error', e.code, e.message));
s.on('close', () => console.log('GUEST_DONE'));
`);
    const err = line(output, 'refusal error');
    check('TLS 1.2: a TLS 1.3-only server is refused, with an SSL error and no secureConnect',
        /^refusal error ERR_SSL_/.test(err) && !/refusal secure/.test(output), err || output.replace(/\n/g, ' | ').slice(0, 600));
}

// ---- a rejected certificate identity on the TLS 1.2 path
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const s = tls.connect({ host: 'host.docker.internal', port: ${port12}, servername: 'other.example', ca, maxVersion: 'TLSv1.2' });
s.on('secureConnect', () => { console.log('wrong-name secure', s.authorized); s.end(); });
s.on('error', (e) => console.log('wrong-name error', e.code));
s.on('close', () => console.log('GUEST_DONE'));
`);
    check('TLS 1.2: a certificate for another name is refused', /^wrong-name error ERR_TLS_CERT_ALTNAME_INVALID$/m.test(output) && !/wrong-name secure/.test(output),
        output.split('\n').filter((entry) => entry.startsWith('wrong-name')).join(' | '));
}

// ---- the default TLS 1.3 path is unchanged
{
    const output = await guest(`
const tls = require('tls'), fs = require('fs');
const ca = fs.readFileSync('/t/ca.pem', 'utf8');
const s = tls.connect({ host: 'host.docker.internal', port: ${port13}, servername: 'localhost', ca });
s.on('secureConnect', () => { console.log('tls13 secure', s.authorized, s.getProtocol(), s.getCipher().name, s.getCipher().version); s.write('thirteen'); });
s.on('data', (d) => { console.log('tls13 echo', String(d)); s.end(); });
s.on('error', (e) => console.log('tls13 error', e.code, e.message));
s.on('close', () => console.log('GUEST_DONE'));
`);
    check('TLS 1.3: default options still answer TLSv1.3 with a TLS_AES cipher and echo',
        /^tls13 secure true TLSv1\.3 TLS_AES_\S+ TLSv1\.3$/m.test(output) && /^tls13 echo thirteen$/m.test(output),
        output.split('\n').filter((entry) => entry.startsWith('tls13')).join(' | '));
    check('TLS 1.3: the host server negotiated TLSv1.3', /^TLSv1\.3 TLS_AES_/.test(server13Info), server13Info);
}

await gateway.close();
web.closeAllConnections();
web.close();
server12.close();
server13.close();
server12rsa.close();
server12sha384.close();
server12rsasha384.close();
console.log(failures.length === 0 ? '\nall checks passed' : `\n${failures.length} check(s) failed: ${failures.join('; ')}`);
process.exit(failures.length === 0 ? 0 : 1);
