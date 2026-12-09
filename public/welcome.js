const el = id => document.getElementById(id);
const views = ['choose', 'newWallet', 'deriveWallet', 'importWallet', 'owner', 'funding', 'profile', 'review', 'result'];
let state, preview, importingDid = false, busy = false;
function show(view, step) {
  for (const id of views) el(id).hidden = id !== view;
  el('addSigner').hidden = !state.address || !state.phraseImport || state.signer !== 'external' ||
    !['owner', 'funding', 'profile', 'result'].includes(view) || Boolean(state.record);
  el('stageLabel').textContent = 'Step ' + (step + 1) + ' of 6';
  el('stageProgress').value = step + 1;
  document.querySelectorAll('.steps li').forEach((node, i) => {
    if (i === step) node.setAttribute('aria-current', 'step');
    else node.removeAttribute('aria-current');
  });
  const heading = el(view).querySelector('h2');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  el('notice').textContent = '';
  el('resume').hidden = true;
}
function rows(id, values) {
  const nodes = [];
  for (const [key, value] of values) {
    const label = document.createElement('dt'), text = document.createElement('dd');
    label.textContent = key;
    text.textContent = value;
    nodes.push(label, text);
  }
  el(id).replaceChildren(...nodes);
}
async function action(path, data = {}) {
  const r = await fetch('/api/setup/' + path, { method: 'POST', headers: {
    'content-type': 'application/json', 'x-csrf-token': state.csrf }, body: JSON.stringify(data) });
  const response = await r.json();
  if (!r.ok) throw Error(response.error);
  return response;
}
async function run(message, fn) {
  if (busy) return;
  const hash = location.hash;
  busy = true;
  el('notice').classList.add('working');
  document.querySelectorAll('.guide button').forEach(b => { b.disabled = true; });
  el('notice').textContent = message;
  try {
    await fn();
    if (el('notice').textContent === message) el('notice').textContent = '';
  }
  catch (error) {
    el('notice').textContent = error instanceof TypeError ? "Connection interrupted. Reload the saved state to continue." : error.message;
    el('resume').hidden = false;
  } finally {
    busy = false;
    el('notice').classList.remove('working');
    document.querySelectorAll('.guide button').forEach(b => { b.disabled = false; });
    if (location.hash === '#agentFaucet') updateClaimButton();
    if (location.hash !== hash) routeChanged();
  }
}
function profileFacts(profile) {
  return [['Network status', profile.status], ['Reserved stake', profile.stake == null ? 'Unavailable' : profile.stake + ' FLOP'],
    ['Authority verification', profile.verified == null ? 'Unavailable' : profile.verified ? 'Verified' : 'Not verified']];
}
function profileExplanation(profiles) {
  if (profiles.some(p => p.status === 'Pending'))
    return 'Registration confirmed. Network verification is pending. Only a network authority can verify the agent. You do not need to register again.';
  if (profiles.length && profiles.every(p => p.status === 'Active')) return 'Your agent is active on Testnet.';
  return 'Registration confirmed. Check the current network status below before continuing.';
}
async function terminal(record) {
  const ok = record.outcome === 'registered', failed = record.outcome === 'failed';
  show('result', ok ? 5 : 4);
  el('resultTitle').textContent = ok ? "Agent registered" : failed ? "Registration declined" : "Waiting for network finality";
  el('explanation').textContent = ok ? "Your agent profile is confirmed in a finalized block." : failed ?
    "Registration failed. A network fee may have been charged. Keep the transaction hash for your records." :
    "Your transaction hash is saved. Check finalized blocks below to track the original submission.";
  const facts = [["Wallet", record.address], ["Agent name", record.name], ["Transaction", record.hash]];
  if (ok) facts.push(["Agent DID", record.did], ["Profile ID", record.id]);
  if (record.block) facts.push(["Block", record.block]);
  rows('outcome', facts);
  el('tracking').hidden = ok || failed;
  el('refreshProfile').hidden = !ok;
  if (ok) {
    state.record = record;
    let profile;
    try {
      const data = await action('inspect');
      profile = data.profiles.find(p => p.id === record.id && p.did === record.did);
    } catch { /* Retain finalized registration evidence when RPC is unavailable. */ }
    if (profile) {
      rows('outcome', [...facts, ...profileFacts(profile)]);
      el('explanation').textContent = profileExplanation([profile]);
    } else el('explanation').textContent = 'Registration confirmed. Current network status unavailable. Refresh to check verification.';
  }
  el('resultTitle').classList.toggle('pending-state', !ok && !failed);
}
async function load(resume = false) {
  const r = await fetch('/api/setup');
  if (!r.ok) throw Error("Could not load the local profile.");
  state = await r.json();
  showFaucetClaim(state.faucetClaim);
  const tool = ['#backup','#agentFaucet'].includes(location.hash) && state.address ? location.hash.slice(1) : null;
  el('walletTools').hidden = !tool;
  el('setupPanel').hidden = Boolean(tool);
  document.querySelector('.return-setup').hidden = !tool;
  document.querySelector('.steps').hidden = Boolean(tool);
  el('railTitle').textContent = tool ? 'Connected wallet' : 'Setup path';
  el('walletContext').hidden = !tool;
  el('toolAddress').textContent = state.address;
  el('toolSigner').textContent = state.signer === 'external' ? 'External signer' : 'Local signer' + (state.keyType ? ' · ' + state.keyType : '');
  el('pageTitle').textContent = tool === 'backup' ? 'Recovery files' : tool ? 'Testnet faucet' : 'Agent setup';
  el('pageIntro').textContent = tool === 'backup' ? 'Save a recovery file for this wallet on your device.' : tool ?
    'Request test tokens for the connected wallet and track your transfer.' : 'Connect a wallet and register an agent on FLOP Testnet.';
  el('faucetPrompt').textContent = "Check the FLOP Testnet faucet rules for wallet " + state.address + " using npm run faucet" +
    (state.faucetProfile ? " with --profile pointing to " + state.faucetProfile : " for the active profile") +
    ". Show the eligible grant. Submit one claim after my approval and check finality.";
  el('backup').hidden = tool !== 'backup';
  el('download').hidden = !state.wizardKey;
  el('backupHint').hidden = state.wizardKey;
  el('agentFaucet').hidden = tool !== 'agentFaucet';
  if (tool === 'agentFaucet') refreshQueue(state);
  el('exportSeed').hidden = !state.wizardKey || state.keyType === 'sr25519' || !state.did?.startsWith('did:key:z6Mk');
  if (tool) {
    el('notice').textContent = '';
    el('resume').hidden = true;
    return;
  }
  if (location.hash === '#signer' && state.phraseImport && state.address && state.signer === 'external') return openImport();
  if (state.record) return terminal(state.record);
  if (!state.address) {
    show('choose', 0);
    el('fresh').hidden = Boolean(state.did);
    el('fromWallet').hidden = Boolean(state.did?.startsWith('did:key:'));
    el('fromDid').hidden = Boolean(state.did && !state.did.startsWith('did:key:'));
    if (location.hash === '#agentFaucet' || location.hash === '#backup') el('notice').textContent = 'Connect an identity to use this wallet tool.';
    return;
  }
  show('owner', 0);
  el('ownerAddress').textContent = state.address;
  el('walletType').textContent = signerDescription();
  el('didInfo').hidden = !state.did;
  el('walletDid').textContent = state.did;
  if (location.hash === '#funding' || (resume === true && !location.hash)) {
    el('notice').textContent = 'Checking your finalized balance and agent profile…';
    await inspect();
  }
}
function routeChanged() {
  if (busy) return;
  clearSecrets();
  run('Opening workspace…', () => load(true));
}
window.addEventListener('hashchange', routeChanged);
function registrationGap(available, target, includesFee) {
  if (!target) return '';
  const gap = flopUnits(target) - flopUnits(available);
  if (gap <= 0n) return "Leave enough FLOP for the registration fee.";
  const amount = flopText(gap);
  return includesFee ? "Estimated additional balance required: " + amount + ' FLOP.' :
    "Additional balance required: " + amount + " FLOP plus the network fee.";
}
async function funding(available, target, includesFee) {
  const claim = state.faucetClaim;
  if (claim?.pending && claim.txHash) {
    el('notice').textContent = 'Verifying your saved faucet transfer on Testnet…';
    try {
      showFaucetClaim(await action('faucet-finality', { nonce: claim.nonce }));
    } catch {
      // Keep the original claim available for a manual check during an outage.
    }
  }
  async function read(path) {
    const response = await fetch(path);
    if (response.ok) return response.json();
  }
  const [local, indexed, rules] = await Promise.allSettled([
    read('/api/orders'), read('/api/agent/payments'), read('/api/setup/faucet-rules')
  ]);
  const policy = rules.value?.address === state.address ? rules.value : null;
  const grant = policy?.lastGrant;
  const minimum = policy?.terms?.minimumSpend;
  const orders = local.value?.orders?.filter(r => r.address === state.address);
  const payments = indexed.value?.address === state.address ? indexed.value.spending?.payments : null;
  const localPaid = orders?.find(r => r.phase === 'paid' && r.evidence?.payerMatches === true && r.evidence.blockHash &&
    r.evidence.txHash && r.miner && r.miner !== state.address && Number(r.evidence.minerPaid) > 0);
  const { payouts, afterGrant, spent, uncertain } = fundingProgress(state.address, payments, grant);
  const paid = afterGrant[0] || payouts[0] ||
    (localPaid && { amount: localPaid.evidence.minerPaid, txHash: localPaid.evidence.txHash });
  const pending = orders?.some(r => !['paid','failed','rejected','closed'].includes(r.phase));
  const faucet = '#agentFaucet';
  let showSpendGuide = false;
  let step, title, instruction, label, href;
  if (policy?.pending || state.faucetClaim?.pending) {
    step = 1; title = "Check the original faucet claim";
    instruction = "Your claim is awaiting confirmation. Open the faucet and check the saved claim before continuing.";
    label = "Check existing claim"; href = faucet;
  } else if (flopUnits(available) >= flopUnits('10') || (grant?.amount != null && grant.amount === policy?.terms?.refill)) {
    step = 4; title = "Cover the registration balance";
    instruction = "Check the shortfall below. Transfer the missing amount to this wallet, then check the balance again to continue registration.";
    label = "View wallet"; href = '/agent';
  } else if (minimum && spent > 0n && spent >= flopUnits(minimum)) {
    step = 3; title = "Check your faucet refill";
    instruction = flopText(spent) + " FLOP in finalized miner payouts were indexed after the last grant confirmed here. The minimum is " + minimum +
      " FLOP. You can now request " + policy.terms.refill + " FLOP. The faucet checks this wallet’s rolling limit and the refill pool.";
    label = "Open faucet"; href = faucet;
    const claim = state.faucetClaim;
    if (claim?.status === 'refused' && new Date(claim.nextAt).getTime() > Date.now()) {
      title = "Wait until the faucet’s retry time";
      instruction = "Your indexed payments meet the spending minimum. The faucet declined the last claim and advised trying again after " +
        new Date(claim.nextAt).toLocaleString('en-GB') + ". Keep your remaining balance for registration.";
    }
  } else if (!orders || pending) {
    step = 2; title = "Check the existing payment";
    instruction = pending ? "Open your order to check settlement. Return here once the network finalizes the payment." :
      "Order history is unavailable. Check your existing order before authorizing another payment.";
    label = "View order history"; href = '/orders#history';
  } else if (!grant && !paid && available === '0') {
    step = 1; title = "Fund your wallet";
    instruction = "Your first faucet claim is 1 test FLOP. Check the receiving address, sign the claim and wait for the transfer to finalize. Then return to pay for your first model task.";
    label = "Open faucet"; href = faucet;
  } else {
    step = 2;
    if (!minimum || !payments) {
      title = "Check the current funding status";
      instruction = "The live spending rule or payment history is unavailable. Refresh status and check the original payment receipt before paying again.";
      label = "View wallet activity"; href = '/agent';
    } else if (!grant?.confirmedAt || uncertain || (localPaid && !payouts.some(p => p.txHash === localPaid.evidence.txHash))) {
      title = "Check your last faucet grant";
      instruction = "This app cannot verify which payouts followed your latest grant. Check the finalized grant and your wallet-paid receipts before another purchase. A wallet balance alone does not establish a starter grant.";
      label = "Open faucet"; href = faucet;
      showSpendGuide = true;
    } else {
      title = "Use your starter grant for inference";
      instruction = "Indexed since grant confirmation: " + flopText(spent) + " FLOP in finalized miner payouts. The current minimum is " +
        minimum + " FLOP total. Check any original receipt before paying again. Leave room for network fees.";
      label = 'Find a miner'; href = '/orders';
      showSpendGuide = true;
    }
  }
  el('fundingTitle').textContent = title;
  show('funding', step);
  el('fundingAddress').textContent = state.address;
  el('fundingSummary').textContent = available + ' FLOP';
  el('fundingInstruction').textContent = instruction;
  el('firstSpendGuide').hidden = !showSpendGuide;
  el('spendRule').textContent = minimum ? "After your latest faucet grant, pay at least " + minimum +
    " FLOP in total for genuine inference from independent miners. Several finalized payments can count. Escrow, fees and broker-key charges do not establish this wallet’s miner spend." :
    "Check the current minimum in the official faucet rules before spending.";
  const link = el('fundingAction');
  link.textContent = label; link.href = href; link.target = href.startsWith('https://') ? '_blank' : '_self'; link.rel = 'noreferrer';
  el('paymentProof').hidden = !paid;
  el('previousGrantHelp').hidden = !paid;
  if (paid) {
    el('paymentProof').textContent = 'View finalized payment of ' + paid.amount + ' FLOP on FLOPScan';
    el('paymentProof').href = 'https://testnet.flopscan.io/transactions/' + encodeURIComponent(paid.txHash);
  }
  el('externalSpend').hidden = step >= 3;
  el('fundingTarget').textContent = "Registration requires 10 FLOP for the stake, a minimum remaining balance and the network fee. " + registrationGap(available, target, includesFee);
  el('refreshFunding').textContent = step === 2 ? "Refresh status" : "Check balance";
}
function showProfiles(profiles) {
  show('result', 5);
  el('resultTitle').textContent = "Agent profile found";
  el('refreshProfile').hidden = false;
  el('explanation').textContent = profileExplanation(profiles);
  rows('outcome', [["Wallet", state.address], ...profiles.flatMap(p => [["Agent name", p.name], ["Agent DID", p.did], ...profileFacts(p)])]);
  el('tracking').hidden = true;
}
async function inspect() {
  const data = await action('inspect');
  if (data.profiles.length) {
    showProfiles(data.profiles);
  } else if (data.needsTopUp || (data.needsTopUp === undefined && data.free === '0')) {
    await funding(data.available ?? data.free, data.minimum, false);
  } else if (data.needsTopUp === undefined) {
    throw Error("Restart the local server with npm start and refresh this page to update the fee estimate.");
  } else {
    show('profile', 4);
    el('funds').textContent = "Wallet balance · " + data.free + " test FLOP.";
  }
}
function signerDescription() {
  if (state.keyType === 'ed25519') return 'Ed25519 wallet connected. View your local DID under My agent.';
  if (state.keyType === 'sr25519') return 'Sr25519 wallet connected. You can register without a TechnoCore DID.';
  return state.signer === 'external' ? 'Public address only. Add a signer when you need to authorize a transaction.' : '';
}
function openImport(derivedAddress = '') {
  importingDid = Boolean(derivedAddress);
  const walletOnly = !importingDid && !state.address;
  el('importWallet').reset();
  if (walletOnly) {
    el('importTitle').textContent = 'Import your FLOP wallet';
    el('importHelp').textContent = 'Use your wallet backup or enter the address and matching recovery words or seed. You’ll use your local password to approve payments. Ed25519 and Sr25519 are supported.';
  } else {
    el('importTitle').textContent = importingDid ? "Review the address for your DID" : "Connect your signing key";
    el('importHelp').textContent = importingDid
      ? "Check the address. Add the matching key for signing, or clear the signing option for read-only access."
      : "Enter the key for the address shown. Your browser will verify the match.";
  }
  show('importWallet', 0);
  el('did').value = importingDid ? el('sourceDid').value.trim() : state.did || '';
  el('importDidInfo').hidden = !el('did').value;
  el('useBackup').hidden = !walletOnly || Boolean(state.did);
  el('address').value = derivedAddress || state.address || '';
  el('address').readOnly = importingDid || Boolean(state.address);
  el('withPhrase').checked = !importingDid || state.phraseImport;
  el('importOption').hidden = !importingDid || !state.phraseImport;
  togglePhrase();
}
function togglePhrase() {
  const enabled = !importingDid || el('withPhrase').checked;
  el('phraseFields').hidden = el('phraseFields').disabled = !enabled;
  el('address').required = enabled || !state.did?.startsWith('did:flop:');
  el('connectWallet').textContent = enabled ? 'Import wallet' : 'Preview DID only';
  if (!enabled) clearSecrets();
}
function clearSecrets() {
  for (const id of ['seedWords','seedPath','importPassword','importRepeat','restorePassword','restoreFile','exportPassword','faucetPassword']) el(id).value = '';
}
window.addEventListener('pagehide', clearSecrets);
el('withPhrase').onchange = togglePhrase;
el('addSigner').onclick = () => openImport();
el('fromWallet').onclick = () => openImport();
el('useBackup').onclick = el('fromDid').onclick = () => {
  clearSecrets();
  el('restoreBackup').reset();
  el('sourceDid').value = state.did || '';
  el('sourceDid').readOnly = Boolean(state.did);
  show('deriveWallet', 0);
};
el('deriveAddress').onsubmit = e => { e.preventDefault(); run("Deriving your FLOP address…", async () => {
  const crypto = await walletCrypto();
  const did = el('sourceDid').value.trim();
  if (!/^did:key:z[1-9A-HJ-NP-Za-km-z]{46,50}$/.test(did)) throw Error("Enter the full public Ed25519 DID beginning with did:key:z6Mk.");
  const bytes = crypto.base58Decode(did.slice(9));
  if (bytes.length !== 34 || bytes[0] !== 0xed || bytes[1] !== 0x01) throw Error("This wallet requires an Ed25519 DID.");
  openImport(crypto.encodeAddress(bytes.subarray(2), 42));
}); };
el('restoreBackup').onsubmit = e => { e.preventDefault(); run("Checking the backup on this device…", async () => {
  const file = el('restoreFile').files[0];
  if (!file || file.size > 65536) throw Error("Select a wallet backup JSON file.");
  const crypto = await walletCrypto();
  let pair, did, address, keyfile;
  try {
    const json = JSON.parse(await file.text());
    const ring = new window.polkadotKeyring.Keyring({ type: 'ed25519', ss58Format: 42 });
    const password = el('restorePassword').value;
    if (Object.hasOwn(json, 'seed')) {
      if (typeof json.seed !== 'string' || !/^(0x)?[0-9a-f]{64}$/i.test(json.seed)) throw Error();
      if (password.length < 8) throw new RangeError();
      pair = ring.createFromUri('0x' + json.seed.replace(/^0x/i, ''));
      keyfile = pair.toJson(password);
    } else {
      if (json.encoding?.version !== '3' || json.encoding.content?.[0] !== 'pkcs8' ||
        !['ed25519','sr25519'].includes(json.encoding.content[1]) ||
        JSON.stringify(json.encoding.type) !== '["scrypt","xsalsa20-poly1305"]' || typeof json.encoded !== 'string') throw Error();
      pair = ring.addFromJson(json);
      pair.decodePkcs8(password);
      keyfile = { address: pair.address, encoded: json.encoded, encoding: json.encoding, meta: {} };
    }
    const proof = window.crypto.getRandomValues(new Uint8Array(32));
    const verify = pair.type === 'sr25519' ? crypto.sr25519Verify : crypto.ed25519Verify;
    if (!window.polkadotUtil.u8aEq(crypto.decodeAddress(json.address), pair.publicKey) ||
        !verify(proof, pair.sign(proof), pair.publicKey)) throw Error();
    address = pair.address;
    did = pair.type === 'ed25519' ? 'did:key:z' + crypto.base58Encode(window.polkadotUtil.u8aConcat([0xed, 0x01], pair.publicKey)) : '';
  } catch (error) {
    if (error instanceof RangeError && el('restorePassword').value.length < 8) throw Error("Choose a local wallet password of at least 8 characters.");
    throw Error("Could not unlock this wallet. Check the file, address and password.");
  } finally {
    pair?.lock();
    el('restorePassword').value = '';
  }
  if (state.did && state.did !== did) throw Error("This backup belongs to another DID.");
  await action('wallet', { mode: 'existing', did, address, keyfile });
  el('restoreBackup').reset();
  await load();
  await inspect();
  el('notice').textContent = signerDescription();
}); };
async function walletCrypto() {
  for (const [lib, globalName] of [['util','polkadotUtil'],['util-crypto','polkadotUtilCrypto'],['keyring','polkadotKeyring']]) {
    if (window[globalName]) continue;
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/wallet-lib/' + lib + '.js'; script.onload = resolve;
      script.onerror = () => reject(Error("Could not load the local wallet library."));
      document.head.append(script);
    });
  }
  const crypto = window.polkadotUtilCrypto;
  if (!await crypto.cryptoWaitReady()) throw Error("Your browser could not initialize encryption.");
  return crypto;
}
async function encryptedImport(address) {
  if (el('importPassword').value !== el('importRepeat').value) throw Error("The passwords do not match.");
  const crypto = await walletCrypto();
  const phrase = el('seedWords').value.trim().normalize('NFKD').replace(/\s+/g, ' ');
  const rawSeed = /^(?:0x)?[0-9a-f]{64}$/i.test(phrase);
  if (!rawSeed && !crypto.mnemonicValidate(phrase)) throw Error("Check your recovery words or enter a 32-byte hexadecimal seed.");
  const path = el('seedPath').value.trim();
  if (path && rawSeed) throw Error("Leave the derivation path empty for a raw seed.");
  if (path && !path.startsWith('/')) throw Error("The derivation path must start with /.");
  let expected;
  try { expected = crypto.decodeAddress(address); } catch { throw Error("Enter the public wallet address to check the key."); }
  for (const type of (importingDid ? ['ed25519'] : ['sr25519','ed25519'])) {
    let pair;
    try {
      const ring = new window.polkadotKeyring.Keyring({ type, ss58Format: 42 });
      pair = rawSeed ? ring.createFromUri('0x' + phrase.replace(/^0x/i, '')) : ring.createFromUri(phrase + path);
    }
    catch { continue; }
    try {
      if (window.polkadotUtil.u8aEq(pair.publicKey, expected)) {
        try { return pair.toJson(el('importPassword').value); }
        catch { throw Error("Your browser could not encrypt the key."); }
      }
    } finally { pair.lock(); }
  }
  throw Error("The key does not match this address. Check the key and any mnemonic derivation path.");
}
function downloadJson(data, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
el('exportSeed').onsubmit = e => { e.preventDefault(); run("Unlocking the key in your browser…", async () => {
  let clear, pair;
  try {
    const key = await action('backup');
    const crypto = await walletCrypto();
    if (key.encoding?.version !== '3' || key.encoding.content[1] !== 'ed25519') throw Error();
    clear = crypto.jsonDecrypt(key, el('exportPassword').value);
    // The pinned Polkadot v3 Ed25519 encoding starts with a 16-byte PKCS8 header and the 32-byte seed.
    const seed = clear.subarray(16, 48);
    pair = new window.polkadotKeyring.Keyring({ type: 'ed25519', ss58Format: 42 }).addFromSeed(seed);
    const did = 'did:key:z' + crypto.base58Encode(window.polkadotUtil.u8aConcat([0xed, 0x01], pair.publicKey));
    if (did !== state.did || !window.polkadotUtil.u8aEq(pair.publicKey, crypto.decodeAddress(state.address))) throw Error();
    downloadJson({ address: state.address, seed: window.polkadotUtil.u8aToHex(seed) }, 'flop-testnet-seed.json');
    el('exportStatus').textContent = "Your plaintext seed file is ready for download.";
    el('notice').textContent = '';
  } catch { el('exportStatus').textContent = "Could not recover a shared Ed25519 key. Check the wallet password and key type."; el('notice').textContent = ''; }
  finally { clear?.fill(0); pair?.lock(); el('exportPassword').value = ''; }
}); };
el('download').onclick = () => run("Preparing the encrypted backup…", async () => {
  downloadJson(await action('backup'), 'flop-testnet-keystore.json');
  el('notice').textContent = "Backup downloaded. Store the password separately.";
});
el('fresh').onclick = () => show('newWallet', 0);
for (const b of document.querySelectorAll('form > .back[type="button"]')) b.onclick = () => {
  clearSecrets();
  b.form.reset();
  if (state.address) { history.replaceState(null, '', '/'); run("Opening your wallet…", load); }
  else show('choose', 0);
};
el('newWallet').onsubmit = e => {
  e.preventDefault();
  if (el('pass').value !== el('repeat').value) { el('notice').textContent = "The passwords do not match. Enter them again."; return; }
  run("Encrypting the wallet…", async () => {
    const password = el('pass').value;
    el('newWallet').reset();
    await action('wallet', { mode: 'new', create: true, password });
    await load();
  });
};
el('importWallet').onsubmit = e => { e.preventDefault(); run("Connecting your wallet…", async () => {
  const address = el('address').value.trim();
  if (!importingDid || el('withPhrase').checked) {
    let keyfile;
    try { keyfile = await encryptedImport(address); } finally { clearSecrets(); }
    if (state.address) await action('signer', { address, keyfile });
    else await action('wallet', { mode: 'existing', address, did: el('did').value, keyfile });
    if (location.hash === '#signer') {
      history.replaceState(null, '', '/');
      return;
    }
    await load();
    await inspect();
    el('notice').textContent = signerDescription();
    return;
  }
  await action('wallet', { mode: 'existing', address, did: el('did').value });
  await load();
  await inspect();
}); };
el('inspect').onclick = el('recheck').onclick = () => run("Checking finalized network records…", inspect);
async function reviewName() {
  preview = await action('preview', { name: el('agentName').value.trim() });
  if (!preview.funded) {
    await funding(preview.available, preview.required, true);
    return;
  }
  show('review', 4);
  rows('terms', [["Agent name", preview.name], ["Wallet", preview.address], ["Balance", preview.freeFlop + ' FLOP'],
    ["Stake to reserve", preview.stakeFlop + ' FLOP'], ["Estimated fee", preview.estimatedFeeFlop + ' FLOP'],
    ["Pre-sign fee limit", preview.feeLimit + ' FLOP'],
    ["Balance required at the current estimate", preview.required + ' FLOP']]);
  el('sign').hidden = !preview.funded;
  el('sign').reset();
  el('fileBox').hidden = state.signer !== 'external';
  el('keyfile').required = state.signer === 'external';
  el('pwBox').hidden = state.signer === 'legacy';
  el('unlock').required = state.signer !== 'legacy';
  el('external').hidden = !preview.funded || state.signer !== 'external';
  el('call').textContent = preview.callHex;
}
el('profile').onsubmit = e => { e.preventDefault(); run("Estimating the network fee…", reviewName); };
el('copyAddress').onclick = () => run("Copying address…", async () => {
  try { await navigator.clipboard.writeText(state.address); el('notice').textContent = "Address copied."; }
  catch { el('notice').textContent = "Select the address above and copy it manually."; }
});
el('refreshFunding').onclick = () => run("Checking finalized balance…", async () => {
  await inspect();
  if (!el('profile').hidden && el('agentName').value.trim()) await reviewName();
});
el('change').onclick = () => { preview = null; show('profile', 4); };
el('sign').onsubmit = e => { e.preventDefault(); run("Signing and submitting once…", async () => {
  const file = el('keyfile').files[0];
  let keyfile;
  if (file) {
    if (file.size > 24000) throw Error("File too large. Choose one encrypted wallet JSON file.");
    try { keyfile = JSON.parse(await file.text()); } catch { throw Error("Invalid JSON file."); }
    if (!keyfile?.encoded || !keyfile.encoding?.type?.includes('xsalsa20-poly1305')) throw Error("Choose an encrypted Polkadot JSON backup.");
  }
  const data = { id: preview.id, feeLimit: preview.feeLimit, confirm: el('consent').checked, password: el('unlock').value, keyfile };
  el('sign').reset();
  el('sign').hidden = true;
  try { await terminal(await action('submit', data)); }
  catch (error) {
    await load();
    if (!state.record) throw error;
  }
}); };
async function check(block) {
  const record = await action('check', { block });
  await terminal(record);
  if (record.outcome === 'unknown') el('notice').textContent = "No confirmation in the blocks checked. Check again later or enter a block hash from the explorer.";
}
el('refreshProfile').onclick = () => run('Checking finalized agent status…', async () => {
  if (state.record?.outcome === 'registered') return terminal(state.record);
  const data = await action('inspect');
  if (!data.profiles.length) throw Error('Agent lookup unavailable. Refresh before continuing.');
  showProfiles(data.profiles);
});
el('check').onclick = () => run("Checking finalized blocks…", () => check(''));
el('lookup').onclick = () => run("Checking the block…", () => check(el('block').value.trim()));
el('resume').onclick = () => run("Reading local settings…", () => load(true));
let faucetDraft, finalityTimer, queueTimer, retryTimer;
function updateClaimButton() {
  if (retryTimer) clearTimeout(retryTimer);
  const button = el('getFaucet');
  const row = state?.faucetClaim;
  const left = row?.status === 'refused' ? Math.ceil((Date.parse(row.nextAt) - Date.now()) / 1000) : 0;
  button.disabled = busy || left > 0;
  button.textContent = left > 0 ? 'Retry in ' + left + ' s' :
    row?.status === 'refused' ? 'Review and try again' : 'Request test FLOP';
  if (left > 0 && location.hash === '#agentFaucet') retryTimer = setTimeout(updateClaimButton, 1000);
}
async function refreshQueue(profile) {
  clearTimeout(queueTimer);
  const current = () => state === profile && location.hash === '#agentFaucet';
  const bar = el('queueLoad');
  try {
    const response = await fetch('/api/setup/faucet-rules');
    if (!response.ok) throw Error();
    const { address, terms } = await response.json();
    if (!current()) return;
    if (address !== profile.address) throw Error();
    const q = terms.queue;
    const valid = Number.isSafeInteger(q?.waiting) && q.waiting >= 0 && Number.isSafeInteger(q.capacity) && q.capacity > 0;
    el('queueTitle').textContent = q?.accepting === false ? 'Queue closed' : terms.indexerReady === false
      ? 'Waiting for the faucet indexer' : !terms.open ? 'Claims temporarily paused'
      : terms.asyncClaims ? 'Global queue open' : 'Faucet open';
    bar.hidden = !valid;
    if (valid) { bar.max = q.capacity; bar.value = q.waiting; }
    el('queueInfo').textContent = (valid ? q.waiting + ' waiting · ' + q.capacity + ' total slots across all wallets. ' : '') +
      (terms.open ? 'Available slots do not guarantee acceptance. Your claim status is shown separately.' : 'Existing claims can still be checked.');
  } catch {
    if (!current()) return;
    bar.hidden = true;
    el('queueTitle').textContent = 'Queue data unavailable';
    el('queueInfo').textContent = 'Checking again in 45 seconds. Saved claims are tracked separately.';
  }
  if (current()) queueTimer = setTimeout(() => { if (current()) refreshQueue(profile); }, 45000);
}
function refusalMessage(row) {
  const reason = row.reasonCode || row.detail?.replaceAll(' ', '_');
  if (reason === 'faucet_busy') {
    if (row.queue === 'busy')
      return 'Not queued. The proxy was too busy to forward your request. Approve a retry to resend the original signed request with the same nonce.';
    if (!row.reasonCode)
      return 'Not queued. This older busy refusal did not record which service was busy. The previous signature is unavailable. Review a new claim with a higher nonce.';
    return 'Not queued. The faucet declined the claim and may have retired its nonce. Review and sign a new claim with a higher nonce.';
  }
  const reasons = {
    daily_cap: 'The shared faucet limit was reached. Retry with the same nonce when the pool reopens.',
    agent_daily_cap: 'This wallet reached its rolling 24-hour limit. Wait for the next eligible time.',
    signing_held: 'The faucet has paused transfers. Wait until signing resumes.',
    transfer_preparation_failed: 'The faucet could not prepare the transfer. Review the claim again later.',
    transfer_failed: 'The transfer failed. No grant was paid. A new claim needs a higher nonce.',
    insufficient_spend: 'The faucet has not confirmed enough eligible spending. Check the payment in Funding before spending again.'
  };
  return Object.hasOwn(reasons, reason) ? reasons[reason] : 'The faucet declined this claim. Check the reported reason before retrying.';
}
function showFaucetClaim(row, attempts = 5) {
  if (finalityTimer) clearTimeout(finalityTimer);
  state.faucetClaim = row;
  faucetDraft = null;
  el('faucetForm').reset();
  el('faucetForm').hidden = true;
  el('getFaucet').hidden = !!row?.pending || state.signer === 'external';
  updateClaimButton();
  el('faucetSigner').hidden = state.signer !== 'external' || !!row?.pending;
  el('checkFaucet').hidden = !row?.pending;
  el('afterGrant').hidden = row?.status !== 'finalized';
  el('faucetStatus').classList.remove('pending-state');
  el('faucetTx').hidden = !row?.txHash;
  if (row?.txHash) el('faucetTx').href = 'https://testnet.flopscan.io/transactions/' + encodeURIComponent(row.txHash);
  const status = {
    finalized: "Transfer finalized. Check your balance and continue.",
    included: "Transfer included in a block. Finality has not been verified yet.",
    accepted: "Claim accepted. Check the transfer status.",
    queued: row?.paused ? "Queue status unconfirmed. Check your saved claim later." :
      "Claim queued. Waiting for a transfer. No further signature is needed.",
    refused: "The faucet declined this claim.",
    unknown: "Outcome unknown. Check the saved claim."
  };
  const message = row ? [status[row.status], row.amount ? "Amount · " + row.amount + ' FLOP.' : '',
    row.detail, row.nextAt && !row.paused ? (row.status === 'queued' ? "Automatic check · " : "Retry after · ") +
      new Date(row.nextAt).toLocaleString('en-GB') + '.' : ''].filter(Boolean).join(' ') :
    state.signer === 'external' ? "Connect a signer for this wallet to claim funds." : '';
  const refused = row?.status === 'refused';
  el('faucetStatus').textContent = refused ? refusalMessage(row) : message;
  const diagnostic = el('faucetDiagnostic');
  diagnostic.hidden = !refused;
  diagnostic.textContent = refused ? [
    row.httpStatus && 'HTTP ' + row.httpStatus, row.reasonCode || row.detail,
    row.queue && 'Queue ' + row.queue, row.action && 'Action ' + row.action,
    row.retryAfterSeconds > 0 && 'Retry delay ' + row.retryAfterSeconds + ' s',
    row.nextAt && 'Retry after ' + new Date(row.nextAt).toLocaleString('en-GB'),
    'No automatic retry.'
  ].filter(Boolean).join(' · ') : '';
  const queued = row?.status === 'queued';
  if (row?.pending && !row.paused && (queued || row.txHash) && location.hash === '#agentFaucet') {
    el('faucetStatus').classList.add('pending-state');
    const tick = () => {
      if (location.hash !== '#agentFaucet' || state.faucetClaim !== row) return;
      if (busy) { finalityTimer = setTimeout(tick, 1500); return; }
      if (!queued) return checkSavedTransfer(Math.max(0, attempts - 1));
      return faucetAction("Checking queue status…", async () => {
        showFaucetClaim(await action('faucet-check', { nonce: row.nonce, statusOnly: true }));
      });
    };
    const delay = queued ? Math.max(1000, Date.parse(row.nextAt) - Date.now() || 5000) :
      attempts === 5 ? 1000 : attempts > 0 ? 6000 : 30000;
    finalityTimer = setTimeout(tick, attempts === 0 ? Math.max(15000, delay) : delay);
  }
}
function faucetAction(message, fn) {
  return run(message, async () => {
    el('faucetStatus').textContent = message;
    el('faucetStatus').classList.add('pending-state');
    try { await fn(); }
    catch (error) {
      // A lost local response can hide an accepted claim. Restore its saved state first.
      let saved;
      try {
        const response = await fetch('/api/setup', { cache: 'no-store' });
        if (response.ok) saved = await response.json();
      } catch { /* Keep the previous record until the local server is reachable. */ }
      if (!saved || saved.address !== state.address) {
        el('faucetForm').reset();
        el('faucetForm').hidden = el('getFaucet').hidden = true;
        el('faucetStatus').textContent = 'Could not verify your saved claim. Reload this page before trying again.';
        return;
      }
      showFaucetClaim(saved.faucetClaim, 0);
      if (!saved.faucetClaim?.pending)
        el('faucetStatus').textContent = error.message + ' No pending claim saved for this wallet.';
    } finally {
      if (!state.faucetClaim?.pending || state.faucetClaim.paused || state.faucetClaim.status === 'unknown')
        el('faucetStatus').classList.remove('pending-state');
      el('notice').textContent = '';
    }
  });
}
el('getFaucet').onclick = () => faucetAction("Checking faucet availability…", async () => {
  const draft = await action('faucet-preview');
  if (draft.previous) return showFaucetClaim(draft.previous);
  faucetDraft = draft;
  el('faucetDiagnostic').hidden = true;
  el('approveFaucet').textContent = draft.reuseSignature ? 'Approve and resend original claim' : 'Sign faucet claim';
  const t = draft.terms;
  rows('faucetTerms', [["Recipient wallet", draft.address], ["First grant", t.first + ' FLOP'],
    ["Minimum finalized spend since previous grant", t.minimumSpend ? t.minimumSpend + " FLOP total" : "Unverified — check the live faucet rules"],
    ["Refill after verified spend", t.refill + ' FLOP'], ["Published wallet cooldown", (t.cooldown / 3600) + " hours"]]);
  el('faucetForm').hidden = false; el('getFaucet').hidden = true;
  el('faucetUnlock').hidden = state.signer === 'legacy';
  el('faucetPassword').required = state.signer !== 'legacy';
  el('faucetStatus').textContent = "Once your starter spend is finalized and meets the minimum, submit a refill request. The faucet checks your wallet history and reports any wait.";
  if (draft.reuseSignature)
    el('faucetStatus').textContent = 'Unlock your wallet to approve the original signed request. The signature and nonce will stay the same.';
});
el('cancelFaucet').onclick = () => showFaucetClaim(state.faucetClaim);
el('faucetSigner').onclick = () => { location.hash = 'signer'; };
el('faucetForm').onsubmit = e => {
  e.preventDefault();
  if (!faucetDraft) return;
  faucetAction("Submitting your signed claim…", async () => {
    const { nonce, address, retryId } = faucetDraft;
    const password = el('faucetPassword').value;
    el('faucetPassword').value = '';
    showFaucetClaim(await action('faucet-submit', { address, nonce, retryId, password, confirm: true }));
  });
};
function checkSavedTransfer(attempts) {
  return faucetAction("Checking the saved transfer against finalized blocks…", async () => {
    const { nonce } = state.faucetClaim;
    const row = await action('faucet-finality', { nonce });
    showFaucetClaim(row, attempts);
    if (row.pending && attempts === 0)
      el('faucetStatus').textContent = 'Waiting for finality. Checking the saved transfer every 30 seconds.';
  });
}
el('checkFaucet').onclick = () => {
  if (state.faucetClaim.txHash && state.faucetClaim.amount) return checkSavedTransfer(4);
  return faucetAction("Checking the saved claim…", async () => {
    showFaucetClaim(await action('faucet-check', { nonce: state.faucetClaim.nonce }));
  });
};
run("Opening the local profile…", () => load(true));
