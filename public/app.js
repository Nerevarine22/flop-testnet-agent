const navigation = document.getElementById('siteNav');
navigation.innerHTML = `<a class="brand" href="/"><i aria-hidden="true"></i>FLOP</a>
  <nav aria-label="Main navigation"><span class="nav-section">Workspace</span>
    <a href="/" data-area="setup"><i aria-hidden="true">▦</i>Agent setup</a>
    <a href="/orders" data-area="orders"><i aria-hidden="true">≋</i>Model orders</a>
    <a href="/workspace" data-area="broker"><i aria-hidden="true">⌘</i>Broker console</a>
    <span class="nav-section">Wallet</span>
    <a href="/#agentFaucet" data-area="faucet"><i aria-hidden="true">↓</i>Testnet faucet</a>
    <a href="/#backup" data-area="recovery"><i aria-hidden="true">◇</i>Recovery files</a>
  </nav><a class="explorer" href="https://testnet.flopscan.io/" target="_blank" rel="noreferrer">Network explorer ↗</a>`;
function highlightArea() {
  const area = location.pathname === '/orders' ? 'orders' : location.pathname === '/workspace' ? 'broker' :
    location.hash === '#backup' ? 'recovery' : location.hash === '#agentFaucet' ? 'faucet' : 'setup';
  for (const link of navigation.querySelectorAll('[data-area]')) {
    if (link.dataset.area === area) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
highlightArea();
window.addEventListener('hashchange', highlightArea);

// Draw a static wireframe landscape in the banner at the display resolution.
function drawTerrain() {
  const canvas = document.getElementById('terrain');
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  const point = (x, z) => {
    const crest = .46 * Math.exp(-((x - .55 - .22 * z) ** 2 / .025 + (z - .47) ** 2 / .22));
    const second = .29 * Math.exp(-((x - .92) ** 2 / .018 + (z - .33) ** 2 / .12));
    return [width * (x + .22 * (.5 - z)), height * (.35 + z * .87 - crest - second + .06 * Math.sin(12 * x + 4 * z))];
  };
  const columns = 44;
  const bands = 28;
  for (let band = 0; band < bands; band++) {
    const z = band / bands;
    ctx.beginPath();
    for (let col = -6; col <= columns + 6; col++) {
      const [x, y] = point(col / columns, z);
      if (col === -6) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(145, 241, 194, .7)';
    ctx.lineWidth = .85;
    ctx.stroke();
    ctx.lineTo(width * 1.4, height * 1.5);
    ctx.lineTo(-width * .4, height * 1.5);
    ctx.fillStyle = '#102e27';
    ctx.fill();
    ctx.beginPath();
    for (let col = -6; col <= columns + 6; col++) {
      ctx.moveTo(...point(col / columns, z));
      ctx.lineTo(...point(col / columns, (band + 1) / bands));
    }
    ctx.strokeStyle = 'rgba(95, 201, 145, .45)';
    ctx.stroke();
  }
}

new ResizeObserver(drawTerrain).observe(document.getElementById('terrain'));

if (document.getElementById("request-form")) initializeBroker();

function initializeBroker() {
  const get = id => document.getElementById(id);
  let status = null;
  let checking = false;
  let sending = false;
  let quote = null;
  let quoteEpoch = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function statusGroup(title, rows) {
    const list = document.createElement('dl');
    for (const [label, value, style] of rows) {
      const row = element('div', '', 'status-row');
      row.append(element('dt', label), element('dd', value, style));
      list.append(row);
    }
    return [element('h3', title, 'group-title'), list];
  }

  function renderStatus(data) {
    get('status').replaceChildren(
      ...statusGroup('Network', [
        ['Chain genesis', data.chainVerified ? 'Verified' : 'Unverified', data.chainVerified ? 'good' : 'pending'],
        ['Faucet', data.faucet?.status || 'Unknown'],
        ['On-chain profiles', !data.address ? 'Choose a wallet first' : data.profiles === null ? 'Unavailable' : data.profiles.map(p => p.did + ' · ' + p.status).join(', ') || 'None'],
        ['Finalized free balance', data.balance ? data.balance.free + ' FLOP' : 'Unavailable']
      ]),
      ...statusGroup('Identity', [
        ['Public DID', data.did || 'Not configured', data.did ? 'public-id' : 'pending'],
        ['SS58 wallet', data.address || 'Not configured', data.address ? 'public-id' : 'pending'],
        ['Broker', data.origin],
        ['Key allowance', data.allowance ? data.allowance.remaining + ' FLOP' : 'Unverified'],
        ['Lifetime budget', data.committed + ' / ' + data.limit + ' FLOP']
      ])
    );

    const model = get('model');
    const previous = model.value;
    model.replaceChildren(...data.models.map(id => new Option(id, id)));
    if (data.models.length) model.prepend(new Option('Auto · match to task', 'auto', true, true));
    if (!data.models.length) model.add(new Option('No models available', ''));
    if (data.models.includes(previous)) model.value = previous;

    get('count').hidden = false;
    get('count').textContent = data.history.length;
    const history = data.history.map(record => {
      const row = element('div', '', 'history-row');
      const time = element('time', new Date(record.time).toLocaleString());
      time.dateTime = record.time;
      row.append(time, element('strong', record.model), element('span', record.status));
      const info = element('small', record.id);
      const check = element('button', 'Check receipt', 'receipt');
      check.type = 'button';
      check.onclick = async () => {
        check.disabled = true;
        try {
          await post('/api/receipt', { id: record.id });
          await refresh();
        } catch (error) { info.textContent = error.message; check.disabled = false; }
      };
      row.append(info, check);
      if (record.evidence) {
        const e = record.evidence;
        row.append(element('small', 'Channel payer: ' + e.payer + ' · miner paid ' + e.minerPaid +
          ' FLOP · agent voucher units: ' + (e.voucherUnits ?? 'unverified') + ' · tx ' + e.txHash));
      }
      return row;
    });
    get('history').replaceChildren(...(history.length ? history : [element('p', 'No responses in this session yet.', 'muted')]));
  }

  function readiness() {
    if (sending) return 'Waiting for the gateway…';
    if (checking) return 'Checking connection…';
    if (!status) return 'Refresh the connection status to continue.';
    if (status.pending) return 'Check the outstanding receipt in the journal.';
    if (!status.address || !status.allowance) return 'Connect a wallet and verify a broker key to send.';
    if (!Number(status.limit)) return 'Set a local lifetime budget to enable sending.';
    if (!quote) return 'Preview your model and cost before authorizing.';
    if (!status.chainVerified) return 'Verify the chain connection to send.';
    if (!get('model').value) return 'Waiting for an available model.';
    if (!get('prompt').value.trim()) return 'Enter a prompt to continue.';
    if (!get('confirm').checked) return 'Authorize this request to send.';
    return '';
  }

  function updateControls() {
    get('hint').classList.toggle('working', checking || sending);
    get('output').classList.toggle('working', sending);
    const reason = readiness();
    get('hint').textContent = reason;
    get('send').disabled = Boolean(reason);
    get('refresh').disabled = checking || sending;
    get('model').disabled = checking || sending || !status?.models.length;
    get('confirm').disabled = sending || !quote;
    get('preview').disabled = checking || sending || !status?.models.length || !get('prompt').value.trim() || !(Number(get('cap').value) > 0);
  }

  async function refresh() {
    invalidate();
    checking = true;
    updateControls();
    try {
      const response = await fetch('/api/status');
      if (!response.ok) throw Error('Status unavailable');
      status = await response.json();
      renderStatus(status);
    } catch {
      status = null;
      get('status').replaceChildren(element('p', 'Connection status unavailable.', 'muted'));
      get('model').replaceChildren(new Option('Catalog unavailable', ''));
      get('history').replaceChildren(element('p', 'Session history unavailable.', 'muted'));
      get('count').hidden = true;
    } finally {
      checking = false;
      updateControls();
    }
  }

  async function send(event) {
    event.preventDefault();
    if (readiness()) return;
    const payload = { quote: quote.id, confirm: true };
    invalidate();
    sending = true;
    get('confirm').checked = false;
    get('response').hidden = false;
    get('output').textContent = 'Requesting inference…';
    updateControls();
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': status.csrf },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      get('output').textContent = response.ok ? result.text + '\n\n' + result.record.status : result.error;
    } catch {
      get('output').textContent = 'Request outcome unknown. Check the gateway before retrying.';
    } finally {
      sending = false;
      await refresh();
    }
  }

  get('refresh').addEventListener('click', refresh);
  get('request-form').addEventListener('submit', send);
  function invalidate() {
    get('quote').classList.remove('working');
    quoteEpoch++;
    quote = null;
    get('confirm').checked = false;
    get('quote').textContent = 'Preview sends your prompt for model discovery or a cost estimate.';
  }
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': status.csrf }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw Error(data.error || 'Service unavailable.');
    return data;
  }
  get('request-form').addEventListener('input', event => {
    if (event.target.id !== 'confirm') invalidate();
    updateControls();
  });
  get('preview').onclick = async () => {
    invalidate();
    const epoch = quoteEpoch;
    get('preview').disabled = true;
    get('quote').textContent = 'Requesting estimate…';
    get('quote').classList.add('working');
    try {
      const result = await post('/api/quote', { prompt: get('prompt').value, cap: get('cap').value.trim(), model: get('model').value });
      if (epoch !== quoteEpoch) return;
      quote = result;
      get('quote').textContent = result.model + ' · estimated ' + result.estimate + ' FLOP · limit ' + result.cap + ' FLOP' + (result.capability ? ' · ' + result.capability : '');
      setTimeout(() => { if (quote === result) { invalidate(); updateControls(); } }, 60000);
    } catch (error) { if (epoch === quoteEpoch) get('quote').textContent = error.message; }
    finally { if (epoch === quoteEpoch) get('quote').classList.remove('working'); updateControls(); }
  };
  refresh();
}
