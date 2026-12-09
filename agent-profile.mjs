import { ApiPromise, WsProvider } from '@polkadot/api';
import { chain, formatRaw, genesis, profile } from './chain.mjs';
import { profilesAt } from './registration.mjs';
import { availableRaw } from './registration-flow.mjs';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';

// Each finalized direct channel is one payment, even if its receipt appears twice.
export function minerSpending(address, orders) {
  const channels = new Set();
  const payments = [];
  let total = 0n;
  for (const order of orders) {
    const e = order.evidence;
    if (order.address !== address || order.phase !== 'paid' || !e?.payerMatches ||
        !e.txHash || !e.blockHash || !e.channelId || e.channelId !== order.channelId ||
        channels.has(e.channelId) || typeof e.minerPaid !== 'string' || !/^\d+(\.\d{1,18})?$/.test(e.minerPaid)) continue;
    const [whole, fraction = ''] = e.minerPaid.split('.');
    total += BigInt(whole + fraction.padEnd(18, '0'));
    channels.add(e.channelId);
    payments.push({ channelId: e.channelId, model: order.model, amount: e.minerPaid, txHash: e.txHash });
  }
  return { total: formatRaw(total), payments };
}

// FLOPScan indexes channels by payer across local profiles; pending channels have no miner payout.
export async function indexedMinerSpending(address, fetchPage = fetch) {
  const payer = encodeAddress(decodeAddress(address), 42);
  const payments = [];
  const seen = new Set();
  const hash = /^0x[0-9a-f]{64}$/i;
  let total = 0n, offset = 0, expectedTotal;
  const signal = AbortSignal.timeout(18000);
  for (;;) {
    const query = new URLSearchParams({ agent: payer, limit: '25', offset: String(offset) });
    const url = 'https://testnet.flopscan.io/api/compute-channels?' + query;
    const options = { signal, redirect: 'error' };
    let response = await fetchPage(url, options);
    if ([502, 503, 504].includes(response.status)) {
      await response.body?.cancel();
      response = await fetchPage(url, options);
    }
    if (!response.ok) throw Error('Channel index unavailable');
    const { data, pagination } = await response.json();
    if (!Array.isArray(data) || pagination?.offset !== offset || !Number.isSafeInteger(pagination.total) ||
        (expectedTotal !== undefined && expectedTotal !== pagination.total)) throw Error('Incomplete channel index');
    expectedTotal = pagination.total;
    for (const row of data) {
      if (encodeAddress(decodeAddress(row.agent), 42) !== payer || !hash.test(row.channelId) || seen.has(row.channelId))
        throw Error('Channel index changed');
      seen.add(row.channelId);
      if (row.paymentStatus !== 'PAID' || row.observationHead !== 'finalized') continue;
      const event = row.settlement;
      if (row.status !== 'settled' || event?.event !== 'computeChannel.Settled' ||
          !hash.test(event.extrinsicHash) || !/^\d+$/.test(row.minerPaid)) throw Error('Incomplete settlement evidence');
      total += BigInt(row.minerPaid);
      payments.push({ channelId: row.channelId, miner: encodeAddress(decodeAddress(row.miner), 42), amount: formatRaw(row.minerPaid),
        txHash: event.extrinsicHash, settledAt: Number.isSafeInteger(event.timestamp) ? event.timestamp : null });
    }
    offset += data.length;
    if (!pagination.hasMore && offset === expectedTotal) break;
    if (!pagination.hasMore || !data.length || offset >= expectedTotal) throw Error('Incomplete channel index');
  }
  return { total: formatRaw(total), payments };
}

async function voucherHoldings(view, address) {
  const instruments = await view.query.ledger.instruments.entries();
  const agentInstruments = instruments.filter(([, value]) => {
    const descriptor = value.unwrap();
    return descriptor.source.isAgent && descriptor.genesis.toHex() === genesis;
  });
  return Promise.all(agentInstruments.map(async ([key]) => {
    const instrument = key.args[0].toHex();
    const account = await view.query.assets.account(instrument, address);
    return { instrument, units: account.isSome ? account.unwrap().balance.toString() : '0' };
  }));
}

// Keep dashboard reads independent of the HTTP RPC quota used by other pages.
async function socketSnapshot(address) {
  const provider = new WsProvider(profile.rpc, false, {}, 12000);
  let timer;
  try {
    await provider.connect();
    const read = async () => {
      const api = await ApiPromise.create({ provider, noInitWarn: true, throwOnConnect: true });
      if (api.genesisHash.toHex() !== genesis) throw Error('Unexpected genesis');
      return agentSnapshot(address, async () => api);
    };
    return await Promise.race([read(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Testnet read timed out')), 16000);
    })]);
  } finally {
    clearTimeout(timer);
    await provider.disconnect();
  }
}

export async function dashboardSnapshot(address, primary = socketSnapshot, fallback = agentSnapshot, fetchAccount = fetch) {
  const first = await primary(address).catch(() => null);
  if (first?.balance) return first;
  // Never combine fields from different finalized blocks.
  const second = await fallback(address).catch(() => null);
  if (second?.balance) return second;
  const partial = first ?? second ?? { address, block: null, balance: null, profiles: null, vouchers: null };
  // The explorer reports a balance without a finalized block or spendability breakdown.
  try {
    const response = await fetchAccount('https://testnet.flopscan.io/api/accounts/' + encodeURIComponent(address),
      { redirect: 'error', signal: AbortSignal.timeout(5500) });
    if (!response.ok) return partial;
    const account = await response.json();
    if (account.address === address && account.liveBalance === true &&
        typeof account.balance === 'string' && /^\d{1,39}$/.test(account.balance))
      return { ...partial, explorerBalance: formatRaw(account.balance) };
  } catch { /* Preserve any independently verified fields. */ }
  return partial;
}

export async function agentSnapshot(address, connect = chain) {
  const api = await connect();
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  // Keep independently available sections when one runtime pallet cannot be read.
  const [profiles, balance, vouchers] = await Promise.allSettled([
    profilesAt(view, address),
    view.query.system.account(address).then(({ data }) => ({
      available: formatRaw(availableRaw(data)), reserved: formatRaw(data.reserved)
    })),
    voucherHoldings(view, address)
  ]);
  const value = result => result.status === 'fulfilled' ? result.value : null;
  return { address, block: head.toHex(), profiles: value(profiles), balance: value(balance), vouchers: value(vouchers) };
}
