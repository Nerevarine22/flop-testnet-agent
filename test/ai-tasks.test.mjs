import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = file => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const html = read('orders.html');
const script = read('funding-progress.js') + read('orders.js');

async function page(pathname) {
  const nodes = new Map();
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) {
    assert.ok(!nodes.has(id), 'Duplicate ID ' + id);
    nodes.set(id, { classList: { add() {}, remove() {} }, setAttribute() {},
      querySelectorAll: () => [], replaceChildren() {} });
  }
  const el = id => nodes.get(id);
  const location = { pathname, hash: '' };
  let change, starts = 0;
  const fixtures = {
    '/api/setup': { address: 'owner', signer: 'local' },
    '/api/orders': { orders: [] },
    '/api/setup/faucet-rules': { address: 'owner', lastGrant: { submittedAt: 1, confirmedAt: 2 },
      terms: { minimumSpend: '0.5', refill: 10 } },
    '/api/agent/payments': { address: 'owner', spending: { payments: [
      { miner: 'other', amount: '0.25', settledAt: 3 }, { miner: 'owner', amount: '1', settledAt: 4 }
    ] } }
  };
  runInNewContext(script, {
    document: { getElementById: el, querySelectorAll: () => [] },
    location, history: { replaceState: (_, __, path) => { location.hash = new URL(path, 'http://localhost').hash; } },
    window: { addEventListener: (_, fn) => { change = fn; } },
    setInterval() {}, initializeBroker() { starts++; },
    fetch: async path => ({ ok: Object.hasOwn(fixtures, path), json: async () => fixtures[path] })
  });
  await new Promise(resolve => setImmediate(resolve));
  return { el, starts: () => starts, go(hash) { location.hash = hash; change(); } };
}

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
