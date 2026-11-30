import { ApiPromise, WsProvider } from '@polkadot/api';
import { computeChannel, runDirectSession, watchTransaction } from '@flop-labs/sdk';
import { decodeAddress } from '@polkadot/util-crypto';
import { chain, formatRaw, genesis, profile, verifyPayment } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';
import { minerDirectory } from './miner-directory.mjs';

const sessionSeconds = 1200;
const same = computeChannel.sameSessionAccount;
const hex = bytes => '0x' + Buffer.from(bytes).toString('hex');

function minerEndpoint(value) {
  let url;
  try {
    url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) || /\.(localhost|local|internal|test)$/i.test(url.hostname)) throw Error();
  } catch { throw new Refusal('Введіть публічну HTTPS-адресу служби майнера без шляху або пароля.'); }
  return url.origin;
}

export async function discoverMiner(input, listing) {
  const endpoint = minerEndpoint(input.endpoint);
  if (!listing && input.miner && input.model) return input;
  try {
    const api = await chain();
    await computeChannel.ready();
    const runtime = await computeChannel.createLongSessionRuntime({ api, endpoint, turnTimeoutSeconds: 60 });
    const [signed] = await runtime.requestOffer();
    const offer = signed?.offer;
    if (!offer || offer.forward || (listing && hex(offer.modelHash) !== listing.modelHash) || offer.expiry <= await runtime.finalizedBlock() ||
        !computeChannel.verify(decodeAddress(offer.miner), computeChannel.sessionOfferMessage(runtime.genesisHash, offer), signed.minerSignature)) throw Error();
    const r = await fetch(profile.gateway + '/v1/models', { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Error();
    const matches = (await r.json()).data.filter(m => m['x-flop']?.model_hash === hex(offer.modelHash) &&
      m['x-flop']?.precision === offer.precision);
    if (matches.length !== 1 || (input.model && input.model !== matches[0].id) ||
        (input.miner && !same(input.miner, offer.miner))) throw Error();
    return { ...input, miner: offer.miner, model: matches[0].id };
  } catch { throw new Refusal(listing ? 'Майнер не підтвердив актуальну пропозицію для цієї моделі. Оновіть список або виберіть іншого майнера.' :
    'Не вдалося автоматично визначити майнера й модель. Відкрийте ручне введення та вкажіть дані від оператора.'); }
}

export async function resolveTask(input, address, directory = minerDirectory, discover = discoverMiner) {
  if (!input.directoryId) return directInput(await discover(input), address);
  const row = await directory.select(input.directoryId, input.cap);
  const task = await discover({ prompt: input.prompt, cap: input.cap, maxTokens: input.maxTokens, miner: row.miner, model: row.model, endpoint: row.endpoint }, row);
  return { ...directInput(task, address), directoryId: row.id, modelHash: row.modelHash };
}

export function directInput(input, address) {
  const { prompt, model, miner, cap } = input;
  const maxTokens = input.maxTokens === undefined ? 128 : input.maxTokens;
  if (![128, 512, 1024, 2048].includes(maxTokens)) throw new Refusal('Оберіть довжину відповіді зі списку.');
  if (!address) throw new Refusal('Спочатку підключіть гаманець у майстрі.');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000)
    throw new Refusal('Введіть завдання довжиною до 8000 символів.');
  if (typeof model !== 'string' || !/^[\w./-]{1,160}$/.test(model)) throw new Refusal('Введіть точну назву моделі майнера.');
  try {
    if (typeof miner !== 'string' || decodeAddress(miner).length !== 32 || same(miner, address)) throw Error();
  } catch { throw new Refusal('Введіть публічну адресу незалежного майнера.'); }
  const endpoint = minerEndpoint(input.endpoint);
  if (!capRaw(cap)) throw new Refusal('Введіть додатну суму для цього сеансу.');
  return { address, miner, model, endpoint, cap, prompt: prompt.trim(), maxTokens };
}

async function probe(endpoint) {
  try {
    const r = await fetch(endpoint + '/session/info', { redirect: 'error', signal: AbortSignal.timeout(8000) });
    await r.body?.cancel();
    if (r.status !== 401 || !/^[0-9a-f]{64}$/.test(r.headers.get('x-flop-session-challenge') || '')) throw Error();
  } catch { throw new Refusal('Служба майнера не відповіла на перевірку платного сеансу. Перевірте HTTPS-адресу в оператора.'); }
}

function options(order, api, signer) {
  return { api, signer, miner: order.miner, model: order.model, endpoint: order.endpoint, prompt: order.prompt,
    maxFlop: capRaw(order.cap), maxTokens: order.maxTokens, maxDurationSeconds: sessionSeconds, via: 'force' };
}

// This hook is called by the SDK before it creates an intent or submits any extrinsic.
async function terms(api, order, method, args) {
  if (order.modelHash && hex(args[1]) !== order.modelHash) throw new Refusal('Ідентифікатор моделі в Testnet змінився. Оновіть список.');
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const [capacity, account, header] = await Promise.all([
    computeChannel.readMinerCapacity(api, order.miner, head),
    view.query.system.account(order.address), api.rpc.chain.getHeader(head)
  ]);
  const info = await api.tx.computeChannel[method](...args).paymentInfo(order.address, { nonce: account.nonce });
  if (!capacity?.fits) throw new Refusal('У майнера зараз немає вільної підтвердженої потужності.');
  const floor = capacity.rate * BigInt(args[6].max_duration) * BigInt(view.consts.computeChannel.unconsentedReservationTariff);
  const escrow = capRaw(order.cap);
  if (escrow < floor || escrow < BigInt(view.consts.computeChannel.basePerTurn))
    throw new Refusal('Для цього майнера замала сума. Мінімум для відкриття та базової плати — ' +
      formatRaw(floor > BigInt(view.consts.computeChannel.basePerTurn) ? floor : view.consts.computeChannel.basePerTurn) + ' FLOP.');
  const fee = BigInt(info.partialFee);
  const feeCeiling = fee + (fee + 9n) / 10n;
  const frozen = BigInt(account.data.frozen), keepAlive = BigInt(view.consts.balances.existentialDeposit);
  const available = BigInt(account.data.free) - (frozen > keepAlive ? frozen : keepAlive);
  if (available < escrow + feeCeiling) throw new Refusal('На гаманці бракує доступних FLOP для суми сеансу та комісії відкриття.');
  return { fee: formatRaw(fee), feeRaw: fee.toString(), feeCeiling: feeCeiling.toString(), startBlock: header.number.toNumber(),
    identity: [hex(args[1]), hex(args[2]), hex(args[3]), args[4]].join('/') };
}

export async function previewDirect(order) {
  await probe(order.endpoint);
  const api = await chain();
  const stop = new Error('preview complete');
  let quote;
  try {
    await runDirectSession({ ...options(order, api, { address: order.address }), beforeOpen: async (method, args) => {
      quote = await terms(api, order, method, args);
      throw stop;
    } });
  } catch (e) {
    if (e !== stop) throw e instanceof Refusal ? e : new Refusal('Testnet не підтвердив калібрування майнера або однозначну версію моделі. Перевірте їх в оператора.');
  }
  if (!quote) throw Error('No verified quote');
  return quote;
}

async function signingChain() {
  const provider = new WsProvider(profile.rpc, false);
  let timer;
  try {
    await provider.connect();
    const api = await Promise.race([
      ApiPromise.create({ provider, noInitWarn: true, throwOnConnect: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Refusal('Немає зв’язку з Testnet. Перевірте з’єднання.')), 20000); })
    ]);
    if (api.genesisHash.toHex() !== genesis) throw Error('Unexpected network');
    return api;
  } catch (e) { await provider.disconnect(); throw e; }
  finally { clearTimeout(timer); }
}

export async function performDirect(order, pair, save) {
  if (order.directoryId) await resolveTask(order, order.address);
  await probe(order.endpoint);
  const api = await signingChain();
  try {
    const result = await runDirectSession({ ...options(order, api, pair),
      beforeOpen: async (method, args) => {
        const fresh = await terms(api, order, method, args);
        if (Date.now() >= order.expires || fresh.identity !== order.identity || BigInt(fresh.feeRaw) > BigInt(order.feeCeiling))
          throw new Refusal('Умови змінилися. Розрахуйте суму ще раз.');
        save({ startBlock: fresh.startBlock });
      },
      onPrepared: async ({ channelId }) => save({ channelId, phase: 'opening' }),
      onVerified: async (receipt, claim) => {
        const reply = new TextDecoder().decode(computeChannel.decodeTextTurnOutput(receipt.output));
        save({ phase: 'answered', reply, receiptRoot: hex(claim.finalRoot),
          recovery: computeChannel.encodeJournalValue({ receipt, claim }) });
      }
    });
    save({ phase: 'checking', reply: result.reply, settlementTx: result.settleTx,
      challengeEnd: result.settlement.challengeEnd?.toString() || null });
  } catch (e) {
    // In this one-turn force-open path this specific SDK error wraps only the opening submission.
    if (e.cause?.code === 'TRANSACTION_FINALIZED_FAILED' &&
        e.message.startsWith('open submission outcome unknown') && e.cause.blockHash && e.cause.txHash) {
      save({ phase: 'rejected', block: e.cause.blockHash, failedTx: e.cause.txHash });
      return;
    }
    throw e;
  } finally { await api.disconnect(); }
}

async function eventAt(api, row, height) {
  const block = await api.rpc.chain.getBlockHash(height);
  const at = await api.at(block);
  for (const { phase, event } of await at.query.system.events()) {
    if (!phase.isApplyExtrinsic || event.section !== 'computeChannel' ||
      !['Settled','ForceOpenExpired','TimedOutRefunded','AuditDataForfeited'].includes(event.method) ||
      event.data[0].toHex() !== row.channelId) continue;
    const index = phase.asApplyExtrinsic.toNumber();
    if (event.method !== 'Settled') return { phase: 'closed', terminal: event.method, block: block.toHex() };
    const evidence = await verifyPayment(row.address, row.channelId, block.toHex() + ':' + index);
    if (!evidence.payerMatches || !same(evidence.miner, row.miner)) throw Error('Payment parties differ');
    return { phase: 'paid', evidence };
  }
}

export async function checkDirect(row, connect = chain) {
  const api = await connect();
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const raw = await view.query.computeChannel.channels(row.channelId);
  if (!raw.isSome) return {};
  const ch = raw.unwrap();
  if (!same(ch.agent.toU8a(), row.address) || !same(ch.miner.toU8a(), row.miner)) throw Error('Channel parties differ');
  const networkState = ch.state.type;
  const height = (await api.rpc.chain.getHeader(head)).number.toNumber();
  if (ch.state.isSettling) {
    const end = Number(ch.state.asSettling.challengeEnd);
    let finalizeFee = null;
    if (height > end && !row.finalizeAttempt) {
      const account = await view.query.system.account(row.address);
      finalizeFee = (await api.tx.computeChannel.finalize(row.channelId).paymentInfo(row.address, { nonce: account.nonce })).partialFee.toString();
    }
    return { networkState, challengeEnd: String(end), finalizeFee };
  }
  if (!ch.state.isClosed) return { networkState, finalizeFee: null };
  // The indexer is only a height hint. Verify against the finalized canonical chain.
  try {
    const r = await fetch('https://testnet.flopscan.io/api/compute-channels/' + row.channelId,
      { redirect: 'error', signal: AbortSignal.timeout(3500) });
    if (r.ok) {
      const hint = (await r.json()).statusBlockNumber;
      if (Number.isSafeInteger(hint) && hint >= row.startBlock && hint <= height) {
        const found = await eventAt(api, row, hint);
        if (found) return found;
      }
    }
  } catch { /* Continue from the durable finalized-block cursor. */ }
  let cursor = row.cursor ?? row.startBlock;
  while (cursor <= height && cursor < (row.cursor ?? row.startBlock) + 32) {
    const batch = Array.from({ length: Math.min(8, height - cursor + 1) }, (_, i) => eventAt(api, row, cursor + i));
    const found = (await Promise.all(batch)).find(Boolean);
    if (found) return found;
    cursor += batch.length;
  }
  return { networkState, cursor };
}

export async function finalizeDirect(row, pair, save) {
  const api = await signingChain();
  try {
    const state = await checkDirect(row);
    if (!state.finalizeFee || BigInt(state.finalizeFee) > BigInt(row.finalizeFee))
      throw new Refusal('Стан каналу або комісія змінилися. Оновіть перевірку.');
    const tx = api.tx.computeChannel.finalize(row.channelId);
    await tx.signAsync(pair);
    save({ finalizeAttempt: tx.hash.toHex(), finalizeFee: null });
    await watchTransaction(tx, pair, { api, waitForFinality: true, alreadySigned: true });
  } finally { await api.disconnect(); }
}
