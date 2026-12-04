// The PIN is a local screen lock, not encryption or server authentication.
(function (root) {
  // Only a salted PBKDF2 hash of the PIN is stored on the phone (localStorage), never the PIN itself.
  // The high iteration count makes guessing slow if someone copies the stored hash.
  const iterations = 600000;
  const accountKey = 'srca-field-pin-account';
  const pinKey = (account) => 'srca-field-pin:' + account;
  // Salt and hash are kept as hex strings so the record fits in one JSON value.
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const unhex = (value) => new Uint8Array(value.match(/../g).map((pair) => parseInt(pair, 16)));

  // Derives a 256-bit key from the PIN and salt with PBKDF2-SHA256 (Web Crypto).
  // `crypto` is a parameter so the same code runs in the browser and under Node tests (see module.exports).
  async function hash(crypto, pin, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations }, key, 256)));
  }
  async function create(crypto, pin) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return JSON.stringify({ salt, hash: await hash(crypto, pin, salt) });
  }
  // Throws on a malformed record instead of treating it as a wrong PIN, so a corrupted
  // record shows the "could not be checked" message rather than silently locking the user out.
  // The XOR loop compares every character, so timing doesn't reveal how much of the hash matched.
  async function verify(crypto, pin, record) {
    const saved = JSON.parse(record);
    if (!saved || !/^[0-9a-f]{32}$/.test(saved.salt) || !/^[0-9a-f]{64}$/.test(saved.hash)) throw new Error('Invalid PIN record');
    const actual = await hash(crypto, pin, saved.salt);
    let difference = 0;
    for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ saved.hash.charCodeAt(i);
    return difference === 0;
  }
  // sessionStorage marker meaning "this tab already unlocked". It is cleared whenever the app should re-lock.
  // sessionStorage belongs to one tab, so a refresh or moving between /field pages keeps it,
  // while a new tab or a closed browser starts locked.
  const sessionKey = 'srca-field-pin-unlocked';
  // When the app was last hidden (switched away, phone locked). Opening the camera or photo
  // picker also hides the page, so only a long absence locks the app again.
  const awayKey = 'srca-field-pin-away';
  const awayLimit = 15 * 60 * 1000;
  if (typeof module !== 'undefined' && module.exports) module.exports = { create, verify };
  // Everything below needs a page. Under Node only create() and verify() are exported.
  if (!root.document) return;

  const document = root.document;
  const lock = document.getElementById('pin-lock');
  // Pages without the lock screen forget the remembered account and the unlock marker,
  // so whoever signs in next starts locked.
  if (!lock) {
    try {
      root.localStorage.removeItem(accountKey);
      root.sessionStorage.removeItem(sessionKey);
    } catch (_) { /* Storage may be unavailable. */ }
    return;
  }
  const content = document.getElementById('field-content');
  const form = document.getElementById('pin-form');
  const input = document.getElementById('pin-input');
  const confirm = document.getElementById('pin-confirm');
  const confirmField = document.getElementById('pin-confirm-field');
  const error = document.getElementById('pin-error');
  const submit = document.getElementById('pin-submit');
  // inputmode is only a keyboard hint; strip pasted or typed non-digits.
  const digitsOnly = (event) => { event.target.value = event.target.value.replace(/\D/g, ''); };
  input.addEventListener('input', digitsOnly);
  confirm.addEventListener('input', digitsOnly);
  const account = lock.dataset.account;
  // reset: Google re-sign-in approved a PIN reset, so the form asks for a new PIN.
  // record: this account's stored salt+hash JSON on this phone (undefined until a PIN is set).
  let reset = false;
  let record;

  function message(text) { error.textContent = text; error.hidden = false; }
  // True when the app was hidden for longer than awayLimit. Clears the timestamp either way.
  function awayTooLong() {
    let since = NaN;
    try { since = Number(root.sessionStorage.getItem(awayKey)); root.sessionStorage.removeItem(awayKey); } catch (_) { /* Storage may be unavailable. */ }
    return Number.isFinite(since) && since > 0 && Date.now() - since > awayLimit;
  }
  // Hides the app and marks it inert so keyboard and screen-reader users can't reach it behind the lock.
  function showLock() {
    content.hidden = true;
    content.inert = true;
    lock.hidden = false;
    input.value = '';
    confirm.value = '';
    input.focus();
  }
  // One form serves both first-time setup (needs the confirm field) and unlocking.
  function setupMode() {
    const setup = reset || !record;
    document.getElementById('pin-title').textContent = setup ? 'Set up your PIN' : 'Unlock SRCA Field';
    document.getElementById('pin-help').textContent = setup ? 'Choose a 6 to 12 digit PIN for this account on this device.' : 'Enter your PIN to use this app on this device.';
    confirmField.hidden = !setup;
    confirm.required = setup;
    submit.textContent = setup ? 'Set PIN' : 'Unlock';
  }
  // Runs on page load and decides whether to show the lock or unlock automatically.
  // The field_auth / pin_reset / pin_reset_failed flags come from the Google re-sign-in redirect;
  // each is removed from the address bar once read so a refresh doesn't repeat it.
  async function start() {
    try {
      if (!account) throw new Error('missing account');
      root.localStorage.setItem(accountKey, account);
      if (!root.crypto || !root.crypto.subtle || !root.crypto.getRandomValues) throw new Error('unsupported');
      record = root.localStorage.getItem(pinKey(account));
      const url = new URL(root.location.href);
      const returningFromAuth = url.searchParams.has('field_auth') || url.searchParams.has('pin_reset') || url.searchParams.has('pin_reset_failed');
      if (url.searchParams.has('field_auth')) {
        url.searchParams.delete('field_auth');
        root.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
      if (url.searchParams.has('pin_reset_failed')) {
        url.searchParams.delete('pin_reset_failed');
        root.history.replaceState(null, '', url.pathname + url.search + url.hash);
        message('Google reauthentication failed or used a different account. Your PIN was not changed.');
      }
      if (url.searchParams.has('pin_reset')) {
        url.searchParams.delete('pin_reset');
        root.history.replaceState(null, '', url.pathname + url.search + url.hash);
        try {
          const response = await root.fetch('/field/api/pin-reset', { method: 'POST', credentials: 'same-origin' });
          reset = response.ok && (await response.json()).ok === true;
          if (!reset) message('PIN reset was not authorized. Sign in with Google to try again.');
        } catch (_) { message('Connect to the internet and sign in with Google to reset your PIN.'); }
      }
      // Stay unlocked when this tab already unlocked with this account and PIN: after a refresh,
      // a move between /field pages, or a photo upload. Still lock when just back from sign-in,
      // when another window opened this one (it may have copied the marker), or after a long absence.
      const away = awayTooLong();
      if (!returningFromAuth && !away && !root.opener &&
          record && root.sessionStorage.getItem(sessionKey) === account + ':' + record) {
        content.hidden = false;
        content.inert = false;
        lock.hidden = true;
      } else {
        root.sessionStorage.removeItem(sessionKey);
      }
      setupMode();
      if (!lock.hidden) input.focus();
      submit.disabled = false;
    } catch (_) {
      // No secure storage or Web Crypto (for example plain HTTP or an old browser):
      // turn the form off and say why.
      input.disabled = true;
      confirm.disabled = true;
      submit.disabled = true;
      message('PIN lock needs secure browser storage and Web Crypto. Use HTTPS and a supported browser.');
    }
  }
  // localStorage is re-read before and after hashing: if another tab changed the account or PIN
  // in the meantime, abort instead of saving a result based on stale data.
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    if (!/^[0-9]{6,12}$/.test(input.value)) return message('Use 6 to 12 digits.');
    if (root.localStorage.getItem(accountKey) !== account) return message('The signed-in account changed. Reload while online.');
    const setting = reset || !record;
    if (setting && input.value !== confirm.value) return message('PINs do not match.');
    submit.disabled = true;
    try {
      const before = root.localStorage.getItem(pinKey(account));
      if (before !== record) throw new Error('changed');
      if (setting) {
        const next = await create(root.crypto, input.value);
        if (root.localStorage.getItem(pinKey(account)) !== before || root.localStorage.getItem(accountKey) !== account) throw new Error('changed');
        root.localStorage.setItem(pinKey(account), next);
        record = next;
        reset = false;
      } else if (!await verify(root.crypto, input.value, record)) {
        return message('Incorrect PIN. Try again.');
      }
      if (root.localStorage.getItem(pinKey(account)) !== record || root.localStorage.getItem(accountKey) !== account) throw new Error('changed');
      // The page was hidden while hashing, so don't unlock a screen nobody is looking at.
      if (document.hidden) { setupMode(); return; }
      root.sessionStorage.setItem(sessionKey, account + ':' + record);
      input.value = '';
      confirm.value = '';
      lock.hidden = true;
      content.inert = false;
      content.hidden = false;
      document.getElementById('main').focus();
    } catch (_) {
      message('PIN could not be checked or saved. Reload and try again.');
    } finally { submit.disabled = false; }
  });
  // Another tab changed the account or PIN (a null key means storage was cleared): lock again.
  root.addEventListener('storage', (event) => {
    if (event.key === accountKey || event.key === pinKey(account) || event.key === null) {
      root.sessionStorage.removeItem(sessionKey);
      showLock();
      message('Account or PIN changed in another tab. Reload while online.');
    }
  });
  function lockIfAwayTooLong() {
    if (awayTooLong()) {
      root.sessionStorage.removeItem(sessionKey);
      showLock();
    }
  }
  // Restored from the back/forward cache: lock again only after a long absence.
  root.addEventListener('pageshow', (event) => { if (event.persisted) lockIfAwayTooLong(); });
  // Note when the app is hidden; on return, lock only if it was away longer than awayLimit.
  // A quick switch (camera, photo picker, another app for a moment) keeps the app unlocked.
  document.addEventListener('visibilitychange', () => {
    try {
      if (document.hidden) root.sessionStorage.setItem(awayKey, String(Date.now()));
      else lockIfAwayTooLong();
    } catch (_) { /* Storage may be unavailable. */ }
  });
  start();
})(typeof window === 'undefined' ? globalThis : window);
