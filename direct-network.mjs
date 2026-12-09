import { ApiPromise, WsProvider } from '@polkadot/api';
import { setTimeout as wait } from 'node:timers/promises';
import { computeChannel, runDirectSession, watchTransaction } from '@flop-labs/sdk';
import { decodeAddress } from '@polkadot/util-crypto';
import { chain, formatRaw, genesis, profile, verifyPayment } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';
import { minerDirectory } from './miner-directory.mjs';

import { walletRoutes, rankMiners, escrowText, payoutEscrow, automaticLimit } from './wallet-offers.mjs';
import { guardedRuntime, guardEstimate, normalFee, rejectedOpening } from './wallet-guard.mjs';
import { relayRuntime } from './relay-session.mjs';
// SDK 0.16.0 accepts a runtime but does not re-export its factory.
const { createDirectSessionRuntime } = await import(new URL('./compute-channel/direct-session-chain.js', import.meta.resolve('@flop-labs/sdk')));
const same = computeChannel.sameSessionAccount;
const hex = bytes => '0x' + Buffer.from(bytes).toString('hex');
let sampleCall;
export async function feeSnapshot(address, previous) {
  const api = await chain();
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const multiplier = await view.query.transactionPayment.nextFeeMultiplier();
  if (!sampleCall && previous?.address === address && previous.openedBlock &&
      previous.openedBlock <= (await api.rpc.chain.getHeader(head)).number.toNumber())
    await openingDetails(api, previous, previous.openedBlock).catch(() => ({}));
  const estimate = address && sampleCall ? (await api.tx(api.registry.createType('Call', sampleCall)).paymentInfo(address)).partialFee : null;
  return { multiplier: formatRaw(multiplier), estimate: estimate == null ? null : formatRaw(estimate),
    expensive: estimate != null && BigInt(estimate) > normalFee, limit: formatRaw(normalFee) };
}

function minerEndpoint(value) {
  let url;
  try {
    url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) || /\.(localhost|local|internal|test)$/i.test(url.hostname)) throw Error();
  } catch { throw new Refusal("Enter a public HTTPS miner endpoint without a path or password."); }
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
  } catch { throw new Refusal(listing ? "The miner did not confirm a current offer for this model. Refresh the directory or choose another miner." :
    "Could not match the miner and model automatically. Use the operator details under manual entry."); }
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
  if (![128, 512, 1024, 2048].includes(maxTokens)) throw new Refusal("Select an output limit from the list.");
  if (!address) throw new Refusal("Connect a wallet in Agent setup first.");
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000)
    throw new Refusal("Enter a task of up to 8000 characters.");
  if (typeof model !== 'string' || !/^[\w./-]{1,160}$/.test(model)) throw new Refusal("Enter the exact model name from the miner.");
  try {
    if (typeof miner !== 'string' || decodeAddress(miner).length !== 32 || same(miner, address)) throw Error();
  } catch { throw new Refusal("Enter the public address of an independent miner."); }
  const endpoint = minerEndpoint(input.endpoint);
  if (!capRaw(cap)) throw new Refusal("Enter a positive session amount.");
  return { address, miner, model, endpoint, cap, prompt: prompt.trim(), maxTokens };
}

// Only challenge reads are safe to repeat. Never pass a paid call through this helper.
export async function readChallenge(url, init, request = fetch, pause = wait) {
  if (!/^https:\/\/chat\.flop\.network\/api\/miner-session\/[1-9A-HJ-NP-Za-km-z]{45,50}\/session\/info(?:-proof)?$/.test(url))
    throw new Refusal('Unexpected miner verification endpoint.');
  let response = await request(url, init);
  if (response.status !== 429) return response;
  await response.body?.cancel();
  const header = response.headers.get('Retry-After');
  const delay = !header ? 3000 : /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  if (Number.isFinite(delay) && delay <= 10000) {
    await pause(Math.max(1000, delay), undefined, { signal: init.signal });
    response = await request(url, init);
    if (response.status !== 429) return response;
    await response.body?.cancel();
  }
  throw new Refusal('FLOP Chat relay rate limit (HTTP 429) during miner verification. Wait before requesting a new quote. Nothing was signed.');
}

async function probe(endpoint) {
  try {
    const r = await readChallenge(endpoint + '/session/info', { redirect: 'error', signal: AbortSignal.timeout(18000) });
    await r.body?.cancel();
    if (r.status !== 401 || !/^[0-9a-f]{64}$/.test(r.headers.get('x-flop-session-challenge') || '')) throw Error();
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal('The miner did not provide a session challenge. No funds were locked.');
  }
}

function options(order, api, signer) {
  return { api, signer, miner: order.miner, model: order.model, endpoint: order.endpoint, prompt: order.prompt,
    maxFlop: capRaw(order.cap), maxTokens: order.maxTokens, via: 'offer', indexerUrl: 'https://mailbox.testnet.flop.network' };
}

export function taskBudget(order, base, price) {
  if (![order.promptRate, order.replyRate].every(v => /^[1-9]\d{0,17}$/.test(String(v))))
    throw new Refusal('No verified token rates for this model. Try another offer.');
  // Budget one token per UTF-8 byte plus formatting overhead. The actual
  // transcript is unavailable until inference and may have different metering.
  const units = BigInt(Buffer.byteLength(order.prompt) + 64) * BigInt(order.promptRate) +
    BigInt(order.maxTokens) * BigInt(order.replyRate);
  const tariff = computeChannel.forceSettlePayable(BigInt(base), 1, units, price);
  const minimum = BigInt(order.minimum);
  return escrowText(tariff > minimum ? tariff : minimum);
}

async function budgetAt(view, order) {
  const price = await computeChannel.readModelPricePerGn(view, order.modelHash);
  const base = taskBudget(order, view.consts.computeChannel.basePerTurn, price);
  if (!order.targetPayout) return { budget: base, taskMinimum: base };
  const share = view.consts.computeChannel.inferenceFeeMinerSharePpt;
  const target = payoutEscrow(order.starterTarget.remaining, share == null ? null : BigInt(share.toString()));
  if (capRaw(base) > capRaw(target))
    throw new Refusal('The miner minimum exceeds the requested payout budget. Try another offer later.');
  return { budget: target, taskMinimum: base };
}

export function costBreakdown(escrow, fee, available, share, timeoutFee, finalizeFee) {
  const total = escrow + fee;
  const miner = share != null && share >= 0n && share <= 1000n ? escrow * share / 1000n : null;
  return { total: formatRaw(total), remaining: formatRaw(available - total), spendable: formatRaw(available),
    miner: miner == null ? null : formatRaw(miner), protocol: miner == null ? null : formatRaw(escrow - miner),
    timeout: timeoutFee == null ? null : formatRaw(timeoutFee), finalize: finalizeFee == null ? null : formatRaw(finalizeFee),
    refundShortfall: timeoutFee != null && available - total < timeoutFee };
}

async function terms(api, order, method, args, preview = false) {
  const [offer, , root, policy, , escrow] = args;
  if (!['openChannelWithOffer', 'openChannelWithProfiledOffer'].includes(method) ||
      !same(offer.miner, order.miner) || hex(offer.model_hash) !== order.modelHash ||
      hex(offer.enclave_key) !== order.enclave || offer.precision !== order.precision ||
      hex(policy) !== order.policy || escrow !== capRaw(order.cap) || offer.forward)
    throw new Refusal('The signed offer differs from the selected route.');
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const { budget, taskMinimum } = await budgetAt(view, order);
  if (order.targetPayout && budget !== order.cap)
    throw new Refusal('The payout rate changed. Review a fresh quote.');
  if (capRaw(order.cap) < capRaw(budget))
    throw new Refusal('This task needs an estimated escrow of ' + budget + ' FLOP. Use automatic escrow or shorten the reply.');
  const [capacity, account, header, calibration] = await Promise.all([
    computeChannel.readMinerCapacity(api, order.miner, head), view.query.system.account(order.address),
    api.rpc.chain.getHeader(head), view.query.hwCalibration.benchmarkBurstCaps(order.miner)
  ]);
  const height = header.number.toNumber();
  if (!capacity?.fits || !calibration.isSome ||
      BigInt(calibration.unwrap().acceptedAt) + BigInt(view.consts.hwCalibration.calibrationLeaseBlocks) <= BigInt(height) ||
      offer.expiry <= BigInt(height)) throw new Refusal('The selected miner is no longer available.');
  const call = api.tx.computeChannel[method](...args);
  sampleCall = call.method.toHex();
  const info = await call.paymentInfo(order.address, { nonce: account.nonce });
  const fee = BigInt(info.partialFee);
  const feeCeiling = fee;
  const frozen = BigInt(account.data.frozen), keepAlive = BigInt(view.consts.balances.existentialDeposit);
  const available = BigInt(account.data.free) - (frozen > keepAlive ? frozen : keepAlive);
  if (order.autoEscrow && (escrow + feeCeiling > capRaw(automaticLimit) || available - escrow - feeCeiling < normalFee))
    throw new Refusal('This offer exceeds the automatic budget or leaves less than 0.05 FLOP for recovery. No funds were locked.');
  await computeChannel.fetchSessionInfoEvidence(order.endpoint, {
    genesisHash: api.genesisHash.toU8a(), account: decodeAddress(order.miner), enclaveKey: offer.enclave_key,
    modelIdentity: { requestedSlug: order.model, registryModel: order.registryModel, registryVersion: order.registryVersion,
      modelHash: offer.model_hash, precision: offer.precision, decodePolicyHash: policy, measuredRoot: root,
      backendModelName: order.backendModelName }
  }, readChallenge, AbortSignal.timeout(25000));
  if (available < escrow + feeCeiling) {
    const error = new Refusal(`Insufficient available FLOP for ${order.model}. Spendable: ${formatRaw(available > 0n ? available : 0n)} FLOP. Escrow: ${formatRaw(escrow)} FLOP. Estimated opening fee: ${formatRaw(fee)} FLOP. Fees vary. Check again later. No funds were reserved.`);
    error.openingFee = fee;
    error.total = escrow + fee;
    throw error;
  }
  if (!preview && Date.now() >= order.validUntil) throw new Refusal('The wallet route expired. Refresh the quote.');
  const channelId = hex(computeChannel.channelIdV1(api.genesisHash.toU8a(), decodeAddress(order.address),
    decodeAddress(order.miner), offer.nonce));
  const split = view.consts.computeChannel.inferenceFeeMinerSharePpt;
  const share = args[8] === 1 && split != null ? BigInt(split.toString()) : null;
  let costs;
  if (preview) {
    const estimate = async op => {
      try { return BigInt((await api.tx.computeChannel[op](channelId).paymentInfo(order.address)).partialFee); }
      catch { return null; }
    };
    const [timeout, finalize] = await Promise.all([estimate('timeout'), estimate('finalize')]);
    costs = { ...costBreakdown(escrow, fee, available, share, timeout, finalize), taskMinimum };
  }
  return { costs, quotedAt: Date.now(), escrow: order.cap, fee: formatRaw(fee), feeRaw: fee.toString(), feeCeiling: feeCeiling.toString(), startBlock: height,
    channelId, identity: [hex(root), hex(policy), order.enclave, method, args[8], share, offer.sla.max_duration,
      offer.sla.max_turns, offer.sla.reattest_every, offer.min_escrow].join('/') };
}

// Keep only the miner-signed offer used by beforeOpen in the server-side draft.
// Recheck it against a new finalized view without another mailbox listing.
export async function reviewedOffers(api, order, identity) {
  const signed = order.signedOffer;
  const invalid = () => new Refusal('The reviewed offer expired, changed or was taken. Request a fresh quote. Nothing was signed.');
  if (!signed) throw invalid();
  const { offer, minerSignature } = signed;
  const head = await api.rpc.chain.getFinalizedHead();
  const [view, header] = await Promise.all([api.at(head), api.rpc.chain.getHeader(head)]);
  const miner = decodeAddress(order.miner);
  if (offer.forward || !same(offer.miner, order.miner) || hex(offer.enclaveKey) !== order.enclave ||
      hex(offer.modelHash) !== order.modelHash || hex(identity.modelHash) !== order.modelHash ||
      offer.precision !== identity.precision || offer.precision !== order.precision ||
      offer.expiry <= BigInt(header.number.toString()) || offer.maxDuration <= 0n || offer.maxTurns < 1 ||
      offer.maxTurns > Number(view.consts.computeChannel.maxSettlementTurns.toString()) ||
      offer.minEscrow > capRaw(order.cap) || offer.feeProfile !== await computeChannel.newSessionOfferFeeProfile(view) ||
      !computeChannel.verify(miner, computeChannel.sessionOfferMessage(api.genesisHash.toU8a(), offer), minerSignature))
    throw invalid();
  const used = await view.query.computeChannel.usedOfferNonces(order.miner, offer.nonce);
  if (used.isSome !== false) throw invalid();
  return [signed];
}

export async function previewDirect(order) {
  const api = await chain();
  await probe(order.endpoint);
  if (order.autoEscrow) {
    const view = await api.at(await api.rpc.chain.getFinalizedHead());
    order = { ...order, cap: (await budgetAt(view, order)).budget };
  }
  const stop = new Error('preview complete');
  let quote, offers;
  const opts = options(order, api, { address: order.address });
  await computeChannel.ready();
  const runtime = await createDirectSessionRuntime(opts);
  try {
    await runDirectSession({ ...opts, beforeOpen: async (method, args) => {
      const signed = offers?.find(item => hex(item.minerSignature) === hex(args[1]));
      if (!signed) throw new Refusal('Could not bind the selected miner offer to this quote.');
      quote = await terms(api, order, method, args, true);
      quote.signedOffer = signed;
      throw stop;
    } }, { ...runtime, async offers(identity) {
      offers = await runtime.offers(identity);
      return offers;
    } });
  } catch (e) {
    if (e !== stop) throw e;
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
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Refusal("Testnet is unreachable. Check your connection.")), 20000); })
    ]);
    if (api.genesisHash.toHex() !== genesis) throw Error('Unexpected network');
    return api;
  } catch (e) { await provider.disconnect(); throw e; }
  finally { clearTimeout(timer); }
}

export async function performDirect(order, pair, save) {
  save({ stage: 'recheck' });
  const routes = await walletRoutes(order.address, order.cap, order.miner);
  const route = routes.find(r => r.miner === order.miner && r.model === order.model &&
    r.endpoint === order.endpoint && r.enclave === order.enclave && r.modelHash === order.modelHash);
  if (!route) throw new Refusal("The reviewed miner is no longer available. Find a new offer.");
  await rankMiners([route]);
  order = { ...order, ...route };
  await probe(order.endpoint);
  const api = await signingChain();
  let openingTx;
  try {
    const opts = options(order, api, { address: order.address });
    let prepared;
    const client = new computeChannel.ComputeChannelChainClient(new computeChannel.FlopChainSubmitter(api, pair, true, async tx => {
      if (!prepared || Date.now() >= order.expires) throw new Refusal('Opening approval expired.');
      const fee = (await tx.paymentInfo(order.address)).partialFee;
      guardEstimate(fee, order.feeCeiling);
      await tx.signAsync(pair);
      openingTx = tx.hash.toHex();
      save({ startBlock: prepared.startBlock, channelId: prepared.channelId, openingTx,
        phase: 'opening', stage: 'opening' });
      pair.lock();
      return tx;
    }));
    await computeChannel.ready();
    const relay = relayRuntime({ ...await createDirectSessionRuntime(opts),
      offers: identity => reviewedOffers(api, order, identity) }, order);
    const runtime = guardedRuntime(relay, args => client.openChannelWithOffer(args), save);
    const result = await runDirectSession({ ...opts,
      beforeOpen: async (method, args) => {
        const fresh = await terms(api, order, method, args);
        guardEstimate(fresh.feeRaw, order.feeCeiling);
        if (Date.now() >= order.expires || fresh.identity !== order.identity)
          throw new Refusal("Terms changed. Request a fresh estimate.");
        prepared = fresh;
      },
      onVerified: async (receipt, claim) => {
        const reply = new TextDecoder().decode(computeChannel.decodeTextTurnOutput(receipt.output));
        runtime.markVerified();
        save({ phase: 'answered', stage: 'verified', reply, receiptRoot: hex(claim.finalRoot),
          recovery: computeChannel.encodeJournalValue({ receipt, claim }) });
      }
    }, runtime);
    save({ phase: 'checking', reply: result.reply, settlementTx: result.settleTx,
      challengeEnd: result.settlement.challengeEnd?.toString() || null });
  } catch (e) {
    if (!openingTx && e.cause instanceof Refusal) throw e.cause;
    const rejected = rejectedOpening(e, openingTx);
    if (rejected) {
      save(rejected);
      return;
    }
    throw e;
  } finally { await api.disconnect(); }
}

async function transactionDetails(api, block, events, index, address) {
  const tx = (await api.rpc.chain.getBlock(block)).block.extrinsics[index];
  const fee = events.find(({ phase, event }) => phase.isApplyExtrinsic && phase.asApplyExtrinsic.toNumber() === index &&
    event.section === 'transactionPayment' && event.method === 'TransactionFeePaid' && same(event.data[0].toU8a(), address));
  return { hash: tx.hash.toHex(), fee: fee ? formatRaw(fee.event.data[1]) : null, call: tx.method.toHex() };
}

async function openingDetails(api, row, height) {
  const block = await api.rpc.chain.getBlockHash(height);
  const events = await api.query.system.events.at(block);
  const event = events.find(({ phase, event }) => phase.isApplyExtrinsic && event.section === 'computeChannel' &&
    event.method === 'ChannelOpened' && event.data[0].toHex() === row.channelId);
  if (!event) return {};
  const tx = await transactionDetails(api, block, events, event.phase.asApplyExtrinsic.toNumber(), row.address);
  sampleCall ??= tx.call;
  return { openingTx: tx.hash, openingPaid: tx.fee, openedBlock: height };
}

async function eventAt(api, row, height) {
  const block = await api.rpc.chain.getBlockHash(height);
  const at = await api.at(block);
  const events = await at.query.system.events();
  for (const { phase, event } of events) {
    if (!phase.isApplyExtrinsic || event.section !== 'computeChannel' ||
      !['Settled','ForceOpenExpired','TimedOutRefunded','AuditDataForfeited'].includes(event.method) ||
      event.data[0].toHex() !== row.channelId) continue;
    const index = phase.asApplyExtrinsic.toNumber();
    const tx = await transactionDetails(api, block, events, index, row.address);
    const closed = { networkState: 'Closed', closingTx: tx.hash, closingPaid: tx.fee, closedBlock: height, finalizeFee: null };
    if (event.method !== 'Settled') return { ...closed, phase: 'closed', terminal: event.method, block: block.toHex(),
      refunded: event.method === 'TimedOutRefunded' ? formatRaw(event.data[1]) : null };
    const evidence = await verifyPayment(row.address, row.channelId, block.toHex() + ':' + index);
    if (!evidence.payerMatches || !same(evidence.miner, row.miner)) throw Error('Payment parties differ');
    return { ...closed, phase: 'paid', evidence };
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
  const base = { networkState, height, finalizeFee: null, operation: null };
  if (ch.state.isSettling) {
    const end = Number(ch.state.asSettling.challengeEnd);
    let finalizeFee = null;
    if (height > end && !row.finalizeAttempt) {
      const account = await view.query.system.account(row.address);
      finalizeFee = (await api.tx.computeChannel.finalize(row.channelId).paymentInfo(row.address, { nonce: account.nonce })).partialFee.toString();
    }
    return { ...base, operation: 'finalize', challengeEnd: String(end), finalizeFee };
  }
  if (networkState === 'Open' && ch.sla) {
    const timeoutBlock = Number(ch.openedAt) + Number(ch.sla.maxDuration) + 1;
    const operation = height >= timeoutBlock ? 'timeout' : row.recovery?.claim && row.phase === 'unknown' &&
      !row.forceAttempt && !row.uncertainSettlement ? 'forceSettle' : null;
    const patch = { ...base, timeoutBlock, operation };
    if (!row.finalizeAttempt) {
      const tx = recoveryCall(api, row, operation || 'timeout');
      const fee = (await tx.paymentInfo(row.address)).partialFee.toString();
      if (operation) patch.finalizeFee = fee;
      else patch.timeoutEstimate = formatRaw(fee);
    }
    return patch;
  }
  if (!ch.state.isClosed) return { networkState, finalizeFee: null };
  // The indexer is only a height hint. Verify against the finalized canonical chain.
  try {
    const r = await fetch('https://testnet.flopscan.io/api/compute-channels/' + row.channelId,
      { redirect: 'error', signal: AbortSignal.timeout(3500) });
    if (r.ok) {
      const { statusBlockNumber: hint, openedBlock } = await r.json();
      if (Number.isSafeInteger(openedBlock) && openedBlock >= row.startBlock && openedBlock <= height)
        Object.assign(base, await openingDetails(api, row, openedBlock).catch(() => ({})));
      if (Number.isSafeInteger(hint) && hint >= row.startBlock && hint <= height) {
        const found = await eventAt(api, row, hint);
        if (found) return { ...base, ...found };
      }
    }
  } catch { /* Continue from the durable finalized-block cursor. */ }
  let cursor = row.cursor ?? row.startBlock;
  while (cursor <= height && cursor < (row.cursor ?? row.startBlock) + 32) {
    const batch = Array.from({ length: Math.min(8, height - cursor + 1) }, (_, i) => eventAt(api, row, cursor + i));
    const found = (await Promise.all(batch)).find(Boolean);
    if (found) return { ...base, ...found };
    cursor += batch.length;
  }
  return { ...base, cursor };
}

function recoveryCall(api, row, operation) {
  if (operation === 'forceSettle') {
    const claim = computeChannel.decodeJournalValue(row.recovery.claim);
    if (hex(claim.channelId) !== row.channelId) throw new Refusal('Receipt belongs to another channel.');
    return api.tx.computeChannel.forceSettle(...computeChannel.settlementArgs(claim));
  }
  if (operation !== 'timeout' && operation !== 'finalize') throw new Refusal('No recovery action is ready.');
  return api.tx.computeChannel[operation](row.channelId);
}

export async function finalizeDirect(row, pair, save) {
  const api = await signingChain();
  try {
    const state = await checkDirect(row);
    if (!state.finalizeFee || state.operation !== row.operation || BigInt(state.finalizeFee) > BigInt(row.finalizeFee))
      throw new Refusal("Channel state or fee changed. Check again.");
    const tx = recoveryCall(api, row, row.operation);
    guardEstimate((await tx.paymentInfo(row.address)).partialFee, row.finalizeFee);
    await tx.signAsync(pair);
    save({ finalizeAttempt: tx.hash.toHex(), finalizeFee: null });
    await watchTransaction(tx, pair, { api, waitForFinality: true, alreadySigned: true });
    if (row.operation === 'forceSettle') save({ finalizeAttempt: null, forceAttempt: tx.hash.toHex(), phase: 'checking' });
  } finally { await api.disconnect(); }
}
