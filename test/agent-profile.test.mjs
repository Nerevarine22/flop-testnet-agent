import test from 'node:test';
import assert from 'node:assert/strict';
import { agentSnapshot, dashboardSnapshot, indexedMinerSpending, minerSpending } from '../agent-profile.mjs';
import { encodeAddress } from '@polkadot/util-crypto';
import { genesis } from '../chain.mjs';

test('dashboard retries failed reads without mixing finalized blocks or inventing a zero', async () => {
  const limited = async () => { throw Error('429'); };
  const partial = async () => ({ block: 'a', balance: null, profiles: [] });
  const good = async () => ({ block: 'b', balance: { available: '0' }, profiles: null });
  assert.deepEqual(await dashboardSnapshot('wallet', limited, good), await good());
  assert.deepEqual(await dashboardSnapshot('wallet', partial, good), await good());
  const explorer = (address, liveBalance) => async () => Response.json({ address, liveBalance, balance: '3619232378898066935' });
  const backup = await dashboardSnapshot('wallet', limited, limited, explorer('wallet', true));
  assert.equal(backup.balance, null);
  assert.equal(backup.explorerBalance, '3.619232378898066935');
  assert.equal((await dashboardSnapshot('wallet', limited, limited, explorer('other', true))).explorerBalance, undefined);
  assert.equal((await dashboardSnapshot('wallet', limited, limited, explorer('wallet', false))).explorerBalance, undefined);
  let calls = 0;
  await dashboardSnapshot('wallet', good, async () => { calls++; });
  assert.equal(calls, 0);
});

test('spending totals actual miner payments once per finalized local channel at full precision', () => {
  const row = { address: 'wallet', model: 'test', channelId: 'a', phase: 'paid', cap: '4',
    evidence: { channelId: 'a', txHash: 'tx', blockHash: 'block', payerMatches: true, minerPaid: '0.850000000000000001' } };
  const second = { ...row, channelId: 'b', evidence: { ...row.evidence, channelId: 'b', minerPaid: '0.15' } };
  const total = minerSpending('wallet', [row, row, second, { ...row, address: 'other' }, { ...row, phase: 'opening' }]);
  assert.equal(total.total, '1.000000000000000001');
  assert.equal(total.payments.length, 2);
  assert.equal(minerSpending('absent', [row]).total, '0');
});

test('finalized snapshot uses asset holdings for the agent source only and preserves unavailable sections', async () => {
  const hex = value => ({ toHex: () => value });
  const entry = (id, isAgent) => [{ args: [hex(id)] }, { unwrap: () => ({ source: { isAgent }, genesis: hex(genesis) }) }];
  let held = true;
  const query = {
    agentIdentity: { agentsByOwner: async () => { throw Error('Offline'); } },
    system: { account: async () => ({ data: { free: 80n, frozen: 10n, reserved: 20n } }) },
    ledger: { instruments: { entries: async () => [entry('miner', false), entry('agent', true)] } },
    assets: { account: async (id, address) => {
      assert.equal(id, 'agent'); assert.equal(address, 'wallet');
      return { isSome: held, unwrap: () => ({ balance: 2000000000000000000n }) };
    } }
  };
  const connect = async () => ({ rpc: { chain: { getFinalizedHead: async () => hex('block') } },
    at: async head => { assert.equal(head.toHex(), 'block'); return { query }; } });
  const snapshot = await agentSnapshot('wallet', connect);
  assert.equal(snapshot.profiles, null);
  assert.equal(snapshot.balance.available, '0.00000000000000007');
  assert.deepEqual(snapshot.vouchers, [{ instrument: 'agent', units: '2000000000000000000' }]);
  held = false;
  assert.equal((await agentSnapshot('wallet', connect)).vouchers[0].units, '0');
  query.assets.account = async () => { throw Error('Unavailable'); };
  assert.equal((await agentSnapshot('wallet', connect)).vouchers, null);
});

test('wallet-wide spending walks all index pages and counts only finalized miner payouts', async () => {
  const wallet = encodeAddress(new Uint8Array(32).fill(7));
  const paid = { agent: wallet, miner: wallet, channelId: '0x' + '1'.repeat(64), status: 'settled', observationHead: 'finalized',
    paymentStatus: 'PAID', minerPaid: '850000000000000000', settlement: { event: 'computeChannel.Settled', extrinsicHash: '0x' + '2'.repeat(64) } };
  const open = { ...paid, channelId: '0x' + '3'.repeat(64), observationHead: 'best', paymentStatus: 'LOCKED' };
  const pages = async url => {
    const params = new URL(url).searchParams, offset = Number(params.get('offset'));
    assert.equal(params.get('agent'), wallet);
    return { ok: true, json: async () => ({ data: [offset ? open : paid], pagination: { offset, total: 2, hasMore: !offset } }) };
  };
  const result = await indexedMinerSpending(wallet, pages);
  assert.equal(result.total, '0.85');
  assert.equal(result.payments.length, 1);
  await assert.rejects(indexedMinerSpending(wallet, async () => ({ ok: false })), /unavailable/);
});
