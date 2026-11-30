import { existsSync, mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady, decodeAddress, base58Decode } from '@polkadot/util-crypto';
import { identity } from './identity.mjs';
import { chain } from './chain.mjs';
import { Refusal } from './gateway.mjs';

export const walletFile = 'data/wizard-wallet.json';
const importedFile = 'data/imported-signer.json';
export function hasWizardBackup(wallet) {
  return [walletFile, importedFile].includes(wallet.keyfile);
}
export function selectedWallet() {
  const saved = existsSync(walletFile) ? JSON.parse(readFileSync(walletFile, 'utf8')) : {};
  if (saved.address && process.env.FLOP_ADDRESS && process.env.FLOP_ADDRESS !== saved.address)
    throw new Refusal('Локальні налаштування містять дві різні адреси. Перевірте конфігурацію.');
  const address = process.env.FLOP_ADDRESS || saved.address || '';
  const imported = existsSync(importedFile) && JSON.parse(readFileSync(importedFile, 'utf8')).address === address;
  return { address, did: process.env.FLOP_DID || saved.localDid || '',
    keyfile: process.env.FLOP_KEYSTORE || (saved.encoded ? walletFile : imported ? importedFile : '') };
}

function checkedBackup(json, address) {
  try {
    if (!Buffer.from(decodeAddress(json.address)).equals(Buffer.from(decodeAddress(address))) ||
        typeof json.encoded !== 'string' || !/^[A-Za-z0-9+/]{100,4096}={0,2}$/.test(json.encoded) ||
        json.encoding.version !== '3' || json.encoding.content[0] !== 'pkcs8' ||
        !['sr25519','ed25519'].includes(json.encoding.content[1]) ||
        JSON.stringify(json.encoding.type) !== '["scrypt","xsalsa20-poly1305"]') throw Error();
    return { address, encoded: json.encoded, encoding: { version: '3', content: ['pkcs8', json.encoding.content[1]], type: ['scrypt','xsalsa20-poly1305'] }, meta: {} };
  } catch { throw new Refusal('Зашифрований гаманець не відповідає підключеній адресі або має непідтримуваний формат.'); }
}

export function attachSigner(input) {
  const wallet = selectedWallet();
  if (!wallet.address || input.address !== wallet.address || wallet.keyfile || process.env.FLOP_ED25519_SEED || existsSync(importedFile))
    throw new Refusal('Оновіть стан гаманця. Додати підпис можна лише до підключеної публічної адреси.');
  saveOnce(importedFile, checkedBackup(input.keyfile, wallet.address));
}

export async function chooseWallet(input) {
  const current = selectedWallet();
  if (current.address || existsSync(walletFile)) throw new Refusal('Гаманець уже підключено. Оновіть сторінку.');
  let saved;
  if (input.mode === 'new') {
    if (current.did || process.env.FLOP_KEYSTORE || process.env.FLOP_ED25519_SEED || existsSync('data/testnet-keystore.json') || existsSync('data/registration.json'))
      throw new Refusal('Знайдено попередню ідентичність. Підключіть наявний гаманець.');
    if (input.create !== true || typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 1024)
      throw new Refusal('Для нового гаманця задайте пароль від 8 до 1024 символів.');
    await cryptoWaitReady();
    const fresh = identity();
    const pair = new Keyring({ type: 'ed25519', ss58Format: 42 }).addFromSeed(Buffer.from(fresh.seed, 'hex'));
    try { saved = { ...pair.toJson(input.password), localDid: fresh.did }; } finally { pair.lock(); }
  } else if (input.mode === 'existing') {
    let address = String(input.address || '').trim();
    const did = current.did || String(input.did || '').trim();
    if (did.startsWith('did:flop:')) {
      if (!/^did:flop:[a-zA-Z0-9:._-]{1,220}$/.test(did)) throw new Refusal('Перевірте написання DID.');
      const api = await chain();
      const view = await api.at(await api.rpc.chain.getFinalizedHead());
      const id = await view.query.agentIdentity.didToAgent(did);
      if (!id.isSome) throw new Refusal('Цей DID не знайдено в Testnet.');
      const agent = (await view.query.agentIdentity.agents(id.unwrap())).unwrap();
      if (agent.did.didString.toUtf8() !== did || (address && !agent.owner.eq(api.registry.createType('AccountId', address))))
        throw new Refusal('Гаманець не збігається з власником DID.');
      address = agent.owner.toString();
    } else if (did && (!/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(did) || base58Decode(did.slice(9)).length < 3)) {
      throw new Refusal('Введіть публічний did:key або did:flop.');
    }
    try {
      if (!/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(address) || decodeAddress(address).length !== 32) throw Error();
    } catch { throw new Refusal('Введіть публічну адресу SS58 або зареєстрований did:flop.'); }
    saved = { ...(input.keyfile ? checkedBackup(input.keyfile, address) : { address }), localDid: did };
  } else throw new Refusal('Оберіть спосіб підключення.');
  saveOnce(walletFile, saved);
  return selectedWallet();
}
function saveOnce(file, saved) {
  mkdirSync('data', { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(saved), { flag: 'wx', mode: 0o600, flush: true });
  try { linkSync(temp, file); } finally { unlinkSync(temp); }
}

export async function signingPair(wallet, password, uploaded) {
  await cryptoWaitReady();
  const ring = new Keyring({ type: 'ed25519', ss58Format: 42 });
  try {
    if (!wallet.keyfile && !uploaded && /^[a-f0-9]{64}$/i.test(process.env.FLOP_ED25519_SEED || ''))
      return ring.addFromSeed(Buffer.from(process.env.FLOP_ED25519_SEED, 'hex'));
    const json = wallet.keyfile ? JSON.parse(readFileSync(wallet.keyfile, 'utf8')) : uploaded;
    if (!json?.encoding?.type?.includes('xsalsa20-poly1305') || !json.encoded || typeof password !== 'string')
      throw Error();
    const pair = ring.addFromJson(json);
    pair.decodePkcs8(password);
    return pair;
  } catch { throw new Refusal('Не вдалося відкрити гаманець. Перевірте пароль і зашифрований JSON-файл.'); }
}

export function encryptedBackup(wallet) {
  if (!hasWizardBackup(wallet)) throw new Refusal('У майстрі немає резервної копії для цього гаманця.');
  const { address, encoded, encoding, meta } = JSON.parse(readFileSync(wallet.keyfile, 'utf8'));
  if (address !== wallet.address || !encoded || !encoding?.type?.includes('xsalsa20-poly1305')) throw new Refusal('Зашифровану копію не знайдено.');
  return { address, encoded, encoding, meta };
}
