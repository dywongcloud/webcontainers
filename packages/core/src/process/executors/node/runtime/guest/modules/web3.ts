/**
 * Guest-side Web3 support: a bounded, chain-agnostic JSON-RPC 2.0 client for blockchain RPC nodes
 * (chain-agnostic; Ethereum and Solana fixtures witness the method shapes) and blockchain-oracle reads (a Chainlink-style aggregator's
 * latestRoundData()/decimals() through eth_call, and a strict REST oracle shape).
 *
 * It is one bootstrap-scope built-in factory, BF['owc:internal/web3'], reached with require('owc:internal/web3').
 * Plain ES2015-style JavaScript (var, functions, typed arrays), ASCII only, no BigInt. Every call
 * goes through the existing 'http.fetch' capability, so the pure decideRoute still selects browser
 * or gateway from explicit process inputs, the gateway still judges the resolved address and every
 * redirect hop, and NO new wire frame, capability, endpoint or policy rule is added. No ambient
 * state: the id counter and every bound live inside the factory instance. No URL, header, token or
 * RPC credential is ever put in an error message or a log line; errors are fixed-text errno shapes.
 *
 * Scope: single calls, bounded batches and ID correlation; strict JSON-RPC 2.0 envelopes; bounded
 * responses and timeouts; fixed ABI selectors for two Chainlink aggregator views; explicit
 * staleness bounds. NOT claimed: SDK compatibility (ethers/viem/@solana/web3.js), signing,
 * broadcasting, WebSocket subscriptions, keccak256/secp256k1 attestation verification, on-chain
 * price authenticity, or any public mainnet RPC endpoint witness.
 */
export const SRC = String.raw`
BF['owc:internal/web3'] = function () {
  var MAX_URL = 2048;
  var MAX_METHOD = 96;
  var MAX_BATCH = 20;
  var MAX_REQUEST_BYTES = 1024 * 1024;
  var MAX_RESPONSE_BYTES = 1024 * 1024;
  var MAX_ANSWER_BASE64 = 4 * Math.ceil(MAX_RESPONSE_BYTES / 3);
  var MAX_AGE_SEC = 31536000;
  var DEFAULT_AGE_SEC = 86400;
  var MAX_FUTURE_SKEW_SEC = 60;
  var LATEST_ROUND_DATA = '0xfeaf968c';
  var DECIMALS = '0x313ce567';
  var HEX = /^[0-9a-fA-F]+$/;
  var METHOD = /^[A-Za-z0-9_]+$/;
  var BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
  var nextId = 1;

  function fail(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }
  function transport() { return fail('ERR_OWC_WEB3_TRANSPORT', 'the rpc endpoint could not be reached'); }
  function shape() { return fail('ERR_OWC_WEB3_SHAPE', 'the rpc request or answer has an invalid shape'); }
  function rpcError(code) {
    var e = fail('ERR_OWC_WEB3_RPC', 'json-rpc error ' + code);
    e.rpcCode = code;
    return e;
  }
  function abi() { return fail('ERR_OWC_WEB3_ABI', 'the oracle answer has an invalid abi shape'); }
  function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  function field(source, key) {
    if (!isObject(source)) return undefined;
    return Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined;
  }
  function bytesOf(value) { return Buffer.from(value, 'utf8'); }
  function b64(bytes) { return bytes.toString('base64'); }
  function unb64(text) { return Buffer.from(text, 'base64'); }
  function nowSec() { return Math.floor(Date.now() / 1000); }

  function optionsOf(value) {
    if (value === undefined || value === null) value = {};
    if (!isObject(value)) return null;
    var timeoutMs = field(value, 'timeoutMs');
    var maxAgeSec = field(value, 'maxAgeSec');
    if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 300000)) return null;
    if (maxAgeSec !== undefined && (typeof maxAgeSec !== 'number' || !Number.isInteger(maxAgeSec) || maxAgeSec <= 0 || maxAgeSec > MAX_AGE_SEC)) return null;
    return { timeoutMs: timeoutMs === undefined ? 300000 : Math.trunc(timeoutMs), maxAgeSec: maxAgeSec === undefined ? DEFAULT_AGE_SEC : maxAgeSec };
  }
  function urlOf(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_URL || /[\r\n\0]/.test(value)) return null;
    var u;
    try { u = new URL(value); } catch (e) { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username !== '' || u.password !== '') return null;
    return value;
  }
  function methodOf(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_METHOD && METHOD.test(value) ? value : null;
  }
  function envelope(method, params, id) {
    var out = { jsonrpc: '2.0', id: id, method: method };
    if (params !== undefined) out.params = params;
    return out;
  }
  function timed(promise, ms) {
    var timer;
    var limit = new Promise(function (_resolve, reject) {
      timer = setTimeout(function () { reject(fail('ETIMEDOUT', 'the rpc call timed out')); }, ms);
    });
    return Promise.race([promise, limit]).then(function (value) {
      clearTimeout(timer);
      return value;
    }, function (error) {
      clearTimeout(timer);
      throw error;
    });
  }

  function readAnswer(result, id, maxBytes) {
    if (!isObject(result)) throw transport();
    if (result.status !== 200) throw transport();
    var text = result.body;
    if (typeof text !== 'string' || text.length === 0 || text.length > maxBytes || !BASE64.test(text)) throw transport();
    var bytes = unb64(text);
    if (bytes.length > MAX_RESPONSE_BYTES) throw shape();
    var parsed;
    try { parsed = JSON.parse(bytes.toString('utf8')); } catch (e) { throw shape(); }
    if (!isObject(parsed)) throw shape();
    if (parsed.jsonrpc !== '2.0' || parsed.id !== id) throw shape();
    var error = field(parsed, 'error');
    if (error !== undefined) {
      if (!isObject(error)) throw shape();
      var code = field(error, 'code');
      if (typeof code !== 'number' || !Number.isInteger(code)) throw shape();
      throw rpcError(code);
    }
    if (!Object.prototype.hasOwnProperty.call(parsed, 'result')) throw shape();
    return parsed.result;
  }

  /* One chain-agnostic JSON-RPC call. The gateway decides the route; no retries and no fallback. */
  function rpc(url, method, params, options) {
    var target = urlOf(url);
    var name = methodOf(method);
    var opts = optionsOf(options);
    if (target === null || name === null || opts === null) return Promise.reject(shape());
    if (params !== undefined && !Array.isArray(params)) return Promise.reject(shape());
    var id = nextId++;
    var env = envelope(name, params, id);
    var text;
    try { text = JSON.stringify(env); } catch (e) { return Promise.reject(shape()); }
    if (bytesOf(text).length > MAX_REQUEST_BYTES) return Promise.reject(shape());
    var payload = {
      url: target, method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: b64(bytesOf(text))
    };
    return timed(callOp('http.fetch', payload).then(function (result) {
      return readAnswer(result, id, MAX_ANSWER_BASE64);
    }, function () { throw transport(); }), opts.timeoutMs);
  }

  /* Bounded batch with ID correlation: results come back in the caller's order, never as received. */
  function batch(url, calls, options) {
    var target = urlOf(url);
    var opts = optionsOf(options);
    if (target === null || opts === null || !Array.isArray(calls) || calls.length === 0 || calls.length > MAX_BATCH) return Promise.reject(shape());
    var envs = [];
    var ids = [];
    for (var i = 0; i < calls.length; i++) {
      var name = methodOf(field(calls[i], 'method'));
      var params = field(calls[i], 'params');
      if (name === null || (params !== undefined && !Array.isArray(params))) return Promise.reject(shape());
      var id = nextId++;
      ids.push(id);
      envs.push(envelope(name, params, id));
    }
    var text;
    try { text = JSON.stringify(envs); } catch (e) { return Promise.reject(shape()); }
    if (bytesOf(text).length > MAX_REQUEST_BYTES) return Promise.reject(shape());
    var payload = {
      url: target, method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: b64(bytesOf(text))
    };
    return timed(callOp('http.fetch', payload).then(function (value) {
      if (!isObject(value) || value.status !== 200) throw transport();
      var raw = value.body;
      if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_ANSWER_BASE64 || !BASE64.test(raw)) throw transport();
      var bytes = unb64(raw);
      if (bytes.length > MAX_RESPONSE_BYTES) throw shape();
      var list;
      try { list = JSON.parse(bytes.toString('utf8')); } catch (e) { throw shape(); }
      if (!Array.isArray(list) || list.length !== envs.length) throw shape();
      var byId = Object.create(null);
      for (var j = 0; j < list.length; j++) {
        var entry = list[j];
        if (!isObject(entry) || entry.jsonrpc !== '2.0' || typeof entry.id !== 'number') throw shape();
        if (Object.prototype.hasOwnProperty.call(byId, String(entry.id))) throw shape();
        byId[String(entry.id)] = entry;
      }
      var out = [];
      for (var k = 0; k < ids.length; k++) {
        var found = byId[String(ids[k])];
        if (found === undefined) throw shape();
        var error = field(found, 'error');
        if (error !== undefined) {
          if (!isObject(error) || typeof field(error, 'code') !== 'number') throw shape();
          throw rpcError(field(error, 'code'));
        }
        if (!Object.prototype.hasOwnProperty.call(found, 'result')) throw shape();
        out.push(found.result);
      }
      return out;
    }, function () { throw transport(); }), opts.timeoutMs);
  }

  /* ABI words: 32-byte big-endian, values bounded by Number.MAX_SAFE_INTEGER. */
  function hexOf(bytes) {
    var out = '0x';
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] + 256).toString(16).slice(1);
    return out;
  }
  function word(bytes, offset) {
    if (offset + 32 > bytes.length) throw abi();
    /* Refuse any magnitude beyond the low 64 bits; never silently truncate an int256. */
    for (var z = 0; z < 24; z++) if (bytes[offset + z] !== 0) throw abi();
    var hi = 0;
    for (var i = 0; i < 4; i++) hi = hi * 256 + bytes[offset + 24 + i];
    var lo = 0;
    for (var j = 0; j < 4; j++) lo = lo * 256 + bytes[offset + 28 + j];
    if (hi > 2097151) throw abi(); /* hi <= 2097151 keeps the value <= Number.MAX_SAFE_INTEGER */
    return hi * 4294967296 + lo;
  }
  function hexBytes(value) {
    if (typeof value !== 'string' || value.length < 2 || value.slice(0, 2).toLowerCase() !== '0x') throw abi();
    var rest = value.slice(2);
    if (rest.length === 0 || rest.length % 2 !== 0 || !HEX.test(rest)) throw abi();
    var out = new Uint8Array(rest.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(rest.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  function ethCall(url, to, selector, options) {
    return rpc(url, 'eth_call', [{ to: to, data: selector }, 'latest'], options).then(function (value) {
      return hexBytes(value);
    });
  }

  /*
   * Chainlink-style aggregator read. The two selectors are public ABI constants; no hashing is
   * performed. Trust is in the policy-judged RPC endpoint, NOT in a cryptographic attestation.
   */
  function oracle(url, aggregator, options) {
    var opts = optionsOf(options);
    if (typeof aggregator !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(aggregator) || opts === null) return Promise.reject(shape());
    var to = aggregator.toLowerCase();
    return ethCall(url, to, LATEST_ROUND_DATA, options).then(function (roundBytes) {
      if (roundBytes.length !== 160) throw abi();
      if (roundBytes[32] >= 128) throw abi(); /* a negative int256 answer is not witnessed */
      for (var k = 0; k < 24; k++) if (roundBytes[k] !== 0 || roundBytes[96 + k] !== 0 || roundBytes[128 + k] !== 0) throw abi();
      var answer = word(roundBytes, 32);
      var roundId = word(roundBytes, 0);
      var updatedAt = word(roundBytes, 96);
      var answeredInRound = word(roundBytes, 128);
      word(roundBytes, 64); /* startedAt is bounded too, even though it is not returned */
      return ethCall(url, to, DECIMALS, options).then(function (decimalsBytes) {
        if (decimalsBytes.length !== 32) throw abi();
        var decimals = word(decimalsBytes, 0);
        if (decimals > 36) throw abi();
        var age = nowSec() - updatedAt;
        if (age < -MAX_FUTURE_SKEW_SEC) throw abi(); /* a future-dated round is refused, not fresh */
        return {
          answer: answer, decimals: decimals, roundId: roundId, updatedAt: updatedAt,
          answeredInRound: answeredInRound, stale: age > opts.maxAgeSec, ageSec: age,
          raw: hexOf(roundBytes)
        };
      });
    });
  }

  /* Strict REST oracle shape. No signature verification or attestation is claimed. */
  function oracleHttp(url, options) {
    var target = urlOf(url);
    var opts = optionsOf(options);
    if (target === null || opts === null) return Promise.reject(shape());
    var payload = { url: target, method: 'GET', headers: { accept: 'application/json' }, body: null };
    return timed(callOp('http.fetch', payload).then(function (value) {
      if (!isObject(value) || value.status !== 200 || typeof value.body !== 'string' || value.body.length > MAX_ANSWER_BASE64 || !BASE64.test(value.body)) throw transport();
      var bytes = unb64(value.body);
      if (bytes.length > MAX_RESPONSE_BYTES) throw shape();
      var parsed;
      try { parsed = JSON.parse(bytes.toString('utf8')); } catch (e) { throw shape(); }
      if (!isObject(parsed)) throw shape();
      var price = field(parsed, 'price');
      var timestamp = field(parsed, 'timestamp');
      var source = field(parsed, 'source');
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 ||
          typeof timestamp !== 'number' || !Number.isInteger(timestamp) || timestamp < 0 || timestamp > 9007199254740991 ||
          typeof source !== 'string' || source.length === 0 || source.length > 128) throw shape();
      var age = nowSec() - timestamp;
      if (age < -MAX_FUTURE_SKEW_SEC) throw shape(); /* a future-dated timestamp is refused */
      return { price: price, timestamp: timestamp, source: source, stale: age > opts.maxAgeSec, ageSec: age };
    }, function () { throw transport(); }), opts.timeoutMs);
  }

  return {
    rpc: rpc, batch: batch, oracle: oracle, oracleHttp: oracleHttp,
    constants: { LATEST_ROUND_DATA: LATEST_ROUND_DATA, DECIMALS: DECIMALS, MAX_BATCH: MAX_BATCH, MAX_RESPONSE_BYTES: MAX_RESPONSE_BYTES },
    VERSION: 1
  };
};
`;
