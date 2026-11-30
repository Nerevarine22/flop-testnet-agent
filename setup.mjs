import { localTerminal } from './terminal.mjs';
import { Keyring } from '@polkadot/keyring';
import { chain } from './chain.mjs';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { decodeAddress, base58Decode, cryptoWaitReady } from '@polkadot/util-crypto';
import { identity } from './identity.mjs';

import { walletFile } from './wizard-wallet.mjs';
const rl = localTerminal();
try {
  if ((existsSync('.env') || existsSync(walletFile))) throw Error('Existing .env preserved. Resume with npm start and npm run doctor.');
  console.log('1. Create a dedicated Testnet did:key and Ed25519 wallet\n2. Connect an existing DID or public wallet\n3. Read-only preview');
  const choice = (await rl.question('Choose 1, 2 or 3: ')).trim();
  let did = '', address = '', keyfile = '';
  if (choice === '3') {
    console.log('Run npm start. Preview does not require a configuration file.');
  } else {
    if (choice === '1') {
      if (await rl.question('Create one new dedicated identity? Type YES: ') !== 'YES') throw Error('Cancelled');
      const password = await rl.secret('Choose a password for your encrypted Testnet wallet (hidden): ');
      if (!password || password !== await rl.secret('Repeat password: ')) throw Error('Passwords differ.');
      await cryptoWaitReady();
      const fresh = identity();
      ({ did, address } = fresh);
      const pair = new Keyring({ type: 'ed25519', ss58Format: 42 }).addFromSeed(Buffer.from(fresh.seed, 'hex'));
      keyfile = 'data/testnet-keystore.json';
      mkdirSync('data', { mode: 0o700, recursive: true });
      writeFileSync(keyfile, JSON.stringify(pair.toJson(password)), { flag: 'wx', mode: 0o600, flush: true });
      pair.lock();
      console.log('Back up', keyfile, 'and keep its password separately.');
    } else if (choice === '2') {
      did = (await rl.question('Existing public did:key or did:flop (optional): ')).trim();
      address = (await rl.question('Existing public SS58 address (optional if DID supplied): ')).trim();
      if (!address && !did) throw Error('Supply at least one existing public identifier.');
      if (did.startsWith('did:flop:')) {
        if (!/^did:flop:[a-zA-Z0-9:._-]{1,220}$/.test(did)) throw Error('Invalid chain DID.');
        const api = await chain();
        const at = await api.at(await api.rpc.chain.getFinalizedHead());
        const id = await at.query.agentIdentity.didToAgent(did);
        const profile = (await at.query.agentIdentity.agents(id.unwrap())).unwrap();
        if (profile.did.didString.toUtf8() !== did || (address && !profile.owner.eq(api.registry.createType('AccountId', address)))) throw Error('DID owner mismatch.');
        address = profile.owner.toString();
      } else if (did && (!/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(did) || base58Decode(did.slice(9)).length < 3)) throw Error('Invalid did:key.');
      if (address && (!/^[1-9A-HJ-NP-Za-km-z]+$/.test(address) || decodeAddress(address).length !== 32)) throw Error('Invalid SS58 account.');
    } else throw Error('Cancelled');
    writeFileSync('.env', [
      'FLOP_DID=' + did, 'FLOP_ADDRESS=' + address, 'FLOP_KEYSTORE=' + keyfile,
      'FLOP_API_KEY=', 'FLOP_KEY_ORIGIN=', 'FLOP_BUDGET=0', ''
    ].join('\n'), { mode: 0o600, flag: 'wx' });
    console.log('Saved local configuration. Back up any newly generated identity privately.');
    console.log('Run npm start and run npm run doctor. For on-chain registration, start with npm run register -- --status.');
  }
} catch {
  console.error((existsSync('.env') || existsSync(walletFile)) ? 'Existing configuration preserved. Resume with npm start and npm run doctor.' : 'Setup incomplete. Check your public identifiers, wallet password confirmation, Testnet availability and existing keyfiles. Preserve any existing backup.');
  process.exitCode = 1;
} finally { rl.close(); }
