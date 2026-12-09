import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { computeChannel } from '@flop-labs/sdk';
import { formatRaw, verifyPayment } from './chain.mjs';
import { Refusal } from './gateway.mjs';
import { selectedWallet, signingPair } from './wizard-wallet.mjs';
import { checkDirect, finalizeDirect, performDirect, previewDirect } from './direct-network.mjs';
import { findWalletOffer, units } from './wallet-offers.mjs';
import { feeCheck, normalFee, describeFailure } from './wallet-guard.mjs';

const finished = row => ['paid', 'closed', 'failed', 'rejected'].includes(row.phase);
export function createOrders(directory, {
  selectOffer = findWalletOffer, wallet = selectedWallet, unlock = signingPair, preview = previewDirect, perform = performDirect,
  inspect = checkDirect, finalize = finalizeDirect, verify = verifyPayment, targetFor = async () => null
} = {}) {
  const file = join(directory, 'direct-orders.json');
  let rows = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const drafts = new Map(), running = new Set(), checking = new Map();
  // The SDK cannot send a turn until the session handshake has succeeded.
  // Keep the open escrow recoverable without treating it as an in-flight task.
  function refundOnly(row) {
    return !running.has(row.id) && row.phase === 'unknown' && row.stage === 'session' &&
      row.networkState === 'Open' && !!row.channelId && !!row.openingTx && !!row.timeoutBlock &&
      !row.reply && !row.recovery && !row.evidence && !row.uncertainSettlement &&
      !row.finalizeAttempt && !row.forceAttempt && !row.settlementTx;
  }
  const blocked = address => rows.some(r => r.address === address &&
    (running.has(r.id) || (!finished(r) && !refundOnly(r))));
  function commit(next) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temp = file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, file);
    rows = next;
  }
  function save(id, patch) {
    commit(rows.map(row => row.id === id && !finished(row) ? { ...row, ...patch } : row));
  }
  for (const row of rows.filter(r => !finished(r) && !r.channelId)) save(row.id, { phase: 'failed' });
  function find(id) {
    const row = rows.find(r => r.id === id && r.address === wallet().address);
    if (!row) throw new Refusal("Order not found for this wallet.");
    return row;
  }
  function summary(row) {
    const { recovery, ...publicRow } = row;
    const receipt = recovery?.receipt;
    const completionTokens = computeChannel.decodeJournalValue(receipt?.completionTokens)?.toString();
    return { ...publicRow, refundOnly: refundOnly(row), highFee: !!row.finalizeFee && BigInt(row.finalizeFee) > normalFee,
      maxTokens: row.maxTokens ?? 128, finishReason: receipt?.finishReason, completionTokens,
      running: running.has(row.id), finalizeFeeFLOP: row.finalizeFee ? formatRaw(row.finalizeFee) : null };
  }
  async function check(id) {
    const row = find(id);
    if (row.channelId && row.phase === 'closed' && row.terminal === 'TimedOutRefunded' &&
        (!row.closingTx || row.openingPaid == null)) {
      const patch = await inspect(row);
      if (patch.terminal === row.terminal && patch.block === row.block)
        commit(rows.map(r => r.id === id ? { ...r, ...patch } : r));
      return summary(find(id));
    }
    if (row.phase === 'paid' && row.evidence?.payerMatches && row.evidence.voucherUnits == null) {
      const e = row.evidence;
      const fresh = await verify(row.address, row.channelId, e.blockHash + ':' + e.index);
      if (fresh.payerMatches && fresh.txHash === e.txHash && fresh.miner === e.miner && fresh.voucherUnits) {
        commit(rows.map(r => r.id === id ? { ...r, evidence: { ...r.evidence, voucherUnits: fresh.voucherUnits } } : r));
      }
      return summary(find(id));
    }
    if (row.channelId && !finished(row)) {
      if (!checking.has(id)) checking.set(id, Promise.resolve().then(() => inspect(row)).then(patch => {
        if (Object.keys(patch).length) save(id, patch);
      }).finally(() => checking.delete(id)));
      await checking.get(id);
    }
    return summary(find(id));
  }
  async function pairFor(w, input) {
    const pair = await unlock(w, input.password, input.keyfile);
    if (!computeChannel.sameSessionAccount(pair.publicKey, w.address)) {
      pair.lock();
      throw new Refusal("This wallet file belongs to a different address.");
    }
    return pair;
  }
  return {
    list() { return rows.filter(r => r.address === wallet().address).map(summary); },
    check,
    async quote(input) {
      const address = wallet().address;
      if (!address) throw new Refusal("Connect a wallet in Agent setup first.");
      const starterTarget = input.cap == null || input.cap === '' ? await targetFor(address) : null;
      const quote = await selectOffer({ ...input, starterTarget }, address, preview);
      const { details } = quote;
      for (const [id, q] of drafts) if (q.expires < Date.now()) drafts.delete(id);
      if (drafts.size >= 30) drafts.delete(drafts.keys().next().value);
      const id = randomUUID(), expires = Math.min(quote.task.validUntil ?? Infinity, Date.now() + 120000);
      drafts.set(id, { ...quote.task, ...details, id, expires });
      return { ...quote.task, id, expires, costs: details.costs, fee: details.fee, openingFeeLimit: formatRaw(details.feeCeiling),
        reviewedFee: details.feeCeiling, highFee: BigInt(details.feeCeiling) > normalFee };
    },
    async submit(input) {
      const w = wallet();
      if (input.confirm !== true) throw new Refusal("Review and confirm the amount first.");
      const previous = rows.find(r => r.id === input.id && r.address === w.address);
      if (previous) return summary(previous);
      const q = drafts.get(input.id);
      if (!q || q.address !== w.address || q.expires <= Date.now()) throw new Refusal("Offer expired. Request a new estimate.");
      feeCheck(q.feeCeiling, input);
      if (q.targetPayout && q.costs?.taskMinimum != null && units(q.cap) > units(q.costs.taskMinimum) && input.acceptPayout !== true)
        throw new Refusal('Confirm the chosen payout above the estimated minimum or select Lowest task price.');
      if (q.autoEscrow && JSON.stringify(await targetFor(w.address)) !== JSON.stringify(q.starterTarget))
        throw new Refusal('Faucet progress changed. Review a fresh quote before signing.');
      for (const r of rows.filter(r => r.address === w.address && refundOnly(r))) {
        const refreshed = await inspect(r);
        if (!refreshed.networkState && !finished(refreshed))
          throw new Refusal('Could not verify the previous channel. Check payment before signing.');
        save(r.id, refreshed);
      }
      if (blocked(w.address))
        throw new Refusal("Check the outcome of the previous order first.");
      const pair = await pairFor(w, input);
      try {
        const duplicate = rows.find(r => r.id === q.id);
        if (duplicate) { pair.lock(); return summary(duplicate); }
        if (q.expires <= Date.now() || blocked(w.address))
          throw new Refusal("Refresh the order and check the previous payment.");
        const { id, address, miner, model, endpoint, cap, fee, maxTokens, startBlock } = q;
        commit([{ id, address, miner, model, endpoint, cap, fee, history: q.history, maxTokens, startBlock,
          phase: 'ordered', stage: 'recheck', created: Date.now() }, ...rows]);
        drafts.delete(id);
        running.add(id);
        void (async () => {
          try { await perform(q, pair, patch => save(id, patch)); }
          catch (e) {
            const diagnostics = computeChannel.getDirectSessionDiagnostics(e);
            save(id, { phase: find(id).channelId ? 'unknown' : 'failed',
              failureCode: diagnostics?.failure?.code,
              uncertainSettlement: diagnostics?.recovery?.code === 'RECONCILIATION_UNKNOWN',
              message: describeFailure(e, find(id).stage) });
          }
          finally { pair.lock(); running.delete(id); }
          try { await check(id); } catch { /* The operator can recheck the original order. */ }
        })().catch(() => { /* The original intent is durable before any spend. */ });
        return summary(find(id));
      } catch (e) { pair.lock(); throw e; }
    },
    async finish(input) {
      const row = find(input.id);
      if (input.confirm !== true || !row.finalizeFee || row.finalizeFee !== input.fee || input.operation !== row.operation ||
          running.has(row.id) || finished(row) || row.finalizeAttempt) throw new Refusal("Refresh the status and confirm the finalization fee.");
      feeCheck(row.finalizeFee, input);
      if (row.operation === 'timeout' && input.confirmRefund !== true)
        throw new Refusal('Confirm the refund and its separate network fee.');
      const pair = await pairFor(wallet(), input);
      if (running.has(row.id) || find(row.id) !== row) { pair.lock(); throw new Refusal('Order changed. Refresh before signing.'); }
      running.add(row.id);
      try { await finalize(row, pair, patch => save(row.id, patch)); }
      finally { pair.lock(); running.delete(row.id); }
      return check(row.id);
    }
  };
}
