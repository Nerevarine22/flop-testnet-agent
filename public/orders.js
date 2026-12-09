const el = id => document.getElementById(id);
const phases = {
  ordered: "Order saved", opening: "Opening payment channel", answered: "Reply received · awaiting settlement",
  checking: "Verifying settlement", unknown: "Outcome needs verification",
  failed: "Stopped before submission", rejected: "Channel opening declined", paid: "Payment confirmed", closed: "Channel closed without verified payment"
};
const terminal = r => ['paid','closed','failed','rejected'].includes(r.phase);
const blocksTask = r => r.running || (!terminal(r) && !r.refundOnly);
const stages = { recheck: 'Rechecking miner history, signed terms and fee',
  availability: 'Checking the latest block and pending transactions for this miner offer', opening: 'Waiting for channel finality',
  identity: 'Verifying the miner and model', session: 'Connecting to the miner', inference: 'Waiting for a verified reply',
  verified: 'Reply verified · checking capacity for settlement', settlement: 'Waiting for miner settlement' };
const operations = { timeout: 'Request refund', forceSettle: 'Submit signed receipt', finalize: 'Finalize settlement' };
const brief = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 6 });
function orderStatus(r) {
  if (r.terminal === 'TimedOutRefunded') return 'Timed out · escrow refunded';
  if (terminal(r)) return phases[r.phase];
  if (r.finalizeAttempt) return 'Transaction submitted · checking finality';
  if (r.finalizeFee && !r.running) return operations[r.operation] + ' · approval required';
  if (r.networkState === 'Settling') return 'Settlement posted · challenge period';
  if (r.networkState === 'Closed') return 'Channel closed · locating the final event';
  if (r.networkState === 'Open' && !r.running && r.stage === 'session' && !r.reply)
    return 'Session handshake failed · task not sent · escrow locked';
  if (r.closePending || r.stage === 'reconciling') return 'Reply verified · checking finalized settlement';
  if (r.running && stages[r.stage]) return stages[r.stage];
  if (r.networkState === 'Open' && !r.running && !r.reply) return 'No verified reply · escrow locked';
  return phases[r.phase];
}
let checkingFees = false;
async function refreshFees() {
  if (checkingFees) return;
  checkingFees = true;
  const label = el('liveFees');
  try {
    const s = await get('/api/orders/fees');
    label.classList.toggle('fee-warning', s.expensive);
    label.textContent = (s.estimate != null ? 'Sample opening fee ≈ ' + brief(s.estimate) + ' FLOP' : 'Get an offer for an opening estimate') +
      '\nNetwork multiplier ×' + Number(s.multiplier).toFixed(2) + ' · ' + new Date().toLocaleTimeString();
  } catch { label.textContent = 'Fee data unavailable. Check again before signing.'; }
  finally { checkingFees = false; }
}
el('checkFees').onclick = refreshFees;
let setup, approval, orders = [], busy = false;
const taskExamples = {
  identity: 'Explain the difference between a wallet address and an agent DID on FLOP Testnet. Give one example of when I would use each.',
  receipt: 'What should I check on a blockchain explorer to confirm that a miner was paid for my AI task? Explain how to distinguish a payment from a deposit.',
  budget: 'My wallet has 1 FLOP. Suppose I lock 0.5 FLOP in escrow, pay a 0.08 FLOP opening fee and keep 0.01 FLOP available. Calculate how much remains for other fees and show your math.',
  finality: 'Explain why a transfer can appear in a block before it is finalized. What should I check before deciding whether to retry?',
  stake: 'Create a short checklist for staking test tokens to register an agent. Explain how to account for fees and the minimum wallet balance without assuming current rates.',
  quiz: 'Write three beginner questions about wallet balances, miner payments and staking on FLOP Testnet. Include a short answer key at the end.'
};
const example = el('taskExample'), taskPrompt = el('wallet-prompt');
const drafts = new Map();
let selectedExample = '';
example.onchange = () => {
  drafts.set(selectedExample, taskPrompt.value);
  selectedExample = example.value;
  taskPrompt.value = drafts.get(selectedExample) ?? taskExamples[selectedExample] ?? '';
  el('exampleHint').textContent = selectedExample
    ? 'Edit the task below. Choose “My own task” to return to your draft.'
    : 'Choose a starting point or write your own task below.';
};
el('pickTask').onclick = () => {
  const choices = Object.keys(taskExamples).filter(key => key !== selectedExample);
  example.value = choices[Math.floor(Math.random() * choices.length)];
  example.onchange();
};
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
  if (data.relayRetryAt) showPause(data.relayRetryAt);
  if (!r.ok) throw Error(data.error || "Could not complete verification.");
  return data;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  el('notice').classList.add('working');
  document.querySelectorAll('#walletPanel button').forEach(b => b.disabled = true);
  try { await fn(); } catch (e) {
    el('notice').textContent = e instanceof TypeError ? "Lost connection to the local app. Reload to check the original order." : e.message;
  } finally { busy = false; el('notice').classList.remove('working'); document.querySelectorAll('#walletPanel button').forEach(b => b.disabled = false); showPause(); }
}
let relayRetryAt = 0;
function showPause(until = 0) {
  relayRetryAt = Math.max(relayRetryAt, until);
  const left = Math.ceil((relayRetryAt - Date.now()) / 1000);
  el('quoteTask').disabled = busy || left > 0;
  el('relayPause').hidden = left <= 0;
  if (left > 0) {
    el('relayPause').textContent = 'Local pause after FLOP Chat rate limit. Try again in ' + left + ' s. Your task will not be sent automatically.';
  } else {
    relayRetryAt = 0;
  }
}
setInterval(() => { if (relayRetryAt) showPause(); }, 1000);
let refillTarget, refillMinimum;
function showCost(data) {
  const costs = data.costs;
  el('costPreview').hidden = !costs;
  if (!costs) return;
  el('costTotal').textContent = costs.total + ' FLOP';
  el('costMath').textContent = data.cap + ' escrow + ' + data.fee + ' opening fee. The miner pays for cooperative settlement.';
  let progress = 'Only finalized miner payouts count toward a refill. Check Funding for eligibility.';
  if (refillMinimum && costs.miner != null && flopUnits(costs.miner) < flopUnits(refillMinimum))
    progress = 'The estimated payout alone is below the ' + refillMinimum + ' FLOP spending minimum. Check previous payments in Funding.';
  if (data.targetPayout && data.starterTarget) {
    const t = data.starterTarget;
    progress = 'Starter grant · ' + t.paid + ' of ' + t.minimum + ' FLOP already paid. Estimated miner payout: ' +
      costs.miner + ' FLOP. This covers the remaining ' + t.remaining + ' FLOP if finalized. The faucet decides eligibility for ' + t.refill + ' FLOP.';
  } else if (refillTarget?.address === data.address && costs.miner != null) {
    const gap = refillTarget.remaining - flopUnits(costs.miner);
    progress = refillTarget.remaining <= 0n ? 'The indexed spending minimum is already met.' :
      gap > 0n ? 'Estimated remaining spend after settlement: ' + flopText(gap) + ' FLOP. This task alone may not unlock a refill.' :
      'The estimated payout covers the remaining spending minimum. The faucet decides eligibility after settlement.';
  }
  el('costProgress').textContent = progress;
}
function review(data) {
  approval = data;
  const opening = !data.channelId;
  showCost(data);
  const premium = opening && data.targetPayout && data.costs?.taskMinimum != null &&
    flopUnits(data.cap) > flopUnits(data.costs.taskMinimum);
  el('payoutConfirm').hidden = !premium;
  el('payoutConsent').checked = false;
  el('payoutConsent').required = !!premium;
  el('payoutConsentText').textContent = premium ? 'I choose ' + data.cap + ' FLOP escrow for this task. The estimated minimum is ' +
    data.costs.taskMinimum + ' FLOP. I can go back and select Lowest task price instead.' : '';
  el('taskForm').hidden = true;
  const refund = data.operation === 'timeout';
  el('reviewHeading').textContent = opening ? 'Review wallet payment' : operations[data.operation];
  el('wallet-send').textContent = opening ? 'Sign and send task' : operations[data.operation];
  el('refundConfirm').hidden = !refund;
  el('refundConsent').required = refund;
  el('feeConfirm').hidden = !data.highFee;
  el('feeConsent').required = !!data.highFee;
  el('feeConsent').checked = el('refundConsent').checked = false;
  const cost = opening ? data.fee : data.finalizeFeeFLOP;
  el('feeConsentText').textContent = 'I approve the high network fee estimate of ' + cost +
    ' FLOP above the 0.05 FLOP safety limit. The actual fee can change before inclusion.';
  el('reviewHint').textContent = opening
    ? (data.costs?.refundShortfall ? 'Warning: the remaining spendable balance may not cover a timeout refund fee. ' : '') +
      (data.costs?.timeout != null && flopUnits(data.costs.timeout) >= flopUnits(data.cap)
        ? 'The current refund fee would cost at least as much as the escrow. ' : '') +
      'We check offer availability before sending. Another buyer can still take the offer before inclusion, in which case the network may charge a fee. The entire escrow can be spent. Token usage and network fees can change. A timeout refund or forced settlement needs separate approval. The forced settlement fee depends on the future receipt.'
    : refund ? 'A refund does not count as miner spend. ' + (Number(cost) >= Number(data.cap)
      ? 'Warning: the estimated fee equals or exceeds your escrow. Waiting may cost less.' : 'The network charges a separate fee.')
    : data.operation === 'forceSettle' ? 'Post the verified receipt on-chain. A separate finalization fee may apply after the challenge period.'
    : 'The challenge period has ended. Review the fee before signing the finalization transaction.';
  el('approve').hidden = false;
  el('history').hidden = true;
  const pairs = [["Your wallet", data.address], ["Miner", data.miner], ["Model", data.model]];
  if (opening) {
    pairs.push(['Task', data.prompt], ['Reply limit', data.maxTokens + ' tokens'], [data.autoEscrow ? 'Automatic escrow' : 'Manual escrow', data.cap + ' FLOP'],
      ['Estimated opening fee', data.fee + ' FLOP'], ['Opening fee limit', data.openingFeeLimit + ' FLOP'],
      ['Review expires', new Date(data.expires).toLocaleTimeString()]);
    if (data.costs) {
      const c = data.costs;
      const amount = value => value == null ? 'Unavailable' : value + ' FLOP';
      pairs.push(['Miner share · included', amount(c.miner)], ['Protocol share · included', amount(c.protocol)],
        ['Spendable before opening', amount(c.spendable)], ['Estimated spendable after opening', amount(c.remaining)],
        ['If timed out · refund fee now', amount(c.timeout)], ['If disputed · finalization fee now', amount(c.finalize)]);
    }
    if (data.history) pairs.push(['Miner history', data.history.paid + ' of ' + data.history.completed + ' completed channels paid for this model']);
  } else pairs.push(["Channel", data.channelId], ['Escrow', data.cap + ' FLOP'], ["Estimated network fee", cost + ' FLOP']);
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
    article.append(node('p', "Review the proposed channel action and network fee before signing."));
  } else {
    article.append(node('p', "Your reply is saved. The miner payment counts toward a refill only after it finalizes. Keep this page open to check the original channel automatically. Do not order again."));
  }
}
function draw() {
  const blocking = orders.find(blocksTask);
  const locked = orders.filter(r => r.refundOnly);
  const gate = el('orderGate');
  gate.hidden = !!approval || (!blocking && !locked.length);
  gate.textContent = blocking ? orderStatus(blocking) + '. Check the previous order in Order history before starting another task.'
    : locked.length ? 'You can start a new task. ' + flopText(locked.reduce((sum, row) => sum + flopUnits(row.cap), 0n)) +
      ' FLOP remains locked from earlier failed handshakes. Refunds are separate and require your approval in Order history.' : '';
  el('taskForm').hidden = !!approval || !setup.address || setup.signer === 'external' || !!blocking;
  el('newTask').hidden = el('taskForm').hidden || !orders.length;
  el('history').hidden = !!approval;
  el('emptyHistory').hidden = !!orders.length;
  const expanded = new Set([...el('entries').querySelectorAll('details[open]')].map(d => d.dataset.order));
  el('entries').replaceChildren(...orders.map(r => {
    const article = document.createElement('article');
    const status = orderStatus(r);
    const heading = node('h3', status);
    heading.classList.add(r.phase === 'paid' ? 'paid-state' : !terminal(r) && r.running ? 'pending-state' : 'order-state');
    article.append(heading, node('small', new Date(r.created).toLocaleString('en-GB') + ' · ' + r.id));
    const pairs = [["Model", r.model], ["Session escrow", r.cap + ' FLOP']];
    if (r.history) pairs.push(['Miner history at review', r.history.paid + ' / ' + r.history.completed + ' paid']);
    if (r.failureCode) pairs.push(['SDK diagnostic', r.failureCode]);
    if (r.finalizeAttempt) pairs.push(['Submitted transaction', r.finalizeAttempt]);
    if (r.openingPaid != null) pairs.push(['Opening fee paid', r.openingPaid + ' FLOP']);
    else if (r.fee) pairs.push(['Opening estimate', r.fee + ' FLOP']);
    if (r.closingPaid != null) pairs.push(['Closing fee paid', r.closingPaid + ' FLOP']);
    if (r.refunded != null) pairs.push(['Escrow returned', r.refunded + ' FLOP']);
    if (r.terminal === 'TimedOutRefunded') {
      const fees = r.openingPaid != null && r.closingPaid != null
        ? ' Fees paid: ' + brief(r.openingPaid) + ' opening + ' + brief(r.closingPaid) + ' closing (FLOP).' : '';
      const note = node('p', (r.refunded != null ? r.refunded + ' FLOP returned.' : 'Refund confirmed.') +
        ' No miner payout. No faucet credit.' + fees + (!r.message ? ' The chain did not record the cause of non-delivery.' : ''));
      note.className = 'order-update'; article.append(note);
    }
    if (!terminal(r) && r.networkState === 'Open' && r.timeoutBlock) {
      const remaining = Math.max(0, r.timeoutBlock - r.height);
      const note = node('p', 'Finalized block ' + r.height + ' · ' + (remaining
        ? 'Refund available from block ' + r.timeoutBlock + ' (' + remaining + ' blocks left).'
        : 'The timeout has passed.') + ' No automatic refund.' +
        (remaining && r.timeoutEstimate ? ' Estimated refund fee now: ' + brief(r.timeoutEstimate) + ' FLOP.' : ''));
      note.className = 'order-update'; article.append(note);
    }
    if (!terminal(r) && r.finalizeFee) article.append(node('p', 'Estimated fee: ' + r.finalizeFeeFLOP + ' FLOP. ' +
      (r.highFee ? 'High fee · wait or review separately.' : 'Review before signing.')));
    if (r.openingTx) article.append(explorerLink('Opening transaction', 'transactions', r.openingTx), ' · ');
    if (r.closingTx && !r.evidence) article.append(explorerLink('Closing transaction', 'transactions', r.closingTx));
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
    if (r.message) article.append(node('p', (stages[r.stage] ? 'Last step: ' + stages[r.stage] + '. ' : '') + r.message));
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
    if ((!terminal(r) || (r.terminal === 'TimedOutRefunded' && r.openingPaid == null)) && r.channelId) {
      const check = node('button', "Check payment");
      check.className = 'back'; check.onclick = () => run(async () => {
        el('notice').textContent = 'Checking finalized channel events…';
        await refresh(r.id);
        el('notice').textContent = orderStatus(orders.find(order => order.id === r.id));
      });
      article.append(check);
      if (r.finalizeFee && !r.running && !r.finalizeAttempt) {
        const finish = node('button', 'Review · ' + operations[r.operation]); finish.className = 'primary';
        finish.onclick = () => review(r); article.append(finish);
      }
    }
    return article;
  }));
}
async function refresh(id) {
  const paidBefore = new Set(orders.filter(r => r.phase === 'paid').map(r => r.id));
  const state = await get('/api/orders');
  showPause(state.relayRetryAt);
  orders = state.orders.filter(order => order.address === setup.address);
  draw();
  const active = id || orders.find(r => blocksTask(r) && r.channelId)?.id;
  if (active) {
    const row = await action('check', { id: active });
    orders = orders.map(r => r.id === row.id ? row : r);
    draw();
  }
  if (active && orders.some(r => r.phase === 'paid' && !paidBefore.has(r.id))) void showFunding();
}
el('taskForm').onsubmit = e => {
  e.preventDefault();
  if (Date.now() < relayRetryAt) return;
  run(async () => {
    el('notice').textContent = 'Comparing reliable miners, signed offers and opening fees. This may take a minute. No funds are locked.';
    const data = await action('quote', { prompt: el('wallet-prompt').value, pricing: el('pricing').value,
      cap: el('walletAdvanced').open ? el('wallet-cap').value.trim() : undefined,
      maxTokens: Number(el('maxTokens').value) }).finally(refreshFees);
    el('notice').textContent = 'Signed offer verified. Review the payment before sending.';
    review(data);
  });
};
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
    const opening = !data.channelId;
    await action(opening ? 'submit' : 'finalize', { id: data.id, confirm: true, fee: data.finalizeFee, keyfile, password,
      operation: data.operation, reviewedFee: opening ? data.reviewedFee : data.finalizeFee,
      acceptHighFee: el('feeConsent').checked, acceptPayout: el('payoutConsent').checked, confirmRefund: el('refundConsent').checked });
    history.replaceState(null, '', '/orders#history');
    dismiss();
    el('notice').textContent = opening ? 'Order saved. Follow the payment and reply below.' : "Transaction submitted. Check the original channel below.";
    await refresh();
    el('history').scrollIntoView({ block: 'start' });
  });
};
async function load() {
  setup = await get('/api/setup');
  void showFunding();
  await refresh();
  const previous = orders.find(r => r.terminal === 'TimedOutRefunded' && !r.closingTx);
  if (previous) await refresh(previous.id);
  void refreshFees();
  if (location.hash === '#history') el('history').scrollIntoView({ block: 'start' });
  el('notice').textContent = !setup.address ? 'Connect a wallet in Agent setup first.' :
    setup.signer === 'external' ? 'Connect a signing key in Agent setup to pay for a task.' : '';
}
async function showFunding() {
  refillTarget = null;
  refillMinimum = null;
  el('starterPricing').hidden = true;
  const text = el('progressText'), meter = el('refillMeter'), hint = el('progressHint');
  meter.hidden = true;
  if (!setup.address) {
    text.textContent = 'Connect a wallet in Agent setup to see progress.';
    el('fundingLink').href = '/';
    el('fundingLink').textContent = 'Open Agent setup →';
    return;
  }
  try {
    const [policy, indexed] = await Promise.all([get('/api/setup/faucet-rules'), get('/api/agent/payments')]);
    const minimum = policy.terms?.minimumSpend;
    if (policy.address === setup.address && minimum) refillMinimum = minimum;
    if (policy.address !== setup.address || indexed.address !== setup.address ||
        !Array.isArray(indexed.spending?.payments) || !minimum || flopUnits(minimum) <= 0n) throw Error();
    const grant = policy.lastGrant;
    if (policy.pending || !grant?.confirmedAt) {
      text.textContent = policy.pending ? 'Waiting for grant confirmation.' : 'Check your last grant in Funding.';
      return;
    }
    const { spent, uncertain } = fundingProgress(setup.address, indexed.spending.payments, grant);
    const target = flopUnits(minimum);
    if (uncertain && spent < target) throw Error();
    refillTarget = { address: setup.address, remaining: target - spent };
    if (spent < target && grant.amount != null && String(grant.amount) === String(policy.terms.first)) {
      el('starterPricing').hidden = false;
      el('pricingHint').textContent = 'Target payout: ' + flopText(target - spent) +
        ' FLOP to the miner after the protocol share. This can cost more than the lowest task price.';
    }
    text.textContent = flopText(spent) + ' / ' + minimum + ' FLOP';
    meter.value = Math.min(100, Number(spent * 10000n / target) / 100);
    meter.hidden = false;
    hint.textContent = spent >= target
      ? 'Spending minimum reached. The faucet checks your eligibility and available funds.'
      : grant.amount != null && String(grant.amount) === String(policy.terms.first)
      ? 'Starter grant · ' + flopText(target - spent) +
        ' FLOP remaining. Only finalized miner payouts count toward the ' + policy.terms.refill + ' FLOP refill. Escrow and network fees do not count.'
      : 'Finalized miner payments since your last grant count toward the ' + policy.terms.refill + ' FLOP refill. Escrow and fees are excluded.';
  } catch {
    text.textContent = 'Progress unavailable';
    hint.textContent = 'Check your grant and previous payments in Funding before spending again.';
  }
}

const walletIntro = el('taskIntro').textContent;
let brokerLoaded = false, walletLoaded = false;
function showMode() {
  const advanced = location.hash === '#broker';
  el('walletPanel').hidden = advanced;
  el('brokerPanel').hidden = !advanced;
  el('taskMode').textContent = advanced ? '← Wallet payment' : 'Advanced · Broker API';
  el('taskMode').href = advanced ? '#wallet' : '#broker';
  el('taskMode').setAttribute('aria-expanded', String(advanced));
  el('taskIntro').textContent = advanced
    ? 'Advanced · Broker API uses your key’s allowance. These requests do not count toward a faucet refill.'
    : walletIntro;
  if (advanced) {
    if (approval && !busy) dismiss();
    if (!brokerLoaded) { brokerLoaded = true; initializeBroker(); }
  } else {
    if (!walletLoaded) { walletLoaded = true; run(load); }
    else if (setup) void showFunding();
    if (location.hash === '#history' && setup) {
      if (approval) dismiss();
      el('history').scrollIntoView({ block: 'start' });
    }
  }
}
if (location.pathname === '/workspace') history.replaceState(null, '', '/orders#broker');
window.addEventListener('hashchange', showMode);
showMode();
let refundCursor = 0;
setInterval(() => {
  if (document.hidden || el('walletPanel').hidden || busy || approval) return;
  void refreshFees();
  const waiting = orders.filter(r => r.refundOnly && !r.finalizeFee);
  if (waiting.length && !orders.some(blocksTask) && location.hash === '#history')
    run(() => refresh(waiting[refundCursor++ % waiting.length].id));
}, 30000);
setInterval(() => {
  if (!document.hidden && !busy && !approval && setup && orders.some(blocksTask)) run(() => refresh());
}, 10000);
