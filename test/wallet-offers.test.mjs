import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAddress } from '@polkadot/util-crypto';
import { computeChannel } from '@flop-labs/sdk';
import { eligibleRoutes, findWalletOffer, rankMiners } from '../wallet-offers.mjs';
import { Refusal } from '../gateway.mjs';

const account = n => encodeAddress(new Uint8Array(32).fill(n));
const payer = account(1), miner = account(2), hash = '0x' + 'ab'.repeat(32);
const route = { miner, enclaveKey: hash, model: 'test', minEscrowRaw: '5', expiresAt: 2000 };
const model = { id: 'test', 'x-flop': { model_hash: hash, decode_policy_hash: hash,
  price_sources: [miner, payer].map(miner_address => ({ miner_address, expires_at: new Date(1800).toISOString() })) } };
const input = { prompt: ' Explain finality. ', cap: '0.5', endpoint: 'https://example.org', miner: payer };

test('rank independent paid outcomes for the same miner and model, fail closed on poor or missing history', async () => {
  const routes = [miner, account(3), account(4)].map(miner => ({ miner, modelHash: hash }));
  const read = async miner => {
    const count = miner === account(3) ? 5 : miner === account(4) ? 3 : 4;
    const rows = Array.from({ length: 5 }, (_, i) => ({ miner, agent: payer, modelHash: hash,
      channelId: '0x' + String(i).padStart(64, '0'), observationHead: 'finalized',
      settlement: { event: 'computeChannel.Settled', extrinsicHash: hash }, minerPaid: '1',
      status: i < count ? 'settled' : 'timedout', paymentStatus: i < count ? 'PAID' : 'REFUNDED' }));
    return [...rows, rows[0], { ...rows[0], channelId: hash, observationHead: 'pending' },
      { ...rows[0], channelId: hash, modelHash: 'different' }, { ...rows[0], channelId: hash, status: 'open', paymentStatus: 'LOCKED' }];
  };
  const result = await rankMiners(routes, read);
  assert.deepEqual(result.map(r => [r.miner, r.history.paid, r.history.completed]), [[account(3),5,5],[miner,4,5]]);
  await assert.rejects(rankMiners(routes, async () => []), /history filter/);
  await assert.rejects(rankMiners(routes, async () => { throw Error(); }), /Cannot verify/);
});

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

test('network-wide SDK fee limit stops discovery after one preview', async () => {
  let previews = 0;
  const route = { validUntil: Date.now() + 60000 };
  await assert.rejects(findWalletOffer(input, payer, async () => {
    previews++;
    throw new computeChannel.FeeMultiplierExceededError(51n * 10n ** 18n, 50n * 10n ** 18n);
  }, async () => [route, route]), /51x exceeds the SDK limit of 50x/);
  assert.equal(previews, 1);
});

test('invalid budgets stop before discovery and high fees surface without submission', async () => {
  await assert.rejects(findWalletOffer({ ...input, cap: '0' }, payer, null, null), /positive/);
  await assert.rejects(findWalletOffer(input, payer, null, async () => []), /No current/);
  await assert.rejects(findWalletOffer(input, payer, async () => {
    throw Object.assign(new Refusal('Fee exceeds balance'), { openingFee: 2n });
  }, async () => [{ validUntil: Date.now() + 60000 }]), /Fee exceeds balance/);
});
