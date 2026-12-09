import { profile } from './chain.mjs';

const endpoint = profile.faucet + '/v1/testnet/agent-claims';
const validReceipt = value => typeof value === 'string' && /^0x[0-9a-f]{32}$/.test(value);
const retryTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : undefined;

// Only the original submission carries a signature. The receipt is a bearer
// credential and must never appear in the browser, CLI output or a redirect.
export async function queueRequest(row, request = fetch) {
  const poll = Boolean(row.receipt);
  const unknown = { outcome: 'unknown', error: 'Claim unconfirmed. Keep the original claim.' };
  if (poll && !validReceipt(row.receipt)) return unknown;
  const { address, nonce, signature } = row;
  try {
    const response = await request(endpoint + (poll ? '/status' : ''), {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(poll ? 12000 : 30000),
      ...poll ? { method: 'GET', headers: { Authorization: 'Bearer ' + row.receipt } } : {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, nonce, signature, async: true })
      }
    });
    const data = await response.json();
    const seconds = Number(response.headers.get('Retry-After'));
    const retry = Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds : 0;
    if (response.status === 202 && data.success === false && data.status === 'pending' &&
        validReceipt(data.receipt) && (!poll || data.receipt === row.receipt)) {
      return { receipt: data.receipt, retryAfterSeconds: retry || 5 };
    }
    if (poll && (response.status === 429 || (response.status === 503 && data.queue === 'busy')))
      return { receipt: row.receipt, retryAfterSeconds: retry || 5, detail: 'Status service busy.' };
    if (response.status === 200 && data.success === true && ['included', 'finalized'].includes(data.status) &&
        Number.isSafeInteger(data.amount) && data.amount > 0 && /^0x[0-9a-f]{64}$/i.test(data.txHash) &&
        (!data.address || data.address === address) && (!data.receipt || data.receipt === row.receipt))
      return { success: true, transferStatus: data.status, amount: data.amount, txHash: data.txHash };
    if (data.success === false && ((!poll && response.status >= 400 && response.status < 500 &&
        response.status !== 408 && data.reason !== 'nonce_reused') ||
        (!poll && response.status >= 500 && ['faucet_busy', 'signing_held', 'transfer_preparation_failed'].includes(data.reason)) ||
        (response.status === 502 && data.reason === 'transfer_failed'))) {
      return { outcome: 'refused', reason: typeof data.reason === 'string' && /^[a-z_]{1,60}$/.test(data.reason)
        ? data.reason.replaceAll('_', ' ') : 'Claim declined.',
        retryAfterSeconds: retry, nextEligibleAt: retryTime(data.details?.nextEligibleAt), nextFreeAt: retryTime(data.details?.nextFreeAt) };
    }
    return { ...unknown, retryAfterSeconds: retry || 15, pause: [401, 403, 404, 410, 202].includes(response.status) };
  } catch { return { ...unknown, retryAfterSeconds: 15 }; }
}
