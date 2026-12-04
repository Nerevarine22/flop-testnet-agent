import { ApiPromise, WsProvider } from '@polkadot/api';
import { computeChannel, runDirectSession, watchTransaction } from '@flop-labs/sdk';
import { decodeAddress } from '@polkadot/util-crypto';
import { chain, formatRaw, genesis, profile, verifyPayment } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';
import { minerDirectory } from './miner-directory.mjs';

import { walletRoutes } from './wallet-offers.mjs';
const same = computeChannel.sameSessionAccount;
const hex = bytes => '0x' + Buffer.from(bytes).toString('hex');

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

async function probe(endpoint) {
  try {
    const r = await fetch(endpoint + '/session/info', { redirect: 'error', signal: AbortSignal.timeout(8000) });
    await r.body?.cancel();
    if (r.status !== 401 || !/^[0-9a-f]{64}$/.test(r.headers.get('x-flop-session-challenge') || '')) throw Error();
  } catch { throw new Refusal("The miner did not answer the paid-session check. Verify the HTTPS endpoint with the operator."); }
}

function options(order, api, signer) {
  return { api, signer, miner: order.miner, model: order.model, endpoint: order.endpoint, prompt: order.prompt,
    maxFlop: capRaw(order.cap), maxTokens: order.maxTokens, via: 'offer', indexerUrl: 'https://mailbox.testnet.flop.network' };
}

async function terms(api, order, method, args) {
  const [offer, , root, policy, , escrow] = args;
  if (!['openChannelWithOffer', 'openChannelWithProfiledOffer'].includes(method) ||
      !same(offer.miner, order.miner) || hex(offer.model_hash) !== order.modelHash ||
      hex(offer.enclave_key) !== order.enclave || offer.precision !== order.precision ||
      hex(policy) !== order.policy || escrow !== capRaw(order.cap) || offer.forward)
    throw new Refusal('The signed offer differs from the selected route.');
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const [capacity, account, header, calibration] = await Promise.all([
    computeChannel.readMinerCapacity(api, order.miner, head), view.query.system.account(order.address),
    api.rpc.chain.getHeader(head), view.query.hwCalibration.benchmarkBurstCaps(order.miner)
  ]);
  const height = header.number.toNumber();
  if (!capacity?.fits || !calibration.isSome ||
      BigInt(calibration.unwrap().acceptedAt) + BigInt(view.consts.hwCalibration.calibrationLeaseBlocks) <= BigInt(height) ||
      offer.expiry <= BigInt(height)) throw new Refusal('The selected miner is no longer available.');
  const info = await api.tx.computeChannel[method](...args).paymentInfo(order.address, { nonce: account.nonce });
  const fee = BigInt(info.partialFee);
  const feeCeiling = fee + (fee + 9n) / 10n;
  const frozen = BigInt(account.data.frozen), keepAlive = BigInt(view.consts.balances.existentialDeposit);
  const available = BigInt(account.data.free) - (frozen > keepAlive ? frozen : keepAlive);
  await computeChannel.fetchSessionInfoEvidence(order.endpoint, {
    genesisHash: api.genesisHash.toU8a(), account: decodeAddress(order.miner), enclaveKey: offer.enclave_key,
    modelIdentity: { requestedSlug: order.model, registryModel: order.registryModel, registryVersion: order.registryVersion,
      modelHash: offer.model_hash, precision: offer.precision, decodePolicyHash: policy, measuredRoot: root,
      backendModelName: order.backendModelName }
  }, fetch, AbortSignal.timeout(8000));
  if (available < escrow + feeCeiling) {
    const error = new Refusal(`Insufficient available FLOP for ${order.model}. Spendable: ${formatRaw(available > 0n ? available : 0n)} FLOP. Escrow: ${formatRaw(escrow)} FLOP. Estimated opening fee: ${formatRaw(fee)} FLOP (limit with 10% buffer: ${formatRaw(feeCeiling)} FLOP). Fees vary. Check again later. No funds were reserved.`);
    error.openingFee = fee;
    throw error;
  }
  if (Date.now() >= order.validUntil) throw new Refusal('The wallet route expired. Refresh the quote.');
  const channelId = hex(computeChannel.channelIdV1(api.genesisHash.toU8a(), decodeAddress(order.address),
    decodeAddress(order.miner), offer.nonce));
  return { fee: formatRaw(fee), feeRaw: fee.toString(), feeCeiling: feeCeiling.toString(), startBlock: height,
    channelId, identity: [hex(root), hex(policy), order.enclave, method, args[8], offer.sla.max_duration,
      offer.sla.max_turns, offer.sla.reattest_every, offer.min_escrow].join('/') };
}

export async function previewDirect(order) {
  const api = await chain();
  await probe(order.endpoint);
  const stop = new Error('preview complete');
  let quote;
  try {
    await runDirectSession({ ...options(order, api, { address: order.address }), beforeOpen: async (method, args) => {
      quote = await terms(api, order, method, args);
      throw stop;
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
  const routes = await walletRoutes(order.address, order.cap, order.miner);
  const route = routes.find(r => r.miner === order.miner && r.model === order.model &&
    r.endpoint === order.endpoint && r.enclave === order.enclave && r.modelHash === order.modelHash);
  if (!route) throw new Refusal("The reviewed miner is no longer available. Find a new offer.");
  order = { ...order, ...route };
  await probe(order.endpoint);
  const api = await signingChain();
  try {
    const result = await runDirectSession({ ...options(order, api, pair),
      beforeOpen: async (method, args) => {
        const fresh = await terms(api, order, method, args);
        if (Date.now() >= order.expires || fresh.identity !== order.identity || BigInt(fresh.feeRaw) > BigInt(order.feeCeiling))
          throw new Refusal("Terms changed. Request a fresh estimate.");
        save({ startBlock: fresh.startBlock, channelId: fresh.channelId, phase: 'opening' });
      },
      onVerified: async (receipt, claim) => {
        const reply = new TextDecoder().decode(computeChannel.decodeTextTurnOutput(receipt.output));
        save({ phase: 'answered', reply, receiptRoot: hex(claim.finalRoot),
          recovery: computeChannel.encodeJournalValue({ receipt, claim }) });
      }
    });
    save({ phase: 'checking', reply: result.reply, settlementTx: result.settleTx,
      challengeEnd: result.settlement.challengeEnd?.toString() || null });
  } catch (e) {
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
      throw new Refusal("Channel state or fee changed. Check again.");
    const tx = api.tx.computeChannel.finalize(row.channelId);
    await tx.signAsync(pair);
    save({ finalizeAttempt: tx.hash.toHex(), finalizeFee: null });
    await watchTransaction(tx, pair, { api, waitForFinality: true, alreadySigned: true });
  } finally { await api.disconnect(); }
}
