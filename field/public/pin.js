// The PIN is a local screen lock, not encryption or server authentication.
(function (root) {
  const iterations = 600000;
  const accountKey = 'srca-field-pin-account';
  const pinKey = (account) => 'srca-field-pin:' + account;
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const unhex = (value) => new Uint8Array(value.match(/../g).map((pair) => parseInt(pair, 16)));

  async function hash(crypto, pin, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations }, key, 256)));
  }
  async function create(crypto, pin) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return JSON.stringify({ salt, hash: await hash(crypto, pin, salt) });
  }
  async function verify(crypto, pin, record) {
    const saved = JSON.parse(record);
    if (!saved || !/^[0-9a-f]{32}$/.test(saved.salt) || !/^[0-9a-f]{64}$/.test(saved.hash)) throw new Error('Invalid PIN record');
    const actual = await hash(crypto, pin, saved.salt);
    let difference = 0;
    for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ saved.hash.charCodeAt(i);
    return difference === 0;
  }
  const sessionKey = 'srca-field-pin-unlocked';
  if (typeof module !== 'undefined' && module.exports) module.exports = { create, verify };
  if (!root.document) return;

  const document = root.document;
  const lock = document.getElementById('pin-lock');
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
  let reset = false;
  let record;

  function message(text) { error.textContent = text; error.hidden = false; }
  function showLock() {
    content.hidden = true;
    content.inert = true;
    lock.hidden = false;
    input.value = '';
    confirm.value = '';
    input.focus();
  }
  function setupMode() {
    const setup = reset || !record;
    document.getElementById('pin-title').textContent = setup ? 'Set up your PIN' : 'Unlock SRCA Field';
    document.getElementById('pin-help').textContent = setup ? 'Choose a 6 to 12 digit PIN for this account on this device.' : 'Enter your PIN to use this app on this device.';
    confirmField.hidden = !setup;
    confirm.required = setup;
    submit.textContent = setup ? 'Set PIN' : 'Unlock';
  }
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
      const navigation = root.performance.getEntriesByType('navigation')[0];
      let previous = null;
      try { previous = new URL(document.referrer); } catch (_) { /* Direct entries start locked. */ }
      const internalNavigation = previous && previous.origin === url.origin && /^\/field(?:\/|$)/.test(previous.pathname);
      if (!returningFromAuth && internalNavigation && !root.opener && navigation && navigation.type === 'navigate' &&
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
      input.disabled = true;
      confirm.disabled = true;
      submit.disabled = true;
      message('PIN lock needs secure browser storage and Web Crypto. Use HTTPS and a supported browser.');
    }
  }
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
  root.addEventListener('storage', (event) => {
    if (event.key === accountKey || event.key === pinKey(account) || event.key === null) {
      root.sessionStorage.removeItem(sessionKey);
      showLock();
      message('Account or PIN changed in another tab. Reload while online.');
    }
  });
  root.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      root.sessionStorage.removeItem(sessionKey);
      showLock();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      showLock();
      root.setTimeout(() => { if (document.hidden) root.sessionStorage.removeItem(sessionKey); }, 1000);
    }
  });
  start();
})(typeof window === 'undefined' ? globalThis : window);
