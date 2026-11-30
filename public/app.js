const get = id => document.getElementById(id);
let status = null;
let checking = false;
let sending = false;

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
      ['Enrollment', data.enrollmentAdvertised ? 'Advertised · untested' : 'Unverified']
    ]),
    ...statusGroup('Identity', [
      ['Public DID', data.did || 'Not configured', data.did ? 'public-id' : 'pending'],
      ['SS58 wallet', data.address || 'Not configured', data.address ? 'public-id' : 'pending'],
      ['Credential', data.credentialConfigured ? 'Configured · ownership unverified' : 'Not configured',
        data.credentialConfigured ? '' : 'pending']
    ])
  );

  const model = get('model');
  const previous = model.value;
  model.replaceChildren(...data.models.map(id => new Option(id, id)));
  if (!data.models.length) model.add(new Option('No models available', ''));
  if (data.models.includes(previous)) model.value = previous;

  get('count').hidden = false;
  get('count').textContent = data.history.length;
  const history = data.history.map(record => {
    const row = element('div', '', 'history-row');
    const time = element('time', new Date(record.time).toLocaleString());
    time.dateTime = record.time;
    row.append(time, element('strong', record.model), element('span', record.status));
    return row;
  });
  get('history').replaceChildren(...(history.length ? history : [element('p', 'No responses in this session yet.', 'muted')]));
}

function readiness() {
  if (sending) return 'Waiting for the gateway…';
  if (checking) return 'Checking connection…';
  if (!status) return 'Refresh the connection status to continue.';
  if (!status.address || !status.credentialConfigured) return 'Set up your wallet and gateway credential to send.';
  if (!status.chainVerified) return 'Verify the chain connection to send.';
  if (!get('model').value) return 'Waiting for an available model.';
  if (!get('prompt').value.trim()) return 'Enter a prompt to continue.';
  if (!get('confirm').checked) return 'Authorize this request to send.';
  return '';
}

function updateControls() {
  const reason = readiness();
  get('hint').textContent = reason;
  get('send').disabled = Boolean(reason);
  get('refresh').disabled = checking || sending;
  get('model').disabled = checking || sending || !status?.models.length;
  get('confirm').disabled = sending;
}

async function refresh() {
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
  const payload = { model: get('model').value, prompt: get('prompt').value, confirm: true };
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
get('request-form').addEventListener('input', updateControls);
refresh();

// Draw a static wireframe landscape in the banner at the display resolution.
function drawTerrain() {
  const canvas = get('terrain');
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
    ctx.strokeStyle = 'rgba(181, 208, 255, .7)';
    ctx.lineWidth = .85;
    ctx.stroke();
    ctx.lineTo(width * 1.4, height * 1.5);
    ctx.lineTo(-width * .4, height * 1.5);
    ctx.fillStyle = '#2039a6';
    ctx.fill();
    ctx.beginPath();
    for (let col = -6; col <= columns + 6; col++) {
      ctx.moveTo(...point(col / columns, z));
      ctx.lineTo(...point(col / columns, (band + 1) / bands));
    }
    ctx.strokeStyle = 'rgba(162, 195, 255, .45)';
    ctx.stroke();
  }
}

new ResizeObserver(drawTerrain).observe(get('terrain'));
