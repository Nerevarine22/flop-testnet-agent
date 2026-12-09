import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWizard, registrationLimit } from '../wizard.mjs';
import { chooseWallet, selectedWallet, attachSigner, encryptedBackup, signingPair } from '../wizard-wallet.mjs';
import { Keyring } from '@polkadot/keyring';
import { ed25519Did } from '../identity.mjs';
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto';

test('encrypted imports match the selected address, preserve its DID and cannot replace an existing signer', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-import-')), cwd = process.cwd();
  const vars = ['FLOP_ADDRESS','FLOP_DID','FLOP_KEYSTORE','FLOP_ED25519_SEED'];
  const previous = vars.map(k => process.env[k]);
  vars.forEach(k => delete process.env[k]);
  t.after(() => {
    process.chdir(cwd);
    vars.forEach((k,i) => { if (previous[i] !== undefined) process.env[k] = previous[i]; });
    rmSync(dir, { recursive: true, force: true });
  });
  await cryptoWaitReady();
  for (const type of ['ed25519','sr25519']) {
    const root = join(dir, type);
    mkdirSync(root); process.chdir(root);
    const ring = new Keyring({ type });
    const pair = ring.createFromUri(mnemonicGenerate());
    const address = pair.address, keyfile = pair.toJson('test-only-password');
    pair.lock();
    const input = { mode: 'existing', address, did: 'did:key:z6Mkfixture' };
    if (type === 'ed25519') await chooseWallet({ ...input, keyfile });
    else {
      await chooseWallet(input);
      assert.throws(() => attachSigner({ address, keyfile: { ...keyfile, address: ring.createFromUri(mnemonicGenerate()).address } }));
      assert.equal(selectedWallet().keyfile, '');
      attachSigner({ address, keyfile });
    }
    const wallet = selectedWallet();
    assert.equal(wallet.did, input.did);
    assert.equal(encryptedBackup(wallet).encoded, keyfile.encoded);
    const signer = await signingPair(wallet, 'test-only-password');
    assert.equal(signer.address, address);
    assert.equal(signer.type, type); signer.lock();
    assert.throws(() => attachSigner({ address, keyfile }));

    for (const previewFirst of [true, false]) {
      const folder = join(root, previewFirst ? 'preview' : 'direct');
      mkdirSync(folder);
      process.chdir(folder);
      if (previewFirst) {
        await assert.rejects(chooseWallet({ mode: 'existing', address }), /Import the matching wallet key/);
        // Profiles saved by earlier versions can still attach the original signer.
        mkdirSync('data');
        writeFileSync('data/wizard-wallet.json', JSON.stringify({ address }));
        const preview = selectedWallet();
        assert.equal(preview.did, '');
        assert.equal(preview.keyType, undefined);
        attachSigner({ address, keyfile });
      } else {
        await chooseWallet({ mode: 'existing', address, keyfile });
      }
      const connected = selectedWallet();
      assert.equal(connected.address, address);
      assert.equal(connected.keyType, type);
      assert.equal(connected.did, type === 'ed25519' ? ed25519Did(pair.publicKey) : '');
    }
  }
});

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
    plan: async (_api, address, name, stakeFlop) => ({ address, name, stakeFlop, funded, available: '12', required: '10.014', estimatedFeeFlop: fee, callHex: '0x01', tx: {} }),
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

test('registration tolerates fee drift only within the displayed and confirmed limit', async () => {
  const quote = { estimatedFeeFlop: '0.00214125066', available: '12', required: '10.01214125066', funded: true, callHex: '0x01' };
  assert.equal(registrationLimit(quote), '0.0021626631666');
  assert.equal(registrationLimit({ ...quote, available: quote.required }), quote.estimatedFeeFlop);
  assert.equal(registrationLimit({ ...quote, estimatedFeeFlop: '0.1' }), '0.1001');
  assert.equal(registrationLimit({ ...quote, available: '10.012141250660000001' }), '0.002141250660000001');
  let changes = {}, unlocked = 0, sent = 0;
  const run = createWizard({
    connect: async () => ({}), getWallet: () => ({ address: 'wallet' }), getRecord: () => null,
    plan: async (_, address, name, stakeFlop) => ({ address, name, stakeFlop, ...quote, ...changes }),
    unlock: async () => { unlocked++; return { lock() {} }; }, submit: async () => { sent++; }
  });
  async function attempt(delta, override = {}) {
    changes = {};
    const { id, feeLimit } = await run('preview', { name: 'bob' });
    changes = delta;
    return run('submit', { id, feeLimit, confirm: true, ...override });
  }
  await assert.rejects(attempt({ estimatedFeeFlop: '0.002162663166600001' }), /above your approved limit/);
  await assert.rejects(attempt({ estimatedFeeFlop: '0.00215' }, { feeLimit: '1' }), /above your approved limit/);
  await assert.rejects(attempt({ estimatedFeeFlop: '0.00215' }, { feeLimit: undefined }), /above your approved limit/);
  await assert.rejects(attempt({ funded: false }), /Available balance/);
  await assert.rejects(attempt({ callHex: '0x02' }), /details changed/);
  assert.equal(unlocked, 0);
  await attempt({ estimatedFeeFlop: '0.002141828798561966' });
  await attempt({ estimatedFeeFlop: '0.00214' });
  assert.equal(sent, 2);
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
