import { setTimeout as wait } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { busyRefusal, reuseClaim, createFaucetClaims } from './faucet-claims.mjs';
import { selectedWallet } from './wizard-wallet.mjs';
import { localTerminal } from './terminal.mjs';
import { genesis, profile } from './chain.mjs';

async function main() {
  const { values } = parseArgs({ options: { profile: { type: 'string' }, request: { type: 'boolean' },
    nonce: { type: 'string' }, status: { type: 'boolean' }, help: { type: 'boolean' } } });
  if (values.help) {
    console.log('npm run faucet -- [--profile DIRECTORY] [--status | --request --nonce DECIMAL]\nDefault: show wallet and rules. --status checks the saved claim without signing. Request once only with operator approval.');
    return;
  }
  if (values.profile) process.chdir(values.profile);
  if (existsSync('.env')) process.loadEnvFile('.env');
  const wallet = selectedWallet();
  if (!wallet.address) throw Error('Select the workspace containing your Testnet wallet with --profile.');
  if (values.status && values.request) throw Error('Choose --status or --request.');
  const claims = createFaucetClaims('data');
  const saved = claims.current(wallet.address);
  async function track(row) {
    if (!row) throw Error('No saved faucet claim in this profile.');
    const deadline = Date.now() + 120000;
    for (;;) {
      console.log(JSON.stringify(row));
      if (!row.pending || row.paused) break;
      if (row.status === 'queued') {
        const delay = Math.max(0, Date.parse(row.nextAt) - Date.now() || 0);
        if (Date.now() + delay >= deadline) break;
        await wait(delay);
        row = await claims.check({ nonce: row.nonce, statusOnly: true });
      } else if (row.txHash && row.amount && Date.now() < deadline) {
        row = await claims.finality({ nonce: row.nonce });
        if (row.pending) await wait(10000);
      } else break;
    }
    if (row.status !== 'finalized') process.exitCode = 1;
  }
  if (values.status) return track(saved);
  if (values.request && !/^(0|[1-9]\d{0,18})$/.test(values.nonce || '')) throw Error('Provide a saved decimal nonce for this request (1–19 digits).');
  const read = async path => {
    const response = await fetch(profile.faucet + path, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error('Faucet ' + path + ' returned HTTP ' + response.status + '. No claim submitted.');
    return response.json();
  };
  console.log('Testnet wallet:', wallet.address);
  const [chain, limits] = await Promise.all([read('/chain'), read('/limits')]);
  if (chain.network !== 'testnet' || chain.genesisHash !== genesis || limits.network !== 'testnet' ||
      limits.faucet?.agent?.claimPath !== '/v1/testnet/agent-claims') throw Error('Faucet identity or claim route unavailable. No claim submitted.');
  console.log(JSON.stringify({ status: limits.faucet.status, rules: limits.faucet.agent }, null, 2));
  if (!values.request) return;
  if (saved?.pending || (saved?.nonce === values.nonce && !busyRefusal(saved) && !reuseClaim(saved))) {
    if (saved.nonce !== values.nonce) throw Error('A claim is pending. Use --status.');
    if (saved.status === 'unknown' && !saved.txHash) return track(await claims.check({ nonce: saved.nonce }));
    return track(saved);
  }
  if (!wallet.keyfile) throw Error('This wallet needs an encrypted local signer.');
  const draft = await claims.preview(values.nonce);
  if (draft.previous) return track(draft.previous);
  if (draft.reuseSignature) console.log('This retry will resend the original signed request after local approval.');
  let password = process.env.FLOP_KEYSTORE_PASSWORD;
  if (!password) {
    const terminal = localTerminal();
    try { password = await terminal.secret('Unlock the selected wallet locally: '); } finally { terminal.close(); }
  }
  const row = await claims.submit({ address: wallet.address, nonce: draft.nonce, retryId: draft.retryId, confirm: true, password });
  password = undefined;
  return track(row);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
