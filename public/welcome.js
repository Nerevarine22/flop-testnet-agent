const el = id => document.getElementById(id);
const views = ['choose', 'newWallet', 'deriveWallet', 'importWallet', 'owner', 'funding', 'profile', 'review', 'result'];
let state, preview, importingDid = false, busy = false;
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
  show('result', 5);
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
  if (location.hash === '#signer' && state.phraseImport && state.address && state.signer === 'external') return openImport();
  if (state.record) return terminal(state.record);
  if (!state.address) {
    show('choose', 0);
    el('fresh').hidden = Boolean(state.did);
    el('fromDid').hidden = Boolean(state.did && !state.did.startsWith('did:key:'));
    return;
  }
  show('owner', 0);
  el('ownerAddress').textContent = state.address;
  el('backup').hidden = !state.wizardKey;
  el('addSigner').hidden = !state.phraseImport || state.signer !== 'external';
  el('didInfo').hidden = !state.did;
  el('walletDid').textContent = state.did;
  if (location.hash === '#funding') await inspect();
}
function registrationGap(available, target, includesFee) {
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
async function funding(available, target, includesFee) {
  let orders;
  try {
    const response = await fetch('/api/orders');
    if (response.ok) orders = (await response.json()).orders.filter(r => r.address === state.address);
  } catch { /* An unavailable journal must not prompt a repeat purchase. */ }
  const paid = orders?.find(r => r.phase === 'paid' && r.evidence?.payerMatches === true && r.evidence.txHash && Number(r.evidence.minerPaid) > 0);
  const pending = orders?.some(r => !['paid','failed','rejected','closed'].includes(r.phase));
  const faucet = 'https://faucet.flop.network/';
  let step, title, instruction, label, href;
  if (paid) {
    step = 3; title = 'Оплату підтверджено. Наступний крок — 10 FLOP';
    instruction = 'Коли мине 24 години від попередньої видачі, відкрийте кран із цим самим гаманцем і запросіть 10 FLOP. Кран перевірить історію витрат і доступні ліміти. Після видачі перевірте надходження тут.';
    label = 'Перейти до крана за 10 FLOP ↗'; href = faucet;
  } else if (!orders || pending) {
    step = 2; title = 'Перевірте оплату завдання';
    instruction = pending ? 'У вас уже є замовлення. Відкрийте його і перевірте платіж. Після фіналізації поверніться до майстра.' :
      'Не вдалося прочитати історію оплат. Перевірте попереднє замовлення перед новою оплатою.';
    label = 'Відкрити мої замовлення →'; href = '/orders#history';
  } else if (available === '0') {
    step = 1; title = 'Отримайте стартовий 1 FLOP';
    instruction = 'Для першої видачі відкрийте кран Testnet, підключіть цей гаманець і натисніть Request FLOP. Потім поверніться сюди й перевірте надходження.';
    label = 'Відкрити кран Testnet ↗'; href = faucet;
  } else {
    step = 2; title = 'Оплатіть завдання моделі';
    instruction = 'Виберіть незалежного майнера й дайте моделі корисне завдання. Можна витратити частину стартового 1 FLOP. Перед підписом перевірте суму сеансу й залиште кошти на комісії.';
    label = 'Вибрати майнера й дати завдання →'; href = '/orders';
  }
  el('fundingTitle').textContent = title;
  show('funding', step);
  el('fundingAddress').textContent = state.address;
  el('fundingSummary').textContent = 'Доступний баланс гаманця — ' + available + ' FLOP.';
  el('fundingInstruction').textContent = instruction;
  const link = el('fundingAction');
  link.textContent = label; link.href = href; link.target = href === faucet ? '_blank' : '_self'; link.rel = 'noreferrer';
  el('paymentProof').hidden = !paid;
  el('paymentProof').textContent = paid ? 'Майнеру зараховано ' + paid.evidence.minerPaid + ' FLOP. Транзакція ' + paid.evidence.txHash : '';
  el('externalSpend').hidden = !!paid;
  el('fundingTarget').textContent = 'Для стейку згодом знадобляться 10 FLOP, мінімальний залишок і комісія. ' + registrationGap(available, target, includesFee);
  el('refreshFunding').textContent = step === 2 ? 'Оновити стан' : 'Перевірити надходження';
}
async function inspect() {
  const data = await action('inspect');
  if (data.profiles.length) {
    show('result', 5);
    el('resultTitle').textContent = 'Знайдено зареєстрований профіль';
    el('explanation').textContent = 'Цей гаманець уже має агента в Testnet. Можна перейти до робочої панелі.';
    rows('outcome', [['Гаманець', state.address], ...data.profiles.flatMap(p => [['Ім’я', p.name], ['DID агента', p.did], ['Статус у мережі', p.status]])]);
    el('tracking').hidden = true;
  } else if (data.needsTopUp || (data.needsTopUp === undefined && data.free === '0')) {
    await funding(data.available ?? data.free, data.minimum, false);
  } else if (data.needsTopUp === undefined) {
    throw Error('Баланс оновлено. Щоб розрахувати комісію в оновленому майстрі, перезапустіть локальний сервер (Ctrl+C, потім npm start) і оновіть сторінку.');
  } else {
    show('profile', 4);
    el('funds').textContent = 'Баланс гаманця: ' + data.free + ' тестових FLOP.';
  }
}
function openImport(derivedAddress = '') {
  importingDid = Boolean(derivedAddress);
  el('importWallet').reset();
  show('importWallet', 0);
  el('importTitle').textContent = importingDid ? 'Ваша адреса FLOP за ключем DID' : 'Підключіть наявний гаманець';
  el('importHelp').textContent = importingDid
    ? 'Перевірте адресу. Введіть ключ цього DID для підпису або зніміть позначку, щоб підключити лише публічну адресу.'
    : 'Додайте ключ підпису до показаної адреси. Браузер перевірить, що ключ належить цьому гаманцю.';
  el('did').value = importingDid ? el('sourceDid').value.trim() : state.did || '';
  el('did').readOnly = importingDid || Boolean(state.address || state.did);
  el('address').value = derivedAddress || state.address || '';
  el('address').readOnly = importingDid || Boolean(state.address);
  el('withPhrase').checked = Boolean(state.address || (importingDid && state.phraseImport));
  el('importOption').hidden = !state.phraseImport || Boolean(state.address);
  togglePhrase();
}
function togglePhrase() {
  const enabled = el('withPhrase').checked;
  el('phraseFields').hidden = el('phraseFields').disabled = !enabled;
  el('address').required = enabled;
  if (!enabled) clearSecrets();
}
function clearSecrets() {
  for (const id of ['seedWords','seedPath','importPassword','importRepeat','restorePassword','restoreFile']) el(id).value = '';
}
window.addEventListener('pagehide', clearSecrets);
el('withPhrase').onchange = togglePhrase;
el('addSigner').onclick = () => openImport();
el('fromDid').onclick = () => {
  el('restoreBackup').reset();
  el('sourceDid').value = state.did || '';
  el('sourceDid').readOnly = Boolean(state.did);
  show('deriveWallet', 0);
};
el('deriveAddress').onsubmit = e => { e.preventDefault(); run('Обчислюємо адресу FLOP…', async () => {
  const crypto = await walletCrypto();
  const did = el('sourceDid').value.trim();
  if (!/^did:key:z[1-9A-HJ-NP-Za-km-z]{46,50}$/.test(did)) throw Error('Введіть повний публічний DID Ed25519, який починається з did:key:z6Mk.');
  const bytes = crypto.base58Decode(did.slice(9));
  if (bytes.length !== 34 || bytes[0] !== 0xed || bytes[1] !== 0x01) throw Error('Цей DID має інший формат ключа. Для гаманця потрібен Ed25519.');
  openImport(crypto.encodeAddress(bytes.subarray(2), 42));
}); };
el('restoreBackup').onsubmit = e => { e.preventDefault(); run('Перевіряємо резервну копію на цьому пристрої…', async () => {
  const file = el('restoreFile').files[0];
  if (!file || file.size > 65536) throw Error('Виберіть JSON-файл резервної копії майстра.');
  const crypto = await walletCrypto();
  let pair, did, address, keyfile;
  try {
    const json = JSON.parse(await file.text());
    if (json.encoding?.version !== '3' || JSON.stringify(json.encoding.content) !== '["pkcs8","ed25519"]' ||
        JSON.stringify(json.encoding.type) !== '["scrypt","xsalsa20-poly1305"]' || typeof json.encoded !== 'string') throw Error();
    pair = new window.polkadotKeyring.Keyring({ type: 'ed25519', ss58Format: 42 }).addFromJson(json);
    pair.decodePkcs8(el('restorePassword').value);
    const proof = window.crypto.getRandomValues(new Uint8Array(32));
    if (!window.polkadotUtil.u8aEq(crypto.decodeAddress(json.address), pair.publicKey) ||
        !crypto.ed25519Verify(proof, pair.sign(proof), pair.publicKey)) throw Error();
    address = pair.address;
    did = 'did:key:z' + crypto.base58Encode(window.polkadotUtil.u8aConcat([0xed, 0x01], pair.publicKey));
    keyfile = { address, encoded: json.encoded, encoding: json.encoding, meta: {} };
  } catch {
    throw Error('Не вдалося відкрити копію Ed25519. Перевірте файл і пароль.');
  } finally {
    pair?.lock();
    el('restorePassword').value = '';
  }
  if (state.did && state.did !== did) throw Error('Ця копія належить іншому DID.');
  await action('wallet', { mode: 'existing', did, address, keyfile });
  el('restoreBackup').reset();
  await load();
  el('notice').textContent = 'DID та гаманець відновлено. Звірте адресу з початковою.';
}); };
async function walletCrypto() {
  for (const [lib, globalName] of [['util','polkadotUtil'],['util-crypto','polkadotUtilCrypto'],['keyring','polkadotKeyring']]) {
    if (window[globalName]) continue;
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/wallet-lib/' + lib + '.js'; script.onload = resolve;
      script.onerror = () => reject(Error('Не вдалося завантажити локальну бібліотеку гаманця.'));
      document.head.append(script);
    });
  }
  const crypto = window.polkadotUtilCrypto;
  if (!await crypto.cryptoWaitReady()) throw Error('Браузер не зміг запустити шифрування.');
  return crypto;
}
async function encryptedImport(address) {
  if (el('importPassword').value !== el('importRepeat').value) throw Error('Паролі не збігаються.');
  const crypto = await walletCrypto();
  const phrase = el('seedWords').value.trim().normalize('NFKD').replace(/\s+/g, ' ');
  const rawSeed = /^(?:0x)?[0-9a-f]{64}$/i.test(phrase);
  if (!rawSeed && !crypto.mnemonicValidate(phrase)) throw Error('Перевірте слова seed-фрази або введіть 32-байтовий Ed25519 seed у форматі hex.');
  const path = el('seedPath').value.trim();
  if (path && rawSeed) throw Error('Для готового Ed25519 seed залиште шлях деривації порожнім.');
  if (path && !path.startsWith('/')) throw Error('Шлях деривації має починатися з /.');
  let expected;
  try { expected = crypto.decodeAddress(address); } catch { throw Error('Введіть публічну адресу гаманця для звірки ключа.'); }
  for (const type of (rawSeed || importingDid ? ['ed25519'] : ['sr25519','ed25519'])) {
    let pair;
    try {
      const ring = new window.polkadotKeyring.Keyring({ type, ss58Format: 42 });
      pair = rawSeed ? ring.createFromUri('0x' + phrase.replace(/^0x/i, '')) : ring.createFromUri(phrase + path);
    }
    catch { continue; }
    try {
      if (window.polkadotUtil.u8aEq(pair.publicKey, expected)) {
        try { return pair.toJson(el('importPassword').value); }
        catch { throw Error('Не вдалося зашифрувати ключ у браузері.'); }
      }
    } finally { pair.lock(); }
  }
  throw Error('Ключ не відповідає показаній адресі. Перевірте початковий ключ і, для seed-фрази, шлях деривації.');
}
el('download').onclick = () => run('Готуємо зашифрований файл…', async () => {
  const key = await action('backup');
  const url = URL.createObjectURL(new Blob([JSON.stringify(key)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'flop-testnet-keystore.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  el('notice').textContent = 'Копію передано на завантаження. Зберігайте пароль окремо.';
});
el('fresh').onclick = () => show('newWallet', 0);
for (const b of document.querySelectorAll('form > .back[type="button"]')) b.onclick = () => {
  clearSecrets();
  b.form.reset();
  if (state.address) { history.replaceState(null, '', '/'); run('Відкриваємо гаманець…', load); }
  else show('choose', 0);
};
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
  const address = el('address').value.trim();
  if (el('withPhrase').checked) {
    let keyfile;
    try { keyfile = await encryptedImport(address); } finally { clearSecrets(); }
    if (state.address) await action('signer', { address, keyfile });
    else await action('wallet', { mode: 'existing', address, did: el('did').value, keyfile });
    history.replaceState(null, '', '/');
    await load();
    el('notice').textContent = 'Зашифрований ключ збережено. Для підпису знадобиться ваш пароль.';
    return;
  }
  await action('wallet', { mode: 'existing', address, did: el('did').value });
  await load();
  await inspect();
}); };
el('inspect').onclick = el('recheck').onclick = () => run('Перевіряємо фіналізовані записи мережі…', inspect);
async function reviewName() {
  preview = await action('preview', { name: el('agentName').value.trim() });
  if (!preview.funded) {
    await funding(preview.available, preview.required, true);
    return;
  }
  show('review', 4);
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
el('change').onclick = () => { preview = null; show('profile', 4); };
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
