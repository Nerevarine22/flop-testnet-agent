import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/funding-progress.js', import.meta.url), 'utf8') + readFileSync(new URL('../public/welcome.js', import.meta.url), 'utf8');
const payment = { miner: 'independent-miner', amount: '0.25', settledAt: 301, txHash: '0x' + 'a'.repeat(64) };
const confirmed = { submittedAt: 100, confirmedAt: 200 };

test('registered profile refresh distinguishes stake and authority verification from activation', async () => {
  const nodes = new Map();
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, {
      reset() {}, focus() {}, querySelector: element, classList: { add() {}, remove() {}, toggle() {} },
      replaceChildren(...children) { this.values = children.map(child => child.textContent); }
    });
    return nodes.get(id);
  }
  const profile = { id: 'id', did: 'did:flop:fixture', name: 'Example', stake: '10', status: 'Pending', verified: false };
  const record = { address: 'wallet', id: profile.id, did: profile.did, outcome: 'registered' };
  const requests = [];
  await runInNewContext(script, {
    location: { hash: '' }, window: { addEventListener() {} },
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [], createElement: () => ({}) },
    fetch: async path => {
      requests.push(path);
      return { ok: true, json: async () => path === '/api/setup' ? { address: 'wallet', record } : { profiles: [profile] } };
    }
  });
  assert.match(element('explanation').textContent, /verification is pending/);
  assert.ok(element('outcome').values.includes('10 FLOP'));
  assert.ok(element('outcome').values.includes('Not verified'));
  profile.status = 'Active';
  profile.verified = true;
  await element('refreshProfile').onclick();
  assert.match(element('explanation').textContent, /active on Testnet/);
  assert.ok(element('outcome').values.includes('Verified'));
  assert.deepEqual(requests, ['/api/setup', '/api/setup/inspect', '/api/setup/inspect']);
});

test('global capacity never implies a busy wallet is queued and the timer only enables review', async () => {
  const nodes = new Map(), timers = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, { classList: { add() {}, remove() {}, toggle() {} }, reset() {} });
    return nodes.get(id);
  };
  let now = 100000;
  const claim = { status: 'refused', detail: 'faucet busy', pending: false, nextAt: new Date(now + 4000).toISOString() };
  const replies = {
    '/api/setup': { address: 'wallet', signer: 'local', faucetClaim: claim },
    '/api/setup/faucet-rules': { address: 'wallet', terms: { open: true, asyncClaims: true, queue: { waiting: 153, capacity: 2800 } } }
  };
  const requests = [];
  await runInNewContext(script, {
    Date: class extends Date { static now() { return now; } },
    location: { hash: '#agentFaucet' }, window: { addEventListener() {} },
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [] },
    setTimeout(fn, delay) { timers.set(delay, fn); return delay; }, clearTimeout(key) { timers.delete(key); },
    fetch: async path => { requests.push(path); return { ok: true, json: async () => replies[path] }; }
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(element('queueTitle').textContent, /Global/);
  assert.match(element('faucetStatus').textContent, /Not queued/);
  assert.equal(element('getFaucet').disabled, true);
  assert.match(element('getFaucet').textContent, /4 s/);
  now += 4000;
  timers.get(1000)();
  assert.equal(element('getFaucet').disabled, false);
  assert.match(element('faucetStatus').textContent, /older busy refusal/);
  assert.deepEqual(requests, Object.keys(replies));
});

test('refusal diagnostics distinguish proxy and faucet and show only reported codes', async () => {
  const nodes = new Map();
  const element = id => {
    if (!nodes.has(id)) nodes.set(id, { classList: { add() {}, remove() {}, toggle() {} }, reset() {} });
    return nodes.get(id);
  };
  const context = {
    location: { hash: '#agentFaucet' }, window: { addEventListener() {} },
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [] },
    setTimeout() {}, clearTimeout() {},
    fetch: async () => ({ ok: true, json: async () => ({ address: 'wallet', terms: { open: true } }) })
  };
  await runInNewContext(script, context);
  const row = { status: 'refused', reasonCode: 'faucet_busy', httpStatus: 503, action: 'retry_later', retryAfterSeconds: 10 };
  context.showFaucetClaim({ ...row, queue: 'busy' });
  assert.match(element('faucetStatus').textContent, /proxy.*original signed request/);
  assert.match(element('faucetDiagnostic').textContent, /HTTP 503.*faucet_busy.*Queue busy.*retry_later.*10 s/);
  context.showFaucetClaim(row);
  assert.match(element('faucetStatus').textContent, /faucet declined.*higher nonce/);
  assert.doesNotMatch(element('faucetDiagnostic').textContent, /Queue busy/);
  context.showFaucetClaim({ status: 'queued' });
  assert.equal(element('faucetDiagnostic').hidden, true);
});

test('opening the faucet resumes only saved status checks through finality', async () => {
  const nodes = new Map(), timers = new Map(), actions = [];
  function element(id) {
    if (!nodes.has(id)) nodes.set(id, { classList: { add() {}, remove() {}, toggle() {} }, reset() {} });
    return nodes.get(id);
  }
  const claim = { nonce: '123', pending: true, status: 'queued', nextAt: new Date(0).toISOString() };
  const replies = {
    '/api/setup': { address: 'wallet', signer: 'local', faucetClaim: claim },
    '/api/setup/faucet-rules': { address: 'wallet', terms: { open: true, asyncClaims: true, queue: { waiting: 23, capacity: 2800 } } },
    '/api/setup/faucet-check': { ...claim, status: 'included', txHash: 'tx', amount: 1 },
    '/api/setup/faucet-finality': { status: 'finalized', amount: 1, txHash: 'tx', pending: false }
  };
  await runInNewContext(script, {
    location: { hash: '#agentFaucet' }, window: { addEventListener() {} },
    document: { getElementById: element, querySelector: element, querySelectorAll: () => [] },
    setTimeout(fn, delay) { timers.set(delay, fn); return delay; }, clearTimeout(key) { timers.delete(key); },
    fetch: async (path, options) => {
      if (options?.body) actions.push([path, JSON.parse(options.body)]);
      return { ok: true, json: async () => replies[path] };
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('queueLoad').value, 23);
  assert.match(element('faucetStatus').textContent, /queued/);
  assert.equal(element('getFaucet').hidden, true);
  await timers.get(1000)();
  assert.match(element('faucetStatus').textContent, /included/);
  await timers.get(1000)();
  assert.match(element('faucetStatus').textContent, /finalized/);
  assert.equal(element('afterGrant').hidden, false);
  assert.deepEqual(actions, [['/api/setup/faucet-check', { nonce: '123', statusOnly: true }],
    ['/api/setup/faucet-finality', { nonce: '123' }]]);
});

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
