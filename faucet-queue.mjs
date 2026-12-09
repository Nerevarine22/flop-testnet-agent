import { D10_AGENT_CLAIM_PATH } from '@flop-labs/sdk';
import { profile } from './chain.mjs';

// SDK 0.17 polls in memory. Persist the receipt between calls so a restart
// only needs a status read and never a new signed request.
const endpoint = profile.faucet + D10_AGENT_CLAIM_PATH;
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
    const header = response.headers.get('Retry-After');
    const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
    const delay = value => Number.isSafeInteger(value) && value > 0 && value <= 86400 ? value : 0;
    const retry = delay(seconds);
    if (poll && response.status === 429) {
      await response.body?.cancel();
      return { receipt: row.receipt, retryAfterSeconds: retry || 3, detail: 'Status service rate limited.' };
    }
    const data = await response.json();
    if (response.status === 202 && data.success === false && data.status === 'pending' &&
        validReceipt(data.receipt) && (!poll || data.receipt === row.receipt)) {
      return { receipt: data.receipt, retryAfterSeconds: retry || 3 };
    }
    if (poll && response.status === 503 && data.queue === 'busy')
      return { receipt: row.receipt, retryAfterSeconds: retry || 3, detail: 'Status service busy.' };
    if (response.status === 200 && data.success === true && (['included', 'finalized'].includes(data.status) || (!poll && data.status == null)) &&
        Number.isSafeInteger(data.amount) && data.amount > 0 && /^0x[0-9a-f]{64}$/i.test(data.txHash) &&
        (!data.address || data.address === address) && (!data.receipt || data.receipt === row.receipt))
      return { success: true, transferStatus: data.status ?? 'accepted', amount: data.amount, txHash: data.txHash };
    if (data.success === false && ((!poll && response.status >= 400 && response.status < 500 &&
        response.status !== 408 && data.reason !== 'nonce_reused') ||
        (!poll && response.status >= 500 && ['faucet_busy', 'signing_held', 'transfer_failed', 'transfer_preparation_failed'].includes(data.reason)) ||
        (response.status === 502 && data.reason === 'transfer_failed'))) {
      // Keep protocol codes only. Arbitrary upstream messages can contain private data.
      const code = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,59}$/.test(value) ? value : undefined;
      const reason = code(data.reason);
      return { outcome: 'refused', reason: reason?.replaceAll('_', ' ') || 'Claim declined.',
        reasonCode: reason, httpStatus: response.status, queue: code(data.queue), action: code(data.action),
        retryAfterSeconds: Math.max(retry, delay(data.retryAfterSeconds), delay(data.details?.retryAfterSeconds)),
        nextEligibleAt: retryTime(data.details?.nextEligibleAt), nextFreeAt: retryTime(data.details?.nextFreeAt) };
    }
    return { ...unknown, retryAfterSeconds: retry || 15, pause: [401, 403, 404, 410, 202].includes(response.status) };
  } catch { return { ...unknown, retryAfterSeconds: 15 }; }
}
