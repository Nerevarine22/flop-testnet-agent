import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/funding-progress.js', import.meta.url), 'utf8') + readFileSync(new URL('../public/welcome.js', import.meta.url), 'utf8');
const payment = { miner: 'independent-miner', amount: '0.25', settledAt: 301, txHash: '0x' + 'a'.repeat(64) };
const confirmed = { submittedAt: 100, confirmedAt: 200 };

async function openFunding({ balance = '1', orders = [], payments = [], indexedWallet = 'wallet',
  lastGrant = confirmed, minimumSpend = '0.5', pending = false, registeredFunds = false, faucetClaim } = {}) {
  const nodes = new Map();
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, {
      classList: { add() {}, remove() {}, toggle() {} },
      reset() {}, querySelector: () => ({ focus() {} })
    });
    return nodes.get(id);
  }
  const replies = {
    '/api/setup': { address: 'wallet', signer: 'local', faucetClaim },
    '/api/setup/inspect': { profiles: [], free: balance, available: balance, needsTopUp: !registeredFunds, minimum: '10' },
    '/api/setup/faucet-rules': { address: 'wallet', lastGrant, pending, terms: { minimumSpend, refill: 10, cooldown: 86400 } },
    '/api/orders': { orders },
    '/api/agent/payments': payments && { address: indexedWallet, spending: { payments } }
  };
  await runInNewContext(script, {
    location: { hash: '#funding' }, window: { addEventListener() {} },
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [] },
    fetch: async path => {
      assert.ok(Object.hasOwn(replies, path), 'Unexpected request: ' + path);
      return { ok: !!replies[path], json: async () => replies[path] };
    }
  });
  return { link: element('fundingAction').href, proof: element('paymentProof'), guide: element('firstSpendGuide'),
    title: element('fundingTitle').textContent, profile: element('profile') };
}

test('a new wallet goes from the starter faucet to local wallet tasks without a broker key', async () => {
  assert.equal((await openFunding({ balance: '0', lastGrant: null })).link, '#agentFaucet');
  const funded = await openFunding();
  assert.equal(funded.link, '/orders');
  assert.equal(funded.guide.hidden, false);
});

test('finalized independent payouts after grant confirmation add up to the exact live threshold', async () => {
  const paid = await openFunding({ payments: [payment, { ...payment, txHash: '0x' + 'b'.repeat(64) }] });
  assert.equal(paid.link, '#agentFaucet');
  assert.equal(paid.proof.href, 'https://testnet.flopscan.io/transactions/' + payment.txHash);
  assert.equal(paid.guide.hidden, true);
  assert.equal((await openFunding({ payments: [payment], indexedWallet: 'broker' })).proof.hidden, true);
  assert.equal((await openFunding({ payments: [{ ...payment, amount: '0' }] })).proof.hidden, true);
  for (const row of [payment, { ...payment, amount: '0.499999999999999999' },
    { ...payment, amount: '1', settledAt: 99 }, { ...payment, amount: '1', miner: 'wallet' }]) {
    assert.equal((await openFunding({ payments: [row] })).link, '/orders');
  }
  assert.equal((await openFunding({ payments: [payment], minimumSpend: '0.25' })).title, 'Check your faucet refill');
});

test('missing or ambiguous grant timing cannot establish refill spend or prompt a repeat purchase', async () => {
  for (const input of [{ lastGrant: null }, { lastGrant: { txHash: 'legacy' } },
    { payments: [{ ...payment, settledAt: 150 }] }, { payments: [{ ...payment, settledAt: null }] }]) {
    assert.equal((await openFunding({ payments: [payment], ...input })).title, 'Check your last faucet grant');
  }
  assert.equal((await openFunding({ minimumSpend: null })).link, '/agent');
  assert.equal((await openFunding({ pending: true })).title, 'Check the original faucet claim');
  assert.equal((await openFunding({ balance: '10' })).title, 'Cover the registration balance');
  assert.equal((await openFunding({ balance: '9', lastGrant: { ...confirmed, amount: 10 } })).title, 'Cover the registration balance');
  assert.equal((await openFunding({ balance: '10.4', registeredFunds: true })).profile.hidden, false);
});

test('a recent starter grant can request a refill immediately after qualifying spend', async () => {
  const now = Date.now();
  const result = await openFunding({ lastGrant: { amount: 1, submittedAt: now - 10000, confirmedAt: now - 9000 },
    payments: [{ ...payment, settledAt: now - 5000, amount: '0.5' }] });
  assert.equal(result.title, 'Check your faucet refill');
  assert.equal(result.link, '#agentFaucet');
});

test('a faucet refusal shows the reported wait only while its retry time is in the future', async () => {
  const payments = [{ ...payment, amount: '0.5' }];
  const refused = nextAt => ({ status: 'refused', nextAt: new Date(nextAt).toISOString() });
  const waiting = await openFunding({ payments, faucetClaim: refused(Date.now() + 60000) });
  assert.equal(waiting.title, 'Wait until the faucet’s retry time');
  const expired = await openFunding({ payments, faucetClaim: refused(Date.now() - 1000) });
  assert.equal(expired.title, 'Check your faucet refill');
});

test('an unknown index or pending original order does not prompt another payment', async () => {
  assert.equal((await openFunding({ payments: null })).link, '/agent');
  assert.equal((await openFunding({ orders: [{ address: 'wallet', phase: 'unknown' }] })).link, '/orders#history');
});
