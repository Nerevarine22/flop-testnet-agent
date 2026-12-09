import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('wallet spending waits for the index and keeps local-only totals out of the card', async () => {
  const fields = new Map();
  const node = () => ({ textContent: '', classList: { add() {}, remove() {}, toggle() {} },
    replaceChildren() {}, append() {} });
  function field(id) {
    if (!fields.has(id)) fields.set(id, node());
    return fields.get(id);
  }
  let address = 'wallet-a';
  let balance = { available: '3.61', reserved: '0' };
  let result = Promise.withResolvers();
  const json = value => ({ ok: true, json: async () => value });
  const local = { total: '0', payments: [] };
  const indexed = { total: '1.7', payments: ['a','b'].map(id => ({ model: 'qwen', amount: '0.85', txHash: id })) };
  const fetch = async path => {
    if (path === '/api/agent') return json({ address, spending: local });
    if (path === '/api/agent/payments') return result.promise;
    return json({ address, profiles: [], vouchers: [], balance });
  };
  const start = runInNewContext(readFileSync(new URL('../public/agent.js', import.meta.url), 'utf8'), {
    document: { createElement: node, getElementById: field }, AbortSignal, fetch
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(field('agentSpent').textContent, '…');
  assert.equal(field('agentBalance').textContent, '3.61 FLOP');
  result.resolve(json({ address, spending: indexed }));
  await start;
  assert.equal(field('agentSpent').textContent, '1.7 FLOP');
  assert.match(field('agentCount').textContent, /2 finalized payments/);

  result = { promise: Promise.resolve({ ok: false }) };
  balance = null;
  await field('reloadAgent').onclick();
  assert.equal(field('agentBalance').textContent, '3.61 FLOP');
  assert.match(field('agentStatus').textContent, /last verified block/);
  assert.equal(field('agentSpent').textContent, '1.7 FLOP');
  assert.match(field('agentCount').textContent, /Last verified/);

  address = 'wallet-b';
  await field('reloadAgent').onclick();
  assert.equal(field('agentBalance').textContent, 'Unavailable');
  assert.equal(field('agentSpent').textContent, 'Unavailable');
  result = { promise: Promise.resolve(json({ address, spending: local })) };
  await field('reloadAgent').onclick();
  assert.equal(field('agentSpent').textContent, '0 FLOP');
});
