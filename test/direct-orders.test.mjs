import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAddress } from '@polkadot/util-crypto';
import { checkDirect, directInput } from '../direct-network.mjs';
import { createOrders } from '../direct-orders.mjs';

const key = new Uint8Array(32).fill(9), address = encodeAddress(key);
const miner = encodeAddress(new Uint8Array(32).fill(3));
const task = { miner, model: 'fixture/test', endpoint: 'https://miner.example.org', prompt: 'Summarize my notes.', cap: '0.02' };
const channelId = '0x' + 'ab'.repeat(32);
const tick = () => new Promise(resolve => setImmediate(resolve));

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
