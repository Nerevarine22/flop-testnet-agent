import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAddress } from '@polkadot/util-crypto';
import { computeChannel } from '@flop-labs/sdk';
import { createRelayCooldown, eligibleRoutes, findWalletOffer, rankMiners, starterTarget, payoutEscrow } from '../wallet-offers.mjs';
import { Refusal } from '../gateway.mjs';
import { costBreakdown, taskBudget, readChallenge, reviewedOffers } from '../direct-network.mjs';

const account = n => encodeAddress(new Uint8Array(32).fill(n));
const payer = account(1), miner = account(2), hash = '0x' + 'ab'.repeat(32);
const route = { miner, enclaveKey: hash, model: 'test', minEscrowRaw: '5', expiresAt: 2000 };
const model = { id: 'test', 'x-flop': { model_hash: hash, decode_policy_hash: hash,
  price_sources: [miner, payer].map(miner_address => ({ miner_address, expires_at: new Date(1800).toISOString() })) } };
const input = { prompt: ' Explain finality. ', cap: '0.5', endpoint: 'https://example.org', miner: payer };

test('rate limiting pauses verification across miners and never repeats a paid endpoint', async () => {
  const base = 'https://chat.flop.network/api/miner-session/' + miner + '/session/';
  let calls = 0;
  const busy = () => new Response(null, { status: 429, headers: { 'Retry-After': '4' } });
  const request = async () => ++calls === 1 ? busy() : new Response(null, { status: 200 });
  let now = 100000;
  const limit = createRelayCooldown(() => now);
  await assert.rejects(readChallenge(base + 'info-proof', {}, request, limit), { retryAt: 104000 });
  await assert.rejects(readChallenge(base + 'info', {}, request, limit), /relay rate limit/);
  await assert.rejects(readChallenge(base + 'open', {}, request, limit), /Unexpected/);
  assert.equal(calls, 1);
  now += 4000;
  assert.equal((await readChallenge(base + 'info', {}, request, limit)).status, 200);
  assert.equal(calls, 2);
  assert.throws(() => limit.hit(new Response(null, { status: 429 })), { retryAt: now + 60000 });
  assert.throws(() => limit.hit(new Response(null, { headers: { 'Retry-After': new Date(now + 90000).toUTCString() } })), { retryAt: now + 90000 });
  let previews = 0;
  const candidate = { validUntil: Date.now() + 60000 };
  await assert.rejects(findWalletOffer(input, payer, async () => {
    previews++;
    throw Error('session offer discovery HTTP 429; check indexer');
  }, async () => [candidate, candidate]), /Mailbox rate limit/);
  assert.equal(previews, 1);
});

test('recheck verifies the reviewed miner signature, expiry and unused nonce without another listing', async () => {
  await computeChannel.ready();
  const fixture = computeChannel.SessionKey.fromSeed(new Uint8Array(32).fill(23));
  const account = encodeAddress(fixture.publicKey);
  const bytes = new Uint8Array(32).fill(171);
  const offer = { miner: account, modelHash: bytes, precision: 2, enclaveKey: bytes,
    minEscrow: 1n, maxTurns: 1, maxDuration: 120n, reattestEvery: 1, capacityHint: 1, expiry: 100n, nonce: 4n };
  const minerSignature = fixture.sign(computeChannel.sessionOfferMessage(bytes, offer));
  let used = false, height = 99;
  const api = { genesisHash: { toU8a: () => bytes },
    rpc: { chain: { getFinalizedHead: async () => hash, getHeader: async () => ({ number: height }) } },
    at: async () => ({ consts: { computeChannel: { maxSettlementTurns: 10 } },
      query: { computeChannel: { usedOfferNonces: async () => ({ isSome: used }) } } }) };
  const order = { miner: account, modelHash: hash, enclave: hash, precision: 2, cap: '0.5', signedOffer: { offer, minerSignature } };
  const verify = () => reviewedOffers(api, order, { modelHash: bytes, precision: 2 });
  assert.equal((await verify())[0], order.signedOffer);
  used = true;
  await assert.rejects(verify(), /taken/);
  used = false;
  height = 100;
  await assert.rejects(verify(), /expired/);
  height = 99;
  minerSignature[0] ^= 1;
  await assert.rejects(verify(), /changed/);
});

test('starter progress uses finalized independent payments after the grant, with full precision', () => {
  const grant = { amount: 1, submittedAt: 100, confirmedAt: 150, txHash: hash };
  const terms = { first: 1, refill: 10, minimumSpend: '0.5' };
  const paid = { miner, amount: '0.200000000000000001', settledAt: 151 };
  const target = payments => starterTarget(payer, grant, terms, payments);
  assert.equal(target([]).remaining, '0.5');
  assert.equal(target([paid, { ...paid, miner: payer }, { ...paid, settledAt: 99 }]).remaining, '0.299999999999999999');
  assert.equal(target([paid, { ...paid, amount: '0.3' }]), null);
  assert.equal(starterTarget(payer, { ...grant, amount: 10 }, terms, []), null);
  assert.throws(() => target([{ ...paid, settledAt: 130 }]), /uncertain/);
  assert.throws(() => starterTarget(payer, grant, terms, [], [{ phase: 'paid' }]), /history/);
});

test('target pricing rounds up the net payout, skips oversized routes and counts opening fees', async () => {
  const escrow = payoutEscrow('0.5', 850n);
  assert.equal(escrow, '0.588235295');
  assert.equal(payoutEscrow('0.25', 850n), '0.294117648');
  assert.throws(() => payoutEscrow('0.5', null), /share/);
  const first = { prompt: input.prompt, starterTarget: { remaining: '0.5' } };
  const routes = ['3500000000000000000', '10000000000000000'].map(minimum =>
    ({ minimum, validUntil: Date.now() + 60000 }));
  let calls = 0;
  const preview = async task => {
    calls++;
    return { escrow: task.targetPayout ? escrow : task.cap, fee: '0.012',
      costs: { miner: task.targetPayout ? '0.50000000075' : '0.0085', remaining: '0.38' } };
  };
  assert.equal((await findWalletOffer(first, payer, preview, async () => routes)).task.cap, escrow);
  assert.equal(calls, 1);
  assert.equal((await findWalletOffer({ ...first, pricing: 'lowest' }, payer, preview, async () => routes)).task.cap, '0.01');
  await assert.rejects(findWalletOffer(first, payer, async t => ({ ...await preview(t), fee: '0.07' }), async () => routes), /0.65/);
  await assert.rejects(findWalletOffer(first, payer, async t => ({ ...await preview(t),
    costs: { miner: '0.5', remaining: '0.02' } }), async () => routes), /reserve/);
});

test('short-lived routes require matching fresh terms and never extend the quote past two minutes', async () => {
  const now = Date.now();
  const candidate = { miner, minimum: '10000000000000000', validUntil: now + 10000 };
  const quote = extra => findWalletOffer({ prompt: 'Review my homework.' }, payer,
    async () => ({ quotedAt: now, fee: '0.01' }), async () => [candidate],
    async () => [{ ...candidate, validUntil: now + 300000, ...extra }]);
  assert.equal((await quote({})).task.validUntil, now + 120000);
  await assert.rejects(quote({ minimum: '3500000000000000000' }), /expired or changed/);
});

test('starter selection filters by net payout, then minimizes total', async () => {
  const routes = ['0.01', '0.5', '0.6', '0.61'].map((amount, i) => ({
    miner: i, minimum: String(BigInt(amount.split('.')[1].padEnd(18, '0'))), validUntil: Date.now() + 60000
  }));
  const preview = async task => ({ fee: task.miner === 2 ? '0.04' : '0.01',
    costs: { miner: ['0.0085', '0.425', '0.51', '0.5185'][task.miner] } });
  const first = { prompt: input.prompt, starterTarget: { remaining: '0.5' } };
  const result = await findWalletOffer(first, payer, preview, async () => routes);
  assert.equal(result.task.cap, '0.61');
  assert.equal(result.details.costs.miner, '0.5185');
  await assert.rejects(findWalletOffer(first, payer, preview, async () => routes.slice(0, 2)), /at least 0.5/);
  const regular = await findWalletOffer({ prompt: input.prompt }, payer, preview, async () => routes);
  assert.equal(regular.task.cap, '0.01');
});

test('automatic pricing compares total cost beyond the first six, skips expired offers and breaks ties by history', async () => {
  const routes = Array.from({ length: 9 }, (_, i) => ({ miner: i, history: { score: i / 10 },
    minimum: i < 6 ? '10000000000000000' : '20000000000000000', validUntil: Date.now() + 60000 }));
  routes[8].validUntil = 0;
  const { task } = await findWalletOffer({ prompt: 'Explain finality.' }, payer, async t => {
    assert.ok(t.autoEscrow);
    return { feeRaw: t.miner < 6 ? '30000000000000000' : '10000000000000000' };
  }, async () => routes);
  assert.equal(task.miner, 7);
  assert.equal(task.cap, '0.02');
  const manual = await findWalletOffer(input, payer, async () => ({ feeRaw: '100' }), async () => routes);
  assert.equal(manual.task.cap, '0.5');
  assert.equal(manual.task.autoEscrow, false);
});

test('budget rounds up, accounts for model rates and does not double count the payout split', () => {
  const task = { prompt: 'Hi', maxTokens: 128, promptRate: '1', replyRate: '2', minimum: '1' };
  assert.equal(taskBudget(task, 1n, 1000000000n), '0.000000323');
  assert.equal(taskBudget({ ...task, minimum: '10000000000000001' }, 1n, 1n), '0.010000001');
  const unit = 10n ** 16n;
  assert.deepEqual(costBreakdown(60n * unit, 3n * unit, 99n * unit, 850n, 40n * unit, null),
    { total: '0.63', remaining: '0.36', spendable: '0.99', miner: '0.51', protocol: '0.09',
      timeout: '0.4', finalize: null, refundShortfall: true });
});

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

test('only verify readiness in price order and stop on a relay limit', async () => {
  const routes = ['0.03','0.01','0.02'].map(fee => ({ fee, validUntil: Date.now() + 60000 }));
  const attempts = [];
  const choose = fail => findWalletOffer(input, payer, async ({ fee }) => ({
    fee, verifyMiner() {
      attempts.push(fee);
      if (fee === '0.01' && fail) throw fail;
    }
  }), async () => routes);
  assert.equal((await choose()).details.fee, '0.01');
  assert.deepEqual(attempts.splice(0), ['0.01']);
  assert.equal((await choose(Error('unready'))).details.fee, '0.02');
  assert.deepEqual(attempts.splice(0), ['0.01','0.02']);
  await assert.rejects(choose(Object.assign(new Refusal('limited'), { retryAt: 123 })), { retryAt: 123 });
  assert.deepEqual(attempts, ['0.01']);
});
