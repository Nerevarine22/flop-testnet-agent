import { verifyPayment } from './chain.mjs';

const [address, channel, event] = process.argv.slice(2);
if (!address || !channel || !event) {
  console.error('Usage: npm run verify -- <public-wallet> <channel-id> <block-hash>:<extrinsic-index>');
  process.exitCode = 1;
} else {
  try { console.log(JSON.stringify(await verifyPayment(address, channel, event), null, 2)); }
  catch (error) { console.error('Payment unverified:', error.message); process.exitCode = 1; }
}
