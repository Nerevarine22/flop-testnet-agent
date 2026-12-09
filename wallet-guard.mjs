import { computeChannel, FinalizedTransactionError } from '@flop-labs/sdk';
import { Refusal } from './gateway.mjs';
import { formatRaw } from './chain.mjs';

export const normalFee = 50_000_000_000_000_000n;
export function feeCheck(raw, input) {
  if (!/^[0-9]+$/.test(String(raw))) throw new Refusal('No verified fee estimate. Refresh the order.');
  if (BigInt(raw) > normalFee && (input.acceptHighFee !== true || input.reviewedFee !== String(raw)))
    throw new Refusal('Fee protection: review the exact fee above 0.05 FLOP and confirm it separately.');
}

export function guardEstimate(fee, maximum) {
  if (BigInt(fee) > BigInt(maximum))
    throw new Refusal('The fee rose to ' + formatRaw(fee) + ' FLOP. Nothing was signed. Review a fresh estimate.');
}

// The SDK defaults to automatic paid recovery. Only the reviewed opening call
// receives a signer. Cooperative close is paid by the miner.
export function guardedRuntime(rt, open, save) {
  let used = false, started = false, verified = false;
  const manual = () => { throw new Refusal('A separate wallet approval is required for channel recovery.'); };
  const stage = (name, fn) => async (...args) => {
    save({ stage: name });
    return fn.apply(rt, args);
  };
  return {
    ...rt,
    chain: {
      async openChannelWithOffer(args) {
        if (used) throw new Refusal('This opening approval was already used.');
        used = true;
        return open(args);
      },
      timeout: manual, forceSettle: manual, expireForceOpen: manual
    },
    info(...args) { started = true; return stage('identity', rt.info)(...args); },
    async open(...args) {
      const result = await stage('session', rt.open)(...args);
      save({ stage: 'inference' });
      return result;
    },
    async close(...args) {
      // SDK 0.17 can wait for finality after the miner accepts /session/close.
      // Persist the handoff before I/O. A crash or timeout must not replay it.
      save({ stage: 'settlement', closePending: true });
      const result = await rt.close(...args);
      if (result === null) save({ closePending: false });
      return result;
    },
    markVerified() { verified = true; },
    pause() {
      // With a signed offer the SDK only polls here before verification
      // after a failed turn, while waiting to submit a timeout transaction.
      if (started && !verified) manual();
      return rt.pause();
    }
  };
}

// A finalized head can lag the block that consumed this miner's nonce.
// Read the pool first, then the best state to catch a pending -> included transition.
export async function checkLiveOffer(api, offer, checkPool = true) {
  const stop = reason => new Refusal(reason + ' No transaction sent. No opening fee charged. Request a fresh quote.');
  try {
    const { miner, nonce, expiry } = offer;
    if (checkPool) {
      const pending = await api.rpc.author.pendingExtrinsics();
      for (const { method: call } of pending) {
        if (call.section !== 'computeChannel' ||
            !['openChannelWithOffer', 'openChannelWithProfiledOffer'].includes(call.method)) continue;
        const other = call.args[0];
        if (other.nonce.toString() === nonce.toString() &&
            computeChannel.sameSessionAccount(other.miner.toString(), miner))
          throw stop('Another pending transaction already uses this miner offer.');
      }
    }
    const key = api.query.computeChannel.usedOfferNonces.key(miner, nonce);
    const [header, used] = await Promise.all([
      api.rpc.chain.getHeader(), api.rpc.state.getStorage(key)
    ]);
    if (used.isSome === true) throw stop('This miner offer has already been taken.');
    if (used.isSome !== false) throw Error();
    if (BigInt(header.number.toString()) + 1n >= expiry)
      throw stop('This offer expires before safe inclusion.');
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw stop('Could not verify live offer availability.');
  }
}

export async function signOpening(api, order, tx, pair) {
  const offer = order.signedOffer.offer;
  const check = async () => {
    await checkLiveOffer(api, offer);
    if (Date.now() >= order.expires || Date.now() >= order.validUntil)
      throw new Refusal('Approval expired. No transaction sent. Review a fresh quote.');
  };
  await check();
  await tx.signAsync(pair);
  // Signing can wait for account/era RPCs. Discard the signed bytes if the offer changed.
  await check();
}

export function rejectedOpening(error, openingTx) {
  if (error instanceof FinalizedTransactionError && openingTx && error.txHash === openingTx && error.blockHash)
    return { phase: 'rejected', block: error.blockHash, failedTx: openingTx,
      ...(/^computeChannel\.OfferNonceUsed\b/.test(error.message) ? {
        message: 'Offer already taken (OfferNonceUsed). No escrow locked. The network may have charged an opening fee. Review a fresh quote.'
      } : {}) };
}

export function describeFailure(error, stage) {
  if (error instanceof computeChannel.FeeMultiplierExceededError) {
    const format = computeChannel.formatFeeMultiplier;
    return `Network fee multiplier ${format(error.multiplierRaw)} exceeds the SDK limit of ${format(error.maxMultiplierRaw)}. No channel was opened. Try again when fees fall.`;
  }
  if (error instanceof Refusal) return error.message;
  const messages = [];
  const visit = (e, depth) => {
    if (!e || depth > 4) return;
    messages.push(String(e.name) + ' ' + String(e.message));
    if (e instanceof AggregateError) for (const inner of e.errors) visit(inner, depth + 1);
    visit(e.cause, depth + 1);
  };
  visit(error, 0);
  const reason = messages.join(' ');
  // Never persist arbitrary upstream text: it may contain the prompt or credentials.
  const sessionHttp = reason.match(/\/session\/(info|open|turn|ack|checkpoint|close)\s*→\s*([45]\d\d)\b/);
  if (sessionHttp) {
    const [, path, code] = sessionHttp;
    const detail = code === '401' || code === '403' ? ' Session authentication was rejected.' : '';
    return 'Miner relay /session/' + path + ' returned HTTP ' + code + '.' + detail +
      (stage === 'session' ? ' The task was not sent.' : '');
  }
  if (stage === 'session') return 'The session handshake failed before the task was sent. Check the original channel before retrying.';
  if (/timeoutError|timed out|deadline exceeded|turn timeout/i.test(reason)) return 'The request exceeded its time limit.';
  if (/identity mismatch|enclave key|not ready/i.test(reason)) return 'Miner identity, model or readiness verification failed.';
  if (/tariff exceeds/i.test(reason)) return 'The turn price exceeded the approved escrow.';
  if (/signature|receipt verification|invalid proof/i.test(reason)) return 'The SDK could not verify the signature or proof.';
  if (/fetch failed|network error|connection reset/i.test(reason)) return 'The network connection failed.';
  const status = reason.match(/(?:HTTP|status)\s*[:=]?\s*([45]\d\d)\b/i);
  if (status) return 'The remote service returned HTTP ' + status[1] + '.';
  if (stage === 'settlement') return 'The SDK could not confirm cooperative settlement. Check the original channel.';
  return 'No further diagnostic was available. Check the original order before retrying.';
}
