/**
 * JavaScript replacement for the Node-API binding of udx-native 1.22.3
 * (binding.cc:1743-1836), served by process.dlopen for udx-native.node.
 *
 * createAddon(NAPI_HOST) returns the binding's 33 functions, 7 sizes, 23 offsets,
 * 2 libuv flags and 4 BBR states. No Node built-in, no WASM engine, no native
 * code: the shim uses only host.udp (bind/send/close/lookup), host.Buffer and guest
 * setTimeout. See runtime.ts for the transport and frames.ts for the REAL native
 * UDX 20-byte packet header (libudx 8092cea): a native udx-native peer can talk
 * to this shim over the policy-judged gateway UDP association. Bounded ceilings
 * remain: no BBR congestion control, pacing/RTO retransmits of our own DATA, MTU
 * probing, zero-window probes, relay/keepalive timers or path migration. A public
 * DHT over the internet, holepunching and relaying are not claimed by this shim.
 */
import { NUMERIC_EXPORTS } from './constants';
import { createFunctions } from './runtime';
import type { NapiHost } from './state';

export function createAddon(host: NapiHost): object {
    return { ...NUMERIC_EXPORTS, ...createFunctions(host) };
}
