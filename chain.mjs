import { ApiPromise, HttpProvider } from '@polkadot/api';
import { FLOP_DECIMALS, getFlopNetworkProfile } from '@flop-labs/sdk';

export const profile = getFlopNetworkProfile('testnet');
export const genesis = profile.expectedGenesisHash;
const hashPattern = /^0x[0-9a-f]{64}$/i;
let connection;

export function formatRaw(value) {
  const raw = BigInt(value);
  const scale = 10n ** BigInt(FLOP_DECIMALS);
  const fraction = (raw % scale).toString().padStart(FLOP_DECIMALS, '0').replace(/0+$/, '');
  return (raw / scale).toString() + (fraction ? '.' + fraction : '');
}

export async function chain() {
  if (!connection) {
    const provider = new HttpProvider(profile.rpc.replace('wss:', 'https:'), {}, 15000);
    connection = ApiPromise.create({ provider, noInitWarn: true, throwOnConnect: true }).then(async api => {
      if (api.genesisHash.toHex() !== genesis) {
        await api.disconnect();
        throw Error('Unexpected genesis');
      }
      return api;
    }).catch(error => { connection = undefined; throw error; });
  }
  return connection;
}

export async function balance(address) {
  const api = await chain();
  const head = await api.rpc.chain.getFinalizedHead();
  const view = await api.at(head);
  const { data } = await view.query.system.account(address);
  return { free: formatRaw(data.free), reserved: formatRaw(data.reserved), frozen: formatRaw(data.frozen), block: head.toHex() };
}

export async function verifyPayment(address, channelId, terminalEvent, connect = chain) {
  const match = /^(0x[0-9a-f]{64}):(0|[1-9]\d{0,8})$/i.exec(terminalEvent);
  if (!match || !hashPattern.test(channelId)) throw Error('Expected channel hash and blockHash:extrinsicIndex.');
  const api = await connect();
  const [blockHash, index] = [match[1].toLowerCase(), Number(match[2])];
  const finalized = await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead());
  const header = await api.rpc.chain.getHeader(blockHash);
  if (header.number.toNumber() > finalized.number.toNumber() || (await api.rpc.chain.getBlockHash(header.number)).toHex() !== blockHash)
    throw Error('Block is not canonical and finalized.');
  const at = await api.at(blockHash);
  const block = await api.rpc.chain.getBlock(blockHash);
  const tx = block.block.extrinsics[index];
  const channel = (await at.query.computeChannel.channels(channelId)).unwrap();
  const events = (await at.query.system.events()).filter(r => r.phase.isApplyExtrinsic && r.phase.asApplyExtrinsic.toNumber() === index).map(r => r.event);
  const payments = events.filter(e => e.section === 'computeChannel' && e.method === 'Settled');
  if (tx?.method.section !== 'computeChannel' || payments.length !== 1 ||
      payments[0].data[0].toHex() !== channelId.toLowerCase() || BigInt(payments[0].data[1]) <= 0n ||
      !channel.state.isClosed || !events.some(e => e.section === 'system' && e.method === 'ExtrinsicSuccess'))
    throw Error('No matching successful channel settlement.');
  const payerMatches = channel.agent.eq(api.registry.createType('AccountId', address));
  const result = { blockHash, index, txHash: tx.hash.toHex(), payer: channel.agent.toString(), miner: channel.miner.toString(),
    channelId, minerPaid: formatRaw(payments[0].data[1]), payerMatches, voucherUnits: null };
  if (!payerMatches) return result;
  // A single direct channel settlement may credit several earning instruments.
  // Resolve the descriptor at the event block and report only the agent beneficiary.
  for (const e of events.filter(e => e.section === 'ledger' && ['Issued', 'Credited'].includes(e.method))) {
    const [instrument, beneficiary, units] = e.data;
    if (!beneficiary.eq(channel.agent) || BigInt(units) <= 0n) continue;
    const descriptor = await at.query.ledger.instruments(instrument);
    if (descriptor.isSome && descriptor.unwrap().source.isAgent && descriptor.unwrap().genesis.toHex() === genesis) {
      result.voucherUnits = (BigInt(result.voucherUnits ?? 0) + BigInt(units)).toString();
    }
  }
  return result;
}
