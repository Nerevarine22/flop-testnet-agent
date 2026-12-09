import { decodeAddress } from '@polkadot/util-crypto';
import { capRaw, Refusal } from './gateway.mjs';
import { profile, formatRaw } from './chain.mjs';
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
        !/^\d{1,39}$/.test(route.minEscrowRaw) || (cap != null && BigInt(route.minEscrowRaw) > cap)) continue;
    try {
      const account = decodeAddress(route.miner);
      if (account.length !== 32 || payer.equals(account)) continue;
    } catch { continue; }
    const model = models.find(m => m.id === route.model)?.['x-flop'];
    const price = model?.price_sources?.find(p => p.miner_address === route.miner && Date.parse(p.expires_at) > now);
    if (!price || !hash.test(model.model_hash) || !hash.test(model.decode_policy_hash)) continue;
    candidates.push({ miner: route.miner, model: route.model, endpoint: relay + '/miner-session/' + route.miner,
      enclave: route.enclaveKey, minimum: route.minEscrowRaw, modelHash: model.model_hash,
      promptRate: price.gn_per_prompt_token, replyRate: price.gn_per_completion_token,
      precision: model.precision, registryModel: model.registry_model, registryVersion: model.registry_version,
      backendModelName: model.backend_model_name, policy: model.decode_policy_hash,
      validUntil: Math.min(route.expiresAt, Date.parse(price.expires_at)) });
  }
  return candidates.sort((a,b) => a.minimum === b.minimum ? b.validUntil - a.validUntil :
    BigInt(a.minimum) < BigInt(b.minimum) ? -1 : 1);
}

export function createRelayCooldown(now = Date.now) {
  let until = 0;
  function check() {
    if (until <= now()) return;
    const error = new Refusal('FLOP Chat relay rate limit (HTTP 429). Nothing was signed.');
    error.retryAt = until;
    throw error;
  }
  return {
    check,
    get retryAt() { return until > now() ? until : 0; },
    hit(response) {
      const header = response.headers.get('Retry-After');
      const start = now();
      const end = /^\d+$/.test(header) ? start + Number(header) * 1000 : Date.parse(header);
      until = Math.max(until, Number.isSafeInteger(end) && end > start ? end : start + 60000);
      check();
    }
  };
}
export const relayCooldown = createRelayCooldown();

export async function walletRoutes(address, cap, miner) {
  relayCooldown.check();
  async function read(url) {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (r.status === 429 && url.startsWith(relay + '/')) {
      await r.body?.cancel();
      relayCooldown.hit(r);
    }
    if (!r.ok) throw new Refusal('Wallet routing is unavailable. Try discovery again later.');
    const { data } = await r.json();
    if (!Array.isArray(data)) throw new Refusal('Invalid wallet routing data.');
    return data;
  }
  const [routes, models] = await Promise.all([
    read(relay + '/miner-relay' + (miner ? '?miner=' + encodeURIComponent(miner) : '')),
    read(profile.gateway + '/v1/models')
  ]);
  return eligibleRoutes(routes, models, address, cap == null ? null : capRaw(cap));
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
  const queue = [...new Set(routes.map(r => r.miner))];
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

// Wallet inputs support nine decimals. Always round up to cover the signed minimum.
export function escrowText(raw) {
  return formatRaw(((raw + 999999999n) / 1000000000n) * 1000000000n);
}

export function units(value) {
  if (typeof value !== 'string' || !/^\d+(\.\d{1,18})?$/.test(value))
    throw new Refusal('Cannot verify the payout amount. Check Funding before spending.');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(18, '0'));
}

export const automaticLimit = '0.65';
export function payoutEscrow(remaining, share) {
  if (share == null || share <= 0n || share > 1000n)
    throw new Refusal('Cannot verify the miner share. No wallet payment was prepared.');
  return escrowText((units(remaining) * 1000n + share - 1n) / share);
}

export function starterTarget(address, grant, rules, payments, orders = []) {
  if (!grant || String(grant.amount) !== String(rules.first)) return null;
  if (!grant.confirmedAt || !rules.minimumSpend || !Array.isArray(payments) ||
      orders.some(r => r.phase === 'paid' && !payments.some(p => p.txHash === r.evidence?.txHash && p.channelId === r.channelId)))
    throw new Refusal('Check the original grant and payment history in Funding before another purchase.');
  const minimum = units(rules.minimumSpend);
  let paid = 0n, uncertain = false;
  for (const p of payments) {
    if (!p.miner || p.miner === address || !units(p.amount)) continue;
    if (p.settledAt > grant.confirmedAt) paid += units(p.amount);
    else if (!p.settledAt || !grant.submittedAt || p.settledAt >= grant.submittedAt) uncertain = true;
  }
  if (paid >= minimum) return null;
  if (uncertain) throw new Refusal('Payment timing is uncertain. Check Funding before another purchase.');
  return { minimum: rules.minimumSpend, paid: formatRaw(paid), remaining: formatRaw(minimum - paid),
    grantTx: grant.txHash, refill: rules.refill };
}

export async function findWalletOffer(input, address, preview, discover = rankedRoutes, reload = walletRoutes) {
  const { prompt, maxTokens = 512 } = input;
  const cap = input.cap === '' || input.cap == null ? null : input.cap;
  const target = cap === null ? input.starterTarget : null;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000 ||
      ![128, 512, 1024, 2048].includes(maxTokens) || (cap !== null && !capRaw(cap)))
    throw new Refusal('Enter a task, a positive escrow limit and a valid output length.');
  const limit = capRaw(automaticLimit);
  const routes = await discover(address, cap ?? automaticLimit);
  const overBudget = 'No verified offer fits the automatic limit of ' + automaticLimit +
    ' FLOP including the opening fee and still leaves a recovery reserve. No funds were locked.';
  if (!routes.length) throw new Refusal(cap === null ? overBudget : 'No current wallet route fits this escrow limit. Check again later.');
  let costError, lastReason, belowTarget = false, exceeded = false;
  let quotesAttempted = false;
  const quotes = [];
  const minimum = r => cap === null ? BigInt(r.minimum) : capRaw(cap);
  // Compare prices before asking the relay for fresh readiness proofs.
  routes.sort((a,b) => minimum(a) < minimum(b) ? -1 : minimum(a) > minimum(b) ? 1 : 0);
  for (const route of routes) {
    // Leave time for review instead of exhausting the lifetime of a verified quote.
    if (quotes.some(q => q.details.quotedAt && Date.now() - q.details.quotedAt > 30000)) break;
    if (route.validUntil <= Date.now()) continue;
    if (cap === null && minimum(route) >= limit) { exceeded = true; continue; }
    if (quotes.some(q => q.task.validUntil > Date.now() && q.total < minimum(route))) {
      const best = await pick();
      if (best) return best;
    }
    const task = { ...route, address, prompt: prompt.trim(), cap: cap ?? escrowText(minimum(route)), autoEscrow: cap === null,
      starterTarget: target, targetPayout: !!target && input.pricing !== 'lowest', maxTokens };
    try {
      const details = await preview(task);
      if (task.targetPayout && (details.costs?.miner == null || units(details.costs.miner) < units(target.remaining))) {
        belowTarget = true;
        continue;
      }
      if (task.autoEscrow && details.escrow != null) task.cap = details.escrow;
      const fee = BigInt(details.feeRaw ?? details.feeCeiling ?? capRaw(details.fee));
      if (fee < 0n || !capRaw(task.cap) || capRaw(task.cap) < minimum(route)) continue;
      const total = capRaw(task.cap) + fee;
      if (task.autoEscrow) {
        const reserve = details.costs?.timeout == null ? 0n : units(details.costs.timeout);
        if (total > limit || (details.costs?.remaining != null &&
            units(details.costs.remaining) < (reserve > units('0.05') ? reserve : units('0.05')))) {
          exceeded = true;
          continue;
        }
      }
      quotesAttempted = true;
      quotes.push({ task, details, total });
    } catch (error) {
      if (error.retryAt) throw error;
      if (error instanceof Refusal && error.message.includes('HTTP 429')) {
        if (quotes.length) break;
        throw error;
      }
      if (/session offer discovery HTTP 429\b/.test(error?.message)) {
        if (quotes.length) break;
        throw new Refusal('FLOP Mailbox rate limit (HTTP 429). Wait before requesting a fresh quote. No funds were locked.');
      }
      if (error instanceof computeChannel.FeeMultiplierExceededError) throw new Refusal(describeFailure(error));
      if (error instanceof Refusal) lastReason = error.message;
      if (error instanceof Refusal && typeof error.openingFee === 'bigint' &&
          (!costError || (error.total ?? error.openingFee) < (costError.total ?? costError.openingFee))) costError = error;
    }
  }
  async function pick() {
    const live = quotes.splice(0).sort((a,b) =>
      a.total === b.total ? (b.task.history?.score ?? 0) - (a.task.history?.score ?? 0) : a.total < b.total ? -1 : 1);
    let renewed;
    for (const { task, details } of live) {
      if (details.quotedAt && task.validUntil < Date.now() + 30000) {
        renewed ??= await reload(address, cap ?? automaticLimit);
        const match = renewed.find(r => ['miner', 'model', 'modelHash', 'enclave', 'policy', 'endpoint', 'precision',
          'minimum', 'promptRate', 'replyRate', 'registryModel', 'registryVersion', 'backendModelName']
          .every(k => r[k] === task[k]));
        if (!match) continue;
        task.validUntil = match.validUntil;
      }
      if (details.quotedAt) task.validUntil = Math.min(task.validUntil, details.quotedAt + 120000);
      if (task.validUntil <= Date.now()) continue;
      const { verifyMiner, ...verified } = details;
      try { await verifyMiner?.(); }
      catch (error) {
        if (error.retryAt) throw error;
        lastReason = error instanceof Refusal ? error.message : 'Miner readiness could not be verified. No funds were locked.';
        continue;
      }
      if (task.validUntil > Date.now()) return { task: { ...task, starterTarget: target }, details: verified };
    }
    if (live.length) lastReason ??= 'The verified offers expired or changed. Refresh the quote. No funds were locked.';
  }
  const best = await pick();
  if (best) return best;
  if (lastReason && quotesAttempted) throw new Refusal(lastReason);
  if (exceeded) throw new Refusal(overBudget);
  if (belowTarget) throw new Refusal('No affordable verified offer pays the miner at least ' +
    target.remaining + ' FLOP for this task. No funds were locked. Check Funding or review a smaller payment under Advanced.');
  if (costError) throw costError;
  if (lastReason) throw new Refusal(lastReason);
  throw new Refusal('No ready miner with a verified signed offer matched your limit. No funds were reserved. Try again later.');
}
