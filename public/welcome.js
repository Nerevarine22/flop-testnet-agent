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
  showFaucetClaim(state.faucetClaim);
  el('walletTools').hidden = el('toolLinks').hidden = !state.address;
  el('faucetPrompt').textContent = 'Перевір умови крана FLOP Testnet для адреси ' + state.address + ' командою npm run faucet' +
    (state.faucetProfile ? ' з параметром --profile для папки ' + state.faucetProfile : ' для активного профілю') +
    '. Покажи суму за правилами крана. Подай один запит після мого підтвердження та перевір фіналізацію.';
  el('backup').hidden = !state.wizardKey;
  el('toolLinks').querySelector('a').hidden = !state.wizardKey;
  el('exportSeed').hidden = !state.did?.startsWith('did:key:z6Mk');
  if (['#backup','#agentFaucet'].includes(location.hash) && state.address)
    requestAnimationFrame(() => el(location.hash.slice(1)).scrollIntoView());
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
  const faucet = '#agentFaucet';
  let step, title, instruction, label, href;
  if (paid) {
    step = 3; title = 'Оплату підтверджено. Перевірте умови крана';
    instruction = 'Якщо цей гаманець уже отримував стартову видачу, кран перевірить витрату й 24-годинний інтервал для поповнення на 10 FLOP. Якщо ви поповнили гаманець самостійно й звертаєтеся вперше, стартова видача становить 1 FLOP. Запит можна подати на сайті або через агента.';
    label = 'Отримати FLOP у майстрі →'; href = faucet;
  } else if (!orders || pending) {
    step = 2; title = 'Перевірте оплату завдання';
    instruction = pending ? 'У вас уже є замовлення. Відкрийте його і перевірте платіж. Після фіналізації поверніться до майстра.' :
      'Не вдалося прочитати історію оплат. Перевірте попереднє замовлення перед новою оплатою.';
    label = 'Відкрити мої замовлення →'; href = '/orders#history';
  } else if (available === '0') {
    step = 1; title = 'Отримайте стартовий 1 FLOP';
    instruction = 'У розділі крана перевірте адресу та підпишіть запит. Після видачі оновіть баланс.';
    label = 'Отримати FLOP у майстрі →'; href = faucet;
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
  link.textContent = label; link.href = href; link.target = '_self'; link.rel = 'noreferrer';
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
  for (const id of ['seedWords','seedPath','importPassword','importRepeat','restorePassword','restoreFile','exportPassword','faucetPassword']) el(id).value = '';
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
    const ring = new window.polkadotKeyring.Keyring({ type: 'ed25519', ss58Format: 42 });
    const password = el('restorePassword').value;
    if (Object.hasOwn(json, 'seed')) {
      if (typeof json.seed !== 'string' || !/^(0x)?[0-9a-f]{64}$/i.test(json.seed)) throw Error();
      if (password.length < 8) throw new RangeError();
      pair = ring.createFromUri('0x' + json.seed.replace(/^0x/i, ''));
      keyfile = pair.toJson(password);
    } else {
      if (json.encoding?.version !== '3' || JSON.stringify(json.encoding.content) !== '["pkcs8","ed25519"]' ||
        JSON.stringify(json.encoding.type) !== '["scrypt","xsalsa20-poly1305"]' || typeof json.encoded !== 'string') throw Error();
      pair = ring.addFromJson(json);
      pair.decodePkcs8(password);
      keyfile = { address: pair.address, encoded: json.encoded, encoding: json.encoding, meta: {} };
    }
    const proof = window.crypto.getRandomValues(new Uint8Array(32));
    if (!window.polkadotUtil.u8aEq(crypto.decodeAddress(json.address), pair.publicKey) ||
        !crypto.ed25519Verify(proof, pair.sign(proof), pair.publicKey)) throw Error();
    address = pair.address;
    did = 'did:key:z' + crypto.base58Encode(window.polkadotUtil.u8aConcat([0xed, 0x01], pair.publicKey));
  } catch (error) {
    if (error instanceof RangeError && el('restorePassword').value.length < 8) throw Error('Для нового локального гаманця задайте пароль від 8 символів.');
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
function downloadJson(data, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
el('exportSeed').onsubmit = e => { e.preventDefault(); run('Відкриваємо ключ у браузері…', async () => {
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
    el('exportStatus').textContent = 'Файл з відкритим seed передано на завантаження.';
    el('notice').textContent = '';
  } catch { el('exportStatus').textContent = 'Не вдалося відновити спільний ключ DID і гаманця. Перевірте пароль та тип ключа Ed25519.'; el('notice').textContent = ''; }
  finally { clear?.fill(0); pair?.lock(); el('exportPassword').value = ''; }
}); };
el('download').onclick = () => run('Готуємо зашифрований файл…', async () => {
  downloadJson(await action('backup'), 'flop-testnet-keystore.json');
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
let faucetDraft;
function showFaucetClaim(row) {
  state.faucetClaim = row;
  faucetDraft = null;
  el('faucetForm').reset();
  el('faucetForm').hidden = true;
  el('getFaucet').hidden = !!row?.pending || state.signer === 'external';
  el('faucetSigner').hidden = state.signer !== 'external' || !!row?.pending;
  el('checkFaucet').hidden = !row?.pending;
  el('faucetTx').hidden = !row?.txHash;
  if (row?.txHash) el('faucetTx').href = 'https://testnet.flopscan.io/transactions/' + encodeURIComponent(row.txHash);
  const status = {
    finalized: 'Кран підтвердив фіналізацію переказу. Можна перевірити баланс.',
    included: 'Переказ включено в блок. Очікуємо фіналізацію.',
    accepted: 'Кран прийняв запит. Перевірте статус переказу.',
    refused: 'Кран відхилив запит.',
    unknown: 'Результат ще невідомий. Перевірте збережений запит.'
  };
  const message = row ? [status[row.status], row.amount ? 'Сума — ' + row.amount + ' FLOP.' : '',
    row.detail, row.nextAt ? 'Наступна спроба — ' + new Date(row.nextAt).toLocaleString('uk-UA') + '.' : ''].filter(Boolean).join(' ') :
    state.signer === 'external' ? 'Для запиту потрібен підпис цього гаманця.' : '';
  el('faucetStatus').textContent = message;
}
function faucetAction(message, fn) {
  return run(message, async () => {
    el('faucetStatus').textContent = message;
    try { await fn(); }
    catch (error) {
      showFaucetClaim(state.faucetClaim);
      el('faucetStatus').textContent = error.message + ' Оновіть умови або перевірте збережений запит.';
    } finally { el('notice').textContent = ''; }
  });
}
el('getFaucet').onclick = () => faucetAction('Перевіряємо умови крана…', async () => {
  const draft = await action('faucet-preview');
  if (draft.previous) return showFaucetClaim(draft.previous);
  faucetDraft = draft;
  const t = draft.terms;
  rows('faucetTerms', [['Гаманець-отримувач', draft.address], ['Перша видача', t.first + ' FLOP'],
    ['Поповнення після підтвердженої витрати', t.refill + ' FLOP'], ['Між видачами', (t.cooldown / 3600) + ' год']]);
  el('faucetForm').hidden = false; el('getFaucet').hidden = true;
  el('faucetUnlock').hidden = state.signer === 'legacy';
  el('faucetPassword').required = state.signer !== 'legacy';
  el('faucetStatus').textContent = 'Кран визначить доступну суму за історією цього гаманця.';
});
el('cancelFaucet').onclick = () => showFaucetClaim(state.faucetClaim);
el('faucetSigner').onclick = () => { openImport(); el('importWallet').scrollIntoView(); };
el('faucetForm').onsubmit = e => {
  e.preventDefault();
  if (!faucetDraft) return;
  faucetAction('Подаємо один підписаний запит…', async () => {
    const { nonce, address } = faucetDraft;
    const password = el('faucetPassword').value;
    el('faucetPassword').value = '';
    showFaucetClaim(await action('faucet-submit', { address, nonce, password, confirm: true }));
  });
};
el('checkFaucet').onclick = () => faucetAction('Перевіряємо збережений запит…', async () => {
  showFaucetClaim(await action('faucet-check', { nonce: state.faucetClaim.nonce }));
});
run('Відкриваємо локальні налаштування…', load);
