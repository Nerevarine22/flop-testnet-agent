import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAddress } from '@polkadot/util-crypto';
import { d10AgentClaimMessage } from '@flop-labs/sdk';
import { createFaucetClaims, finalizedGrant } from '../faucet-claims.mjs';

const publicKey = new Uint8Array(32).fill(11), address = encodeAddress(publicKey);
const terms = { open: true, status: 'open', first: 1, refill: 10, cooldown: 86400 };
test('a saved included grant uses the exact finalized batch transfer without sending a claim', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-finality-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const txHash = '0x' + 'ab'.repeat(32), blockHash = '0x' + 'cd'.repeat(32);
  const file = join(dir, 'faucet-claim.json');
  const row = { nonce: '123', address, amount: 1, txHash, status: 'included', signature: 'fixture', submittedAt: 100 };
  writeFileSync(file, JSON.stringify(row));
  const matches = value => ({ eq: other => value === other });
  let finalized = 6, canonical = blockHash;
  const transfer = { section: 'balances', method: 'Transfer', data: [matches('faucet'), matches(address), 10n ** 18n] };
  const success = { section: 'system', method: 'ExtrinsicSuccess' };
  const events = [transfer, success];
  const connect = async () => ({
    rpc: { chain: {
      getHeader: async hash => ({ number: { toNumber: () => hash === blockHash ? 7 : finalized } }),
      getFinalizedHead: async () => 'head', getBlockHash: async () => matches(canonical),
      getBlock: async () => ({ block: { extrinsics: [{ hash: { toHex: () => txHash } }] } })
    } },
    registry: { createType: (_, value) => value },
    at: async () => ({ query: {
      system: { events: async () => events.map(event => ({
        event, phase: { isApplyExtrinsic: true, asApplyExtrinsic: matches(0) }
      })) },
      timestamp: { now: async () => ({ toNumber: () => 150 }) }
    } })
  });
  const lookup = async () => ({ ok: true, json: async () => ({ hash: txHash, blockHash }) });
  const deps = { wallet: () => ({ address }), rules: async () => ({ signer: 'faucet' }),
    claim: () => assert.fail('Unexpected faucet submission'),
    verify: (saved, signer) => finalizedGrant(saved, signer, connect, lookup) };
  const service = createFaucetClaims(dir, deps);
  const check = () => service.finality({ nonce: row.nonce });
  assert.equal((await check()).pending, true);
  finalized = 8;
  canonical = 'different';
  assert.equal((await check()).pending, true);
  canonical = blockHash;
  transfer.data[1] = matches('other recipient');
  assert.equal((await check()).pending, true);
  transfer.data[1] = matches(address);
  transfer.data[2] = 2n * 10n ** 18n;
  assert.equal((await check()).pending, true);
  transfer.data[2] = 10n ** 18n;
  assert.equal((await check()).status, 'finalized');
  const persisted = createFaucetClaims(dir, deps).current(address);
  assert.equal(persisted.pending, false);
  assert.equal(persisted.lastGrant.confirmedAt, 150);
  assert.equal(persisted.lastGrant.blockHash, blockHash);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /signature/);
});
test('a reviewed claim signs once, survives interruption and reconciles only the original nonce', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-faucet-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0, signs = 0, nonce;
  const deps = { wallet: () => ({ address }), rules: async () => terms,
    unlock: async () => ({ publicKey, lock() {}, sign(message) {
      assert.equal(message.toString(), d10AgentClaimMessage(address, nonce));
      signs++; return new Uint8Array(64).fill(12);
    } }),
    claim: async (recipient, config) => {
      calls++;
      assert.equal(recipient, address); assert.equal(config.nonce, nonce);
      assert.equal(config.sign(Buffer.from(d10AgentClaimMessage(address, nonce))), '0x' + '0c'.repeat(64));
      if (calls === 1) throw Error('response lost');
      return { success: true, amount: 1, txHash: '0x' + 'ab'.repeat(32), transferStatus: calls === 2 ? 'included' : 'finalized' };
    } };
  const ui = createFaucetClaims(dir, deps);
  ({ nonce } = await ui.preview());
  const input = { address, nonce, confirm: true, password: 'fixture-password' };
  await assert.rejects(ui.submit({ ...input, confirm: false }));
  await assert.rejects(ui.submit({ ...input, address: 'wrong' }));
  await assert.rejects(ui.submit(input), /response lost/);
  const resumed = createFaucetClaims(dir, deps);
  assert.equal((await resumed.preview()).previous.pending, true);
  assert.equal((await resumed.submit(input)).status, 'unknown');
  await assert.rejects(resumed.check({ nonce: '999' }));
  assert.equal((await resumed.check({ nonce })).status, 'included');
  const receipt = await resumed.check({ nonce });
  assert.equal(receipt.status, 'finalized'); assert.equal(receipt.signature, undefined);
  assert.equal(receipt.lastGrant.txHash, receipt.txHash);
  assert.ok(receipt.lastGrant.confirmedAt >= receipt.lastGrant.submittedAt);
  assert.equal((await resumed.submit(input)).status, 'finalized');
  assert.equal(calls, 3); assert.equal(signs, 1);
  assert.doesNotMatch(readFileSync(join(dir, 'faucet-claim.json'), 'utf8'), /fixture-password|signature/);
  const refused = createFaucetClaims(dir, { ...deps, claim: async () => ({ success: false, outcome: 'refused', reason: 'faucet_busy' }) });
  ({ nonce } = await refused.preview());
  assert.deepEqual((await refused.submit({ ...input, nonce })).lastGrant, receipt.lastGrant);
});
test('changed faucet terms or a different signing key prevent submission', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-faucet-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let open = true;
  const ui = createFaucetClaims(dir, { wallet: () => ({ address }), rules: async () => ({ ...terms, open }),
    unlock: async () => ({ publicKey: new Uint8Array(32), lock() {} }), claim: () => assert.fail('unexpected submission') });
  const draft = await ui.preview(); open = false;
  await assert.rejects(ui.submit({ ...draft, confirm: true }), /terms changed/);
  await assert.rejects(ui.preview()); open = true;
  await assert.rejects(ui.submit({ ...await ui.preview(), confirm: true }), /wallet address/);
  assert.equal(ui.current(address), null);
});
