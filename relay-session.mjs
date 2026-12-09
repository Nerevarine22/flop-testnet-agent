import { Refusal } from './gateway.mjs';

// The miner authenticates /session/* after FLOP Chat strips the relay prefix.
// SDK 0.17.0's direct runtime signs the entire URL pathname on JSON POSTs,
// but already uses the miner path for /info and /turn. Its fetch is not injectable.
// Scope normalization to HTTP authentication with the ephemeral session key.
export function relayRuntime(runtime, { endpoint, miner }) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(miner) ||
      endpoint !== 'https://chat.flop.network/api/miner-session/' + miner)
    throw new Refusal('Unexpected miner relay destination.');
  const prefix = new URL(endpoint).pathname;
  function httpKey(channelId, key, allowed) {
    const channel = '0x' + Buffer.from(channelId).toString('hex');
    return {
      publicKey: key.publicKey,
      sign(bytes) {
        const fields = JSON.parse(new TextDecoder().decode(bytes));
        if (!Array.isArray(fields) || fields.length !== 8 || fields[0] !== 'flop-session-request-v1' ||
            fields[1] !== channel || fields[2] !== 'POST' || typeof fields[3] !== 'string')
          throw new Refusal('Unexpected miner authentication request.');
        const path = fields[3].startsWith(prefix + '/') ? fields[3].slice(prefix.length) : fields[3];
        if (!allowed.includes(path)) throw new Refusal('Unexpected miner session path.');
        fields[3] = path;
        return key.sign(new TextEncoder().encode(JSON.stringify(fields)));
      }
    };
  }
  return {
    ...runtime,
    open(id, key) { return runtime.open(id, httpKey(id, key, ['/session/open'])); },
    transport(id, key) {
      return runtime.transport(id, httpKey(id, key, ['/session/turn', '/session/ack', '/session/checkpoint']));
    },
    close(claim, key, from) {
      return runtime.close(claim, httpKey(claim.channelId, key, ['/session/close']), from);
    }
  };
}
