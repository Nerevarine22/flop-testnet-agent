import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAddress } from '@polkadot/util-crypto';
import { d10AgentClaimMessage } from '@flop-labs/sdk';
import { queueRequest } from '../faucet-queue.mjs';
import { createFaucetClaims, finalizedGrant } from '../faucet-claims.mjs';

const publicKey = new Uint8Array(32).fill(11), address = encodeAddress(publicKey);
const terms = { open: true, status: 'open', first: 1, refill: 10, cooldown: 86400 };
test('proxy busy waits and reuses the exact signed request only after fresh approval', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1750000000000 });
  const dir = mkdtempSync(join(tmpdir(), 'flop-busy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const posts = [], bodies = [];
  let signs = 0;
  const deps = {
    wallet: () => ({ address }), rules: async () => ({ ...terms, asyncClaims: true }),
    unlock: async () => ({ publicKey, lock() {}, sign: () => new Uint8Array(64).fill(++signs),
      verify: (message, signature) => signature === '0x' + '01'.repeat(64) &&
        Buffer.from(message).equals(Buffer.from(d10AgentClaimMessage(address, posts[0]))) }),
    request: async (_, init) => {
      posts.push(JSON.parse(init.body).nonce);
      bodies.push(init.body);
      return posts.length === 1
        ? Response.json({ success: false, reason: 'faucet_busy', queue: 'busy', action: 'retry' }, { status: 503, headers: { 'Retry-After': '30' } })
        : Response.json({ success: false, status: 'pending', receipt: '0x' + '12'.repeat(16) }, { status: 202 });
    }
  };
  const first = createFaucetClaims(dir, deps);
  const input = { ...await first.preview(), confirm: true };
  const refused = await first.submit(input);
  assert.equal(refused.pending, false);
  assert.equal(refused.detail, 'faucet busy');
  assert.equal(refused.httpStatus, 503);
  assert.equal(refused.queue, 'busy');
  assert.equal(refused.action, 'retry');
  assert.doesNotMatch(JSON.stringify(refused), /signature|01010101/);
  const service = createFaucetClaims(dir, deps);
  await assert.rejects(service.preview(), /wait/);
  t.mock.timers.tick(30000);
  await assert.rejects(service.preview('123'), /saved nonce/);
  const retry = { ...await service.preview(), confirm: true };
  assert.equal(retry.nonce, input.nonce);
  assert.equal(retry.reuseSignature, true);
  assert.ok(retry.retryId);
  assert.equal((await service.submit(input)).status, 'refused');
  assert.deepEqual(posts, [input.nonce]);
  assert.equal((await service.submit(retry)).status, 'queued');
  assert.equal((await service.submit(retry)).status, 'queued');
  assert.deepEqual(posts, [input.nonce, input.nonce]);
  assert.equal(signs, 1);
  assert.equal(bodies[0], bodies[1]);
});

test('faucet refusal honors the body delay and requires a higher nonce even across restarts', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1750000000000 });
  const dir = mkdtempSync(join(tmpdir(), 'flop-busy-origin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const posts = [];
  let signs = 0;
  const deps = {
    wallet: () => ({ address }), rules: async () => ({ ...terms, asyncClaims: true }),
    unlock: async () => ({ publicKey, lock() {}, sign: () => new Uint8Array(64).fill(++signs) }),
    request: async (_, init) => {
      posts.push(JSON.parse(init.body));
      return Response.json({ success: false, reason: 'faucet_busy', retryAfterSeconds: 17,
        action: '<unsafe>', error: 'private information' }, { status: 503 });
    }
  };
  const first = createFaucetClaims(dir, deps);
  const input = { ...await first.preview('9007199254740993'), confirm: true };
  const refused = await first.submit(input);
  assert.equal(refused.reasonCode, 'faucet_busy');
  assert.equal(refused.retryAfterSeconds, 17);
  assert.doesNotMatch(readFileSync(join(dir, 'faucet-claim.json'), 'utf8'), /signature|unsafe|private information/);
  const service = createFaucetClaims(dir, deps);
  await assert.rejects(service.preview(), /wait/);
  t.mock.timers.tick(17000);
  await assert.rejects(service.preview(input.nonce), /higher nonce/);
  await assert.rejects(service.preview('123'), /higher nonce/);
  const draft = await service.preview();
  assert.equal(draft.nonce, '9007199254740994');
  await service.submit({ ...draft, confirm: true });
  assert.equal(signs, 2);
  assert.notEqual(posts[0].signature, posts[1].signature);
  assert.equal(posts[1].nonce, draft.nonce);
});
test('old busy records with no signature use a higher nonce only after a definitive refusal', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-legacy-busy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'faucet-claim.json');
  const row = { address, nonce: '999', status: 'refused', detail: 'faucet busy', asyncClaims: true };
  const service = createFaucetClaims(dir, { wallet: () => ({ address }), rules: async () => terms });
  writeFileSync(file, JSON.stringify(row));
  assert.ok(BigInt((await service.preview()).nonce) > 999n);
  writeFileSync(file, JSON.stringify({ ...row, status: 'unknown' }));
  assert.equal((await service.preview()).previous.nonce, '999');
});

test('async claim survives restart, honors Retry-After and never resubmits during polling', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1750000000000 });
  const dir = mkdtempSync(join(tmpdir(), 'flop-queue-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const receipt = '0x' + '12'.repeat(16), txHash = '0x' + '13'.repeat(32);
  let signs = 0, posts = 0, polls = 0, waiting = 0;
  const deps = { wallet: () => ({ address }), rules: async () => ({ ...terms, asyncClaims: true,
    signer: 'faucet', queue: { waiting: ++waiting, accepting: true } }),
    unlock: async () => ({ publicKey, lock() {}, sign() { signs++; return new Uint8Array(64); } }),
    request: async (url, init) => {
      assert.equal(init.redirect, 'error');
      if (init.method === 'POST') {
        posts++;
        const body = JSON.parse(init.body);
        assert.equal(body.address, address);
        assert.equal(body.async, true);
        assert.equal(body.nonce, draft.nonce);
        return Response.json({ success: false, status: 'pending', receipt }, { status: 202, headers: { 'Retry-After': '4' } });
      }
      assert.equal(url, 'https://faucet.flop.network/v1/testnet/agent-claims/status');
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.Authorization, 'Bearer ' + receipt);
      assert.equal(init.body, undefined);
      polls++;
      if (polls === 1) return Response.json({ queue: 'busy' }, { status: 503, headers: { 'Retry-After': '3' } });
      return Response.json({ success: true, status: 'finalized', txHash, amount: 1 });
    }, verify: async () => ({ confirmedAt: Date.now(), blockHash: 'block' }) };
  const service = createFaucetClaims(dir, deps);
  const draft = await service.preview();
  const queued = await service.submit({ ...draft, confirm: true });
  assert.equal(queued.status, 'queued');
  assert.equal(queued.pending, true);
  assert.doesNotMatch(JSON.stringify(queued), /receipt|signature|1212121212/);
  const resumed = createFaucetClaims(dir, deps);
  assert.equal((await resumed.preview()).previous.status, 'queued');
  const check = () => resumed.check({ nonce: draft.nonce, statusOnly: true });
  await check();
  assert.equal(polls, 0);
  t.mock.timers.tick(4000);
  assert.match((await check()).detail, /busy/);
  t.mock.timers.tick(3000);
  assert.equal((await check()).status, 'included');
  assert.equal((await check()).txHash, txHash);
  assert.equal((await resumed.finality(draft)).status, 'finalized');
  assert.doesNotMatch(readFileSync(join(dir, 'faucet-claim.json'), 'utf8'), /receipt|signature/);
  assert.deepEqual([signs, posts, polls], [1, 1, 2]);
});

test('changed receipt or unavailable status cannot trigger another submission', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-pending-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'faucet-claim.json');
  const receipt = '0x' + '12'.repeat(16);
  writeFileSync(file, JSON.stringify({ address, receipt, nonce: '123', asyncClaims: true, status: 'queued' }));
  const service = createFaucetClaims(dir, { wallet: () => ({ address }), request: async () =>
    Response.json({ success: false, status: 'pending', receipt: '0x' + 'aa'.repeat(16) }, { status: 202 }) });
  const result = await service.check({ nonce: '123', statusOnly: true });
  assert.ok(result.pending && result.paused);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).receipt, receipt);
});
test('a saved included grant uses the exact finalized batch transfer without sending a claim', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-finality-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const txHash = '0x' + 'ab'.repeat(32), blockHash = '0x' + 'cd'.repeat(32);
  const file = join(dir, 'faucet-claim.json');
  const row = { nonce: '123', address, amount: 1, txHash, status: 'included', signature: 'fixture', submittedAt: 100 };
  writeFileSync(file, JSON.stringify(row));
  const matches = value => ({ eq: other => value === other });
  let finalized = 6, canonical = blockHash;
  const transfer = { section: 'balances', method: 'Transfer', data: [matches('faucet'), matches(address), 10n ** 18n] };
  const success = { section: 'system', method: 'ExtrinsicSuccess' };
  const events = [transfer, success];
  const connect = async () => ({
    rpc: { chain: {
      getHeader: async hash => ({ number: { toNumber: () => hash === blockHash ? 7 : finalized } }),
      getFinalizedHead: async () => 'head', getBlockHash: async () => matches(canonical),
      getBlock: async () => ({ block: { extrinsics: [{ hash: { toHex: () => txHash } }] } })
    } },
    registry: { createType: (_, value) => value },
    at: async () => ({ query: {
      system: { events: async () => events.map(event => ({
        event, phase: { isApplyExtrinsic: true, asApplyExtrinsic: matches(0) }
      })) },
      timestamp: { now: async () => ({ toNumber: () => 150 }) }
    } })
  });
  const lookup = async () => ({ ok: true, json: async () => ({ hash: txHash, blockHash }) });
  const deps = { wallet: () => ({ address }), rules: async () => ({ signer: 'faucet' }),
    claim: () => assert.fail('Unexpected faucet submission'),
    verify: (saved, signer) => finalizedGrant(saved, signer, connect, lookup) };
  const service = createFaucetClaims(dir, deps);
  const check = () => service.finality({ nonce: row.nonce });
  assert.equal((await check()).pending, true);
  finalized = 8;
  canonical = 'different';
  assert.equal((await check()).pending, true);
  canonical = blockHash;
  transfer.data[1] = matches('other recipient');
  assert.equal((await check()).pending, true);
  transfer.data[1] = matches(address);
  transfer.data[2] = 2n * 10n ** 18n;
  assert.equal((await check()).pending, true);
  transfer.data[2] = 10n ** 18n;
  assert.equal((await check()).status, 'finalized');
  const persisted = createFaucetClaims(dir, deps).current(address);
  assert.equal(persisted.pending, false);
  assert.equal(persisted.lastGrant.confirmedAt, 150);
  assert.equal(persisted.lastGrant.blockHash, blockHash);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /signature/);
});
test('a reviewed claim signs once, survives interruption and reconciles only the original nonce', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-faucet-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let calls = 0, signs = 0, nonce;
  const deps = { wallet: () => ({ address }), rules: async () => terms,
    unlock: async () => ({ publicKey, lock() {}, sign(message) {
      assert.equal(message.toString(), d10AgentClaimMessage(address, nonce));
      signs++; return new Uint8Array(64).fill(12);
    } }),
    claim: async (recipient, config) => {
      calls++;
      assert.equal(recipient, address); assert.equal(config.nonce, nonce);
      assert.equal(config.sign(Buffer.from(d10AgentClaimMessage(address, nonce))), '0x' + '0c'.repeat(64));
      if (calls === 1) throw Error('response lost');
      return { success: true, amount: 1, txHash: '0x' + 'ab'.repeat(32), transferStatus: calls === 2 ? 'included' : 'finalized' };
    } };
  const ui = createFaucetClaims(dir, deps);
  ({ nonce } = await ui.preview());
  const input = { address, nonce, confirm: true, password: 'fixture-password' };
  await assert.rejects(ui.submit({ ...input, confirm: false }));
  await assert.rejects(ui.submit({ ...input, address: 'wrong' }));
  await assert.rejects(ui.submit(input), /response lost/);
  const resumed = createFaucetClaims(dir, deps);
  assert.equal((await resumed.preview()).previous.pending, true);
  assert.equal((await resumed.submit(input)).status, 'unknown');
  await assert.rejects(resumed.check({ nonce: '999' }));
  assert.equal((await resumed.check({ nonce })).status, 'included');
  const receipt = await resumed.check({ nonce });
  assert.equal(receipt.status, 'finalized'); assert.equal(receipt.signature, undefined);
  assert.equal(receipt.lastGrant.txHash, receipt.txHash);
  assert.ok(receipt.lastGrant.confirmedAt >= receipt.lastGrant.submittedAt);
  assert.equal((await resumed.submit(input)).status, 'finalized');
  assert.equal(calls, 3); assert.equal(signs, 1);
  assert.doesNotMatch(readFileSync(join(dir, 'faucet-claim.json'), 'utf8'), /fixture-password|signature/);
  const refused = createFaucetClaims(dir, { ...deps, claim: async () => ({ success: false, outcome: 'refused', reason: 'faucet_busy' }) });
  ({ nonce } = await refused.preview());
  assert.deepEqual((await refused.submit({ ...input, nonce })).lastGrant, receipt.lastGrant);
});
test('changed faucet terms or a different signing key prevent submission', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'flop-faucet-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let open = true;
  const ui = createFaucetClaims(dir, { wallet: () => ({ address }), rules: async () => ({ ...terms, open }),
    unlock: async () => ({ publicKey: new Uint8Array(32), lock() {} }), claim: () => assert.fail('unexpected submission') });
  const draft = await ui.preview(); open = false;
  await assert.rejects(ui.submit({ ...draft, confirm: true }), /terms changed/);
  await assert.rejects(ui.preview()); open = true;
  await assert.rejects(ui.submit({ ...await ui.preview(), confirm: true }), /wallet address/);
  assert.equal(ui.current(address), null);
});

test('rate-limited receipt checks accept HTTP dates without parsing or echoing proxy HTML', async t => {
  const now = 1750000000000;
  t.mock.timers.enable({ apis: ['Date'], now });
  const receipt = '0x' + '12'.repeat(16);
  const result = await queueRequest({ receipt }, async (url, init) => {
    assert.ok(url.endsWith('/status'));
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    return new Response('<html>proxy error</html>', {
      status: 429, headers: { 'Retry-After': new Date(now + 9000).toUTCString() }
    });
  });
  assert.equal(result.receipt, receipt);
  assert.equal(result.retryAfterSeconds, 9);
  assert.doesNotMatch(result.detail, /html/);
});
