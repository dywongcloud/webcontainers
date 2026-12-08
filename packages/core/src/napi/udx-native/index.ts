/**
 * JavaScript replacement for the Node-API binding of udx-native 1.22.3
 * (binding.cc:1743-1836), served by process.dlopen for udx-native.node.
 *
 * createAddon(NAPI_HOST) returns the binding's 33 functions, 7 sizes, 23 offsets,
 * 2 libuv flags and 4 BBR states. No Node built-in, no WASM engine, no native
 * code: the shim uses only host.udp (bind/send/close), host.Buffer and guest
 * setTimeout. See runtime.ts for the transport and frames.ts for the OWCU
 * framing. Both ends of a stream are this shim: native UDX wire interop is NOT
 * claimed, and neither is a public DHT, holepunching or relaying.
 */
import { NUMERIC_EXPORTS } from './constants';
import { createFunctions } from './runtime';
import type { NapiHost } from './state';

export function createAddon(host: NapiHost): object {
    return { ...NUMERIC_EXPORTS, ...createFunctions(host) };
}
