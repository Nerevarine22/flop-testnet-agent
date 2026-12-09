import test from 'node:test';
import assert from 'node:assert/strict';
import { computeChannel as sdk } from '@flop-labs/sdk';
import { encodeAddress } from '@polkadot/util-crypto';
import { relayRuntime } from '../relay-session.mjs';
import { describeFailure } from '../wallet-guard.mjs';

const miner = encodeAddress(new Uint8Array(32).fill(3));
const endpoint = 'https://chat.flop.network/api/miner-session/' + miner;
const id = new Uint8Array(32).fill(4);
const challenge = 'c'.repeat(64);

test('SDK signs the relay prefix by default, adapter authenticates the path received by the miner', async () => {
  await sdk.ready();
  const signed = [], received = [];
  // Capture the SDK request bytes without a real signer or network.
  const key = { publicKey: new Uint8Array(32), sign(bytes) {
    signed.push(JSON.parse(new TextDecoder().decode(bytes)));
    return new Uint8Array(64);
  } };
  const send = async (url, init) => {
    assert.ok(url.startsWith(endpoint + '/session/'));
    const path = url.slice(endpoint.length);
    received.push(path);
    const h = init.headers;
    const expected = sdk.sessionRequestMessage(h['x-flop-channel'], 'POST', path, init.body,
      h['x-flop-timestamp'], h['x-flop-nonce'], challenge);
    const valid = JSON.stringify(signed.at(-1)) === new TextDecoder().decode(expected);
    if (valid && path === '/session/turn') throw Error('fixture stopped after turn authentication');
    return Response.json(valid ? {} : { error: 'unauthorized' }, { status: valid ? 200 : 401 });
  };
  const headers = k => (method, path, body) => sdk.signSessionRequest(k, id, method, path, body, challenge);
  const rt = {
    open: (channel, k) => sdk.notifyMinerOpen(endpoint, channel, k.publicKey, {}, undefined, headers(k), send),
    transport(channel, k) {
      const http = new sdk.HttpSessionTransport(endpoint, 5000, { requestHeaders: headers(k), fetchImpl: send });
      http.bind(channel);
      return http;
    },
    close: (claim, k) => sdk.notifyMinerClose(endpoint, claim, {}, undefined, headers(k), send)
  };
  await assert.rejects(rt.open(id, key), /→ 401/);
  assert.equal(signed[0][3], new URL(endpoint).pathname + '/session/open');
  const fixed = relayRuntime(rt, { endpoint, miner });
  await fixed.open(id, key);
  const transport = fixed.transport(id, key);
  await assert.rejects(transport.serveTurn(new Uint8Array([1])), /fixture stopped after turn authentication/);
  await transport.recordAck({ turnIndex: 0, leafHash: id, agentSendMs: 1n, agentRecvMs: 2n,
    agentSig: id, timingStatus: 'ok', scoredLatencyMs: 1n });
  const claim = { channelId: id, finalRoot: id, aggregateGn: 1n, payable: 1n, throughTurn: 0,
    agentReceiptSig: id, claimedMeasuredRoot: id, transcriptRef: null };
  await transport.recordCheckpoint(claim);
  await fixed.close(claim, key);
  assert.deepEqual(received, ['/session/open', '/session/open', '/session/turn', '/session/ack', '/session/checkpoint', '/session/close']);
  assert.throws(() => relayRuntime(rt, { endpoint: endpoint + '/other', miner }), /destination/);
});

test('session errors preserve the status without storing response text or credentials', () => {
  const cause = new AggregateError([new Error(endpoint + '/session/open → 401 secret'), new Error('recovery')]);
  const message = describeFailure(new Error('failed', { cause }), 'session');
  assert.match(message, /session\/open returned HTTP 401/);
  assert.doesNotMatch(message, /secret|https/);
});
