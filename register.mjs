import { existsSync, readFileSync } from 'node:fs';
import { localTerminal } from './terminal.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { chain } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';
import { profilesAt } from './registration.mjs';

import { file, prepare, broadcast, checkBlock } from './registration-flow.mjs';
import { selectedWallet } from './wizard-wallet.mjs';

async function checked(api, record, hash) {
  const result = await checkBlock(api, record, hash);
  if (result) console.log(JSON.stringify(result, null, 2));
  if (result?.failed) process.exitCode = 1;
  return result;
}
async function confirm(text) {
  const rl = localTerminal();
  try { return (await rl.question(text)).trim(); } finally { rl.close(); }
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const [action = '--status', name, stake] = process.argv.slice(2);
  const {address, did, keyfile} = selectedWallet();
  if (!address) throw new Refusal('Run local setup with an existing or dedicated Testnet wallet first.');
  const api = await chain();
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const profiles = await profilesAt(view, address);
  console.log(JSON.stringify({ address, localDid: did || null, finalizedBlock: head.toHex(), profiles }, null, 2));
  if (action === '--status') return;
  if (action === '--check') {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    if (record.address !== address || !/^0x[0-9a-f]{64}$/i.test(name || '')) throw new Refusal('Supply the finalized inclusion block hash for this wallet.');
    if (!await checked(api, record, name)) throw new Refusal('Transaction absent from that block. Do not resubmit.');
    return;
  }
  if (!['--preview','--submit'].includes(action) || !name?.trim() || Buffer.byteLength(name) > 32)
    throw new Refusal('Use --preview or --submit with a name (1–32 UTF-8 bytes) and a positive stake in FLOP.');
  if (profiles.length) throw new Refusal('This owner already has an agent. Reuse its finalized profile.');
  const plan = await prepare(api, address, name, stake);
  const { tx, ...preview } = plan;
  console.log(JSON.stringify(preview, null, 2));
  console.log('The documented minimum is 10 FLOP with no specified withdrawal path for the minimum.');
  if (action === '--preview') return;
  if (capRaw(stake) < capRaw('10') || !plan.funded) throw new Refusal('Insufficient stake or available funds.');
  if (existsSync(file)) throw new Refusal('Registration journal exists. Check the recorded transaction before any new submission.');
  if (await confirm('Reserve the displayed stake and pay the fee? Type REGISTER: ') !== 'REGISTER') return;
  await cryptoWaitReady();
  const ring = new Keyring({ type: 'ed25519', ss58Format: 42 });
  let pair;
  if (keyfile) {
    pair = ring.addFromJson(JSON.parse(readFileSync(keyfile, 'utf8')));
    const terminal = localTerminal();
    try { pair.decodePkcs8(process.env.FLOP_KEYSTORE_PASSWORD || await terminal.secret('Local keystore password (hidden): ')); }
    finally { terminal.close(); }
  } else if (/^[0-9a-f]{64}$/i.test(process.env.FLOP_ED25519_SEED || '')) {
    pair = ring.addFromSeed(Buffer.from(process.env.FLOP_ED25519_SEED, 'hex'));
  } else throw new Refusal('Use an existing local encrypted keyfile or sign the preview call with your external wallet.');
  const record = await broadcast(api, plan, pair);
  console.log('Transaction:', record.hash);
  let height = record.from + 1;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const latest = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
    while (height <= latest.number.toNumber()) {
      if (await checked(api, record, await api.rpc.chain.getBlockHash(height++))) return;
    }
    await delay(3500);
  }
  throw new Refusal('Finality unknown. Find the recorded hash in FLOPScan and run --check with its block hash.');
}

main().catch(error => {
  // Keystore parsers can include input in their exceptions. Never echo secret-bearing errors.
  console.error(error instanceof Refusal ? error.message : 'Registration did not complete. Check the command, wallet, funds and local journal. An existing transaction must be reconciled before retrying.');
  process.exitCode = 1;
});
