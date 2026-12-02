import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAddress } from '@polkadot/util-crypto';
import { d10AgentClaimMessage } from '@flop-labs/sdk';
import { createFaucetClaims } from '../faucet-claims.mjs';

const publicKey = new Uint8Array(32).fill(11), address = encodeAddress(publicKey);
const terms = { open: true, status: 'open', first: 1, refill: 10, cooldown: 86400 };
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
