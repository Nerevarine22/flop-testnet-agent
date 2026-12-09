import http from 'node:http';
import { parseArgs } from 'node:util';
import { createWizard, wizardState } from './wizard.mjs';
import { selectedWallet } from './wizard-wallet.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { balance, chain, formatRaw, profile, verifyPayment } from './chain.mjs';
import { profilesAt } from './registration.mjs';
import { capRaw, openJournal, quoteTask, reconcile, Refusal } from './gateway.mjs';
import { identity } from './identity.mjs';
import { createOrders } from './direct-orders.mjs';
import { feeSnapshot } from './direct-network.mjs';
import { minerDirectory } from './miner-directory.mjs';
import { createFaucetClaims, faucetRules } from './faucet-claims.mjs';
import { dashboardSnapshot, indexedMinerSpending, minerSpending } from './agent-profile.mjs';
import { relayCooldown, starterTarget } from './wallet-offers.mjs';

const { values } = parseArgs({ options: { port: { type: 'string', default: '4173' } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid local port.');
if (existsSync('.env')) process.loadEnvFile('.env');
let { address, did } = selectedWallet();
const wizard = createWizard();
const faucetClaims = createFaucetClaims('data');
const orders = createOrders('data', { async targetFor(address) {
  const claim = faucetClaims.current(address);
  if (claim?.pending) throw new Refusal('Check the pending faucet claim before another purchase.');
  const grant = claim?.lastGrant ?? (claim?.status === 'finalized' ? claim : null);
  if (!grant) return null;
  const rules = await faucetRules();
  if (String(grant.amount) !== String(rules.first)) return null;
  const { payments } = await indexedMinerSpending(address);
  return starterTarget(address, grant, rules, payments, orders.list());
} });
const savedBroker = existsSync('data/broker.json') ? JSON.parse(readFileSync('data/broker.json', 'utf8')) : null;
const key = savedBroker ? savedBroker.key : process.env.FLOP_API_KEY;
const origin = savedBroker ? savedBroker.origin : process.env.FLOP_KEY_ORIGIN || '';
if (origin && ![profile.gateway, profile.broker].includes(origin)) throw Error('Unsupported Testnet credential origin.');
const base = origin || profile.gateway;
const limit = savedBroker ? savedBroker.limit : process.env.FLOP_BUDGET || '0';
capRaw(limit);
if (process.env.FLOP_ED25519_SEED) {
  const seed = process.env.FLOP_ED25519_SEED;
  if (!/^[a-f0-9]{64}$/i.test(seed)) throw Error('Invalid local seed.');
  const derived = identity(Buffer.from(seed, 'hex'));
  if (derived.address !== address || derived.did !== did) throw Error('Local identity mismatch.');
}
const journal = openJournal('data');
const csrf = randomBytes(32).toString('hex');
const quotes = new Map();
let busy = false;

async function readJson(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Refusal('Service returned HTTP ' + response.status + '. Check the issuer and service availability.');
  return response.json();
}
function gateway(path, body, authorized = false, headers = {}) {
  if (authorized && !(origin && key)) throw new Refusal('Configure an issuer-bound key locally.');
  return readJson(base + '/v1' + path, { method: body ? 'POST' : 'GET',
    headers: { ...(body && { 'content-type': 'application/json' }), ...(authorized && { authorization: 'Bearer ' + key }), ...headers },
    ...(body && { body: JSON.stringify(body) }) });
}
async function catalog(scope = null) {
  const result = await gateway('/models');
  return result.data.filter(m => !scope || scope.includes(m.id) || scope.includes(m['x-flop']?.registry_model)).map(m => m.id).filter(id => typeof id === 'string');
}
async function account() {
  const info = await gateway('/keys/me', undefined, true);
  if (!Number.isFinite(info.remaining_quota) || info.remaining_quota < 0 ||
      (info.expires_at !== null && (!Number.isSafeInteger(info.expires_at) || info.expires_at <= Date.now())))
    throw new Refusal('Credential expired or quota unavailable.');
  return { remaining: info.remaining_quota, expires: info.expires_at, uses: info.uses_remaining,
    models: Array.isArray(info.scope?.models) ? info.scope.models.map(m => typeof m === 'string' ? m : m.requested_slug || m.registry_model) : null };
}
async function walletState() {
  const api = await chain();
  const head = await api.rpc.chain.getFinalizedHead();
  return { verified: true, specVersion: api.runtimeVersion.specVersion.toNumber(), profiles: address ? await profilesAt(await api.at(head), address) : [] };
}
async function status() {
  const [network, funds, faucet, models, allowance] = await Promise.allSettled([
    walletState(), address ? balance(address) : null, readJson(profile.faucet + '/limits'), catalog(), key && origin ? account() : null
  ]);
  return { address, did, origin: base, chainVerified: !!network.value?.verified, specVersion: network.value?.specVersion, profiles: network.value?.profiles ?? null,
    balance: funds.value ?? null, faucet: { status: faucet.value?.faucet?.status }, models: models.value ?? [],
    profileDirectory: process.cwd(), credentialConfigured: !!key, allowance: allowance.value ?? null, limit, committed: formatRaw(journal.committed()),
    history: journal.rows.slice(0, 30), pending: journal.rows.some(r => r.pending), csrf };
}

async function action(path, data) {
  if (path === '/api/setup/faucet-preview') return faucetClaims.preview();
  if (path === '/api/setup/faucet-submit') return faucetClaims.submit(data);
  if (path === '/api/setup/faucet-check') return faucetClaims.check(data);
  if (path === '/api/setup/faucet-finality') return faucetClaims.finality(data);
  if (['/api/orders/quote', '/api/orders/submit'].includes(path) && wizardState().signer === 'external')
    throw new Refusal('Connect a signing key in Agent setup first.');
  if (['/api/orders/quote', '/api/orders/submit'].includes(path)) relayCooldown.check();
  if (path === '/api/orders/quote') return orders.quote(data);
  if (path === '/api/orders/submit') return orders.submit(data);
  if (path === '/api/orders/check') return orders.check(data.id);
  if (path === '/api/orders/finalize') return orders.finish(data);
  if (path.startsWith('/api/setup/')) {
    const result = await wizard(path.slice('/api/setup/'.length), data);
    if (path === '/api/setup/wallet' || path === '/api/setup/signer') ({ address, did } = selectedWallet());
    return result;
  }
  if (path === '/api/quote') {
    const scope = key && origin ? (await account()).models : null;
    const quote = await quoteTask(gateway, await catalog(scope), data);
    const id = randomUUID();
    for (const [k, q] of quotes) if (q.until <= Date.now()) quotes.delete(k);
    if (quotes.size >= 100) quotes.delete(quotes.keys().next().value);
    quotes.set(id, { ...quote, until: Date.now() + 60000 });
    return { id, model: quote.payload.model, estimate: quote.estimate, capability: quote.capability, cap: quote.cap };
  }
  if (path === '/api/receipt') {
    const row = journal.rows.find(r => r.id === data.id);
    if (!row || row.origin !== origin) throw new Refusal('Request absent or configured issuer differs.');
    const receipt = await gateway('/keys/me/receipts/' + encodeURIComponent(row.id), undefined, true);
    const changes = reconcile(row, receipt);
    journal.update(row.id, changes);
    if (receipt.state === 'settled' && receipt.channel_id && receipt.terminal_event) {
      try {
        const evidence = await verifyPayment(row.address, receipt.channel_id, receipt.terminal_event);
        journal.update(row.id, { evidence, status: 'Finalized channel settlement · ' +
          (evidence.payerMatches ? 'selected wallet paid' : 'different payer') });
      } catch { /* Ledger status is preserved if chain evidence is unavailable. */ }
    }
    return { row: journal.rows.find(r => r.id === data.id) };
  }
  if (path !== '/api/chat') throw new Refusal('Unknown action.');
  const quote = quotes.get(data.quote);
  if (!quote || quote.until <= Date.now() || data.confirm !== true || !address)
    throw new Refusal('Preview again and authorize the quoted request.');
  quotes.delete(data.quote);
  await chain();
  const allowance = await account();
  if (allowance.remaining < Number(quote.cap) || allowance.uses === 0) throw new Refusal('Insufficient broker allowance.');
  if (!(await catalog(allowance.models)).includes(quote.payload.model)) throw new Refusal('Model unavailable or outside credential scope.');
  if (Date.now() >= quote.until) throw new Refusal('Quote expired. Preview again.');
  const id = randomUUID();
  journal.reserve({ id, origin, address, time: new Date().toISOString(), model: quote.payload.model, cap: quote.cap }, limit);
  try {
    const result = await gateway('/chat/completions', { ...quote.payload, stream: false, max_cost_flop: Number(quote.cap) },
      true, { 'X-Request-ID': id, 'Idempotency-Key': id });
    journal.update(id, { status: 'Response received · reconcile receipt' });
    return { text: result.choices?.[0]?.message?.content ?? '', record: journal.rows[0] };
  } catch {
    throw new Refusal('Outcome unknown. Use Check receipt for ' + id + ' before another request.');
  }
}

const files = { '/': ['welcome.html','text/html'], '/funding-progress.js': ['funding-progress.js','text/javascript'], '/welcome.js': ['welcome.js','text/javascript'], '/welcome.css': ['welcome.css','text/css'], '/app.js': ['app.js','text/javascript'], '/style.css': ['style.css','text/css'] };
files['/workspace'] = ['orders.html', 'text/html'];
files['/orders'] = ['orders.html', 'text/html'];
files['/orders.js'] = ['orders.js', 'text/javascript'];
files['/agent'] = ['agent.html', 'text/html'];
files['/agent.js'] = ['agent.js', 'text/javascript'];
for (const lib of ['util','util-crypto','keyring']) {
  files['/wallet-lib/' + lib + '.js'] = ['../node_modules/@polkadot/' + lib + '/bundle-polkadot-' + lib + '.js', 'text/javascript'];
}
const orderActions = ['/api/orders/quote','/api/orders/submit','/api/orders/check','/api/orders/finalize'];
const server = http.createServer(async (req, res) => {
  function json(code, value) {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  }
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" +
    (req.url === '/' ? "; script-src 'self' 'wasm-unsafe-eval'" : ''));
  if (![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host)) return json(403, { error: 'Invalid host' });
  try {
    if (req.method === 'GET' && Object.hasOwn(files, req.url)) {
      const [name, type] = files[req.url];
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
      return res.end(readFileSync(new URL('./public/' + name, import.meta.url)));
    }
    if (req.method === 'GET' && req.url === '/api/setup') {
      const state = wizardState();
      return json(200, { ...state, faucetClaim: faucetClaims.current(state.address), csrf });
    }
    if (req.method === 'GET' && req.url === '/api/setup/faucet-rules') {
      const { address } = selectedWallet();
      const claim = faucetClaims.current(address);
      return json(200, { address, terms: await faucetRules(), pending: !!claim?.pending,
        lastGrant: claim?.lastGrant ?? (claim?.status === 'finalized' ? { txHash: claim.txHash, amount: claim.amount } : null) });
    }
    if (req.method === 'GET' && req.url === '/api/agent') {
      const { address, did } = selectedWallet();
      return json(200, { address, did, spending: minerSpending(address, orders.list()) });
    }
    if (req.method === 'GET' && req.url === '/api/agent/network') {
      const { address } = selectedWallet();
      if (!address) return json(409, { error: 'Connect a wallet in Agent setup.' });
      return json(200, await dashboardSnapshot(address));
    }
    if (req.method === 'GET' && req.url === '/api/agent/payments') {
      const { address } = selectedWallet();
      if (!address) return json(409, { error: 'Connect a wallet in Agent setup.' });
      return json(200, { address, spending: await indexedMinerSpending(address) });
    }
    if (req.method === 'GET' && req.url === '/api/orders/fees')
      return json(200, await feeSnapshot(selectedWallet().address, orders.list().find(r => r.openedBlock)));
    if (req.method === 'GET' && req.url === '/api/orders') return json(200, { orders: orders.list(), relayRetryAt: relayCooldown.retryAt });
    if (req.method === 'GET' && req.url === '/api/miners') return json(200, await minerDirectory.list());
    if (req.method === 'GET' && req.url === '/api/status') return json(200, await status());
    if (req.method !== 'POST' || ![...orderActions,'/api/chat','/api/quote','/api/receipt','/api/setup/wallet','/api/setup/signer','/api/setup/backup','/api/setup/inspect','/api/setup/preview','/api/setup/submit','/api/setup/check','/api/setup/faucet-preview','/api/setup/faucet-submit','/api/setup/faucet-check','/api/setup/faucet-finality'].includes(req.url)) return json(404, { error: 'Not found' });
    if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-csrf-token'] !== csrf)
      return json(403, { error: 'Invalid local request' });
    req.setEncoding('utf8');
    let body = '';
    for await (const part of req) {
      body += part;
      if (Buffer.byteLength(body) > 64000) return json(413, { error: 'Request too large' });
    }
    let data;
    try { data = JSON.parse(body); } catch { return json(400, { error: 'Invalid JSON' }); }
    if (!data || typeof data !== 'object') return json(400, { error: 'Expected an object' });
    if (busy) return json(409, { error: 'Another operation is active.' });
    busy = true;
    try { return json(200, await action(req.url, data)); } finally { busy = false; }
  } catch (error) {
    if (error instanceof Refusal && error.retryAt) return json(429, { error: error.message, relayRetryAt: error.retryAt });
    return json(error instanceof Refusal ? 409 : 502, { error: error instanceof Refusal ? error.message : req.url?.startsWith('/api/setup') ? "Could not complete the check. Verify the network connection and transaction status." : 'Service or evidence unavailable. Reconcile before retrying.' });
  }
});
server.listen(port, '127.0.0.1', () => console.log(`FLOP workspace: http://127.0.0.1:${port}`));
