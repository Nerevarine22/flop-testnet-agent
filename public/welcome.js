const el = id => document.getElementById(id);
const views = ['choose', 'newWallet', 'importWallet', 'owner', 'funding', 'profile', 'review', 'result'];
let state, preview, busy = false;
function show(view, step) {
  for (const id of views) el(id).hidden = id !== view;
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
  busy = true;
  document.querySelectorAll('.guide button').forEach(b => { b.disabled = true; });
  el('notice').textContent = message;
  try { await fn(); }
  catch (error) {
    el('notice').textContent = error instanceof TypeError ? 'Зв’язок перервано. Відновіть стан, щоб побачити останній збережений крок.' : error.message;
    el('resume').hidden = false;
  } finally {
    busy = false;
    document.querySelectorAll('.guide button').forEach(b => { b.disabled = false; });
  }
}
function terminal(record) {
  show('result', 3);
  const ok = record.outcome === 'registered', failed = record.outcome === 'failed';
  el('resultTitle').textContent = ok ? 'Реєстрацію підтверджено' : failed ? 'Мережа відхилила транзакцію' : 'Очікуємо підтвердження мережі';
  el('explanation').textContent = ok ? 'Профіль агента підтверджено у фіналізованому блоці.' : failed ?
    'Реєстрація не відбулася. Комісію могли стягнути. Збережіть хеш для перевірки.' :
    'Хеш збережено. Перевірка нижче лише читає фіналізовані блоки. Повторно підписувати не потрібно.';
  const facts = [['Гаманець', record.address], ['Ім’я', record.name], ['Транзакція', record.hash]];
  if (ok) facts.push(['DID агента', record.did], ['ID профілю', record.id]);
  if (record.block) facts.push(['Блок', record.block]);
  rows('outcome', facts);
  el('tracking').hidden = ok || failed;
}
async function load() {
  const r = await fetch('/api/setup');
  if (!r.ok) throw Error('Не вдалося відкрити налаштування.');
  state = await r.json();
  if (state.record) return terminal(state.record);
  if (!state.address) {
    show('choose', 0);
    el('fresh').hidden = Boolean(state.did);
    return;
  }
  show('owner', 1);
  el('ownerAddress').textContent = state.address;
  el('backup').hidden = !state.wizardKey;
  el('didInfo').hidden = !state.did;
  el('walletDid').textContent = state.did;
}
function funding(available, target, includesFee) {
  show('funding', 1);
  el('fundingAddress').textContent = state.address;
  el('fundingSummary').textContent = 'На вашому гаманці доступно ' + available + ' FLOP.';
  el('faucetSteps').open = available === '0';
  el('fundingTarget').textContent = includesFee
    ? 'Для реєстрації з цим іменем потрібно приблизно ' + target + ' FLOP разом зі стейком, комісією та мінімальним залишком.'
    : target ? 'Для реєстрації профілю потрібно ' + target + ' FLOP на стейк і мінімальний залишок, а також кошти на комісію.'
      : 'Мережа резервує 10 FLOP. Додатково потрібні кошти на комісію та мінімальний залишок.';
  if (!target) return '';
  const raw = amount => {
    const [whole, fraction = ''] = amount.split('.');
    return BigInt(whole + fraction.padEnd(18, '0'));
  };
  const gap = raw(target) - raw(available);
  if (gap <= 0n) return 'Для реєстрації ще потрібно покрити комісію мережі.';
  const digits = gap.toString().padStart(19, '0');
  const amount = (digits.slice(0, -18) + '.' + digits.slice(-18)).replace(/0+$/, '').replace(/\.$/, '');
  return includesFee ? 'За оцінкою комісії, для реєстрації бракує ' + amount + ' FLOP.' :
    'Для реєстрації бракує ' + amount + ' FLOP плюс комісія мережі.';
}
async function inspect() {
  const data = await action('inspect');
  if (data.profiles.length) {
    show('result', 3);
    el('resultTitle').textContent = 'Знайдено зареєстрований профіль';
    el('explanation').textContent = 'Цей гаманець уже має агента в Testnet. Можна перейти до робочої панелі.';
    rows('outcome', [['Гаманець', state.address], ...data.profiles.flatMap(p => [['Ім’я', p.name], ['DID агента', p.did], ['Статус у мережі', p.status]])]);
    el('tracking').hidden = true;
  } else if (data.needsTopUp || (data.needsTopUp === undefined && data.free === '0')) {
    el('notice').textContent = funding(data.available ?? data.free, data.minimum, false);
  } else if (data.needsTopUp === undefined) {
    throw Error('Баланс оновлено. Щоб розрахувати комісію в оновленому майстрі, перезапустіть локальний сервер (Ctrl+C, потім npm start) і оновіть сторінку.');
  } else {
    show('profile', 1);
    el('funds').textContent = 'Баланс гаманця: ' + data.free + ' тестових FLOP.';
  }
}
el('existing').onclick = () => { show('importWallet', 0); el('did').value = state.did || ''; el('did').readOnly = Boolean(state.did); };
el('download').onclick = () => run('Готуємо зашифрований файл…', async () => {
  const key = await action('backup');
  const url = URL.createObjectURL(new Blob([JSON.stringify(key)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'flop-testnet-keystore.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  el('notice').textContent = 'Копію передано на завантаження. Зберігайте пароль окремо.';
});
el('fresh').onclick = () => show('newWallet', 0);
for (const b of document.querySelectorAll('form > .back')) b.onclick = () => { b.form.reset(); show('choose', 0); };
el('newWallet').onsubmit = e => {
  e.preventDefault();
  if (el('pass').value !== el('repeat').value) { el('notice').textContent = 'Паролі відрізняються. Введіть їх ще раз.'; return; }
  run('Шифруємо гаманець…', async () => {
    const password = el('pass').value;
    el('newWallet').reset();
    await action('wallet', { mode: 'new', create: true, password });
    await load();
  });
};
el('importWallet').onsubmit = e => { e.preventDefault(); run('Підключаємо гаманець…', async () => {
  await action('wallet', { mode: 'existing', address: el('address').value, did: el('did').value });
  await load();
  await inspect();
}); };
el('inspect').onclick = el('recheck').onclick = () => run('Перевіряємо фіналізовані записи мережі…', inspect);
async function reviewName() {
  preview = await action('preview', { name: el('agentName').value.trim() });
  if (!preview.funded) {
    el('notice').textContent = funding(preview.available, preview.required, true);
    return;
  }
  show('review', 2);
  rows('terms', [['Ім’я', preview.name], ['Гаманець', preview.address], ['Баланс', preview.freeFlop + ' FLOP'],
    ['Буде зарезервовано', preview.stakeFlop + ' FLOP'], ['Орієнтовна комісія', preview.estimatedFeeFlop + ' FLOP'],
    ['Потрібно доступних коштів', preview.required + ' FLOP']]);
  el('sign').hidden = !preview.funded;
  el('sign').reset();
  el('fileBox').hidden = state.signer !== 'external';
  el('keyfile').required = state.signer === 'external';
  el('pwBox').hidden = state.signer === 'legacy';
  el('unlock').required = state.signer !== 'legacy';
  el('external').hidden = !preview.funded || state.signer !== 'external';
  el('call').textContent = preview.callHex;
}
el('profile').onsubmit = e => { e.preventDefault(); run('Розраховуємо комісію…', reviewName); };
el('copyAddress').onclick = () => run('Копіюємо адресу…', async () => {
  try { await navigator.clipboard.writeText(state.address); el('notice').textContent = 'Адресу скопійовано.'; }
  catch { el('notice').textContent = 'Виділіть адресу вище й скопіюйте її вручну.'; }
});
el('refreshFunding').onclick = () => run('Читаємо підтверджений баланс…', async () => {
  await inspect();
  if (!el('profile').hidden && el('agentName').value.trim()) await reviewName();
});
el('change').onclick = () => { preview = null; show('profile', 1); };
el('sign').onsubmit = e => { e.preventDefault(); run('Підписуємо та надсилаємо один раз…', async () => {
  const file = el('keyfile').files[0];
  let keyfile;
  if (file) {
    if (file.size > 24000) throw Error('Файл завеликий. Виберіть зашифрований JSON одного гаманця.');
    try { keyfile = JSON.parse(await file.text()); } catch { throw Error('Файл не містить коректного JSON.'); }
    if (!keyfile?.encoded || !keyfile.encoding?.type?.includes('xsalsa20-poly1305')) throw Error('Виберіть зашифровану резервну копію Polkadot JSON.');
  }
  const data = { id: preview.id, confirm: el('consent').checked, password: el('unlock').value, keyfile };
  el('sign').reset();
  el('sign').hidden = true;
  try { terminal(await action('submit', data)); }
  catch (error) {
    await load();
    if (!state.record) throw error;
  }
}); };
async function check(block) {
  const record = await action('check', { block });
  terminal(record);
  if (record.outcome === 'unknown') el('notice').textContent = 'У перевірених блоках підтвердження поки немає. Перевірте пізніше або введіть блок з оглядача.';
}
el('check').onclick = () => run('Перевіряємо фіналізовані блоки…', () => check(''));
el('lookup').onclick = () => run('Перевіряємо блок…', () => check(el('block').value.trim()));
el('resume').onclick = () => run('Читаємо локальні налаштування…', load);
run('Відкриваємо локальні налаштування…', load);
