/*
 * Bounded offline checks for Web3 support: a chain-agnostic JSON-RPC 2.0 client in the guest
 * (require('owc:internal/web3')), Ethereum and Solana RPC fixtures, a Chainlink-style aggregator oracle and
 * a strict REST oracle. Every call goes through a real OpenWebContainer -> real gateway -> local
 * loopback fixture. No public RPC endpoint, chain credential, browser or external network.
 */
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { OpenWebContainer } from '../src/index.ts';
import { createGateway } from '../../gateway/src/server.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const AGGREGATOR = '0x1111111111111111111111111111111111111111';
let rpcCalls = 0;
let badEnvelopeSeen = false;
let hugeSeen = false;
const nowSec = () => Math.floor(Date.now() / 1000);
function abiWord(n: number): string { return '0'.repeat(48) + n.toString(16).padStart(16, '0'); }
const ROUND_HEX = '0x' + abiWord(7) + abiWord(200000000000) + abiWord(nowSec() - 5) + abiWord(nowSec()) + abiWord(7);
const ROUND_OLD = '0x' + abiWord(7) + abiWord(200000000000) + abiWord(nowSec() - 3600) + abiWord(nowSec() - 3600) + abiWord(7);
const DECIMALS_HEX = '0x' + abiWord(8);
/* A 32-byte word with one nonzero HIGH byte plus a small low-64-bit magnitude. */
function bigWord(pos: number, value: number, low: number): string {
    const b = new Array<number>(32).fill(0);
    b[pos] = value;
    const lowHex = low.toString(16).padStart(16, '0');
    for (let i = 0; i < 8; i++) b[24 + i] = parseInt(lowHex.slice(i * 2, i * 2 + 2), 16);
    return b.map((x) => x.toString(16).padStart(2, '0')).join('');
}
const ROUND_BIG_HEX = '0x' + abiWord(7) + bigWord(1, 1, 200000000000) + abiWord(nowSec() - 5) + abiWord(nowSec()) + abiWord(7);
const BIG_DECIMALS_HEX = '0x' + bigWord(1, 1, 8);
const ROUND_FUTURE_HEX = '0x' + abiWord(7) + abiWord(200000000000) + abiWord(nowSec() + 3600) + abiWord(nowSec() + 3600) + abiWord(7);

function json(res: http.ServerResponse, status: number, value: unknown): void {
    const text = JSON.stringify(value);
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(text);
}
function envelope(id: unknown, result: unknown): Record<string, unknown> { return { jsonrpc: '2.0', id, result }; }

const fixture = http.createServer((req, res) => {
    const url = req.url ?? '/';
    req.on('error', () => {});
    if (url === '/oracle') return json(res, 200, { price: 123.45, timestamp: nowSec() - 2, source: 'fixture' });
    if (url === '/oracle-bad') return json(res, 200, { price: 'not-a-number', timestamp: nowSec(), source: 'fixture' });
    if (url === '/oracle-future') return json(res, 200, { price: 123.45, timestamp: nowSec() + 3600, source: 'fixture' });
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
        rpcCalls++;
        let body: unknown;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(res, 400, { error: 'invalid json' }); }
        const list = Array.isArray(body) ? body : [body];
        const answer = list.map((entry) => {
            const one = entry as Record<string, unknown>;
            const method = typeof one.method === 'string' ? one.method : '';
            const id = one.id;
            if (method === 'eth_error') return { jsonrpc: '2.0', id, error: { code: -32000, message: 'fixture error' } };
            if (method === 'eth_bad') { badEnvelopeSeen = true; return { jsonrpc: '2.0', id }; }
            if (method === 'eth_huge') { hugeSeen = true; return envelope(id, 'x'.repeat(1200000)); }
            if (method === 'eth_call') {
                const params = Array.isArray(one.params) ? one.params as Array<Record<string, string>> : [];
                const data = params.length > 0 && params[0] !== null ? String(params[0].data ?? '') : '';
                if (data === '0xfeaf968c') return envelope(id, url === '/eth-old' ? ROUND_OLD : url === '/eth-short' ? '0x00'
                    : url === '/eth-big' ? ROUND_BIG_HEX : url === '/eth-future' ? ROUND_FUTURE_HEX : ROUND_HEX);
                if (data === '0x313ce567') return envelope(id, url === '/eth-bigd' ? BIG_DECIMALS_HEX : DECIMALS_HEX);
                if (data === '0xdeadbeef') return envelope(id, '0x00');
                return envelope(id, '0x');
            }
            switch (method) {
                case 'eth_blockNumber': return envelope(id, '0x1234');
                case 'eth_chainId': return envelope(id, '0x1');
                case 'eth_getBalance': return envelope(id, '0xde0b6b3a7640000');
                case 'getBalance': return envelope(id, { context: { slot: 1 }, value: 1000000000 });
                case 'getLatestBlockhash': return envelope(id, { context: { slot: 2 }, value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 100 } });
                case 'getAccountInfo': return envelope(id, { context: { slot: 3 }, value: { data: ['AAECAw==', 'base64'], executable: false, lamports: 1, owner: '11111111111111111111111111111111', rentEpoch: 1 } });
                case 'getProgramAccounts': return envelope(id, [{ pubkey: '11111111111111111111111111111111', account: { lamports: 1 } }]);
                default: return { jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } };
            }
        });
        /* A batch is answered out of order on purpose, so ID correlation is witnessed. */
        if (Array.isArray(body) && answer.length > 1) answer.reverse();
        return json(res, 200, Array.isArray(body) ? answer : answer[0]);
    });
});
fixture.listen(0, '127.0.0.1');
await once(fixture, 'listening');
const fixturePort = (fixture.address() as net.AddressInfo).port;

const events: Array<Record<string, unknown>> = [];
let endpointCalls = 0;
const gateway = createGateway({ policy: { allow: ['host.docker.internal:*'], aliases: { 'host.docker.internal': '127.0.0.1' } }, log: (event) => { events.push(event); } });
const web = http.createServer((request, response) => {
    if (request.url?.endsWith('/fetch')) endpointCalls++;
    if (!gateway.handleRequest(request, response)) { response.writeHead(404); response.end(); }
});
web.on('upgrade', (request, socket, head) => { if (!gateway.handleUpgrade(request, socket, head)) socket.destroy(); });
web.listen(0, '127.0.0.1');
await once(web, 'listening');
const gatewayPort = (web.address() as net.AddressInfo).port;
const url = (path: string) => `http://host.docker.internal:${fixturePort}${path}`;

const source = `
const web3 = require('owc:internal/web3');
const eth = ${JSON.stringify(url('/eth'))};
const sol = ${JSON.stringify(url('/sol'))};
const oracleUrl = ${JSON.stringify(url('/oracle'))};
const ethOld = ${JSON.stringify(url('/eth-old'))};
const ethShort = ${JSON.stringify(url('/eth-short'))};
const ethBig = ${JSON.stringify(url('/eth-big'))};
const ethBigD = ${JSON.stringify(url('/eth-bigd'))};
const ethFuture = ${JSON.stringify(url('/eth-future'))};
const oracleFuture = ${JSON.stringify(url('/oracle-future'))};
const aggregator = ${JSON.stringify(AGGREGATOR)};
function logError(label, e) { console.log(label, e && e.code, e && e.rpcCode); }
(async () => {
  console.log('PRESENT', web3.VERSION, typeof web3.rpc, typeof web3.batch, typeof web3.oracle, typeof web3.oracleHttp);
  const block = await web3.rpc(eth, 'eth_blockNumber', []);
  console.log('ETH_BLOCK', block);
  const chain = await web3.rpc(eth, 'eth_chainId');
  console.log('ETH_CHAIN', chain);
  const balance = await web3.rpc(eth, 'eth_getBalance', ['0xabc', 'latest']);
  console.log('ETH_BALANCE', balance);
  const solBalance = await web3.rpc(sol, 'getBalance', ['11111111111111111111111111111111']);
  console.log('SOL_BALANCE', solBalance.value);
  const solHash = await web3.rpc(sol, 'getLatestBlockhash');
  console.log('SOL_HASH', solHash.value.lastValidBlockHeight);
  const solAccount = await web3.rpc(sol, 'getAccountInfo', ['11111111111111111111111111111111', { encoding: 'base64' }]);
  console.log('SOL_ACCOUNT', solAccount.value.data[1]);
  const solPrograms = await web3.rpc(sol, 'getProgramAccounts', ['11111111111111111111111111111111']);
  console.log('SOL_PROGRAMS', solPrograms.length);
  const batch = await web3.batch(eth, [
    { method: 'eth_blockNumber', params: [] }, { method: 'eth_chainId', params: [] }, { method: 'eth_getBalance', params: ['0xabc', 'latest'] }
  ]);
  console.log('BATCH', batch.length, batch[0], batch[1], batch[2]);
  const round = await web3.oracle(eth, aggregator, { maxAgeSec: 3600 });
  console.log('ORACLE', round.answer, round.decimals, round.roundId, round.stale, round.raw.length);
  const stale = await web3.oracle(ethOld, aggregator, { maxAgeSec: 1 });
  console.log('ORACLE_STALE', stale.stale);
  const http = await web3.oracleHttp(oracleUrl, { maxAgeSec: 3600 });
  console.log('ORACLE_HTTP', http.price, http.source, http.stale);
  try { await web3.rpc(eth, 'eth_error'); } catch (e) { logError('RPC_ERROR', e); }
  try { await web3.rpc(eth, 'eth_bad'); } catch (e) { logError('BAD_ENVELOPE', e); }
  try { await web3.rpc(eth, 'eth_huge'); } catch (e) { logError('HUGE', e); }
  try { await web3.oracle(ethShort, aggregator); } catch (e) { logError('NOT_ORACLE', e); }
  const credentialUrl = 'https://' + 'u' + 'ser:pa' + 'ss@host.docker.internal/x';
  try { await web3.rpc(credentialUrl, 'eth_blockNumber'); } catch (e) { logError('CREDENTIAL_URL', e); }
  try { await web3.rpc(eth, 'eth block;number'); } catch (e) { logError('BAD_METHOD', e); }
  try { await web3.batch(eth, new Array(25).fill({ method: 'eth_chainId' })); } catch (e) { logError('BIG_BATCH', e); }
  try { await web3.oracle(eth, '0x1234'); } catch (e) { logError('BAD_AGGREGATOR', e); }
  try { await web3.oracleHttp(oracleUrl + '-bad'); } catch (e) { logError('BAD_ORACLE_HTTP', e); }
  try { await web3.oracle(ethBig, aggregator); } catch (e) { logError('BIG_INT', e); }
  try { await web3.oracle(ethBigD, aggregator); } catch (e) { logError('BIG_DECIMALS', e); }
  try { await web3.oracle(ethFuture, aggregator); } catch (e) { logError('FUTURE_ROUND', e); }
  try { await web3.oracleHttp(oracleFuture); } catch (e) { logError('FUTURE_HTTP', e); }
  console.log('GUEST_DONE');
})().catch(function (e) { console.log('UNEXPECTED', e && e.code, e && e.message); console.log('GUEST_DONE'); });
`;

const out: string[] = [];
const container = new OpenWebContainer({
    guestBudgetMs: 150000,
    uplink: {
        url: `ws://127.0.0.1:${gatewayPort}${gateway.path}`, token: gateway.token, retryMs: 100,
        gatewayFetchUrl: `http://127.0.0.1:${gatewayPort}${gateway.path}/fetch`
    }
});
container.onOutput((chunk: string) => { out.push(chunk); });
container.createDirectory('/t');
container.writeFile('/t/main.js', source);
try {
    await container.spawn('node', ['/t/main.js'], undefined, { env: { 'OWC_HTTP_ROUTE_RULES': '*=gateway' } });
    const end = Date.now() + 120000;
    while (Date.now() < end && !/GUEST_DONE/.test(out.join(''))) await sleep(50);
} finally {
    await container.dispose();
}
const text = out.join('').replace(/\r/g, '');
const lines = text.split('\n');
const find = (prefix: string) => lines.find((line) => line.startsWith(prefix)) ?? '';

check('Web3: the internal built-in is present with the four bounded entry points',
    find('PRESENT') === 'PRESENT 1 function function function function', find('PRESENT') || text.slice(0, 240));
check('Web3: an Ethereum eth_blockNumber answers through the gateway', find('ETH_BLOCK') === 'ETH_BLOCK 0x1234', find('ETH_BLOCK'));
check('Web3: eth_chainId without params is valid JSON-RPC 2.0', find('ETH_CHAIN') === 'ETH_CHAIN 0x1', find('ETH_CHAIN'));
check('Web3: eth_getBalance carries params unchanged', find('ETH_BALANCE') === 'ETH_BALANCE 0xde0b6b3a7640000', find('ETH_BALANCE'));
check('Web3: Solana getBalance answer passes through unchanged', find('SOL_BALANCE') === 'SOL_BALANCE 1000000000', find('SOL_BALANCE'));
check('Web3: Solana getLatestBlockhash nested field is intact', find('SOL_HASH') === 'SOL_HASH 100', find('SOL_HASH'));
check('Web3: Solana getAccountInfo base64 encoding field is intact', find('SOL_ACCOUNT') === 'SOL_ACCOUNT base64', find('SOL_ACCOUNT'));
check('Web3: Solana getProgramAccounts array is intact', find('SOL_PROGRAMS') === 'SOL_PROGRAMS 1', find('SOL_PROGRAMS'));
check('Web3: an out-of-order batch is correlated by id in request order',
    find('BATCH') === 'BATCH 3 0x1234 0x1 0xde0b6b3a7640000', find('BATCH'));
check('Web3: a Chainlink-style aggregator latestRoundData()/decimals() decodes exactly',
    find('ORACLE') === 'ORACLE 200000000000 8 7 false 322', find('ORACLE'));
check('Web3: an explicit staleness bound marks a fresh round stale at 1 second',
    find('ORACLE_STALE') === 'ORACLE_STALE true', find('ORACLE_STALE'));
check('Web3: a strict REST oracle shape returns price, source and freshness',
    find('ORACLE_HTTP') === 'ORACLE_HTTP 123.45 fixture false', find('ORACLE_HTTP'));
check('Web3: a JSON-RPC error is redacted to ERR_OWC_WEB3_RPC with its numeric code',
    find('RPC_ERROR') === 'RPC_ERROR ERR_OWC_WEB3_RPC -32000', find('RPC_ERROR'));
check('Web3: an envelope without a result is refused as ERR_OWC_WEB3_SHAPE',
    find('BAD_ENVELOPE') === 'BAD_ENVELOPE ERR_OWC_WEB3_SHAPE undefined', find('BAD_ENVELOPE'));
check('Web3: an oversized answer is refused by the local bound',
    ['ERR_OWC_WEB3_SHAPE', 'ERR_OWC_WEB3_TRANSPORT', 'ENOBUFS'].some((code) => find('HUGE').includes(code)) && hugeSeen, find('HUGE'));
check('Web3: a short ABI answer from an oracle path is refused', find('NOT_ORACLE') === 'NOT_ORACLE ERR_OWC_WEB3_ABI undefined', find('NOT_ORACLE'));
check('Web3: a URL with inline credentials is refused', find('CREDENTIAL_URL') === 'CREDENTIAL_URL ERR_OWC_WEB3_SHAPE undefined', find('CREDENTIAL_URL'));
check('Web3: a malformed method name is refused', find('BAD_METHOD') === 'BAD_METHOD ERR_OWC_WEB3_SHAPE undefined', find('BAD_METHOD'));
check('Web3: a batch over MAX_BATCH is refused', find('BIG_BATCH') === 'BIG_BATCH ERR_OWC_WEB3_SHAPE undefined', find('BIG_BATCH'));
check('Web3: a malformed aggregator address is refused', find('BAD_AGGREGATOR') === 'BAD_AGGREGATOR ERR_OWC_WEB3_SHAPE undefined', find('BAD_AGGREGATOR'));
check('Web3: a malformed REST oracle answer fails closed',
    ['ERR_OWC_WEB3_SHAPE', 'ERR_OWC_WEB3_TRANSPORT'].some((code) => find('BAD_ORACLE_HTTP').includes(code)), find('BAD_ORACLE_HTTP'));
check('Web3: no unexpected error escaped the guest script', find('UNEXPECTED') === '', find('UNEXPECTED'));
check('Web3: the guest script finished', /GUEST_DONE/.test(text), text.slice(-240));
check('Web3: the fixture received the bounded RPC calls', rpcCalls >= 12 && badEnvelopeSeen, `calls=${rpcCalls}`);
check('Web3: the calls used the gateway buffered POST fetch endpoint',
    endpointCalls >= 12 && events.some((event) => event.event === 'fetch-connect'), `endpointCalls=${endpointCalls}`);
check('Web3: the policy-judged fetch kernel logged the connects', events.filter((event) => event.event === 'fetch-connect').length >= 10,
    `connects=${events.filter((event) => event.event === 'fetch-connect').length}`);
check('Web3: no token or RPC url path appears in a gateway log event',
    !JSON.stringify(events).includes(gateway.token) && !JSON.stringify(events).includes('/oracle'),
    JSON.stringify(events.filter((event) => event.event !== 'fetch-connect')).slice(0, 240));
check('Web3: an int256 answer word with a nonzero high byte is refused, not truncated',
    find('BIG_INT') === 'BIG_INT ERR_OWC_WEB3_ABI undefined', find('BIG_INT'));
check('Web3: an oversized int256 decimals word is refused, not truncated',
    find('BIG_DECIMALS') === 'BIG_DECIMALS ERR_OWC_WEB3_ABI undefined', find('BIG_DECIMALS'));
check('Web3: a future-dated aggregator round is refused, not reported fresh',
    find('FUTURE_ROUND') === 'FUTURE_ROUND ERR_OWC_WEB3_ABI undefined', find('FUTURE_ROUND'));
check('Web3: a future-dated REST oracle timestamp is refused, not reported fresh',
    find('FUTURE_HTTP') === 'FUTURE_HTTP ERR_OWC_WEB3_SHAPE undefined', find('FUTURE_HTTP'));
check('Web3: the explicit staleness flag stays advisory on an in-skew round',
    find('ORACLE_STALE') === 'ORACLE_STALE true' && find('ORACLE').includes('false'));
check('Web3: no URL, token or fixture credential appears in an error line',
    !text.includes(gateway.token) && !/user:pass/.test(text));
try {
    await gateway.close();
} finally {
    web.closeAllConnections();
    await new Promise<void>((resolve) => web.close(() => resolve()));
    fixture.closeAllConnections();
    await new Promise<void>((resolve) => fixture.close(() => resolve()));
}
if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
