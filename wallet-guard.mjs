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
    close: stage('settlement', rt.close),
    markVerified() { verified = true; },
    pause() {
      // With a signed offer the SDK only polls here before verification
      // after a failed turn, while waiting to submit a timeout transaction.
      if (started && !verified) manual();
      return rt.pause();
    }
  };
}

export function rejectedOpening(error, openingTx) {
  if (error instanceof FinalizedTransactionError && openingTx && error.txHash === openingTx && error.blockHash)
    return { phase: 'rejected', block: error.blockHash, failedTx: openingTx };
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
