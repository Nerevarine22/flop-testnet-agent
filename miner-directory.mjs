import { createHash } from 'node:crypto';
import { decodeAddress } from '@polkadot/util-crypto';
import { capRaw, Refusal } from './gateway.mjs';

const sources = [
  { name: 'TensorMesh', url: 'https://edge-01.f.tensormesh.app/api/miners', domain: 'f.tensormesh.app', network: 'testnet' },
  { name: 'FlopMesh', url: 'https://flopmesh.com/api/miners', domain: 'flopmesh.com', network: 'flop-testnet' }
];
const maxAge = 180000;

function entry(row, source) {
  if (row?.ready !== true || typeof row.model !== 'string' || !/^[\w./-]{1,160}$/.test(row.model) ||
      !/^0x[\da-f]{64}$/i.test(row.modelHash) || !/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(row.miner) ||
      decodeAddress(row.miner).length !== 32) return;
  const url = new URL(row.endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.port || url.search || url.hash ||
      !url.hostname.endsWith('.' + source.domain)) return;
  const minimum = String(row.minEscrowFlop);
  if (capRaw(minimum) <= 0n) return;
  const starter = row.starterMinEscrowFlop == null ? null : String(row.starterMinEscrowFlop);
  const hasStarter = starter && capRaw(starter) > 0n && capRaw(starter) < capRaw(minimum);
  const modelHash = row.modelHash.toLowerCase();
  const id = createHash('sha256').update(JSON.stringify([url.origin, row.miner, row.model, modelHash])).digest('hex');
  return { id, source: source.name, miner: row.miner, endpoint: url.origin, model: row.model, modelHash, minimum, starter: hasStarter ? starter : null };
}

export function createMinerDirectory(fetcher = fetch, now = Date.now) {
  let cached, pending;
  async function loadSource(source) {
    const r = await fetcher(source.url, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw Error();
    const data = await r.json();
    const observed = Date.parse(data.updatedAt);
    if (data.network !== source.network || !Array.isArray(data.data) || !Number.isFinite(observed) ||
        observed > now() + 30000 || now() - observed > maxAge) throw Error();
    const rows = [];
    for (const row of data.data.slice(0, 500)) {
      try { const valid = entry(row, source); if (valid) rows.push(valid); } catch { /* Skip malformed advertisements. */ }
    }
    return { observed, rows };
  }
  async function load() {
    const results = await Promise.allSettled(sources.map(loadSource));
    const unavailable = [], miners = new Map(), observations = [];
    results.forEach((result, index) => {
      if (result.status === 'rejected') { unavailable.push(sources[index].name); return; }
      observations.push(result.value.observed);
      for (const row of result.value.rows) miners.set(row.id, row);
    });
    const updated = now();
    const rows = [...miners.values()].sort((a, b) => Number(a.minimum) - Number(b.minimum) || a.model.localeCompare(b.model) || a.endpoint.localeCompare(b.endpoint));
    const value = { miners: rows, updated, unavailable };
    cached = { value, until: Math.min(updated + (unavailable.length ? 5000 : 20000), ...observations.map(x => x + maxAge)) };
    return value;
  }
  function list(fresh = false) {
    if (!fresh && cached?.until > now()) return cached.value;
    return pending ||= load().finally(() => { pending = null; });
  }
  return { list, async select(id, cap) {
    const row = (await list(true)).miners.find(m => m.id === id);
    if (!row) throw new Refusal("This miner is no longer available. Refresh the directory and select another.");
    const minimum = row.starter ?? row.minimum;
    if (capRaw(cap) < capRaw(minimum)) throw new Refusal("This miner requires at least " + minimum + " FLOP plus the network fee.");
    return row;
  } };
}

export const minerDirectory = createMinerDirectory();
