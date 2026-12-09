const field = id => document.getElementById(id);
const explorer = 'https://testnet.flopscan.io/';
let lastIndexed = null;
let lastSnapshot = null;
const element = (tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};

async function read(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw Error('Could not read agent data.');
  return response.json();
}

function renderLocal({ address, did }) {
  field('agentWallet').textContent = address;
  field('agentDid').textContent = did;
  field('agentDid').hidden = field('didLabel').hidden = !did;
  field('accountExplorer').href = explorer + 'account/' + encodeURIComponent(address);
}

function renderPayments(local, state) {
  const indexed = lastIndexed?.address === local.address ? lastIndexed.spending : null;
  const spending = indexed ?? local.spending;
  const checking = state === 'loading';
  const count = indexed?.payments.length;
  const source = checking ? 'Checking FLOPScan…' : 'FLOPScan unavailable';
  field('agentSpent').textContent = indexed ? indexed.total + ' FLOP' : checking ? '…' : 'Unavailable';
  field('agentCount').textContent = indexed
    ? count + (count === 1 ? ' finalized payment' : ' finalized payments') + ' · ' +
      (state === 'ready' ? 'FLOPScan' : 'Last verified · ' + source)
    : source;
  field('agentCount').classList.toggle('working', checking);
  field('paymentScope').textContent = indexed ? 'Finalized wallet payments. Amounts exclude network fees and open escrow.'
    : 'Local order history. ' + (local.spending.payments.length ? 'Local subtotal: ' + local.spending.total + ' FLOP. ' : '') +
      (checking ? 'Loading wallet-wide payments…' : 'Wallet-wide history is unavailable.');
  const labels = new Map(local.spending.payments.map(p => [p.channelId, p.model]));
  field('agentPayments').replaceChildren(...spending.payments.map(payment => {
    const row = document.createElement('li');
    const link = element('a', payment.model || labels.get(payment.channelId) || 'Miner ' + payment.miner.slice(0, 8) + '…' + payment.miner.slice(-5));
    link.href = explorer + 'transactions/' + encodeURIComponent(payment.txHash);
    link.target = '_blank'; link.rel = 'noreferrer';
    row.append(link, element('strong', payment.amount + ' FLOP'));
    return row;
  }));
  if (!count) field('agentPayments').append(element('li', indexed ? 'No finalized miner payouts indexed for this wallet.' : 'No confirmed payments recorded in this profile.'));
}

function renderNetwork({ profiles, balance, vouchers, block, explorerBalance }) {
  const indexed = !balance && explorerBalance != null;
  field('balanceLabel').textContent = indexed ? 'Wallet balance · FLOPScan' : 'Available balance';
  field('agentBalance').textContent = balance ? balance.available + ' FLOP' : indexed ? explorerBalance + ' FLOP' : 'Unavailable';
  field('agentReserved').textContent = balance ? balance.reserved + ' FLOP reserved' : indexed
    ? 'Spendable amount and finality unverified' : 'Balance could not be verified';
  const holdings = field('agentVouchers');
  holdings.replaceChildren();
  if (!vouchers) holdings.textContent = 'Unavailable';
  else if (!vouchers.length) holdings.textContent = 'No agent instruments';
  else for (const voucher of vouchers) {
    holdings.append(element('strong', BigInt(voucher.units).toLocaleString('en-US')));
    if (vouchers.length > 1) holdings.append(element('code', voucher.instrument));
  }
  const identities = field('agentProfiles');
  identities.replaceChildren();
  if (!profiles) identities.append(element('p', 'Registration status unavailable.'));
  else if (!profiles.length) {
    const link = element('a', 'Continue agent setup');
    link.href = '/';
    identities.append(element('p', 'No registered agent for this wallet yet.'), link);
  } else for (const profile of profiles) {
    const line = document.createElement('div');
    line.className = 'registered-agent';
    line.append(element('h3', profile.name), element('small', profile.status), element('code', profile.did));
    if (profile.stake != null) line.append(element('p', 'Reserved stake · ' + profile.stake + ' FLOP'));
    if (profile.status === 'Pending') line.append(element('p', 'Awaiting network verification. No repeat registration needed.'));
    if (profile.verified != null) line.append(element('small', profile.verified ? 'Authority verified' : 'Not verified by authority'));
    identities.append(line);
  }
  const source = field('agentBlock');
  source.hidden = !block;
  if (block) source.href = explorer + 'blocks/' + encodeURIComponent(block);
}

async function refreshAgent() {
  const button = field('reloadAgent'), status = field('agentStatus');
  button.disabled = true;
  status.classList.add('working');
  status.textContent = 'Reading the local profile…';
  field('agentData').hidden = field('agentEmpty').hidden = true;
  try {
    const local = await read('/api/agent');
    if (lastIndexed?.address !== local.address) lastIndexed = null;
    if (lastSnapshot?.address !== local.address) lastSnapshot = null;
    if (!local.address) {
      field('agentEmpty').hidden = false;
      status.textContent = 'No wallet connected.';
      return;
    }
    renderLocal(local);
    renderPayments(local, 'loading');
    field('agentData').hidden = false;
    field('agentProfiles').textContent = 'Looking up registered agents…';
    field('agentBalance').textContent = field('agentVouchers').textContent = '…';
    field('agentReserved').textContent = 'Checking finalized balance';
    field('agentBlock').hidden = true;
    status.textContent = 'Reading finalized testnet data…';
    const payments = read('/api/agent/payments').then(result => {
      if (result.address !== local.address) throw Error('Wallet changed');
      lastIndexed = result;
      renderPayments(local, 'ready');
    }).catch(() => renderPayments(local, 'unavailable'));
    const snapshot = await read('/api/agent/network').catch(() => ({ address: local.address }));
    if (snapshot.address !== local.address) {
      await payments;
      field('agentData').hidden = true;
      status.textContent = 'The selected wallet changed. Refresh to load its profile.';
      return;
    }
    if (snapshot.balance) lastSnapshot = snapshot;
    renderNetwork(snapshot.balance || snapshot.explorerBalance != null ? snapshot : lastSnapshot ?? snapshot);
    if (snapshot.explorerBalance != null) {
      status.textContent = 'Testnet RPC unavailable. Showing the wallet balance reported by FLOPScan.';
    } else if (!snapshot.balance) {
      status.textContent = lastSnapshot
        ? 'Testnet balance refresh failed. Showing the last verified block for this wallet. Try again later.'
        : 'Could not verify the balance via Testnet RPC. Try again later.';
    } else {
      status.textContent = [snapshot.vouchers, snapshot.profiles].includes(null)
        ? 'Balance verified. Some chain data is unavailable.' : 'Balances and identities verified at the same finalized block.';
    }
    await payments;
  } catch {
    if (!field('agentData').hidden) renderNetwork({});
    status.textContent = 'Could not load the latest data. Refresh to try again.';
  } finally {
    status.classList.remove('working');
    button.disabled = false;
  }
}
field('reloadAgent').onclick = refreshAgent;
refreshAgent();
