import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class Refusal extends Error {}
export function capRaw(text) {
  if (typeof text !== 'string' || !/^(0|[1-9]\d{0,7})(\.\d{1,9})?$/.test(text))
    throw new Refusal('Enter a FLOP limit with up to nine decimal places.');
  if (text.replace('.', '').replace(/^0+|0+$/g, '').length > 15) throw new Refusal('Limit exceeds supported precision.');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole + fraction.padEnd(18, '0'));
}

export function openJournal(directory) {
  const path = join(directory, 'requests.json');
  const rows = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  if (!Array.isArray(rows)) throw Error('Invalid request journal');
  function save(next) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path + '.' + randomUUID();
    writeFileSync(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temporary, path);
    rows.splice(0, rows.length, ...next);
  }
  return {
    rows,
    committed: () => rows.reduce((sum, row) => sum + BigInt(row.debit), 0n),
    reserve(row, limit) {
      if (rows.some(r => r.pending)) throw new Refusal('Reconcile the previous request before sending another.');
      const cap = capRaw(row.cap);
      if (!cap || cap + this.committed() > capRaw(limit)) throw new Refusal('Request exceeds the remaining local budget.');
      save([{ ...row, pending: true, debit: cap.toString(), status: 'Reserved · reconcile receipt' }, ...rows]);
    },
    update(id, changes) {
      if (!rows.some(r => r.id === id)) throw new Refusal('Request not found.');
      save(rows.map(r => r.id === id ? { ...r, ...changes } : r));
    }
  };
}

export function reconcile(row, receipt) {
  if (receipt.request_id !== row.id || !['settled', 'released', 'estimated', 'reserved'].includes(receipt.state))
    throw new Refusal('Receipt identity or state mismatch.');
  if (!row.pending) return {};
  if (receipt.state === 'released') return { pending: false, debit: '0', status: 'Broker released reservation' };
  if (receipt.state !== 'settled' || (typeof receipt.settled_spend_raw !== 'string' || !/^\d+$/.test(receipt.settled_spend_raw)))
    return { status: 'Broker ' + receipt.state + ' · exact debit unresolved' };
  const debit = BigInt(receipt.settled_spend_raw);
  if (debit > capRaw(row.cap)) return { pending: true, debit: debit.toString(), status: 'Debit exceeds cap · contact issuer' };
  return { pending: false, debit: debit.toString(), status: 'Broker settled · channel evidence pending' };
}

export async function quoteTask(call, catalog, { model, prompt, cap }) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000 || typeof model !== 'string')
    throw new Refusal('Enter a task of up to 8,000 characters.');
  if (!capRaw(cap)) throw new Refusal('Enter a positive request limit.');
  let capability = '';
  if (model === 'auto') {
    const discovery = await call('/models/discover', { prompt, max_cost_flop: Number(cap), limit: 5 });
    capability = discovery.inferred_capability;
    const candidates = (discovery.models || []).map(m => m.model_id).filter(id => catalog.includes(id));
    model = candidates.includes(discovery.recommended) ? discovery.recommended : candidates[0];
    if (!model) throw new Refusal('Discovery returned no eligible recommendation. Choose a model manually.');
  }
  if (!catalog.includes(model)) throw new Refusal('Model is absent from the current catalog.');
  const payload = { model, messages: [{ role: 'user', content: prompt }], max_tokens: 128 };
  const estimate = await call('/models/estimate', payload);
  if (estimate.model !== model || !Number.isFinite(estimate.estimated_cost_flop) || estimate.estimated_cost_flop < 0 ||
      estimate.estimated_cost_flop > Number(cap) || !(estimate.available_miners > 0))
    throw new Refusal('No eligible estimate within the specified FLOP limit.');
  return { payload, cap, capability, estimate: estimate.estimated_cost_flop };
}
