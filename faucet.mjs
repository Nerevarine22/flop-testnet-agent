import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { selectedWallet } from './wizard-wallet.mjs';
import { localTerminal } from './terminal.mjs';
import { genesis, profile } from './chain.mjs';

async function main() {
  const { values } = parseArgs({ options: { profile: { type: 'string' }, request: { type: 'boolean' },
    nonce: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) {
    console.log('npm run faucet -- [--profile DIRECTORY] [--request --nonce DECIMAL]\nDefault: show the wallet and live faucet rules. Request once only with operator approval. Reuse the same nonce to reconcile.');
    return;
  }
  if (values.profile) process.chdir(values.profile);
  if (existsSync('.env')) process.loadEnvFile('.env');
  const wallet = selectedWallet();
  if (!wallet.address) throw Error('Select the workspace containing your Testnet wallet with --profile.');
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
  if (limits.faucet.status !== 'open' || limits.signingHeld || limits.stale) throw Error('Faucet is unavailable. No claim submitted.');
  if (!wallet.keyfile) throw Error('This wallet needs an encrypted local signer.');
  let password = process.env.FLOP_KEYSTORE_PASSWORD;
  if (!password) {
    const terminal = localTerminal();
    try { password = await terminal.secret('Unlock the selected wallet locally: '); } finally { terminal.close(); }
  }
  const cli = fileURLToPath(import.meta.resolve('@flop-labs/cli/dist/cli.js'));
  const result = spawnSync(process.execPath, [cli, '--network', 'testnet', '--keystore', wallet.keyfile,
    '--password-env', 'FLOP_KEYSTORE_PASSWORD', 'faucet', 'request', wallet.address, '--nonce', values.nonce, '--json'],
    { stdio: 'inherit', shell: false, env: { ...process.env, FLOP_KEYSTORE_PASSWORD: password } });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
