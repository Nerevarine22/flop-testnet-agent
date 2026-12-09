import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAddress } from '@polkadot/util-crypto';
import { checkDirect, directInput } from '../direct-network.mjs';
import { createOrders } from '../direct-orders.mjs';
import { FinalizedTransactionError } from '@flop-labs/sdk';
import { guardedRuntime, describeFailure, guardEstimate, rejectedOpening, signOpening } from '../wallet-guard.mjs';

const key = new Uint8Array(32).fill(9), address = encodeAddress(key);
const miner = encodeAddress(new Uint8Array(32).fill(3));
const task = { miner, model: 'fixture/test', endpoint: 'https://miner.example.org', prompt: 'Summarize my notes.', cap: '0.02' };
const channelId = '0x' + 'ab'.repeat(32);
const tick = () => new Promise(resolve => setImmediate(resolve));

function openingFixture() {
  const offer = { miner, nonce: 2n ** 60n + 1n, expiry: 105n };
  const order = { signedOffer: { offer }, expires: Date.now() + 60000, validUntil: Date.now() + 60000 };
  const state = { signed: 0, reads: 0, used: false, pending: [] };
  const api = {
    query: { computeChannel: { usedOfferNonces: { key: (account, n) => {
      assert.equal(account, miner);
      assert.equal(n, offer.nonce);
      return 'key';
    } } } },
    rpc: {
      author: { pendingExtrinsics: async () => state.pending },
      chain: { getHeader: async () => ({ number: 100 }) },
      state: { getStorage: async key => {
        assert.equal(key, 'key');
        state.reads++;
        return { isSome: state.used };
      } }
    }
  };
  const tx = { async signAsync() { state.signed++; state.onSign?.(); } };
  return { state, order, offer, run: () => signOpening(api, order, tx, {}) };
}

test('latest state, expiring offers and unavailable RPC stop before signing', async () => {
  for (const used of [true, undefined]) {
    const { state, run } = openingFixture();
    state.used = used;
    await assert.rejects(run(), used ? /already been taken/ : /Could not verify/);
    assert.equal(state.signed, 0);
  }
  const { state, offer, run } = openingFixture();
  state.pending = null;
  await assert.rejects(run(), /Could not verify/);
  state.pending = [];
  offer.expiry = 101n;
  await assert.rejects(run(), /expires/);
  assert.equal(state.signed, 0);
});

test('pending opens block only the same miner and exact nonce across both call types', async () => {
  for (const method of ['openChannelWithProfiledOffer', 'openChannelWithOffer']) {
    const { state, offer, run } = openingFixture();
    const pending = (miner, nonce) => ({ method: { section: 'computeChannel', method, args: [{ miner, nonce }] } });
    state.pending = [pending(address, offer.nonce), pending(miner, offer.nonce - 1n), pending(miner, offer.nonce)];
    await assert.rejects(run(), /pending transaction/);
    assert.equal(state.signed, 0);
    state.pending.pop();
    await run();
    assert.equal(state.signed, 1);
    assert.equal(state.reads, 2);
  }
});

test('a nonce consumed during signing prevents handoff to the SDK for broadcast', async () => {
  const { state, run } = openingFixture();
  state.onSign = () => { state.used = true; };
  await assert.rejects(run(), /already been taken.*No transaction sent/);
  assert.equal(state.signed, 1);
  assert.equal(state.reads, 2);
});

test('only a finalized failure of the signed opening proves rejection', () => {
  const error = new FinalizedTransactionError('failed', '0x01', '0x02');
  assert.deepEqual(rejectedOpening(error, '0x01'), { phase: 'rejected', block: '0x02', failedTx: '0x01' });
  assert.equal(rejectedOpening(error, '0x03'), undefined);
  assert.equal(rejectedOpening(new Error('unknown'), '0x01'), undefined);
  const race = new FinalizedTransactionError('computeChannel.OfferNonceUsed: already accepted', '0x01', '0x02');
  assert.match(rejectedOpening(race, '0x01').message, /OfferNonceUsed.*fee/);
});

test('wallet guard permits one opening only and blocks SDK paid recovery', async () => {
  const stages = [];
  let opened = 0;
  const rt = guardedRuntime({ info: async () => true, open: async () => true, pause: () => true },
    async () => ++opened, patch => stages.push(patch.stage));
  await rt.chain.openChannelWithOffer({});
  await assert.rejects(rt.chain.openChannelWithOffer({}), /already used/);
  await rt.info(); await rt.open();
  assert.deepEqual(stages, ['identity','session','inference']);
  assert.throws(() => rt.pause(), /separate/);
  for (const method of ['timeout','forceSettle','expireForceOpen']) assert.throws(() => rt.chain[method](), /separate/);
  assert.equal(opened, 1);
  assert.throws(() => guardEstimate(51n, '50'), /fee rose/);
  assert.equal(describeFailure(new Error('HTTP 503 sensitive text')), 'The remote service returned HTTP 503.');
});

test('high opening and refund fees require separate approval bound to the amount and operation', async t => {
  let unlocked = 0, refunds = 0;
  const fee = '900000000000000000';
  const { orders } = fixture(t, {
    unlock: async () => { unlocked++; return { publicKey: key, lock() {} }; },
    preview: async () => ({ fee: '0.9', feeCeiling: fee, startBlock: 45 }),
    perform: async (_q, _p, save) => { save({ channelId, stage: 'inference' }); throw Error('HTTP 503'); },
    inspect: async () => refunds ? { phase: 'closed', terminal: 'TimedOutRefunded', closingTx: 'tx', openingPaid: '1' }
      : { networkState: 'Open', operation: 'timeout', finalizeFee: fee },
    finalize: async () => { refunds++; }
  });
  const { id, highFee } = await orders.quote(task);
  assert.equal(highFee, true);
  const consent = { id, confirm: true, acceptHighFee: true, reviewedFee: fee };
  await assert.rejects(orders.submit({ id, confirm: true }), /Fee protection/);
  await assert.rejects(orders.submit({ ...consent, reviewedFee: '1' }), /Fee protection/);
  assert.equal(unlocked, 0);
  await orders.submit(consent); await tick();
  const refund = { ...consent, fee, operation: 'timeout', confirmRefund: true };
  await assert.rejects(orders.finish({ ...refund, operation: 'finalize' }));
  await assert.rejects(orders.finish({ ...refund, confirmRefund: false }));
  await assert.rejects(orders.finish({ ...refund, acceptHighFee: false }));
  assert.equal(unlocked, 1);
  assert.equal((await orders.finish(refund)).terminal, 'TimedOutRefunded');
  await assert.rejects(orders.finish(refund));
  assert.equal(refunds, 1);
});

function fixture(t, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'flop-direct-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const deps = { selectOffer: async (input, payer, preview) => {
    const task = directInput(input, payer);
    return { task, details: await preview(task) };
  }, wallet: () => ({ address }), unlock: async () => ({ publicKey: key, lock() {} }),
    preview: async () => ({ fee: '0.0001', feeCeiling: '110000000000000', startBlock: 45 }),
    inspect: async () => ({}), ...overrides };
  return { orders: createOrders(directory, deps), directory, deps };
}
test('an unsent handshake can wait for refund separately, with a fresh check before another order', async t => {
  const { directory, deps } = fixture(t);
  const row = { id: 'prior', address, channelId, phase: 'unknown', stage: 'session',
    openingTx: 'opening', networkState: 'Open', timeoutBlock: 100, cap: '0.01' };
  const file = join(directory, 'direct-orders.json');
  for (const patch of [{ stage: 'inference' }, { recovery: {} }, { uncertainSettlement: true },
    { networkState: 'Settling' }, { finalizeAttempt: 'tx' }, { openingTx: null }]) {
    writeFileSync(file, JSON.stringify([{ ...row, ...patch }]));
    assert.equal(createOrders(directory, deps).list()[0].refundOnly, false);
  }
  writeFileSync(file, JSON.stringify([row]));
  let state = {}, sends = 0;
  const orders = createOrders(directory, { ...deps, inspect: async () => state,
    perform: async () => { sends++; } });
  assert.equal(orders.list()[0].refundOnly, true);
  const { id } = await orders.quote(task);
  await assert.rejects(orders.submit({ id, confirm: true }), /verify the previous channel/);
  state = { networkState: 'Open', height: 110, operation: 'timeout', finalizeFee: '10' };
  await orders.submit({ id, confirm: true });
  assert.equal(sends, 1);
  const prior = orders.list().find(r => r.id === 'prior');
  assert.equal(prior.operation, 'timeout');
  assert.equal(prior.phase, 'unknown');
  assert.equal(prior.refundOnly, true);
});

test('a higher target payout needs explicit consent before unlocking the wallet', async t => {
  let unlocked = false;
  const { orders } = fixture(t, {
    selectOffer: async () => ({ task: { ...task, address, targetPayout: true, cap: '0.588235295' },
      details: { fee: '0.01', feeCeiling: '10000000000000000', costs: { taskMinimum: '0.01' } } }),
    unlock: async () => { unlocked = true; }
  });
  const quote = await orders.quote({ prompt: task.prompt });
  await assert.rejects(orders.submit({ id: quote.id, confirm: true }), /Confirm the chosen payout/);
  assert.equal(unlocked, false);
});

test('starter target is server controlled and changed progress stops signing', async t => {
  let target = { remaining: '0.5' }, unlocked = false;
  const { orders } = fixture(t, {
    targetFor: async () => target,
    selectOffer: async input => ({ task: { ...task, address, autoEscrow: true, starterTarget: input.starterTarget },
      details: { fee: '0.01', feeCeiling: '10000000000000000' } }),
    unlock: async () => { unlocked = true; }
  });
  const quote = await orders.quote({ prompt: task.prompt, starterTarget: null });
  assert.equal(quote.starterTarget.remaining, '0.5');
  target = null;
  await assert.rejects(orders.submit({ id: quote.id, confirm: true }), /progress changed/);
  assert.equal(unlocked, false);
});

test('checking a previously paid order recovers voucher issuance without repeating the order', async t => {
  const { directory, deps } = fixture(t);
  const evidence = { payerMatches: true, blockHash: 'block', index: 9, txHash: 'hash', miner, voucherUnits: null };
  const row = { id: 'old', phase: 'paid', address, channelId, evidence };
  writeFileSync(join(directory, 'direct-orders.json'), JSON.stringify([row]));
  const orders = createOrders(directory, { ...deps, verify: async (payer, channel, event) => {
    assert.deepEqual([payer, channel, event], [address, channelId, 'block:9']);
    return { ...evidence, voucherUnits: '1000000000000000000' };
  } });
  assert.equal((await orders.check('old')).evidence.voucherUnits, '1000000000000000000');
  assert.equal(createOrders(directory, deps).list()[0].phase, 'paid');
});
test('wallet order requires consent and sends the reviewed task once across concurrent confirmations and restart', async t => {
  let calls = 0, finish;
  const wait = new Promise(r => { finish = r; });
  const { orders, directory, deps } = fixture(t, { perform: async (q, _pair, save) => {
    calls++;
    assert.equal(q.prompt, task.prompt);
    assert.equal(q.miner, miner);
    await save({ channelId, phase: 'opening' });
    await wait;
    save({ phase: 'answered', reply: 'Verified output', recovery: { claim: 'fixture', receipt: {
      completionTokens: { $n: '512' }, finishReason: 'length'
    } } });
  } });
  const { id } = await orders.quote({ ...task, maxTokens: 512 });
  await assert.rejects(orders.submit({ id, confirm: false }));
  const confirm = { id, confirm: true, password: 'not-persisted', keyfile: { encoded: 'not-persisted' }, cap: '8', prompt: 'changed' };
  await Promise.all([orders.submit(confirm), orders.submit(confirm)]);
  assert.equal(calls, 1);
  const afterRestart = createOrders(directory, deps);
  assert.equal((await afterRestart.submit(confirm)).id, id);
  const next = await afterRestart.quote(task);
  await assert.rejects(afterRestart.submit({ id: next.id, confirm: true }), /previous order/);
  finish(); await tick();
  assert.equal(orders.list()[0].phase, 'answered');
  assert.equal(orders.list()[0].reply, 'Verified output');
  assert.equal(orders.list()[0].completionTokens, '512');
  assert.equal(orders.list()[0].finishReason, 'length');
  assert.equal(orders.list()[0].maxTokens, 512);
  assert.equal(orders.list()[0].recovery, undefined);
  assert.doesNotMatch(readFileSync(join(directory, 'direct-orders.json'), 'utf8'), /not-persisted/);
});
test('wrong wallet refuses before ordering; an ambiguous funded session only performs read-only reconciliation', async t => {
  let wrong = true, paid = false, calls = 0;
  const { orders } = fixture(t, {
    unlock: async () => ({ publicKey: wrong ? new Uint8Array(32) : key, lock() {} }),
    perform: async (_q,_p,save) => { calls++; save({ channelId }); throw Error('RPC interrupted'); },
    inspect: async row => { assert.equal(row.channelId, channelId); return paid ? { phase: 'paid', evidence: { payerMatches: true } } : {}; }
  });
  const { id } = await orders.quote(task);
  await assert.rejects(orders.submit({ id, confirm: true }), /different address/);
  assert.deepEqual(orders.list(), []);
  wrong = false;
  await orders.submit({ id, confirm: true }); await tick();
  assert.equal((await orders.check(id)).phase, 'unknown');
  paid = true;
  assert.equal((await orders.check(id)).phase, 'paid');
  assert.equal(calls, 1);
});
test('unilateral settlement is pending and requires its own fee confirmation', async t => {
  let finalized = 0;
  const { orders } = fixture(t, {
    perform: async (_q,_p,save) => save({ channelId, phase: 'checking' }),
    inspect: async () => finalized ? { phase: 'paid' } : { networkState: 'Settling', finalizeFee: '123' },
    finalize: async (_r,_p,save) => { save({ finalizeAttempt: 'fixture' }); finalized++; }
  });
  const { id } = await orders.quote(task);
  await orders.submit({ id, confirm: true }); await tick();
  assert.equal((await orders.check(id)).phase, 'checking');
  await assert.rejects(orders.finish({ id, confirm: false, fee: '123' }));
  await assert.rejects(orders.finish({ id, confirm: true, fee: '9' }));
  assert.equal((await orders.finish({ id, confirm: true, fee: '123' })).phase, 'paid');
  await assert.rejects(orders.finish({ id, confirm: true, fee: '123' }));
  assert.equal(finalized, 1);
});
test('a close handoff remains unpaid until finality and cannot trigger another paid settlement', async () => {
  const row = { address, miner, channelId, phase: 'unknown', recovery: { claim: {} } };
  const rt = guardedRuntime({ close: async () => {
    assert.equal(row.closePending, true);
    throw new Error('reconciliation pending');
  } }, () => assert.fail(), patch => Object.assign(row, patch));
  await assert.rejects(rt.close(), /reconciliation pending/);
  assert.equal(row.stage, 'settlement');
  assert.equal(row.evidence, undefined);
  const ch = { agent: { toU8a: () => key }, miner: { toU8a: () => new Uint8Array(32).fill(3) },
    state: { type: 'Open' }, openedAt: 100, sla: { maxDuration: 60 } };
  const api = {
    rpc: { chain: { getFinalizedHead: async () => 'head', getHeader: async () => ({ number: { toNumber: () => 102 } }) } },
    at: async () => ({ query: { computeChannel: { channels: async () => ({ isSome: true, unwrap: () => ch }) } } }),
    tx: { computeChannel: { timeout: () => ({ paymentInfo: async () => ({ partialFee: 1n }) }) } }
  };
  const result = await checkDirect(JSON.parse(JSON.stringify(row)), async () => api);
  assert.equal(result.operation, null);
  assert.equal(result.networkState, 'Open');
  assert.equal(result.finalizeFee, null);
});

test('wrong miner, unfinalized channel or zero budget cannot establish a payment', async () => {
  assert.throws(() => directInput({ ...task, miner: address }, address));
  assert.throws(() => directInput({ ...task, cap: '0' }, address));
  assert.throws(() => directInput({ ...task, maxTokens: 51200 }, address));
  assert.throws(() => directInput({ ...task, endpoint: 'http://localhost' }, address));
  let peer = new Uint8Array(32);
  const api = { rpc: { chain: { getFinalizedHead: async () => 'head', getHeader: async () => ({ number: { toNumber: () => 80 } }) } },
    at: async () => ({ query: { computeChannel: { channels: async () => ({ isSome: true, unwrap: () => ({
      agent: { toU8a: () => key }, miner: { toU8a: () => peer }, state: { type: 'Open' }
    }) }) } } }) };
  await assert.rejects(checkDirect({ address, miner, channelId }, async () => api), /parties/);
  peer = new Uint8Array(32).fill(3);
  assert.deepEqual(await checkDirect({ address, miner, channelId }, async () => api), { networkState: 'Open', finalizeFee: null });
});
