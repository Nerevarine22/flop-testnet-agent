import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAddress } from '@polkadot/util-crypto';
import { eligibleRoutes, findWalletOffer } from '../wallet-offers.mjs';
import { Refusal } from '../gateway.mjs';

const account = n => encodeAddress(new Uint8Array(32).fill(n));
const payer = account(1), miner = account(2), hash = '0x' + 'ab'.repeat(32);
const route = { miner, enclaveKey: hash, model: 'test', minEscrowRaw: '5', expiresAt: 2000 };
const model = { id: 'test', 'x-flop': { model_hash: hash, decode_policy_hash: hash,
  price_sources: [miner, payer].map(miner_address => ({ miner_address, expires_at: new Date(1800).toISOString() })) } };
const input = { prompt: ' Explain finality. ', cap: '0.5', endpoint: 'https://example.org', miner: payer };

test('wallet discovery matches independent, live, affordable routes and pins the relay', () => {
  const routes = [route, { ...route, miner: payer }, { ...route, miner: account(3) },
    { ...route, expiresAt: 999 }, { ...route, minEscrowRaw: '6' }, { ...route, model: 'other' }];
  const result = eligibleRoutes(routes, [model], payer, 5n, 1000);
  assert.equal(result.length, 1);
  assert.equal(result[0].endpoint, 'https://chat.flop.network/api/miner-session/' + miner);
  assert.equal(result[0].validUntil, 1800);
  assert.deepEqual(eligibleRoutes(routes, [model], payer, 5n, 1800), []);
});

test('automatic selection skips an invalid offer and ignores client routing fields', async () => {
  const candidate = { ...route, validUntil: Date.now() + 60000, endpoint: 'relay' };
  const { task } = await findWalletOffer(input, payer, async task => {
    if (task.miner !== miner) throw Error('invalid signature');
    return { fee: '0.01' };
  }, async () => [{ ...candidate, miner: account(4) }, candidate]);
  assert.equal(task.miner, miner);
  assert.equal(task.endpoint, 'relay');
  assert.equal(task.prompt, 'Explain finality.');
  assert.equal(task.address, payer);
});

test('invalid budgets stop before discovery and high fees surface without submission', async () => {
  await assert.rejects(findWalletOffer({ ...input, cap: '0' }, payer, null, null), /positive/);
  await assert.rejects(findWalletOffer(input, payer, null, async () => []), /No current/);
  await assert.rejects(findWalletOffer(input, payer, async () => {
    throw Object.assign(new Refusal('Fee exceeds balance'), { openingFee: 2n });
  }, async () => [{ validUntil: Date.now() + 60000 }]), /Fee exceeds balance/);
});
