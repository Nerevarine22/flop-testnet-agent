const el = id => document.getElementById(id);
const phases = {
  ordered: "Order saved", opening: "Opening payment channel", answered: "Reply received · awaiting settlement",
  checking: "Verifying settlement", unknown: "Outcome needs verification",
  failed: "Stopped before submission", rejected: "Channel opening declined", paid: "Payment confirmed", closed: "Channel closed without verified payment"
};
const terminal = r => ['paid','closed','failed','rejected'].includes(r.phase);
let setup, approval, orders = [], busy = false;
function node(tag, text) {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}
function facts(list, pairs) {
  list.replaceChildren(...pairs.flatMap(([key, value]) => [node('dt', key), node('dd', value)]));
}
async function get(path) {
  const r = await fetch(path);
  if (!r.ok) throw Error("Could not load local state.");
  return r.json();
}
async function action(type, body) {
  const r = await fetch('/api/orders/' + type, { method: 'POST', headers: {
    'Content-Type': 'application/json', 'x-csrf-token': setup.csrf }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Could not complete verification.");
  return data;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  el('notice').classList.add('working');
  document.querySelectorAll('main button').forEach(b => b.disabled = true);
  try { await fn(); } catch (e) {
    el('notice').textContent = e instanceof TypeError ? "Lost connection to the local app. Reload to check the original order." : e.message;
  } finally { busy = false; el('notice').classList.remove('working'); document.querySelectorAll('main button').forEach(b => b.disabled = false); }
}
function review(data) {
  approval = data;
  el('approve').hidden = false;
  el('history').hidden = true;
  const pairs = [["Your wallet", data.address], ["Miner", data.miner], ["Model", data.model]];
  pairs.push(["Channel", data.channelId], ["Estimated finalization fee", data.finalizeFeeFLOP + ' FLOP']);
  facts(el('terms'), pairs);
  el('fileField').hidden = setup.signer !== 'external';
  el('keyfile').required = setup.signer === 'external';
  el('passField').hidden = setup.signer === 'legacy';
  el('password').required = setup.signer !== 'legacy';
  el('approve').scrollIntoView({ block: 'start' });
}
function dismiss() {
  approval = null;
  el('approve').reset();
  el('approve').hidden = true;
  draw();
}
function explorerLink(label, path, id) {
  const link = node('a', label + ' ↗');
  link.href = 'https://testnet.flopscan.io/' + path + '/' + encodeURIComponent(id);
  link.target = '_blank'; link.rel = 'noreferrer'; link.className = 'quiet';
  return link;
}
function addNextStep(article, r) {
  const paid = r.phase === 'paid' && r.evidence?.payerMatches === true;
  if (!paid && r.reply === undefined) return;
  article.append(node('h4', "Next step"));
  if (paid) {
    const next = node('a', "Check balance and continue setup");
    next.href = '/#funding';
    article.append(node('p', "Payment is finalized. Check the wallet balance to review your stake or request a faucet refill if eligible."), next);
  } else if (terminal(r)) {
    article.append(node('p', "This channel is closed. Review its network event and wallet balance before placing another order."));
  } else if (r.finalizeFee && !r.running && !r.finalizeAttempt) {
    article.append(node('p', "The challenge period has ended. Review the fee below and confirm finalization."));
  } else {
    article.append(node('p', "Your reply is saved. Keep the server running while the app checks settlement. You can also check manually."));
  }
}
function draw() {
  el('history').hidden = !!approval;
  el('emptyHistory').hidden = !!orders.length;
  const expanded = new Set([...el('entries').querySelectorAll('details[open]')].map(d => d.dataset.order));
  el('entries').replaceChildren(...orders.map(r => {
    const article = document.createElement('article');
    const status = r.phase === 'opening' && r.networkState === 'Open' ? "Channel open · waiting for miner" :
      r.networkState === 'Settling' && !terminal(r) ? "Settlement in progress" : phases[r.phase];
    const heading = node('h3', status);
    heading.classList.add(r.phase === 'paid' ? 'paid-state' : !terminal(r) && r.phase !== 'unknown' ? 'pending-state' : 'order-state');
    article.append(heading, node('small', new Date(r.created).toLocaleString('en-GB') + ' · ' + r.id));
    const pairs = [["Model", r.model], ["Session escrow", r.cap + ' FLOP']];
    if (r.channelId) pairs.push(["Channel", r.channelId]);
    if (r.challengeEnd) pairs.push(["Challenge ends", "Block " + r.challengeEnd]);
    if (r.evidence) pairs.push(["Payer", r.evidence.payer], ["Miner", r.evidence.miner],
      ["Paid to miner", r.evidence.minerPaid + ' FLOP'], ["Transaction", r.evidence.txHash], ["Finalized block", r.evidence.blockHash],
      ["Agent voucher", r.evidence.voucherUnits ? r.evidence.voucherUnits + " units" : "Unconfirmed for this payment"]);
    if (r.terminal) pairs.push(["Network event", r.terminal]);
    if (r.failedTx) pairs.push(["Rejected transaction", r.failedTx], ["Finalized block", r.block]);
    const details = node('details', '');
    details.dataset.order = r.id;
    details.open = expanded.has(r.id);
    const list = document.createElement('dl'); facts(list, pairs);
    details.append(node('summary', r.model + ' · ' + r.cap + ' FLOP escrow · Details'), list); article.append(details);
    if (r.miner) article.append(explorerLink("Miner on FLOPScan", 'account', r.miner));
    if (r.evidence?.txHash && r.evidence?.blockHash) {
      const links = node('p', '');
      links.append(explorerLink("Settlement transaction", 'transactions', r.evidence.txHash), ' · ',
        explorerLink("Finalized block", 'blocks', r.evidence.blockHash));
      article.append(links);
    }
    if (r.reply !== undefined) {
      const reply = node('p', r.reply.trim());
      reply.className = 'model-reply';
      article.append(node('h4', "Model reply"), reply);
      if (r.receiptRoot) article.append(node('p', "The SDK verified the signed receipt and response hash. The text is stored locally. FLOPScan shows the public channel settlement."));
      if (r.finishReason === 'length') article.append(node('p', "The model reached its output limit" +
        (r.completionTokens ? ' (' + r.completionTokens + " tokens)" : '') + ". This is the complete reply received. Choose a larger limit for a separate order if you need more detail."));
      const download = node('button', "Save reply (.txt)");
      download.className = 'back'; download.type = 'button';
      download.onclick = () => {
        const url = URL.createObjectURL(new Blob([r.reply], { type: 'text/plain;charset=utf-8' }));
        const link = node('a', ''); link.href = url; link.download = 'flop-' + r.id + '.txt'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      };
      article.append(download);
    }
    if (r.message) article.append(node('p', r.message));
    addNextStep(article, r);
    if (r.phase === 'paid' && r.evidence?.payerMatches && r.evidence.voucherUnits == null) {
      const verify = node('button', 'Check voucher issuance');
      verify.className = 'back';
      verify.onclick = () => run(async () => {
        await refresh(r.id);
        el('notice').textContent = orders.find(order => order.id === r.id)?.evidence?.voucherUnits
          ? 'Agent voucher issuance verified.' : 'No agent voucher issuance verified for this transaction.';
      });
      article.append(verify);
    }
    if (!terminal(r) && r.channelId) {
      const check = node('button', "Check payment");
      check.className = 'back'; check.onclick = () => run(async () => { await refresh(r.id); el('notice').textContent = "Order status updated."; });
      article.append(check);
      if (r.finalizeFee && !r.running && !r.finalizeAttempt) {
        const finish = node('button', "Review finalization"); finish.className = 'primary';
        finish.onclick = () => review(r); article.append(finish);
      }
    }
    return article;
  }));
}
async function refresh(id) {
  orders = (await get('/api/orders')).orders.filter(order => order.address === setup.address);
  draw();
  const active = id || orders.find(r => !terminal(r) && r.channelId)?.id;
  if (active) {
    const row = await action('check', { id: active });
    orders = orders.map(r => r.id === row.id ? row : r);
    draw();
  }
}
el('cancel').onclick = () => { dismiss(); el('notice').textContent = ''; };
el('approve').onsubmit = e => {
  e.preventDefault();
  run(async () => {
    const data = approval;
    const file = el('keyfile').files[0];
    let keyfile;
    if (file) {
      if (file.size > 45000) throw Error("The wallet file is too large.");
      try { keyfile = JSON.parse(await file.text()); } catch { throw Error("Choose an encrypted JSON wallet backup."); }
    }
    const password = el('password').value;
    el('password').value = '';
    el('notice').textContent = "Processing approval…";
    await action('finalize', { id: data.id, confirm: true, fee: data.finalizeFee, keyfile, password });
    history.replaceState(null, '', '/orders#history');
    dismiss();
    el('notice').textContent = "Finalization submitted. Check the original channel below.";
    await refresh();
  });
};
async function load() {
  setup = await get('/api/setup');
  await refresh();
  el('notice').textContent = '';
}
run(load);
window.addEventListener('hashchange', () => { if (setup) dismiss(); });
setInterval(() => {
  if (!document.hidden && !busy && !approval && setup && orders.some(r => !terminal(r))) run(() => refresh());
}, 10000);
