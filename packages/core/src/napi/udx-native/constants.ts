/**
 * The numeric surface of the udx-native 1.22.3 Node-API binding exported at
 * binding.cc:1743-1836: 2 libuv flags, 4 BBR states, 23 offsets, 7 sizes.
 *
 * The JS side never reads the handle bytes except through typed-array views it
 * builds itself (lib/udx.js, lib/socket.js, lib/stream.js), so the offsets only
 * have to be distinct, 8/4/2/1-aligned for the view that reads them, and inside
 * the handle they index. The shim keeps no counters in those views: they stay
 * zero, which is what an unused socket reports.
 *
 * The handle sizes are multiples of 8 and larger than the largest offset plus
 * its widest read. The request handles are opaque scratch space for the JS
 * allocator; stream.js only uses udx_napi_stream_write_sizeof() to size one.
 */

export const UDP_IPV6ONLY = 1;
export const UDP_REUSEADDR = 2;

export const BBR_STARTUP = 0;
export const BBR_DRAIN = 1;
export const BBR_PROBE_BW = 2;
export const BBR_PROBE_RTT = 3;

/** 65536 + MAX_MESSAGE (4096), the UDX-wide message buffer lib/udx.js allocates. */
export const MESSAGE_BUFFER_SIZE = 69632;
export const MAX_MESSAGE = 4096;
/** Plausible libuv socket buffer sizes reported by the getter functions. */
export const RECV_BUFFER_SIZE = 786896;
export const SEND_BUFFER_SIZE = 9216;

export const NUMERIC_EXPORTS: Readonly<Record<string, number>> = {
    UV_UDP_IPV6ONLY: UDP_IPV6ONLY,
    UV_UDP_REUSEADDR: UDP_REUSEADDR,

    UDX_BBR_STATE_STARTUP: BBR_STARTUP,
    UDX_BBR_STATE_DRAIN: BBR_DRAIN,
    UDX_BBR_STATE_PROBE_BW: BBR_PROBE_BW,
    UDX_BBR_STATE_PROBE_RTT: BBR_PROBE_RTT,

    /* Stream handle: 256 bytes. inflight/cwnd/srtt are Uint32 views, mtu and
       the counters named *_count are Uint16 views, rto_count and bbr_state are
       Uint8 views, and the byte/packet counters are BigUint64 views. */
    offsetof_udx_stream_t_inflight: 0,
    offsetof_udx_stream_t_mtu: 4,
    offsetof_udx_stream_t_cwnd: 8,
    offsetof_udx_stream_t_srtt: 12,
    offsetof_udx_stream_t_bytes_rx: 16,
    offsetof_udx_stream_t_packets_rx: 24,
    offsetof_udx_stream_t_bytes_tx: 32,
    offsetof_udx_stream_t_packets_tx: 40,
    offsetof_udx_stream_t_rto_count: 48,
    offsetof_udx_stream_t_lifetime_rto_count: 50,
    offsetof_udx_stream_t_retransmit_count: 52,
    offsetof_udx_stream_t_fast_recovery_count: 54,
    offsetof_udx_stream_t_bbr_state: 56,

    /* Socket handle: 128 bytes, all five counters are BigUint64 views. */
    offsetof_udx_socket_t_bytes_rx: 0,
    offsetof_udx_socket_t_packets_rx: 8,
    offsetof_udx_socket_t_bytes_tx: 16,
    offsetof_udx_socket_t_packets_tx: 24,
    offsetof_udx_socket_t_packets_dropped_by_kernel: 32,

    /* UDX handle: 64 bytes, all five counters are BigUint64 views. */
    offsetof_udx_t_bytes_rx: 0,
    offsetof_udx_t_packets_rx: 8,
    offsetof_udx_t_bytes_tx: 16,
    offsetof_udx_t_packets_tx: 24,
    offsetof_udx_t_packets_dropped_by_kernel: 32,

    sizeof_udx_napi_t: 64,
    sizeof_udx_napi_socket_t: 128,
    sizeof_udx_napi_stream_t: 256,
    sizeof_udx_napi_lookup_t: 32,
    sizeof_udx_napi_interface_event_t: 32,
    sizeof_udx_socket_send_t: 32,
    sizeof_udx_stream_send_t: 32,
};
