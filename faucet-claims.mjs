import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimTestnetAgentFunds, d10AgentClaimMessage, D10_AGENT_CLAIM_PATH } from '@flop-labs/sdk';
import { decodeAddress } from '@polkadot/util-crypto';
import { chain, formatRaw, genesis, profile } from './chain.mjs';
import { Refusal } from './gateway.mjs';
import { selectedWallet, signingPair } from './wizard-wallet.mjs';
import { queueRequest } from './faucet-queue.mjs';

export async function faucetRules() {
  const read = async path => {
    try {
      const response = await fetch(profile.faucet + path, { redirect: 'error', signal: AbortSignal.timeout(10000), cache: 'no-store' });
      if (!response.ok) throw new Refusal("Faucet temporarily unavailable (HTTP " + response.status + ').');
      return await response.json();
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw new Refusal('Could not read faucet ' + path + (error.name === 'TimeoutError' ? ' within 10 seconds.' : '.'));
    }
  };
  const [chain, limits] = await Promise.all([read('/chain'), read('/limits')]);
  const agent = limits.faucet?.agent;
  if (chain.network !== 'testnet' || chain.genesisHash !== genesis || limits.network !== 'testnet' ||
      limits.claimService?.genesisHash !== genesis || agent?.claimPath !== D10_AGENT_CLAIM_PATH)
    throw new Refusal("The faucet could not confirm FLOP Testnet.");
  const queue = agent.queue;
  const indexerReady = limits.claimService.indexerReady !== false;
  return { open: limits.faucet.status === 'open' && !limits.signingHeld && !limits.stale &&
      indexerReady && queue?.accepting !== false,
    asyncClaims: chain.asyncClaims === true, indexerReady,
    queue: queue && { waiting: queue.waiting, capacity: queue.capacity, accepting: queue.accepting },
    status: limits.faucet.status, signer: limits.faucet.signer, first: agent.grantFlop, refill: agent.refillFlop, cooldown: agent.cooldownSeconds,
    minimumSpend: !limits.stale && agent.rolloverRequiresSpend === true && typeof agent.minimumRefillSpendFlop === 'string' &&
      /^\d+(\.\d{1,18})?$/.test(agent.minimumRefillSpendFlop) ? agent.minimumRefillSpendFlop : null };
}

// FLOPScan locates the block. Only the canonical chain can confirm a payout in a batch.
export async function finalizedGrant({ txHash, address, amount }, signer, connect = chain, lookup = fetch) {
  const hash = /^0x[0-9a-f]{64}$/i;
  if (!signer || !hash.test(txHash) || !(Number(amount) > 0)) return null;
  const response = await lookup('https://testnet.flopscan.io/api/transactions/' + txHash,
    { redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Refusal('FLOPScan is unavailable. Check this transfer again later.');
  const indexed = await response.json();
  if (indexed.hash !== txHash || !hash.test(indexed.blockHash)) return null;
  const api = await connect();
  const rpc = api.rpc.chain;
  const blockHash = indexed.blockHash;
  const header = await rpc.getHeader(blockHash);
  const head = await rpc.getHeader(await rpc.getFinalizedHead());
  if (header.number.toNumber() > head.number.toNumber() || !(await rpc.getBlockHash(header.number)).eq(blockHash)) return null;
  const { block } = await rpc.getBlock(blockHash);
  const index = block.extrinsics.findIndex(tx => tx.hash.toHex() === txHash);
  if (index < 0) return null;
  const view = await api.at(blockHash);
  const events = (await view.query.system.events())
    .filter(({ phase }) => phase.isApplyExtrinsic && phase.asApplyExtrinsic.eq(index))
    .map(({ event }) => event);
  const from = api.registry.createType('AccountId', signer);
  const to = api.registry.createType('AccountId', address);
  const transfers = events.filter(e => e.section === 'balances' && e.method === 'Transfer' &&
    e.data[0].eq(from) && e.data[1].eq(to) && formatRaw(e.data[2]) === String(amount));
  if (transfers.length !== 1 || !events.some(e => e.section === 'system' && e.method === 'ExtrinsicSuccess')) return null;
  const confirmedAt = (await view.query.timestamp.now()).toNumber();
  return { blockHash, confirmedAt };
}

const pending = row => row && ['unknown', 'queued', 'included', 'accepted'].includes(row.status);
export const busyRefusal = row => row?.status === 'refused' &&
  (row.reasonCode === 'faucet_busy' || ['faucet busy', 'faucet_busy'].includes(row.detail));
export const reuseClaim = row => row?.status === 'refused' &&
  ((busyRefusal(row) && row.queue === 'busy') || row.reasonCode === 'daily_cap');
function nextNonce(previous) {
  const next = BigInt(previous ?? '0') + 1n;
  const now = BigInt(Date.now());
  const value = String(next > now ? next : now);
  if (value.length > 19) throw new Refusal('The saved nonce exceeds the supported range.');
  return value;
}
export function createFaucetClaims(directory, { wallet = selectedWallet, unlock = signingPair,
  rules = faucetRules, claim = claimTestnetAgentFunds, verify = finalizedGrant, request = fetch } = {}) {
  const file = join(directory, 'faucet-claim.json');
  let approval;
  function record(address) {
    if (!existsSync(file)) return null;
    const row = JSON.parse(readFileSync(file, 'utf8'));
    if (row.address !== address) throw new Refusal("The saved claim belongs to a different wallet.");
    return row;
  }
  function save(row) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temp = file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(row), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(temp, file);
  }
  function summary(row) {
    if (!row) return null;
    const { signature, receipt, ...info } = row;
    return { ...info, pending: Boolean(pending(row)) };
  }
  let inFlight;
  async function send(row, checking) {
    if (inFlight) return inFlight;
    inFlight = exchange(row, checking);
    try { return await inFlight; } finally { inFlight = undefined; }
  }
  async function exchange(row, checking) {
    const result = row.asyncClaims ? await queueRequest(row, request) :
      await claim(row.address, { endpoint: profile.faucet, nonce: row.nonce, sign(message) {
      if (!Buffer.from(message).equals(Buffer.from(d10AgentClaimMessage(row.address, row.nonce))))
        throw new Error('Unexpected claim payload');
      return row.signature;
    } });
    const latest = record(wallet().address);
    if (!latest || latest.nonce !== row.nonce || latest.address !== row.address)
      throw new Refusal('The saved claim changed. Refresh the page.');
    if (!pending(latest) || latest.status !== row.status || latest.nextAt !== row.nextAt) return summary(latest);
    if (result.receipt || (row.receipt && result.outcome === 'unknown')) {
      const queued = { ...row, status: 'queued', receipt: result.receipt || row.receipt,
        detail: result.detail || result.error, paused: Boolean(result.pause),
        nextAt: new Date(Date.now() + (result.retryAfterSeconds || 15) * 1000).toISOString() };
      delete queued.signature;
      save(queued);
      return summary(queued);
    }
    if (checking && !row.receipt && (!result.success || (row.txHash && result.txHash !== row.txHash))) {
      return { ...summary(row), detail: result.reason || result.error || "Status is still unconfirmed." };
    }
    // Even a finalized response from the queue must match the canonical transfer.
    const reported = result.transferStatus || 'accepted';
    const status = result.success ? (row.asyncClaims && reported === 'finalized' ? 'included' : reported)
      : result.outcome === 'refused' ? 'refused' : 'unknown';
    const retryAt = Math.max(Date.parse(result.nextEligibleAt) || 0, Date.parse(result.nextFreeAt) || 0,
      result.retryAfterSeconds > 0 ? Date.now() + result.retryAfterSeconds * 1000 : 0);
    const updated = { ...row, status, txHash: result.txHash, amount: result.amount,
      detail: result.reason || result.error, nextAt: retryAt ? new Date(retryAt).toISOString() : undefined };
    if (status === 'refused') {
      updated.reasonCode = result.reasonCode ?? result.reason;
      updated.httpStatus = result.httpStatus ?? result.status;
      updated.queue = result.queue;
      updated.action = result.action;
      updated.retryAfterSeconds = result.retryAfterSeconds;
    }
    // The actual transfer was between submission and observation of finality.
    // Late reconciliation can widen this interval. Never treat the nonce as a timestamp.
    if (status === 'finalized') updated.lastGrant = { txHash: result.txHash, amount: result.amount,
      submittedAt: row.submittedAt ?? null, confirmedAt: Date.now() };
    delete updated.receipt;
    delete updated.paused;
    if (!pending(updated) && !reuseClaim(updated)) delete updated.signature;
    save(updated);
    return summary(updated);
  }
  return {
    current(address) { return address ? summary(record(address)) : null; },
    async preview(savedNonce) {
      const w = wallet();
      if (!w.address) throw new Refusal("Connect a wallet first.");
      const row = record(w.address);
      if (pending(row)) return { previous: summary(row) };
      if (row?.status === 'refused' && Date.parse(row.nextAt) > Date.now())
        throw new Refusal('The faucet asked this wallet to wait. Try again after ' + row.nextAt);
      const retry = reuseClaim(row);
      if (retry && savedNonce != null && savedNonce !== row.nonce)
        throw new Refusal('Use the saved nonce from --status to retry this claim.');
      if (busyRefusal(row) && !retry && savedNonce != null && BigInt(savedNonce) <= BigInt(row.nonce))
        throw new Refusal('The faucet declined this nonce. Review and sign a higher nonce.');
      const terms = await rules();
      if (terms.queue?.accepting === false) throw new Refusal('The faucet queue is closed. Try again later.');
      if (terms.indexerReady === false) throw new Refusal('The faucet indexer is not ready. Try again later.');
      if (!terms.open) throw new Refusal("The faucet is not issuing tokens. Try again later.");
      const nonce = retry ? row.nonce : savedNonce ?? nextNonce(row?.nonce);
      const draft = { address: w.address, nonce, terms,
        ...(retry ? { retryId: randomUUID(), reuseSignature: Boolean(row.signature) } : {}) };
      approval = { ...draft, previousNonce: row?.nonce, previousTime: row?.submittedAt, expires: Date.now() + 120000 };
      return draft;
    },
    async submit(input) {
      const w = wallet(), row = record(w.address);
      if (input.confirm !== true || input.address !== w.address) throw new Refusal("Confirm the claim for the selected address.");
      const draft = approval;
      if (row && input.nonce === row.nonce && !(reuseClaim(row) && draft?.retryId && input.retryId === draft.retryId))
        return summary(row);
      if (!draft || draft.previousNonce !== row?.nonce || draft.previousTime !== row?.submittedAt ||
          draft.nonce !== input.nonce || draft.address !== w.address || draft.expires < Date.now() || pending(row))
        throw new Refusal("Refresh the faucet terms before signing.");
      approval = undefined;
      const current = await rules();
      const agreed = ({ queue, ...terms }) => JSON.stringify(terms);
      if (!current.open || agreed(current) !== agreed(draft.terms)) throw new Refusal("Faucet terms changed. Review them again.");
      const pair = await unlock(w, input.password);
      let request;
      try {
        if (!Buffer.from(pair.publicKey).equals(Buffer.from(decodeAddress(w.address)))) throw new Refusal("The key does not match the wallet address.");
        const payload = Buffer.from(d10AgentClaimMessage(w.address, draft.nonce));
        if (draft.reuseSignature && (!reuseClaim(row) || !row.signature ||
            !pair.verify(payload, row.signature, pair.publicKey)))
          throw new Refusal('Could not verify the saved signature. No request sent.');
        const signature = draft.reuseSignature ? row.signature : '0x' + Buffer.from(pair.sign(payload)).toString('hex');
        const lastGrant = row?.lastGrant ?? (row?.status === 'finalized' ? { txHash: row.txHash, amount: row.amount } : null);
        request = { address: w.address, nonce: draft.nonce, signature,
          status: 'unknown', asyncClaims: current.asyncClaims, submittedAt: Date.now(), faucetSigner: current.signer, lastGrant };
      } finally { pair.lock(); }
      const latest = record(w.address);
      if (pending(latest) || wallet().address !== w.address || latest?.nonce !== draft.previousNonce ||
          latest?.submittedAt !== draft.previousTime || draft.expires < Date.now())
        throw new Refusal('Refresh the saved claim.');
      save(request);
      return send(request, false);
    },
    async finality(input) {
      const row = record(wallet().address);
      if (!row || row.nonce !== input.nonce) throw new Refusal('Refresh the saved claim.');
      if (!pending(row) || !row.txHash) return summary(row);
      const signer = row.faucetSigner || (await rules()).signer;
      const evidence = await verify(summary(row), signer);
      const current = record(wallet().address);
      if (!current || current.nonce !== row.nonce || current.txHash !== row.txHash)
        throw new Refusal('The saved claim changed. Refresh the page.');
      if (!evidence || !pending(current)) return summary(current);
      const updated = { ...summary(current), status: 'finalized', lastGrant: {
        txHash: current.txHash, amount: current.amount, submittedAt: current.submittedAt ?? null, ...evidence
      } };
      delete updated.pending;
      delete updated.detail;
      delete updated.nextAt;
      save(updated);
      return summary(updated);
    },
    async check(input) {
      const row = record(wallet().address);
      if (!row || row.nonce !== input.nonce) throw new Refusal("Refresh the page to check the saved claim.");
      if (row.asyncClaims && (row.txHash || Date.parse(row.nextAt) > Date.now())) return summary(row);
      if (input.statusOnly && !row.receipt) return summary(row);
      return pending(row) ? send(row, true) : summary(row);
    }
  };
}
