import { localTerminal } from './terminal.mjs';
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { profile } from './chain.mjs';
import { capRaw, Refusal } from './gateway.mjs';

async function connect() {
  const { values } = parseArgs({ options: { profile: { type: 'string' } } });
  if (values.profile) process.chdir(values.profile);
  const file = 'data/broker.json';
  if (existsSync(file)) throw new Refusal('A local broker configuration already exists. Review it privately before changing access.');
  if (!process.stdin.isTTY) throw new Refusal('Run this command yourself in an interactive local terminal.');
  const rl = localTerminal();
  try {
    console.log('Connect a key issued by your Testnet broker. Confirm its exact HTTPS origin with the issuer.');
    console.log('Supported origins:', profile.broker, 'or', profile.gateway);
    const origin = (await rl.question('Issuing origin: ')).trim();
    if (![profile.broker, profile.gateway].includes(origin)) throw new Refusal('Unsupported issuer origin.');
    const limit = (await rl.question('Lifetime inference budget in FLOP (0 for read-only): ')).trim();
    capRaw(limit);
    const key = (await rl.secret('Paste the issued key locally (input hidden): ')).trim();
    if (!key || /\s/.test(key)) throw new Refusal('Invalid credential format.');
    const r = await fetch(origin + '/v1/keys/me', { headers: { authorization: 'Bearer ' + key },
      redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Refusal('Issuer rejected the key or service is unavailable (HTTP ' + r.status + ').');
    const info = await r.json();
    if (!Number.isFinite(info.remaining_quota) || info.remaining_quota <= 0 || info.uses_remaining === 0 ||
        (info.expires_at !== null && (!Number.isSafeInteger(info.expires_at) || info.expires_at <= Date.now())))
      throw new Refusal('Issuer returned no active spend allowance.');
    mkdirSync('data', { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ origin, key, limit }), { flag: 'wx', mode: 0o600, flush: true });
    console.log('Validated and stored locally. Remaining broker quota:', info.remaining_quota, 'FLOP. Restart npm start.');
  } finally { rl.close(); }
}
connect().catch(error => {
  console.error(error instanceof Refusal ? error.message : 'Connection failed. Check the issuer and local configuration.');
  process.exitCode = 1;
});
