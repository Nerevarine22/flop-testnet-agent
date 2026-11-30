import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { quoteTask, capRaw, openJournal, reconcile } from '../gateway.mjs';
import { registrationEvent } from '../registration.mjs';
import { verifyPayment, formatRaw, genesis } from '../chain.mjs';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { identity } from '../identity.mjs';

test('encrypted local wallet round-trips with its original DID-linked SS58', async () => {
  await cryptoWaitReady();
  const seed = Buffer.alloc(32, 9);
  const keys = new Keyring({ type: 'ed25519', ss58Format: 42 });
  const exported = keys.addFromSeed(seed).toJson('fixture password');
  const restored = keys.addFromJson(exported);
  assert.equal(restored.isLocked, true);
  restored.decodePkcs8('fixture password');
  assert.equal(restored.address, identity(seed).address);
});

const task = { model: 'auto', prompt: 'Summarize my notes', cap: '0.01' };
test('auto selection uses a scoped discovery match and estimates the actual messages', async () => {
  const calls = [];
  const call = async (path, body) => {
    calls.push([path, body]);
    if (path === '/models/discover') return { recommended: 'outside', models: [{ model_id: 'outside' }, { model_id: 'notes' }] };
    return { model: body.model, estimated_cost_flop: 0.002, available_miners: 1 };
  };
  const q = await quoteTask(call, ['notes'], task);
  assert.deepEqual(calls.map(([path]) => path), ['/models/discover','/models/estimate']);
  assert.equal(q.payload.model, 'notes');
  assert.deepEqual(calls[1][1].messages, [{ role: 'user', content: task.prompt }]);
  assert.equal(q.payload.max_tokens, 128);
  assert.equal(q.estimate, 0.002);
});
test('unknown or over-budget pricing and empty discovery fail closed', async () => {
  for (const cost of [null, NaN, Infinity, 0.011]) {
    await assert.rejects(quoteTask(async () => ({ model: 'm', available_miners: 1, estimated_cost_flop: cost }), ['m'], { ...task, model: 'm' }));
  }
  await assert.rejects(quoteTask(async () => ({ recommended: 'm', models: [] }), ['m'], task));
  for (const cap of ['-1', '1e2', '0.00000000001']) assert.throws(() => capRaw(cap));
});
test('a restart preserves the reservation; exact terminal amounts determine the remaining budget', t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-journal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const row = { id: 'one', cap: '0.005' };
  openJournal(dir).reserve(row, '0.01');
  const ledger = openJournal(dir);
  assert.throws(() => ledger.reserve({ ...row, id: 'two' }, '1'), /Reconcile/);
  const pending = ledger.rows[0];
  const receipt = { request_id: 'one', state: 'settled', settled_spend_raw: '3000000000000000' };
  assert.throws(() => reconcile(pending, { ...receipt, request_id: 'wrong' }));
  assert.equal(reconcile(pending, { ...receipt, settled_spend_raw: null }).pending, undefined);
  ledger.update('one', reconcile(pending, receipt));
  assert.equal(formatRaw(ledger.committed()), '0.003');
  assert.throws(() => ledger.reserve({ id: 'too-much', cap: '0.008' }, '0.01'), /remaining/);
  ledger.reserve({ id: 'two', cap: '0.007' }, '0.01');
  assert.equal(ledger.committed(), capRaw('0.01'));
});

const field = value => ({ toHex: () => value, toUtf8: () => value, eq: v => v === value, toString: () => value });
const event = (section, method, data = [], index = 1) => ({
  phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => index } }, event: { section, method, data }
});
test('registration requires matching finalized extrinsic events, owner and name', () => {
  const reg = event('agentIdentity', 'AgentRegistered', [field('id'), field('owner'), field('agent'), field('did:flop:agent')]);
  assert.equal(registrationEvent([reg], 1, 'owner', 'agent'), null);
  const events = [reg, event('system', 'ExtrinsicSuccess')];
  assert.equal(registrationEvent(events, 2, 'owner', 'agent'), null);
  assert.equal(registrationEvent(events, 1, 'other', 'agent'), null);
  assert.deepEqual(registrationEvent(events, 1, 'owner', 'agent'), { id: 'id', did: 'did:flop:agent' });
});
test('channel evidence distinguishes pooled payer, voucher source and canonical finality', async () => {
  const hash = '0x' + 'a'.repeat(64), channel = '0x' + 'b'.repeat(64);
  const owner = field('wallet');
  const credits = [field('instrument'), { eq: v => v === owner }, '17'];
  let agentSource = true, canonical = hash, issueEvent = 'Issued';
  const view = { query: {
    system: { events: async () => [event('system','ExtrinsicSuccess'), event('computeChannel','Settled',[field(channel),'19']), event('ledger',issueEvent,credits)] },
    computeChannel: { channels: async () => ({ unwrap: () => ({ state: { isClosed: true }, agent: owner, miner: field('miner') }) }) },
    ledger: { instruments: async () => ({ isSome: true, unwrap: () => ({ source: { isAgent: agentSource }, genesis: field(genesis) }) }) }
  } };
  const api = { registry: { createType: (_, v) => v }, at: async () => view, rpc: { chain: {
    getHeader: async () => ({ number: { toNumber: () => 42 } }), getBlockHash: async () => field(canonical),
    getFinalizedHead: async () => hash, getBlock: async () => ({ block: { extrinsics: [null, { method: { section: 'computeChannel' }, hash: field('tx') }] } })
  } } };
  const check = address => verifyPayment(address, channel, hash + ':1', async () => api);
  assert.equal((await check('wallet')).voucherUnits, '17');
  issueEvent = 'Credited';
  assert.equal((await check('wallet')).voucherUnits, '17');
  assert.equal((await check('different')).voucherUnits, null);
  agentSource = false;
  assert.equal((await check('wallet')).voucherUnits, null);
  canonical = channel;
  await assert.rejects(check('wallet'), /canonical/);
});
