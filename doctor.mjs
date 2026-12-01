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
  const response = await fetch('http://127.0.0.1:4173/api/status', { redirect: 'error', signal: AbortSignal.timeout(65000) });
  if (!response.ok) throw Error();
  const s = await response.json();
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
  if (!s.address) next = 'Choose a new wallet, an existing public identity or preview. For a new configuration run npm run setup locally.';
  else if (!s.chainVerified || s.profiles === null) next = 'Resolve the Testnet lookup before signing.';
  else if (!s.profiles.length) next = 'Review the selected owner and preview registration with npm run register -- --preview "Agent name" 10.';
  else if (s.pending) next = 'Check the saved receipt in the journal.';
  else if (!s.allowance) next = 'Choose a payer. Run npm run connect locally for a broker-issued key, or follow the wallet-direct instructions.';
  else if (!Number(s.limit) || !s.models.length) next = 'Review the budget and model availability before inference.';
  else next = 'Open the dashboard and preview a genuine task within your budget.';
  console.log('Next step:', next);
}

try {
  await checkReleaseManifest();
  await reportDashboard().catch(() => {
    throw Error('Start the local dashboard with npm start, then run npm run doctor again.');
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
