/*
 * Bounded offline check: a shared name lookup must carry NO caller's AbortSignal across sessions.
 *
 * Two HTTP fetch requests and one TCP CONNECT join ONE slow resolver promise. The first fetch is
 * aborted deliberately; the second fetch and the TCP stream must still succeed. No external DNS:
 * the gateway's hooks.lookup is a local timer, and the destination is a loopback fixture.
 * The bearer token appears only in a header; it is never printed.
 */
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import WebSocket from 'ws';
import { newToken } from '../src/access.ts';
import { createGateway } from '../src/server.ts';
import * as P from '../src/protocol.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
	console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
	if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => boolean, ms = 8000): Promise<boolean> {
	const end = Date.now() + ms;
	while (Date.now() < end) { if (predicate()) return true; await sleep(5); }
	return predicate();
}

const local = http.createServer((req, res) => {
	res.writeHead(200, { 'content-type': 'text/plain' });
	res.end('guest');
});
local.listen(0, '127.0.0.1');
await once(local, 'listening');
const localPort = (local.address() as net.AddressInfo).port;

let lookupCalls = 0;
let lookupSettled = false;
const lookup = (host: string) => new Promise<Array<{ address: string; family: number }>>((resolve) => {
	lookupCalls++;
	setTimeout(() => { lookupSettled = true; resolve([{ address: '127.0.0.1', family: 4 }]); }, 350);
	void host;
});
const token = newToken();
const gateway = createGateway({
	token,
	policy: { allow: ['127.0.0.1:*'] },
	hooks: { lookup: lookup as unknown as typeof import('node:dns').promises.lookup },
	limits: { maxLookupsRunning: 1, maxLookupsWaiting: 8, resolveTimeoutMs: 5000 },
});
const server = http.createServer((req, res) => { if (!gateway.handleRequest(req, res)) { res.writeHead(404); res.end(); } });
server.on('upgrade', (req, socket, head) => { if (!gateway.handleUpgrade(req, socket, head)) socket.destroy(); });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const gatewayPort = (server.address() as net.AddressInfo).port;
const url = `http://slow.example:${localPort}/echo`;
const body = JSON.stringify({ method: 'GET', url, headers: [], bodyBase64: '', redirect: 'manual' });

function endpoint(abortAfterMs: number | null): Promise<{ status: number; text: string; aborted: boolean }> {
	return new Promise((resolve) => {
		const req = http.request({
			host: '127.0.0.1', port: gatewayPort, path: gateway.path + '/fetch', method: 'POST',
			headers: {
				Host: `localhost:${gatewayPort}`, Origin: `http://localhost:${gatewayPort}`,
				'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)),
				'x-owc-gateway-token': token
			}
		}, (res) => {
			let text = '';
			res.on('data', (chunk: Buffer) => { text += chunk.toString('utf8'); });
			res.on('end', () => resolve({ status: res.statusCode ?? 0, text, aborted: false }));
			res.on('error', () => resolve({ status: res.statusCode ?? 0, text: '', aborted: false }));
		});
		req.on('error', () => resolve({ status: 0, text: '', aborted: true }));
		if (abortAfterMs !== null) setTimeout(() => req.destroy(), abortAfterMs);
		req.end(body);
	});
}

class Raw {
	readonly frames: P.Frame[] = [];
	constructor(readonly ws: WebSocket) {
		ws.on('message', (data: Buffer) => {
			const frame = P.decodeFrame(new Uint8Array(data));
			if (frame !== null) this.frames.push(frame);
		});
		ws.on('error', () => {});
	}
	send(type: number, stream: number, payload?: Uint8Array | string): void {
		this.ws.send(P.encodeFrame(type, stream, payload), { binary: true });
	}
	of(stream: number, type: number): P.Frame[] { return this.frames.filter((f) => f.stream === stream && f.type === type); }
	close(): void { this.ws.close(); }
}
async function connect(): Promise<Raw> {
	const ws = new WebSocket(`ws://127.0.0.1:${gatewayPort}${gateway.path}`, [P.SUBPROTOCOL, P.TOKEN_SUBPROTOCOL_PREFIX + token], {
		headers: { Host: `localhost:${gatewayPort}`, Origin: `http://localhost:${gatewayPort}` }
	});
	const raw = new Raw(ws);
	await once(ws, 'open');
	return raw;
}

const clients: Raw[] = [];
try {
	/* One slow lookup is shared by an aborted fetch, a surviving fetch and a TCP CONNECT. */
	const aborted = endpoint(120);
	await sleep(60);
	const surviving = endpoint(null);
	const client = await connect();
	clients.push(client);
	client.send(P.Type.Connect, 2, P.encodeConnect('slow.example', localPort, 0));
	const resultA = await aborted;
	const resultB = await surviving;
	const callsAtFetchEnd = lookupCalls;
	await until(() => client.of(2, P.Type.Connected).length > 0 || client.of(2, P.Type.Fail).length > 0, 8000);
	check('shared lookup: both fetches joined ONE resolver call', callsAtFetchEnd === 1 && lookupSettled, `calls=${callsAtFetchEnd}`);
	check('aborted fetch: the first caller really gave up', resultA.aborted || resultA.status === 0, JSON.stringify(resultA));
	check('disjoint cancellation: the second caller still answers 200', resultB.status === 200 && resultB.text.includes('"status":200'), JSON.stringify(resultB).slice(0, 240));
	check('disjoint cancellation: the TCP CONNECT still reaches CONNECTED', client.of(2, P.Type.Connected).length === 1 && client.of(2, P.Type.Fail).length === 0);
	check('no lookup deadline was inherited from the aborted caller', lookupSettled && callsAtFetchEnd === 1 && lookupCalls >= 1, `total=${lookupCalls}`);

	/* A late joiner must not inherit the FIRST caller's expiry from the shared lookup. */
	{
		let lateCalls = 0;
		const lateGateway = createGateway({
			token: newToken(), policy: { allow: ['127.0.0.1:*'] },
			limits: { maxLookupsRunning: 1, maxLookupsWaiting: 8, resolveTimeoutMs: 400 },
			hooks: { lookup: (async (name: string) => {
				lateCalls++; void name;
				await sleep(300);
				return [{ address: '127.0.0.1', family: 4 }];
			}) as never }
		});
		const lateServer = http.createServer((req, res) => { if (!lateGateway.handleRequest(req, res)) { res.writeHead(404); res.end(); } });
		lateServer.listen(0, '127.0.0.1');
		await once(lateServer, 'listening');
		const latePort = (lateServer.address() as net.AddressInfo).port;
		const lateBody = JSON.stringify({ method: 'GET', url: `http://late.example:${localPort}/echo`, headers: [], bodyBase64: '', redirect: 'manual' });
		const lateToken = lateGateway.token;
		const lateRequest = (): Promise<{ status: number }> => new Promise((resolve) => {
			const req = http.request({
				host: '127.0.0.1', port: latePort, path: lateGateway.path + '/fetch', method: 'POST',
				headers: { Host: `localhost:${latePort}`, Origin: `http://localhost:${latePort}`,
					'content-type': 'application/json', 'content-length': String(Buffer.byteLength(lateBody)), 'x-owc-gateway-token': lateToken }
			}, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode ?? 0 })); });
			req.on('error', () => resolve({ status: 0 }));
			req.end(lateBody);
		});
		try {
			const first = lateRequest();
			await sleep(200);
			const late = lateRequest();
			const [a, b] = await Promise.all([first, late]);
			check('stale deadline: the first caller keeps its own budget', a.status === 200, `status=${a.status}`);
			check('stale deadline: a late joiner is served from the SAME shared lookup', b.status === 200, `status=${b.status}`);
			check('stale deadline: both callers joined ONE shared resolver', lateCalls === 1, `calls=${lateCalls}`);
		} finally {
			await lateGateway.close();
			lateServer.closeAllConnections();
			await new Promise<void>((resolve) => lateServer.close(() => resolve()));
		}
	}

} finally {
	for (const client of clients) client.close();
	await gateway.close();
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	local.closeAllConnections();
	await new Promise<void>((resolve) => local.close(() => resolve()));
}
if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
