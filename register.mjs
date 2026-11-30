import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { localTerminal } from './terminal.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';
import { chain, formatRaw } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';
import { profilesAt, registrationEvent } from './registration.mjs';

const file = 'data/registration.json';
async function confirm(text) {
  const rl = localTerminal();
  try { return (await rl.question(text)).trim(); } finally { rl.close(); }
}

async function checkBlock(api, record, hash) {
  const header = await api.rpc.chain.getHeader(hash);
  const head = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  if (header.number.gt(head.number) || !(await api.rpc.chain.getBlockHash(header.number)).eq(hash))
    throw new Refusal('Block is not canonical and finalized.');
  const block = await api.rpc.chain.getBlock(hash);
  const index = block.block.extrinsics.findIndex(tx => tx.hash.toHex() === record.hash);
  if (index < 0) return false;
  const view = await api.at(hash);
  const owner = api.registry.createType('AccountId', record.address);
  const event = registrationEvent(await view.query.system.events(), index, owner, record.name);
  if (!event) throw new Refusal('Unexpected registration evidence. Keep the journal and reconcile.');
  if (!event.failed) {
    const profiles = await profilesAt(view, record.address);
    if (!profiles.some(p => p.id === event.id && p.did === event.did)) throw new Refusal('Finalized profile mismatch.');
  }
  const result = { ...record, ...event, block: hash.toString(), outcome: event.failed ? 'failed' : 'registered' };
  writeFileSync(file + '.tmp', JSON.stringify(result), { mode: 0o600, flush: true });
  renameSync(file + '.tmp', file);
  console.log(JSON.stringify(result, null, 2));
  if (event.failed) process.exitCode = 1;
  return true;
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const [action = '--status', name, stake] = process.argv.slice(2);
  const address = process.env.FLOP_ADDRESS;
  if (!address) throw new Refusal('Run local setup with an existing or dedicated Testnet wallet first.');
  const api = await chain();
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const profiles = await profilesAt(view, address);
  console.log(JSON.stringify({ address, localDid: process.env.FLOP_DID || null, finalizedBlock: head.toHex(), profiles }, null, 2));
  if (action === '--status') return;
  if (action === '--check') {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    if (record.address !== address || !/^0x[0-9a-f]{64}$/i.test(name || '')) throw new Refusal('Supply the finalized inclusion block hash for this wallet.');
    if (!await checkBlock(api, record, name)) throw new Refusal('Transaction absent from that block. Do not resubmit.');
    return;
  }
  if (!['--preview','--submit'].includes(action) || !name?.trim() || Buffer.byteLength(name) > 32)
    throw new Refusal('Use --preview or --submit with a name (1–32 UTF-8 bytes) and a positive stake in FLOP.');
  if (profiles.length) throw new Refusal('This owner already has an agent. Reuse its finalized profile.');
  const amount = capRaw(stake);
  if (!amount) throw new Refusal('Choose a positive registration stake.');
  const tx = api.tx.agentIdentity.registerAgent(Buffer.from(name, 'utf8'), 'Supervised', [], [], '', amount.toString());
  const { partialFee } = await tx.paymentInfo(address, { nonce: await api.rpc.system.accountNextIndex(address) });
  const { data } = await view.query.system.account(address);
  console.log(JSON.stringify({ name, type: 'Supervised', stakeFlop: stake, estimatedFeeFlop: formatRaw(partialFee),
    freeFlop: formatRaw(data.free), callHex: tx.method.toHex() }, null, 2));
  console.log('The Yellow Paper lists a 10 FLOP minimum and no withdrawal path for that minimum. Verify current rules before signing.');
  if (action === '--preview') return;
  if (amount < capRaw('10')) throw new Refusal('Stake is below the documented Testnet minimum of 10 FLOP.');
  if (BigInt(data.free) - BigInt(data.frozen) < amount + BigInt(partialFee) + BigInt(api.consts.balances.existentialDeposit))
    throw new Refusal('Insufficient unfrozen funds for stake, estimated fee and account survival.');
  if (existsSync(file)) throw new Refusal('Registration journal exists. Check the recorded transaction before any new submission.');
  if (await confirm('Reserve the displayed stake and pay the fee? Type REGISTER: ') !== 'REGISTER') return;
  await cryptoWaitReady();
  const ring = new Keyring({ type: 'ed25519', ss58Format: 42 });
  let pair;
  if (process.env.FLOP_KEYSTORE) {
    pair = ring.addFromJson(JSON.parse(readFileSync(process.env.FLOP_KEYSTORE, 'utf8')));
    const terminal = localTerminal();
    try { pair.decodePkcs8(process.env.FLOP_KEYSTORE_PASSWORD || await terminal.secret('Local keystore password (hidden): ')); }
    finally { terminal.close(); }
  } else if (/^[0-9a-f]{64}$/i.test(process.env.FLOP_ED25519_SEED || '')) {
    pair = ring.addFromSeed(Buffer.from(process.env.FLOP_ED25519_SEED, 'hex'));
  } else throw new Refusal('Use an existing local encrypted keyfile or sign the preview call with your external wallet.');
  if (!api.registry.createType('AccountId', address).eq(pair.publicKey)) throw new Refusal('Signer differs from selected owner.');
  const current = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  await tx.signAsync(pair, { blockHash: current.hash, era: api.registry.createType('ExtrinsicEra',
    { current: current.number, period: 64 }), nonce: await api.rpc.system.accountNextIndex(address) });
  pair.lock();
  mkdirSync('data', { mode: 0o700, recursive: true });
  const record = { address, name, hash: tx.hash.toHex(), from: current.number.toNumber(), outcome: 'unknown' };
  writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
  console.log('Saved transaction hash before broadcast:', record.hash);
  const reported = await api.rpc.author.submitExtrinsic(tx);
  if (reported.toHex() !== record.hash) throw new Refusal('Unexpected broadcast result. Reconcile the recorded hash.');
  let height = record.from + 1;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const latest = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
    while (height <= latest.number.toNumber()) {
      if (await checkBlock(api, record, await api.rpc.chain.getBlockHash(height++))) return;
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
