import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { computeChannel } from '@flop-labs/sdk';
import { formatRaw } from './chain.mjs';
import { Refusal } from './gateway.mjs';
import { selectedWallet, signingPair } from './wizard-wallet.mjs';
import { checkDirect, resolveTask, finalizeDirect, performDirect, previewDirect } from './direct-network.mjs';

const finished = row => ['paid', 'closed', 'failed', 'rejected'].includes(row.phase);
export function createOrders(directory, {
  wallet = selectedWallet, unlock = signingPair, preview = previewDirect, perform = performDirect,
  inspect = checkDirect, finalize = finalizeDirect
} = {}) {
  const file = join(directory, 'direct-orders.json');
  let rows = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const drafts = new Map(), running = new Set(), checking = new Map();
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
    if (!row) throw new Refusal('Замовлення цього гаманця не знайдено.');
    return row;
  }
  function summary(row) {
    const { recovery, ...publicRow } = row;
    const receipt = recovery?.receipt;
    const completionTokens = computeChannel.decodeJournalValue(receipt?.completionTokens)?.toString();
    return { ...publicRow, maxTokens: row.maxTokens ?? 128, finishReason: receipt?.finishReason, completionTokens,
      running: running.has(row.id), finalizeFeeFLOP: row.finalizeFee ? formatRaw(row.finalizeFee) : null };
  }
  async function check(id) {
    const row = find(id);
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
      throw new Refusal('Цей файл гаманця належить іншій адресі.');
    }
    return pair;
  }
  return {
    list() { return rows.filter(r => r.address === wallet().address).map(summary); },
    check,
    async quote(input) {
      const address = wallet().address;
      if (!address) throw new Refusal('Спочатку підключіть гаманець у майстрі.');
      const task = await resolveTask(input, address);
      const details = await preview(task);
      for (const [id, q] of drafts) if (q.expires < Date.now()) drafts.delete(id);
      if (drafts.size >= 30) drafts.delete(drafts.keys().next().value);
      const id = randomUUID(), expires = Date.now() + 120000;
      drafts.set(id, { ...task, ...details, id, expires });
      return { ...task, id, expires, fee: details.fee, openingFeeLimit: formatRaw(details.feeCeiling) };
    },
    async submit(input) {
      const w = wallet();
      if (input.confirm !== true) throw new Refusal('Спочатку перегляньте й підтвердьте суму.');
      const previous = rows.find(r => r.id === input.id && r.address === w.address);
      if (previous) return summary(previous);
      const q = drafts.get(input.id);
      if (!q || q.address !== w.address || q.expires <= Date.now()) throw new Refusal('Термін пропозиції минув. Оновіть розрахунок.');
      if (rows.some(r => r.address === w.address && (!finished(r) || running.has(r.id))))
        throw new Refusal('Спочатку перевірте результат попереднього замовлення.');
      const pair = await pairFor(w, input);
      try {
        const duplicate = rows.find(r => r.id === q.id);
        if (duplicate) { pair.lock(); return summary(duplicate); }
        if (q.expires <= Date.now() || rows.some(r => r.address === w.address && (!finished(r) || running.has(r.id))))
          throw new Refusal('Оновіть замовлення та перевірте попередній платіж.');
        const { id, address, miner, model, endpoint, cap, fee, maxTokens, startBlock } = q;
        commit([{ id, address, miner, model, endpoint, cap, fee, maxTokens, startBlock, phase: 'ordered', created: Date.now() }, ...rows]);
        drafts.delete(id);
        running.add(id);
        void (async () => {
          try { await perform(q, pair, patch => save(id, patch)); }
          catch (e) { save(id, { phase: find(id).channelId ? 'unknown' : 'failed',
            message: e instanceof Refusal ? e.message : undefined }); }
          finally { pair.lock(); running.delete(id); }
          try { await check(id); } catch { /* The operator can recheck the original order. */ }
        })().catch(() => { /* The original intent is durable before any spend. */ });
        return summary(find(id));
      } catch (e) { pair.lock(); throw e; }
    },
    async finish(input) {
      const row = find(input.id);
      if (input.confirm !== true || !row.finalizeFee || row.finalizeFee !== input.fee ||
          running.has(row.id) || finished(row) || row.finalizeAttempt) throw new Refusal('Оновіть стан і підтвердьте комісію завершення.');
      const pair = await pairFor(wallet(), input);
      try { await finalize(row, pair, patch => save(row.id, patch)); }
      finally { pair.lock(); }
      return check(row.id);
    }
  };
}
