const el = id => document.getElementById(id);
const phases = {
  ordered: 'Замовлення прийнято локально', opening: 'Відкриваємо канал оплати', answered: 'Відповідь отримано · очікуємо розрахунку',
  checking: 'Перевіряємо розрахунок у мережі', unknown: 'Результат потребує перевірки',
  failed: 'Зупинено до надсилання в мережу', rejected: 'Мережа відхилила відкриття каналу', paid: 'Платіж підтверджено', closed: 'Канал закрито без підтвердженої оплати роботи'
};
const terminal = r => ['paid','closed','failed','rejected'].includes(r.phase);
let setup, approval, orders = [], busy = false;
let miners = [];
function node(tag, text) {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}
function facts(list, pairs) {
  list.replaceChildren(...pairs.flatMap(([key, value]) => [node('dt', key), node('dd', value)]));
}
function showMiner() {
  const value = el('minerChoice').value;
  const row = miners.find(m => m.id === value);
  el('manualMiner').hidden = el('manualMiner').disabled = value !== 'manual';
  el('minerDetails').hidden = !row;
  el('amountChoices').hidden = !row;
  if (!row) return;
  el('regularAmount').textContent = 'Вставити мінімум · ' + row.minimum + ' FLOP';
  el('starterAmount').hidden = !row.starter;
  if (row.starter) el('starterAmount').textContent = 'Вставити стартову суму · ' + row.starter + ' FLOP';
  const pairs = [['Оператор', row.source], ['Модель', row.model], ['Гаманець майнера', row.miner],
    ['Служба майнера', row.endpoint], ['Звичайний мінімум', row.minimum + ' FLOP + комісія']];
  if (row.starter) pairs.push(['Стартові умови', 'Від ' + row.starter + ' FLOP, якщо оператор прийме цей гаманець за стартовим тарифом.']);
  facts(el('minerDetails'), pairs);
}
async function loadMiners() {
  const select = el('minerChoice'), selected = select.value;
  el('directoryStatus').textContent = 'Отримуємо дані операторів…';
  let status;
  try {
    const data = await get('/api/miners');
    miners = data.miners;
    status = miners.length ? 'Оператори повідомляють про ' + miners.length + ' готових майнерів. Оновлено о ' +
      new Date(data.updated).toLocaleTimeString('uk-UA') + '.' : 'У доступних каталогах зараз немає готових майнерів.';
    if (data.unavailable.length) status += ' Немає свіжих даних від ' + data.unavailable.join(', ') + '.';
  } catch { miners = []; status = 'Не вдалося завантажити каталоги. Оновіть список або введіть адресу вручну.'; }
  const options = miners.map(m => new Option(m.model + ' · ' + new URL(m.endpoint).hostname.split('.')[0] + ' (' + m.source + ') · ' + m.minimum + ' FLOP', m.id));
  select.replaceChildren(new Option('Оберіть майнера', ''), ...options, new Option('Ввести адресу вручну…', 'manual'));
  if (selected === 'manual' || miners.some(m => m.id === selected)) select.value = selected;
  else if (selected) status += ' Попередній вибір уже недоступний.';
  showMiner();
  el('directoryStatus').textContent = status;
}
el('minerChoice').onchange = showMiner;
function useAmount(key) {
  const row = miners.find(m => m.id === el('minerChoice').value);
  if (!row?.[key]) return;
  el('cap').value = row[key];
  el('cap').setCustomValidity('');
  el('cap').focus();
}
el('regularAmount').onclick = () => useAmount('minimum');
el('starterAmount').onclick = () => useAmount('starter');
el('cap').oninvalid = () => {
  if (el('cap').validity.valueMissing) el('cap').setCustomValidity('Введіть суму у FLOP або виберіть суму майнера нижче.');
};
el('cap').oninput = () => el('cap').setCustomValidity('');
el('refreshMiners').onclick = () => run(loadMiners);
const taskTemplates = {
  explain: ['Поясни простими словами й наведи один короткий приклад.', 'Чим відрізняються адреса гаманця і DID агента у FLOP Testnet?'],
  plan: ['Склади план із трьох конкретних кроків. Для кожного вкажи, як перевірити результат.', 'Як перевірити, що майнер отримав оплату за моє завдання у FLOP Testnet?'],
  questions: ['Склади три короткі запитання для самоперевірки за цією темою. Після них дай стислий ключ із відповідями.', 'Баланс гаманця, стейк агента та комісія мережі у FLOP Testnet.']
};
function previewTask() {
  const [instruction, example] = taskTemplates[el('taskKind').value];
  const topic = el('taskTopic').value.trim() || example;
  el('taskPreview').textContent = instruction + '\n\n' + topic;
  el('useTask').textContent = el('prompt').value.trim() ? 'Замінити текст завдання' : 'Вставити завдання';
}
el('taskTopic').maxLength = el('prompt').maxLength - Math.max(...Object.values(taskTemplates).map(([text]) => text.length)) - 2;
el('taskGenerator').ontoggle = previewTask;
el('taskKind').onchange = el('taskTopic').oninput = el('prompt').oninput = previewTask;
el('useTask').onclick = () => {
  previewTask();
  el('prompt').value = el('taskPreview').textContent;
  el('taskGenerator').open = false;
  el('prompt').focus();
};
async function get(path) {
  const r = await fetch(path);
  if (!r.ok) throw Error('Не вдалося завантажити локальний стан.');
  return r.json();
}
async function action(type, body) {
  const r = await fetch('/api/orders/' + type, { method: 'POST', headers: {
    'Content-Type': 'application/json', 'x-csrf-token': setup.csrf }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || 'Не вдалося завершити перевірку.');
  return data;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('main button').forEach(b => b.disabled = true);
  try { await fn(); } catch (e) {
    el('notice').textContent = e instanceof TypeError ? 'Втрачено зв’язок із локальним застосунком. Оновіть сторінку, щоб перевірити замовлення.' : e.message;
  } finally { busy = false; document.querySelectorAll('main button').forEach(b => b.disabled = false); }
}
function review(data, finalize = false) {
  approval = { data, finalize };
  el('directory').hidden = true;
  el('compose').hidden = true;
  el('approve').hidden = false;
  el('approvalTitle').textContent = finalize ? 'Завершіть розрахунок' : 'Підтвердіть замовлення';
  const pairs = [['Ваш гаманець', data.address], ['Майнер', data.miner], ['Модель', data.model]];
  if (finalize) pairs.push(['Канал', data.channelId], ['Комісія завершення (оцінка)', data.finalizeFeeFLOP + ' FLOP']);
  else pairs.push(['Служба майнера', data.endpoint], ['Завдання', data.prompt], ['Сума сеансу', data.cap + ' FLOP'],
    ['Комісія відкриття (оцінка)', data.fee + ' FLOP'], ['Допустима оцінка до підпису', data.openingFeeLimit + ' FLOP']);
  facts(el('terms'), pairs);
  el('consent').textContent = finalize ? 'Після періоду оскарження мережа дозволяє окрему транзакцію для завершення розрахунку за цей канал.' :
    'Ви дозволяєте один запит до ' + (data.maxTokens ?? 128) + ' токенів відповіді. Гаманець резервує суму на час роботи майнера. Розрахунок може використати її повністю. За потреби SDK підпише також закриття або повернення коштів із додатковою комісією мережі. Залиште локальний сервер увімкненим.';
  el('fileField').hidden = setup.signer !== 'external';
  el('keyfile').required = setup.signer === 'external';
  el('passField').hidden = setup.signer === 'legacy';
  el('password').required = setup.signer !== 'legacy';
  el('send').textContent = finalize ? 'Підписати завершення' : 'Підписати й замовити';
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
  article.append(node('h4', 'Що далі'));
  if (paid) {
    const next = node('a', 'Перевірити баланс і продовжити реєстрацію →');
    next.href = '/#funding';
    article.append(node('p', 'Оплату підтверджено. Звірте баланс у майстрі. Якщо коштів вистачає, перегляньте умови стейку. Якщо потрібне поповнення, кран перевірить історію видач і витрат цього гаманця.'), next);
  } else if (terminal(r)) {
    article.append(node('p', 'Канал закрито. Перевірте подію мережі та баланс перед наступним замовленням.'));
  } else if (r.finalizeFee && !r.running && !r.finalizeAttempt) {
    article.append(node('p', 'Період оскарження завершився. Перегляньте комісію нижче й підтвердьте завершення розрахунку.'));
  } else {
    article.append(node('p', 'Відповідь збережено. Залиште сервер увімкненим. Сторінка перевіряє платіж автоматично. Ви також можете натиснути «Перевірити платіж».'));
  }
}
function draw() {
  el('publicWalletHint').hidden = setup.signer !== 'external';
  el('connect').hidden = !!setup.address;
  el('directory').hidden = !!approval || orders.some(r => !terminal(r) || r.running);
  el('compose').hidden = !setup.address || el('directory').hidden;
  el('history').hidden = !orders.length;
  el('entries').replaceChildren(...orders.map(r => {
    const article = document.createElement('article');
    const status = r.phase === 'opening' && r.networkState === 'Open' ? 'Канал відкрито · очікуємо відповідь майнера' :
      r.networkState === 'Settling' && !terminal(r) ? 'Триває розрахунок за каналом' : phases[r.phase];
    article.append(node('h3', status), node('small', new Date(r.created).toLocaleString('uk-UA') + ' · ' + r.id));
    const pairs = [['Модель', r.model], ['Сума сеансу', r.cap + ' FLOP']];
    if (r.channelId) pairs.push(['Канал', r.channelId]);
    if (r.challengeEnd) pairs.push(['Кінець періоду оскарження', 'блок ' + r.challengeEnd]);
    if (r.evidence) pairs.push(['Платник', r.evidence.payer], ['Майнер', r.evidence.miner],
      ['Зараховано майнеру', r.evidence.minerPaid + ' FLOP'], ['Транзакція', r.evidence.txHash], ['Фіналізований блок', r.evidence.blockHash],
      ['Ваучер агента', r.evidence.voucherUnits ? r.evidence.voucherUnits + ' од.' : 'У цьому платежі не підтверджено']);
    if (r.terminal) pairs.push(['Подія мережі', r.terminal]);
    if (r.failedTx) pairs.push(['Відхилена транзакція', r.failedTx], ['Фіналізований блок', r.block]);
    const list = document.createElement('dl'); facts(list, pairs); article.append(list);
    if (r.miner) article.append(explorerLink('Гаманець майнера у FLOPScan', 'account', r.miner));
    if (r.evidence?.txHash && r.evidence?.blockHash) {
      const links = node('p', '');
      links.append(explorerLink('Транзакція розрахунку', 'transactions', r.evidence.txHash), ' · ',
        explorerLink('Фіналізований блок', 'blocks', r.evidence.blockHash));
      article.append(links);
    }
    if (r.reply !== undefined) {
      article.append(node('h4', 'Відповідь моделі'), node('p', r.reply.trim()));
      if (r.receiptRoot) article.append(node('p', 'SDK перевірив підпис квитанції та хеш отриманої відповіді. Текст збережено локально. FLOPScan показує публічний розрахунок за канал.'));
      if (r.finishReason === 'length') article.append(node('p', 'Модель зупинилася через ліміт довжини' +
        (r.completionTokens ? ' (' + r.completionTokens + ' токенів)' : '') + '. Показано весь отриманий текст. Для довшої відповіді можна окремо замовити новий сеанс із більшим лімітом.'));
      const download = node('button', 'Зберегти відповідь (.txt)');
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
    if (!terminal(r) && r.channelId) {
      const check = node('button', 'Перевірити платіж');
      check.className = 'back'; check.onclick = () => run(async () => { await refresh(r.id); el('notice').textContent = 'Стан замовлення оновлено.'; });
      article.append(check);
      if (r.finalizeFee && !r.running && !r.finalizeAttempt) {
        const finish = node('button', 'Переглянути умови завершення'); finish.className = 'primary';
        finish.onclick = () => review(r, true); article.append(finish);
      }
    }
    return article;
  }));
}
async function refresh(id) {
  orders = (await get('/api/orders')).orders;
  draw();
  const active = id || orders.find(r => !terminal(r) && r.channelId)?.id;
  if (active) {
    const row = await action('check', { id: active });
    orders = orders.map(r => r.id === row.id ? row : r);
    draw();
  }
}
el('compose').onsubmit = e => {
  e.preventDefault();
  run(async () => {
    el('notice').textContent = 'Перевіряємо майнера, баланс і комісію в Testnet…';
    const choice = el('minerChoice').value;
    if (!choice) { el('minerChoice').focus(); throw Error('Спершу оберіть майнера зі списку або ручне введення.'); }
    const fields = choice === 'manual' ? ['prompt','miner','endpoint','model','cap'] : ['prompt','cap'];
    const data = Object.fromEntries(fields.map(k => [k, el(k).value.trim()]));
    data.maxTokens = Number(el('maxTokens').value);
    data.cap = data.cap.replace(',', '.');
    if (choice !== 'manual') data.directoryId = choice;
    const quote = await action('quote', data);
    review(quote); el('notice').textContent = 'Умови дійсні дві хвилини.';
  });
};
el('cancel').onclick = () => { dismiss(); el('notice').textContent = ''; };
el('endpoint').addEventListener('change', () => {
  if (!el('miner').closest('details').open) { el('miner').value = ''; el('model').value = ''; }
});
el('approve').onsubmit = e => {
  e.preventDefault();
  run(async () => {
    const { data, finalize } = approval;
    const file = el('keyfile').files[0];
    let keyfile;
    if (file) {
      if (file.size > 45000) throw Error('Файл гаманця завеликий.');
      try { keyfile = JSON.parse(await file.text()); } catch { throw Error('Файл має містити зашифрований гаманець у форматі JSON.'); }
    }
    const password = el('password').value;
    el('password').value = '';
    el('notice').textContent = 'Опрацьовуємо підтвердження…';
    await action(finalize ? 'finalize' : 'submit', { id: data.id, confirm: true, fee: data.finalizeFee, keyfile, password });
    dismiss();
    el('notice').textContent = 'Замовлення збережено. Сторінку можна відкрити знову.';
    await refresh();
  });
};
async function load() {
  setup = await get('/api/setup');
  await Promise.all([refresh(), loadMiners()]);
  if (orders[0]) for (const k of ['miner','endpoint','model']) el(k).value = orders[0][k];
  el('notice').textContent = '';
}
run(load);
setInterval(() => {
  if (!document.hidden && !busy && !approval && setup && orders.some(r => !terminal(r))) run(() => refresh());
}, 10000);
