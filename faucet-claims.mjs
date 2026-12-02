import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimTestnetAgentFunds, d10AgentClaimMessage } from '@flop-labs/sdk';
import { decodeAddress } from '@polkadot/util-crypto';
import { genesis, profile } from './chain.mjs';
import { Refusal } from './gateway.mjs';
import { selectedWallet, signingPair } from './wizard-wallet.mjs';

export async function faucetRules() {
  const read = async path => {
    const response = await fetch(profile.faucet + path, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Refusal("Faucet temporarily unavailable (HTTP " + response.status + ').');
    return response.json();
  };
  const [chain, limits] = await Promise.all([read('/chain'), read('/limits')]);
  const agent = limits.faucet?.agent;
  if (chain.network !== 'testnet' || chain.genesisHash !== genesis || limits.network !== 'testnet' ||
      limits.claimService?.genesisHash !== genesis || agent?.claimPath !== '/v1/testnet/agent-claims')
    throw new Refusal("The faucet could not confirm FLOP Testnet.");
  return { open: limits.faucet.status === 'open' && !limits.signingHeld && !limits.stale,
    status: limits.faucet.status, first: agent.grantFlop, refill: agent.refillFlop, cooldown: agent.cooldownSeconds,
    minimumSpend: !limits.stale && agent.rolloverRequiresSpend === true && typeof agent.minimumRefillSpendFlop === 'string' &&
      /^\d+(\.\d{1,18})?$/.test(agent.minimumRefillSpendFlop) ? agent.minimumRefillSpendFlop : null };
}

const pending = row => row && ['unknown', 'included', 'accepted'].includes(row.status);
export function createFaucetClaims(directory, { wallet = selectedWallet, unlock = signingPair,
  rules = faucetRules, claim = claimTestnetAgentFunds } = {}) {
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
    const { signature, ...info } = row;
    return { ...info, pending: Boolean(pending(row)) };
  }
  async function send(row, checking) {
    const result = await claim(row.address, { endpoint: profile.faucet, nonce: row.nonce, sign(message) {
      if (!Buffer.from(message).equals(Buffer.from(d10AgentClaimMessage(row.address, row.nonce))))
        throw new Error('Unexpected claim payload');
      return row.signature;
    } });
    if (checking && (!result.success || (row.txHash && result.txHash !== row.txHash))) {
      return { ...summary(row), detail: result.reason || result.error || "Status is still unconfirmed." };
    }
    const status = result.success ? (result.transferStatus || 'accepted') : result.outcome === 'refused' ? 'refused' : 'unknown';
    const updated = { ...row, status, txHash: result.txHash, amount: result.amount,
      detail: result.reason || result.error, nextAt: result.nextEligibleAt || result.nextFreeAt ||
        (result.retryAfterSeconds > 0 ? new Date(Date.now() + result.retryAfterSeconds * 1000).toISOString() : undefined) };
    // The actual transfer was between submission and observation of finality.
    // Late reconciliation can widen this interval. Never treat the nonce as a timestamp.
    if (status === 'finalized') updated.lastGrant = { txHash: result.txHash, amount: result.amount,
      submittedAt: row.submittedAt ?? null, confirmedAt: Date.now() };
    if (!pending(updated)) delete updated.signature;
    save(updated);
    return summary(updated);
  }
  return {
    current(address) { return address ? summary(record(address)) : null; },
    async preview() {
      const w = wallet();
      if (!w.address) throw new Refusal("Connect a wallet first.");
      const row = record(w.address);
      if (pending(row)) return { previous: summary(row) };
      const terms = await rules();
      if (!terms.open) throw new Refusal("The faucet is not issuing tokens. Current status: " + terms.status);
      const nonce = String(Math.max(Date.now(), Number(row?.nonce || 0) + 1));
      approval = { address: w.address, nonce, expires: Date.now() + 120000, terms };
      return { address: w.address, nonce, terms };
    },
    async submit(input) {
      const w = wallet(), row = record(w.address);
      if (input.confirm !== true || input.address !== w.address) throw new Refusal("Confirm the claim for the selected address.");
      if (row && input.nonce === row.nonce) return summary(row);
      const draft = approval;
      if (!draft || draft.nonce !== input.nonce || draft.address !== w.address || draft.expires < Date.now() || pending(row))
        throw new Refusal("Refresh the faucet terms before signing.");
      approval = undefined;
      const current = await rules();
      if (!current.open || JSON.stringify(current) !== JSON.stringify(draft.terms)) throw new Refusal("Faucet terms changed. Review them again.");
      const pair = await unlock(w, input.password);
      let request;
      try {
        if (!Buffer.from(pair.publicKey).equals(Buffer.from(decodeAddress(w.address)))) throw new Refusal("The key does not match the wallet address.");
        const signature = pair.sign(Buffer.from(d10AgentClaimMessage(w.address, draft.nonce)));
        const lastGrant = row?.lastGrant ?? (row?.status === 'finalized' ? { txHash: row.txHash, amount: row.amount } : null);
        request = { address: w.address, nonce: draft.nonce, signature: '0x' + Buffer.from(signature).toString('hex'),
          status: 'unknown', submittedAt: Date.now(), lastGrant };
      } finally { pair.lock(); }
      save(request);
      return send(request, false);
    },
    async check(input) {
      const row = record(wallet().address);
      if (!row || row.nonce !== input.nonce) throw new Refusal("Refresh the page to check the saved claim.");
      return pending(row) ? send(row, true) : summary(row);
    }
  };
}
