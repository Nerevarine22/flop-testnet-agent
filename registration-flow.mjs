import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { capRaw, Refusal } from './gateway.mjs';
import { formatRaw } from './chain.mjs';
import { profilesAt, registrationEvent } from './registration.mjs';

export const file = 'data/registration.json';
export function receipt() { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; }
export function availableRaw({ free, frozen }) {
  const difference = BigInt(free) - BigInt(frozen);
  return difference > 0n ? difference : 0n;
}
export async function prepare(api, address, name, stake) {
  if (typeof name !== 'string' || !name.trim() || Buffer.byteLength(name) > 32) throw new Refusal('Ім’я має містити від 1 до 32 байтів.');
  const amount = capRaw(stake);
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  if ((await profilesAt(view, address)).length) throw new Refusal('У цього гаманця вже є профіль. Перевірте його ще раз.');
  // The Bytes codec treats a Uint8Array as already SCALE-encoded. A hex string
  // represents the raw UTF-8 payload and lets the codec add the length prefix.
  const nameHex = '0x' + Buffer.from(name, 'utf8').toString('hex');
  const tx = api.tx.agentIdentity.registerAgent(nameHex, 'Supervised', [], [], '0x', amount.toString());
  const account = await view.query.system.account(address);
  const { data } = account;
  let partialFee;
  try {
    ({ partialFee } = await tx.paymentInfo(address, { nonce: account.nonce }));
  } catch {
    throw new Refusal('Не вдалося отримати оцінку комісії від Testnet. Транзакцію не надіслано. Перевірте з’єднання й оновіть розрахунок.');
  }
  const required = amount + BigInt(partialFee) + BigInt(api.consts.balances.existentialDeposit);
  const available = availableRaw(data);
  return { tx, address, name, stakeFlop: stake, freeFlop: formatRaw(data.free), estimatedFeeFlop: formatRaw(partialFee),
    available: formatRaw(available), required: formatRaw(required), funded: available >= required, callHex: tx.method.toHex() };
}
export async function broadcast(api, {address, name, tx}, pair) {
  if (existsSync(file)) throw new Refusal('Журнал уже містить транзакцію. Перевірте її результат.');
  if (!api.registry.createType('AccountId', address).eq(pair.publicKey)) throw new Refusal('Signer differs from selected owner.');
  const current = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  try { await tx.signAsync(pair, { blockHash: current.hash, era: api.registry.createType('ExtrinsicEra',
    { current: current.number, period: 64 }), nonce: await api.rpc.system.accountNextIndex(address) });
  } finally { pair.lock(); }
  mkdirSync('data', { mode: 0o700, recursive: true });
  const record = { address, name, hash: tx.hash.toHex(), from: current.number.toNumber(), outcome: 'unknown' };
  writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o600, flush: true });
  const reported = await api.rpc.author.submitExtrinsic(tx);
  if (reported.toHex() !== record.hash) throw new Refusal('Unexpected broadcast result. Reconcile the recorded hash.');
  return record;
}

export async function checkBlock(api, record, hash) {
  const header = await api.rpc.chain.getHeader(hash);
  const head = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  if (header.number.toNumber() > head.number.toNumber() || !(await api.rpc.chain.getBlockHash(header.number)).eq(hash))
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
  return result;
}
