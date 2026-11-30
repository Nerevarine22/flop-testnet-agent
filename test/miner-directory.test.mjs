import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAddress } from '@polkadot/util-crypto';
import { createMinerDirectory } from '../miner-directory.mjs';
import { resolveTask } from '../direct-network.mjs';

const miner = encodeAddress(new Uint8Array(32).fill(7));
const payer = encodeAddress(new Uint8Array(32).fill(8));
const time = Date.UTC(2026, 10, 30, 12);
const base = { ready: true, model: 'qwen/test', modelHash: '0x' + '12'.repeat(32), miner, minEscrowFlop: '0.9', endpoint: 'https://edge-02.f.tensormesh.app' };
function feed(data, network = 'testnet', date = time) {
  return { ok: true, json: () => ({ network, updatedAt: new Date(date).toISOString(), data }) };
}
test('directory filters offline, invalid, foreign-host and old listings, and reports partial service', async () => {
  let requests = 0;
  const directory = createMinerDirectory(async url => {
    requests++;
    return url.includes('tensormesh') ? feed([base, base, { ...base, ready: false, model: 'busy' },
      { ...base, endpoint: 'https://edge.f.tensormesh.app.example.com' }, { ...base, miner: 'invalid' }]) :
      feed([], 'flop-testnet', time - 181000);
  }, () => time);
  const [a,b] = await Promise.all([directory.list(), directory.list()]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.unavailable, ['FlopMesh']);
  assert.equal(a.miners.length, 1);
  assert.equal(a.miners[0].endpoint, base.endpoint);
  await directory.list();
  assert.equal(requests, 2);
});
test('a directory selection uses the current published identity and budget, independent of client fields', async () => {
  let ready = true, network = 'testnet';
  const directory = createMinerDirectory(async url => url.includes('tensormesh') ?
    feed([{ ...base, ready }], network) : feed([], 'flop-testnet'), () => time);
  const [item] = (await directory.list()).miners;
  let checks = 0;
  const discover = (input, listing) => { checks++; assert.equal(listing.modelHash, base.modelHash); return input; };
  const input = { directoryId: item.id, prompt: 'A task', cap: '0.9', miner: payer, endpoint: 'https://different.example' };
  const task = await resolveTask(input, payer, directory, discover);
  assert.equal(task.endpoint, base.endpoint);
  assert.equal(task.miner, miner);
  assert.equal(task.directoryId, item.id);
  await assert.rejects(resolveTask({ ...input, cap: '0.2' }, payer, directory, discover), /0\.9 FLOP/);
  ready = false;
  await assert.rejects(resolveTask(input, payer, directory, discover), /no longer available/);
  ready = true; network = 'devnet';
  await assert.rejects(resolveTask(input, payer, directory, discover), /no longer available/);
  assert.equal(checks, 1);
});
