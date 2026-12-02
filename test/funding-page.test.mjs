import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/welcome.js', import.meta.url), 'utf8');
const payment = { miner: 'independent-miner', amount: '0.25', txHash: '0x' + 'a'.repeat(64) };

async function openFunding({ balance = '1', orders = [], payments = [], indexedWallet = 'wallet' } = {}) {
  const nodes = new Map();
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, {
      classList: { add() {}, remove() {}, toggle() {} },
      reset() {}, querySelector: () => ({ focus() {} })
    });
    return nodes.get(id);
  }
  const replies = {
    '/api/setup': { address: 'wallet', signer: 'local' },
    '/api/setup/inspect': { profiles: [], available: balance, needsTopUp: true, minimum: '10' },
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
  return { link: element('fundingAction').href, proof: element('paymentProof'), guide: element('firstSpendGuide') };
}

test('a new wallet goes from the starter faucet to wallet-paid Chat without a broker key', async () => {
  assert.equal((await openFunding({ balance: '0' })).link, '#agentFaucet');
  const funded = await openFunding();
  assert.equal(funded.link, 'https://chat.flop.network/');
  assert.equal(funded.guide.hidden, false);
});

test('a positive finalized payment indexed for this wallet links to its transaction and faucet check', async () => {
  const paid = await openFunding({ payments: [payment] });
  assert.equal(paid.link, '#agentFaucet');
  assert.equal(paid.proof.href, 'https://testnet.flopscan.io/transactions/' + payment.txHash);
  assert.equal(paid.guide.hidden, true);
  assert.equal((await openFunding({ payments: [payment], indexedWallet: 'broker' })).proof.hidden, true);
  assert.equal((await openFunding({ payments: [{ ...payment, amount: '0' }] })).proof.hidden, true);
});

test('an unknown index or pending original order does not prompt another payment', async () => {
  assert.equal((await openFunding({ payments: null })).link, '/agent');
  assert.equal((await openFunding({ orders: [{ address: 'wallet', phase: 'unknown' }] })).link, '/orders#history');
});
