import { chain, formatRaw, genesis } from './chain.mjs';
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
