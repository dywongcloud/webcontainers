feat: connect with remote hyperswarm nodes through a policy-judged gateway UDP association

The user's /gm task was "it should be able to connect with remote hyperswarm nodes seamlessly".
W22 reached only the in-container virtual UDP hub (`hub.ts` dropped every non-local datagram); the
gateway had TCP, DNS, FETCH and EXPOSE frames but no UDP arm, and `udx_napi_lookup` accepted IP
literals only, so HyperDHT's `suggestedIP@dnsFallback:port` bootstrap names died with EAI_NONAME.

W23 adds one authenticated `owc-gw.v1` UDP association: `Type.UdpOpen` (0x40) on an even client
stream, `Type.UdpOpened` (0xc0) with the gateway-minted local endpoint and `Type.UdpFrom` (0xc1)
with the actual remote address, port and one datagram. Client datagrams are ordinary DATA frames
under the WELCOME window/CREDIT; replies are credited when the guest consumes them. WELCOME and
describe() advertise `udp`; `Uplink.udp` is optional and the client refuses ENOTSUP when the
feature is absent. The gateway resolves the host ONCE, calls Policy.checkPort + Policy.evaluate on
the resolved addresses, reserves the destination slot and sends only to the approved address;
replies from other addresses are dropped. The virtual hub's external `sendUdp` branch keeps one
association per guest socket and destination and destroys it on close/release/uplink swap; the
local loopback path is byte-identical. `NAPI_HOST.udp.lookup` and `udx_napi_lookup` now resolve
names through the guest's gateway-aware `dns.lookup` operation.

check-remote-hyperswarm.mts (31 checks) witnesses a real gateway, a real host-side node:dgram echo
node on a private LAN literal that is NOT local to the guest hub, a narrow policy allow rule, and a
real OpenWebContainer: `A_ECHO=REMOTE_UDP_OK`, `A_FROM_OK=true`, `A_GUEST_DONE=OK`,
`B_REQUIRED=true,true`, `B_BOOT_READY=true`, `B_ANNOUNCED=true`, `B_REMOTE_PING=sent` with the
ping crossing the judged UDP route (`connects=2`, `responses=3`, `refusals=1`, `events=9`, no
token). A disallowed destination fails closed with EACCES and never reaches the echo node.

Witness: 33-suite gate 0 failed 0 held (floor 31), five tsc --noEmit clean, two-step worker build
settleIO=1, five generated checks current, W8 byte compare, staged-secret certification,
ci_status no_applicable_workflow. Final three-refuter + judge panel: `wf_dc6d1956-911` survived (2 no-refutation, 1 narrow claim-envelope REFUTED, `survives=true`); its four must-fixes are closed here.

Claim ceilings: gateway-mediated UDP to a policy-judged destination, witnessed offline against a
host-side LAN-address UDP node on a host with a non-internal IPv4 interface; NO public DHT
bootstrap reached over the internet, native UDX wire interop with remote peers, libsodium
secretstream wire interop, holepunching/NAT traversal, relayThrough/blind-relay, IPv6 UDX,
congestion control/retransmission, TTL/holepunch semantics, a claim that the shims are
total/native-equivalent, real-Chrome/:5173 (needs the two-step dist rebuild and Vite --force), SDK
compatibility, CI run id or >=95 percent corpus gate. The "UDP never leaves" boundary is scoped:
without an udp-advertising, policy-judged uplink the hub still drops non-local datagrams.
W11-W22 historical ceilings survive verbatim.

Row: connect-with-remote-hyperswarm-nodes-seamlessly

Co-Authored-By: Claude Code <noreply@anthropic.com>
