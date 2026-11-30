import { randomUUID } from 'node:crypto';
import { chain, formatRaw } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';
import { selectedWallet, chooseWallet, signingPair, hasWizardBackup, attachSigner, encryptedBackup } from './wizard-wallet.mjs';
import { profilesAt } from './registration.mjs';
import { prepare, broadcast, checkBlock, receipt, availableRaw } from './registration-flow.mjs';

export function wizardState() {
  const w = selectedWallet();
  const record = receipt();
  return { address: w.address, did: w.did, faucetProfile: process.cwd(), phraseImport: true, wizardKey: hasWizardBackup(w), signer: w.keyfile ? 'local' : process.env.FLOP_ED25519_SEED ? 'legacy' : 'external',
    record: record?.address === w.address ? record : null, otherRecord: !!record && record.address !== w.address };
}

export function createWizard({ connect = chain, getWallet = selectedWallet, getRecord = receipt, plan = prepare,
  unlock = signingPair, submit = broadcast, now = Date.now } = {}) {
  let approval;
  let cursor;
  return async function run(path, data) {
    if (path === 'wallet') { await chooseWallet(data); return wizardState(); }
    if (path === 'signer') { attachSigner(data); return wizardState(); }
    const wallet = getWallet();
    if (!wallet.address) throw new Refusal('Спочатку підключіть гаманець.');
    if (path === 'backup') return encryptedBackup(wallet);
    const api = await connect();
    if (path === 'inspect') {
      const view = await api.at(await api.rpc.chain.getFinalizedHead());
      const profiles = await profilesAt(view, wallet.address);
      const { data: funds } = await view.query.system.account(wallet.address);
      const available = availableRaw(funds);
      const minimum = capRaw('10') + BigInt(api.consts.balances.existentialDeposit);
      return { profiles, free: formatRaw(funds.free), available: formatRaw(available),
        minimum: formatRaw(minimum), needsTopUp: available <= minimum };

    }
    if (path === 'check') {
      const record = getRecord();
      if (!record || record.address !== wallet.address) throw new Refusal('Немає транзакції цього гаманця.');
      if (record.outcome !== 'unknown') return record;
      if (data.block) {
        if (!/^0x[0-9a-f]{64}$/i.test(data.block)) throw new Refusal('Перевірте хеш блока.');
        return await checkBlock(api, record, data.block) || record;
      }
      if (!cursor || cursor.hash !== record.hash) cursor = { hash: record.hash, height: record.from + 1 };
      const latest = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
      const end = Math.min(latest.number.toNumber(), cursor.height + 7);
      while (cursor.height <= end) {
        const result = await checkBlock(api, record, await api.rpc.chain.getBlockHash(cursor.height));
        if (result) return result;
        cursor.height++;
      }
      return record;
    }
    if (getRecord()) throw new Refusal('Є запис про попередню транзакцію. Спочатку перевірте результат.');
    if (path === 'preview') {
      approval = null;
      const details = await plan(api, wallet.address, data.name, '10');
      const { tx, ...shown } = details;
      const id = randomUUID();
      if (shown.funded) approval = { ...shown, id, until: now() + 300000 };
      return { ...shown, id: shown.funded ? id : null };
    }
    if (path !== 'submit') throw new Refusal('Невідома дія.');
    const reviewed = approval;
    approval = null;
    if (data.confirm !== true || !reviewed || data.id !== reviewed.id || now() >= reviewed.until || reviewed.address !== wallet.address)
      throw new Refusal('Заново перегляньте умови та підтвердьте реєстрацію.');
    const details = await plan(api, wallet.address, reviewed.name, reviewed.stakeFlop);
    if (!details.funded || details.callHex !== reviewed.callHex || reviewed.estimatedFeeFlop !== details.estimatedFeeFlop)
      throw new Refusal('Баланс або умови змінилися. Оновіть розрахунок і перевірте його ще раз.');
    const pair = await unlock(wallet, data.password, data.keyfile);
    try { return await submit(api, details, pair); } finally { pair.lock(); }
  };
}
