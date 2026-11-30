const field = id => document.getElementById(id);
const explorer = 'https://testnet.flopscan.io/';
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

function renderPayments(spending, indexed, localPayments) {
  field('agentSpent').textContent = spending.total + ' FLOP';
  const count = spending.payments.length;
  field('agentCount').textContent = count + (count === 1 ? ' finalized payment' : ' finalized payments') + (indexed ? ' · FLOPScan' : ' · local records only');
  field('paymentScope').textContent = (indexed ? 'Finalized miner payouts indexed for this wallet.' : 'Showing confirmed orders from this local profile only.') +
    ' Amounts exclude network fees and open escrow.';
  const labels = new Map(localPayments.map(p => [p.channelId, p.model]));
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

function renderNetwork({ profiles, balance, vouchers, block }) {
  field('agentBalance').textContent = balance ? balance.available + ' FLOP' : 'Unavailable';
  field('agentReserved').textContent = balance ? balance.reserved + ' FLOP reserved' : 'Balance could not be verified';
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
    if (!local.address) {
      field('agentEmpty').hidden = false;
      status.textContent = 'No wallet connected.';
      return;
    }
    renderLocal(local);
    renderPayments(local.spending, false, local.spending.payments);
    field('agentData').hidden = false;
    field('agentProfiles').textContent = 'Looking up registered agents…';
    field('agentBalance').textContent = field('agentVouchers').textContent = '…';
    field('agentReserved').textContent = 'Checking finalized balance';
    field('agentBlock').hidden = true;
    status.textContent = 'Reading finalized testnet data…';
    const payments = read('/api/agent/payments').then(result => {
      if (result.address === local.address) renderPayments(result.spending, true, local.spending.payments);
    }).catch(() => { field('paymentScope').textContent += ' FLOPScan is unavailable.'; });
    const [network] = await Promise.allSettled([read('/api/agent/network'), payments]);
    if (network.status !== 'fulfilled') throw Error('Network snapshot unavailable');
    const snapshot = network.value;
    if (snapshot.address !== local.address) {
      field('agentData').hidden = true;
      status.textContent = 'The selected wallet changed. Refresh to load its profile.';
      return;
    }
    renderNetwork(snapshot);
    status.textContent = [snapshot.balance, snapshot.vouchers, snapshot.profiles].includes(null)
      ? 'Some chain data is unavailable. Refresh to check again.' : 'Balances and identities verified at the same finalized block.';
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
