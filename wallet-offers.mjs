import { decodeAddress } from '@polkadot/util-crypto';
import { capRaw, Refusal } from './gateway.mjs';
import { profile } from './chain.mjs';
import { computeChannel } from '@flop-labs/sdk';
import { describeFailure } from './wallet-guard.mjs';

const relay = 'https://chat.flop.network/api';
const hash = /^0x[0-9a-f]{64}$/i;

export function eligibleRoutes(routes, models, address, cap, now = Date.now()) {
  const payer = Buffer.from(decodeAddress(address));
  const candidates = [];
  for (const route of routes) {
    if (!route || !/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(route.miner) ||
        !hash.test(route.enclaveKey) || !Number.isSafeInteger(route.expiresAt) || route.expiresAt <= now ||
        !/^\d{1,39}$/.test(route.minEscrowRaw) || BigInt(route.minEscrowRaw) > cap) continue;
    try {
      const account = decodeAddress(route.miner);
      if (account.length !== 32 || payer.equals(account)) continue;
    } catch { continue; }
    const model = models.find(m => m.id === route.model)?.['x-flop'];
    const price = model?.price_sources?.find(p => p.miner_address === route.miner && Date.parse(p.expires_at) > now);
    if (!price || !hash.test(model.model_hash) || !hash.test(model.decode_policy_hash)) continue;
    candidates.push({ miner: route.miner, model: route.model, endpoint: relay + '/miner-session/' + route.miner,
      enclave: route.enclaveKey, minimum: route.minEscrowRaw, modelHash: model.model_hash,
      precision: model.precision, registryModel: model.registry_model, registryVersion: model.registry_version,
      backendModelName: model.backend_model_name, policy: model.decode_policy_hash,
      validUntil: Math.min(route.expiresAt, Date.parse(price.expires_at)) });
  }
  return candidates.sort((a,b) => a.minimum === b.minimum ? b.validUntil - a.validUntil :
    BigInt(a.minimum) < BigInt(b.minimum) ? -1 : 1);
}

export async function walletRoutes(address, cap, miner) {
  async function read(url) {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Refusal('Wallet routing is unavailable. Try discovery again later.');
    const { data } = await r.json();
    if (!Array.isArray(data)) throw new Refusal('Invalid wallet routing data.');
    return data;
  }
  const [routes, models] = await Promise.all([
    read(relay + '/miner-relay' + (miner ? '?miner=' + encodeURIComponent(miner) : '')),
    read(profile.gateway + '/v1/models')
  ]);
  return eligibleRoutes(routes, models, address, capRaw(cap));
}

export function historyFor(route, rows) {
  const seen = new Set();
  let paid = 0, failed = 0;
  for (const row of rows) {
    if (row.miner !== route.miner || row.modelHash !== route.modelHash || row.observationHead !== 'finalized' ||
        !hash.test(row.channelId) || seen.has(row.channelId) || !row.agent || row.agent === route.miner) continue;
    seen.add(row.channelId);
    if (row.status === 'settled' && row.paymentStatus === 'PAID' && row.settlement?.event === 'computeChannel.Settled' &&
        hash.test(row.settlement.extrinsicHash) && /^[1-9]\d*$/.test(row.minerPaid)) paid++;
    else if (row.paymentStatus === 'REFUNDED' || ['timedout','expired','forfeited'].includes(row.status)) failed++;
  }
  const completed = paid + failed;
  return { paid, failed, completed, eligible: completed >= 5 && paid * 5 >= completed * 4,
    score: (paid + 1) / (completed + 2) };
}

async function minerRows(miner) {
  const url = new URL('https://testnet.flopscan.io/api/compute-channels');
  url.search = new URLSearchParams({ miner, limit: '100', offset: '0' });
  const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Refusal('FLOPScan history unavailable.');
  const { data } = await r.json();
  if (!Array.isArray(data)) throw new Refusal('Invalid FLOPScan history.');
  return data;
}

export async function rankMiners(routes, read = minerRows) {
  if (!routes.length) return [];
  const results = new Map();
  const queue = [...new Set(routes.map(r => r.miner))].slice(0, 24);
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (queue.length) {
      const miner = queue.shift();
      try { results.set(miner, await read(miner)); } catch { /* Skip unverified history. */ }
    }
  }));
  if (!results.size) throw new Refusal('Cannot verify miner history on FLOPScan. No payment was made.');
  const ranked = routes.map(r => ({ ...r, history: historyFor(r, results.get(r.miner) ?? []) }))
    .filter(r => r.history.eligible).sort((a,b) => b.history.score - a.history.score || b.validUntil - a.validUntil);
  if (!ranked.length) throw new Refusal('No verified miner met the history filter. We require at least 5 completed channels for the model and 80% paid in the last 100 channels. No funds were reserved.');
  return ranked;
}

async function rankedRoutes(address, cap) {
  return rankMiners(await walletRoutes(address, cap));
}

export async function findWalletOffer(input, address, preview, discover = rankedRoutes) {
  const { prompt, cap, maxTokens = 512 } = input;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000 ||
      ![128, 512, 1024, 2048].includes(maxTokens) || !capRaw(cap))
    throw new Refusal('Enter a task, a positive escrow limit and a valid output length.');
  const routes = await discover(address, cap);
  if (!routes.length) throw new Refusal('No current wallet route fits this escrow limit. Check again later.');
  let costError, lastReason;
  for (const route of routes.slice(0, 6)) {
    if (route.validUntil <= Date.now()) continue;
    const task = { ...route, address, prompt: prompt.trim(), cap, maxTokens };
    try {
      const details = await preview(task);
      return { task, details };
    } catch (error) {
      if (error instanceof computeChannel.FeeMultiplierExceededError) throw new Refusal(describeFailure(error));
      if (error instanceof Refusal) lastReason = error.message;
      if (error instanceof Refusal && typeof error.openingFee === 'bigint' &&
          (!costError || error.openingFee < costError.openingFee)) costError = error;
    }
  }
  if (costError) throw costError;
  if (lastReason) throw new Refusal(lastReason);
  throw new Refusal('No ready miner with a verified signed offer matched your limit. No funds were reserved. Try again later.');
}
