/*
 * Bounded host-side regression checks for the udx-native Node-API shim's edge states that the
 * in-container hyperswarm witness cannot reach: a stream destroyed while an ack is deferred,
 * an OWCU DATA frame larger than the UDX realloc buffer, and frames past the payload bound.
 *
 * No container, gateway, browser or installed npm package is involved: createAddon() is driven
 * over an in-memory UDP hub with the same four-operation surface NAPI_HOST.udp supplies.
 * Gate floor: 5 CHECK PASS lines on success.
 */
import { createAddon } from '../src/napi/udx-native/index.ts';
import { MAX_FRAME_PAYLOAD, TYPE_DATA, buildFrame } from '../src/napi/udx-native/frames.ts';

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
    console.log(`CHECK ${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : ' -- ' + detail}`);
    if (!ok) failures.push(name);
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Endpoint {
    id: number;
    port: number;
    address: string;
    family: string;
    onMessage: (bytes: Uint8Array, address: string, port: number) => void;
}
class Hub {
    readonly endpoints = new Map<number, Endpoint>();
    private nextId = 1;
    private nextPort = 41000;
    bind = (family: string, address: string, port: number, onMessage: Endpoint['onMessage']): Endpoint => {
        const endpoint: Endpoint = { id: this.nextId++, port: port || this.nextPort++, address, family, onMessage };
        this.endpoints.set(endpoint.id, endpoint);
        return endpoint;
    };
    send = (): boolean => true;
    close = (endpoint: Endpoint): void => { this.endpoints.delete(endpoint.id); };
    inject(port: number, bytes: Uint8Array): void {
        const receiver = [...this.endpoints.values()].find((entry) => entry.port === port);
        if (receiver !== undefined) receiver.onMessage(bytes, '127.0.0.1', port);
    }
}
const hub = new Hub();
const binding = createAddon({ Buffer, udp: hub } as never) as Record<string, (...args: unknown[]) => unknown>;
const udxHandle = new Uint8Array(64);
binding.udx_napi_init(udxHandle, new Uint8Array(69632));
const socketHandle = new Uint8Array(128);
const socketEvents: string[] = [];
const socketCtx = {};
binding.udx_napi_socket_init(
    udxHandle, socketHandle, socketCtx,
    (id: number) => socketEvents.push('onsend ' + id),
    (len: number) => { socketEvents.push('onmessage ' + len); return new Uint8Array(69632); },
    () => socketEvents.push('onclose'),
    () => new Uint8Array(69632)
);
const port = binding.udx_napi_socket_bind(socketHandle, 0, '0.0.0.0', 4, 0) as number;
check('in-memory UDP hub binds a socket for the shim', typeof port === 'number' && port >= 41000, `port=${port}`);

function makeStream(id: number, remoteId: number): { handle: Uint8Array; events: string[] } {
    const handle = new Uint8Array(256);
    const events: string[] = [];
    binding.udx_napi_stream_init(
        udxHandle, handle, id, 0, {},
        (read: number) => { events.push('ondata ' + read); return new Uint8Array(69632); },
        (read: number) => events.push('onend ' + read),
        () => events.push('ondrain'),
        (rid: number) => events.push('onack ' + rid),
        (rid: number) => events.push('onsend ' + rid),
        (len: number) => { events.push('onmessage ' + len); return new Uint8Array(69632); },
        (err: unknown) => events.push('onclose ' + ((err as { code?: string } | null)?.code ?? err ?? 0)),
        () => 0,
        () => events.push('remotechanged'),
        () => new Uint8Array(69632),
        () => new Uint8Array(69632)
    );
    binding.udx_napi_stream_recv_start(handle, new Uint8Array(69632));
    binding.udx_napi_stream_connect(handle, socketHandle, remoteId, port, '127.0.0.1', 4);
    return { handle, events };
}

/* (1) A destroy in the same macrotask as a write must not cancel the deferred ack. */
const destroyed = makeStream(11, 22);
binding.udx_napi_stream_write(destroyed.handle, new Uint8Array(32), 7, new Uint8Array(3));
binding.udx_napi_stream_destroy(destroyed.handle);
await sleep(30);
check('write-then-destroy still fires the deferred ack before close',
    destroyed.events.includes('onack 7') && destroyed.events.includes('onclose 0'), destroyed.events.join(','));

/* (2) A frame larger than the JS realloc buffer is delivered, not swallowed by a RangeError. */
const big = makeStream(33, 44);
hub.inject(port, buildFrame(TYPE_DATA, 33, 44, 1, new Uint8Array(70000)));
await sleep(30);
check('a 70000-byte DATA frame reaches ondata without a swallowed RangeError',
    big.events.includes('ondata 70000'), big.events.join(','));

/* (3) A frame past the payload bound fails visibly at the receiver. */
const over = makeStream(55, 66);
hub.inject(port, buildFrame(TYPE_DATA, 55, 66, 1, new Uint8Array(MAX_FRAME_PAYLOAD + 1)));
await sleep(30);
check('an over-bound inbound frame closes the stream with a named error',
    over.events.includes('onclose ERR_OWC_UDX_FRAME_TOO_LARGE'), over.events.join(','));

/* (4) The sender refuses the same bound before an ack can fire. */
const sender = makeStream(77, 88);
binding.udx_napi_stream_write(sender.handle, new Uint8Array(32), 9, new Uint8Array(MAX_FRAME_PAYLOAD + 1));
await sleep(30);
check('an over-bound write closes the stream with a named error and no ack',
    sender.events.includes('onclose ERR_OWC_UDX_FRAME_TOO_LARGE') && !sender.events.includes('onack 9'), sender.events.join(','));

if (failures.length > 0) { console.error(`${failures.length} checks failed`); process.exit(1); }
console.log('all checks passed');
