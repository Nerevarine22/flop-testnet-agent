import { readFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
async function checkPackages() {
  const pins = read('./package.json').dependencies;
  const lock = read('./package-lock.json').packages;
  for (const name of ['@flop-labs/cli', '@flop-labs/sdk']) {
    const installed = read('./node_modules/' + name + '/package.json').version;
    const pinned = pins[name];
    if (installed !== pinned || lock['node_modules/' + name]?.version !== pinned) {
      throw Error(name + ' installation or lock mismatch. Expected ' + pinned + '. Check the lock and run npm ci --ignore-scripts.');
    }
    let latest;
    try {
      const res = await fetch('https://registry.npmjs.org/' + name.replace('/', '%2f') + '/latest',
        { redirect: 'error', signal: AbortSignal.timeout(6000) });
      if (res.ok) latest = (await res.json()).version;
    } catch { /* Registry access is optional for an already installed workspace. */ }
    console.log(name, installed, !latest ? '(npm latest unavailable)' :
      latest === installed ? '(current)' : '(npm latest ' + latest + ', review before upgrading)');
  }
}

const manifestUrl = 'https://flop.network/releases.json';

async function checkReleaseManifest() {
  try {
    const response = await fetch(manifestUrl, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw Error('HTTP ' + response.status);
    const manifest = await response.json();
    if (!manifest?.cli?.latest) throw Error('missing cli.latest in the release manifest');
  } catch (error) {
    let reason = error.cause?.code || error.cause?.message || error.message;
    if (error.name === 'TimeoutError') reason = 'request timed out after 8 seconds';
    if (error instanceof SyntaxError) reason = 'response is not valid JSON';
    throw Error('Release manifest check failed at ' + manifestUrl + ' (' + reason + '). Check access to this URL from this computer and rerun npm run doctor.');
  }
  console.log('Release manifest: reachable (' + manifestUrl + ')');
}

async function reportDashboard() {
  const response = await fetch('http://127.0.0.1:4173/api/status', { redirect: 'error', signal: AbortSignal.timeout(65000) }).catch(() => null);
  if (!response?.ok) throw Error('Start the local dashboard with npm start, then run npm run doctor again.');
  const s = await response.json();
  if (s.chainVerified && Number.isSafeInteger(s.specVersion)) {
    const { SUPPORTED_SPEC_VERSIONS } = await import('@flop-labs/sdk');
    const supported = SUPPORTED_SPEC_VERSIONS.includes(s.specVersion);
    console.log('Testnet runtime:', s.specVersion, supported ? 'supported' : 'UNSUPPORTED');
    if (!supported) process.exitCode = 1;
  } else {
    console.log('Testnet runtime: unverified. Check RPC and restart the current dashboard.');
    process.exitCode = 1;
  }
  const steps = [
    ['Testnet genesis', s.chainVerified ? 'verified' : 'unavailable'],
    ['Local DID', s.did || 'none configured'],
    ['Public wallet', s.address || 'none configured'],
    ['On-chain agent', !s.address ? 'select a wallet first' : s.profiles === null ? 'lookup unavailable' : s.profiles.map(p => p.name + ' · ' + p.did + ' · ' + p.status).join(', ') || 'no profile found'],
    ['Finalized free balance', s.balance ? s.balance.free + ' FLOP' : 'unavailable'],
    ['Broker origin', s.origin],
    ['Broker allowance', s.allowance ? s.allowance.remaining + ' FLOP' : 'unverified'],
    ['Catalog', s.models.length + ' models'],
    ['Lifetime budget', s.committed + ' / ' + s.limit + ' FLOP reserved or spent'],
    ['Unresolved requests', s.pending ? 'check the receipt before spending' : 'none']
  ];
  for (const [label, value] of steps) console.log(label + ': ' + value);
  let next;
  if (process.exitCode) next = 'Resolve runtime compatibility before signing.';
  else if (!s.address) next = 'Choose a new wallet, an existing public identity or preview. For a new configuration run npm run setup locally.';
  else if (!s.chainVerified || s.profiles === null) next = 'Resolve the Testnet lookup before signing.';
  else if (!s.profiles.length) next = 'Open http://127.0.0.1:4173/#funding to check your starter grant, wallet payment and available stake.';
  else if (s.pending) next = 'Check the saved receipt in the journal.';
  else if (s.profiles.some(p => p.status === 'Pending')) next = 'Network verification pending. Check My agent. Do not register again.';
  else if (!s.allowance) next = 'Open AI Tasks for wallet payment. Only Broker API needs an issuer key.';
  else if (!Number(s.limit) || !s.models.length) next = 'Review the budget and model availability before inference.';
  else next = 'Open the dashboard and preview a genuine task within your budget.';
  console.log('Next step:', next);
}

try {
  await checkReleaseManifest();
  await checkPackages();
  await reportDashboard();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
