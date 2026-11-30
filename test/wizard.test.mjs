import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWizard } from '../wizard.mjs';
import { chooseWallet, selectedWallet, encryptedBackup, signingPair } from '../wizard-wallet.mjs';

test('wallet setup persists one encrypted backup and cannot replace the selected wallet', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-wizard-'));
  const cwd = process.cwd();
  process.chdir(dir);
  const names = ['FLOP_ADDRESS','FLOP_DID','FLOP_KEYSTORE','FLOP_ED25519_SEED'];
  const previous = names.map(n => process.env[n]);
  names.forEach(n => delete process.env[n]);
  t.after(() => {
    process.chdir(cwd);
    names.forEach((n, i) => { if (previous[i] !== undefined) process.env[n] = previous[i]; });
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(selectedWallet().address, '');
  await assert.rejects(chooseWallet({ mode: 'new', password: 'fixture-only' }));
  const wallet = await chooseWallet({ mode: 'new', create: true, password: 'fixture-only' });
  assert.equal(selectedWallet().address, wallet.address);
  await assert.rejects(chooseWallet({ mode: 'new', create: true, password: 'fixture-only' }));
  const backup = encryptedBackup(wallet);
  assert.equal(backup.address, wallet.address);
  assert.ok(backup.encoding.type.includes('xsalsa20-poly1305'));
  const pair = await signingPair({ keyfile: '' }, 'fixture-only', backup);
  assert.equal(pair.address, wallet.address);
  pair.lock();
});

test('registration binds one consent to the reviewed owner, call and fee', async () => {
  let fee = '0.004', broadcasts = 0, pending = null, funded = true, time = 100;
  const wizard = createWizard({
    connect: async () => ({}), getWallet: () => ({ address: 'wallet' }), getRecord: () => pending, now: () => time,
    plan: async (_api, address, name, stakeFlop) => ({ address, name, stakeFlop, funded, estimatedFeeFlop: fee, callHex: '0x01', tx: {} }),
    unlock: async () => ({ lock() {} }), submit: async () => { broadcasts++; return pending = { outcome: 'unknown' }; }
  });
  const preview = () => wizard('preview', { name: 'Atlas' });
  const submit = (id, confirm = true) => wizard('submit', { id, confirm });
  await assert.rejects(submit('not-reviewed'));
  await assert.rejects(submit((await preview()).id, false));
  const stale = await preview();
  fee = '0.005';
  await assert.rejects(submit(stale.id));
  const expired = await preview();
  time += 300001;
  await assert.rejects(submit(expired.id));
  funded = false;
  assert.equal((await preview()).id, null);
  await assert.rejects(submit(null));
  funded = true;
  const quote = await preview();
  assert.equal(broadcasts, 0);
  await submit(quote.id);
  await assert.rejects(submit(quote.id));
  await assert.rejects(preview());
  assert.equal(broadcasts, 1);
});

test('registration preview round-trips user names through the Polkadot Bytes codec', async () => {
  const { TypeRegistry } = await import('@polkadot/types');
  const { prepare } = await import('../registration-flow.mjs');
  const registry = new TypeRegistry();
  let decoded;
  const api = {
    rpc: { chain: { getFinalizedHead: async () => 'head' } },
    at: async () => ({ query: {
      agentIdentity: { agentsByOwner: async () => [] },
      system: { account: async () => ({ nonce: 0, data: { free: 0n, frozen: 0n } }) }
    } }),
    tx: { agentIdentity: { registerAgent: raw => {
      decoded = registry.createType('Bytes', raw).toUtf8();
      return { paymentInfo: async () => ({ partialFee: 1n }), method: { toHex: () => '0x01' } };
    } } },
    consts: { balances: { existentialDeposit: 1n } }
  };
  for (const name of ['bob', 'Боб', '0x01']) {
    const quote = await prepare(api, 'fixture', name, '10');
    assert.equal(decoded, name);
    assert.equal(quote.funded, false);
    assert.equal(quote.available, '0');
  }
});
