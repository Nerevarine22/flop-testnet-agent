import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const html = read('orders.html');
const script = read('funding-progress.js') + read('orders.js');

async function page(pathname, orders = []) {
  const nodes = new Map();
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) {
    assert.ok(!nodes.has(id), 'Duplicate ID ' + id);
    nodes.set(id, { classList: { add() {}, remove() {} }, setAttribute() {},
      querySelectorAll: () => [], replaceChildren() {}, scrollIntoView() {} });
  }
  const el = id => nodes.get(id);
  const location = { pathname, hash: '' };
  let change, starts = 0;
  const requests = [];
  const fixtures = {
    '/api/setup': { address: 'owner', signer: 'local' },
    '/api/orders': { orders },
    '/api/orders/quote': { address: 'owner', cap: '0.01', fee: '0.02', autoEscrow: true,
      costs: { total: '0.03', miner: '0.0085', timeout: '0.015' } },
    '/api/setup/faucet-rules': { address: 'owner', lastGrant: { submittedAt: 1, confirmedAt: 2 },
      terms: { minimumSpend: '0.5', refill: 10 } },
    '/api/agent/payments': { address: 'owner', spending: { payments: [
      { miner: 'other', amount: '0.25', settledAt: 3 }, { miner: 'owner', amount: '1', settledAt: 4 }
    ] } }
  };
  runInNewContext(script, {
    document: { getElementById: el, querySelectorAll: () => [], createElement: () => ({
      append() {}, replaceChildren() {}, dataset: {}, classList: { add() {} }
    }) },
    location, history: { replaceState: (_, __, path) => { location.hash = new URL(path, 'http://localhost').hash; } },
    window: { addEventListener: (_, fn) => { change = fn; } },
    setInterval() {}, initializeBroker() { starts++; },
    fetch: async (path, options) => {
      if (options?.body) requests.push([path, JSON.parse(options.body)]);
      return { ok: Object.hasOwn(fixtures, path), json: async () => fixtures[path] };
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  return { el, requests, starts: () => starts, go(hash) { location.hash = hash; change(); } };
}

test('refund-only history keeps the task form visible and identifies locked escrow', async () => {
  const prior = { address: 'owner', phase: 'unknown', stage: 'session', networkState: 'Open',
    channelId: 'channel', cap: '0.01', refundOnly: true };
  const { el, requests } = await page('/orders', [prior]);
  assert.equal(el('taskForm').hidden, false);
  assert.equal(el('newTask').hidden, false);
  assert.match(el('orderGate').textContent, /0.01 FLOP remains locked/);
  assert.equal(requests.length, 0);
  const active = await page('/orders', [{ ...prior, refundOnly: false, stage: 'inference', running: true }]);
  assert.equal(active.el('taskForm').hidden, true);
  assert.match(active.el('orderGate').textContent, /previous order/);
});

test('cost review ignores a collapsed manual amount, shows refund risk and never submits', async () => {
  for (const open of [false, true]) {
    const { el, requests } = await page('/orders');
    el('walletAdvanced').open = open;
    el('wallet-cap').value = '0.01';
    el('wallet-prompt').value = 'Explain finality.';
    el('maxTokens').value = '128';
    el('taskForm').onsubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1);
    assert.equal(requests[0][0], '/api/orders/quote');
    assert.equal(requests[0][1].cap, open ? '0.01' : undefined);
    assert.equal(el('costTotal').textContent, '0.03 FLOP');
    assert.match(el('costProgress').textContent, /0.2415 FLOP/);
    assert.match(el('reviewHint').textContent, /refund fee would cost/);
    assert.equal(el('approve').hidden, false);
  }
});

test('AI Tasks defaults to wallet progress and initializes the broker only once on demand', async () => {
  const { el, starts, go } = await page('/orders');
  assert.equal(starts(), 0);
  assert.equal(el('brokerPanel').hidden, true);
  assert.equal(el('taskForm').hidden, false);
  assert.equal(el('refillMeter').value, 50);
  go('#broker');
  assert.equal(el('walletPanel').hidden, true);
  assert.equal(el('brokerPanel').hidden, false);
  go('#wallet');
  assert.equal(el('walletPanel').hidden, false);
  go('#broker');
  assert.equal(starts(), 1);
});

test('the previous workspace link opens Advanced', async () => {
  const { el, starts } = await page('/workspace');
  assert.equal(starts(), 1);
  assert.equal(el('brokerPanel').hidden, false);
});

test('example selection rotates locally, keeps edits and leaves the payment limit alone', async () => {
  const { el, starts } = await page('/orders');
  const prompt = el('wallet-prompt'), example = el('taskExample');
  prompt.value = 'My original question';
  el('wallet-cap').value = '0.25';
  el('pickTask').onclick();
  const first = example.value;
  assert.ok(html.includes('value="' + first + '"'));
  assert.ok(prompt.value.length > 40);
  prompt.value = 'Edited example';
  el('pickTask').onclick();
  assert.notEqual(example.value, first);
  example.value = first;
  example.onchange();
  assert.equal(prompt.value, 'Edited example');
  example.value = '';
  example.onchange();
  assert.equal(prompt.value, 'My original question');
  assert.equal(el('wallet-cap').value, '0.25');
  assert.equal(starts(), 0);
});
