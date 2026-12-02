// SRCA Field app script (kept tiny for slow connections).
(function () {
  // Show the offline banner whenever the phone loses signal.
  const banner = document.getElementById('offline');
  function updateOnline() { if (banner) banner.hidden = navigator.onLine; }
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();

  // Offline support. Service workers only run on HTTPS (or localhost), so on
  // the plain-HTTP Beanstalk URL this quietly does nothing; the queue in
  // outbox.js still works while the page stays open.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/field/sw.js', { scope: '/field/' }).catch(function () {});
    // The worker tells open pages when it has uploaded something in the background.
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'outbox-changed') window.dispatchEvent(new CustomEvent('outbox-changed'));
    });
  }
  // ---------- Account panel (slides in from the right) ----------
  // Opening and closing work without JavaScript (a checkbox and labels).
  // This adds Escape to close, moves focus in and out, and keeps Tab inside.
  const toggle = document.getElementById('acct-toggle');
  const drawer = document.getElementById('acct-drawer');
  if (toggle && drawer) {
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    const controls = () => Array.prototype.filter.call(
      drawer.querySelectorAll('button:not([disabled]), a[href], [tabindex="0"]'),
      (el) => !el.closest('[hidden]'));
    const closeDrawer = () => { toggle.checked = false; toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); };
    toggle.addEventListener('change', () => {
      toggle.setAttribute('aria-expanded', toggle.checked ? 'true' : 'false');
      if (toggle.checked) { const first = controls()[0]; if (first) first.focus(); }
    });
    drawer.querySelectorAll('.drawer-close').forEach((btn) => {
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('role', 'button');
      btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); closeDrawer(); } });
    });
    document.addEventListener('keydown', (e) => {
      if (!toggle.checked) return;
      if (e.key === 'Escape') { closeDrawer(); return; }
      if (e.key !== 'Tab') return;
      const items = controls();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!drawer.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    });
  }

  // ---------- Install app ----------
  // Android and computers (Chrome, Edge, Samsung Internet): the browser hands
  // us an install prompt, and the button opens it. iPhone and iPad: browsers
  // there don't allow that, so the button shows the Share → Add to Home
  // Screen steps. Once installed (opened from the home screen), the row says
  // so instead.
  const installRow = document.getElementById('install-row');
  const installBtn = document.getElementById('install-btn');
  const installHelp = document.getElementById('install-help');
  const installedRow = document.getElementById('installed-row');
  let installPrompt = null;
  const isInstalled = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  const isApple = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const isAppleSafari = isApple && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);

  function showInstallState() {
    if (!installRow) return;
    const installed = isInstalled();
    installRow.hidden = installed;
    installedRow.hidden = !installed;
    if (installed) installHelp.hidden = true;
  }

  function showHelp(html) {
    installHelp.innerHTML = html;
    installHelp.hidden = false;
    installBtn.setAttribute('aria-expanded', 'true');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for our button instead of the browser's mini-bar
    installPrompt = e;
    if (installHelp) installHelp.hidden = true;
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; showInstallState(); });

  if (installBtn) {
    installBtn.addEventListener('click', () => {
      if (installPrompt) {
        const p = installPrompt;
        installPrompt = null; // a prompt can only be used once
        p.prompt();
        p.userChoice.then((choice) => {
          if (choice.outcome === 'accepted') showHelp('Installing… Find <b>SRCA Field</b> on your home screen or in your apps.');
        }).catch(() => {});
        return;
      }
      if (!installHelp.hidden) { installHelp.hidden = true; installBtn.setAttribute('aria-expanded', 'false'); return; }
      if (isAppleSafari) {
        showHelp('To install on this iPhone or iPad:<ol>'
          + '<li>Tap the <b>Share</b> button <svg width="18" height="18" aria-label="(square with an arrow)"><use href="#i-share"/></svg> in Safari\'s toolbar.</li>'
          + '<li>Scroll down and tap <b>Add to Home Screen</b>.</li>'
          + '<li>Tap <b>Add</b>.</li></ol>');
      } else if (isApple) {
        showHelp('On iPhone and iPad, apps can only be installed from <b>Safari</b>. Open this page in Safari, then tap Share → <b>Add to Home Screen</b>.');
      } else {
        showHelp('Open your browser\'s menu (<b>⋮</b>) and choose <b>Install app</b> or <b>Add to Home screen</b>. '
          + 'On a computer, you can also use the install icon at the right end of the address bar.');
      }
    });
  }
  showInstallState();
  if (window.matchMedia) {
    const mq = window.matchMedia('(display-mode: standalone)');
    if (mq.addEventListener) mq.addEventListener('change', showInstallState);
  }

  // ---------- Sign out ----------
  // Signing out needs signal. Events still waiting stay on this phone and
  // upload after the agent signs in again; say so first.
  const signoutForm = document.getElementById('signout-form');
  const signoutNote = document.getElementById('signout-note');
  if (signoutForm && signoutNote) {
    let confirmed = false;
    signoutForm.addEventListener('submit', (e) => {
      if (confirmed) return;
      if (!navigator.onLine) {
        e.preventDefault();
        signoutNote.textContent = 'You need signal to sign out. Your events are safe on this phone.';
        signoutNote.hidden = false;
        return;
      }
      if (!window.SRCAOutbox || !('indexedDB' in window)) return;
      e.preventDefault();
      window.SRCAOutbox.all().then((entries) => {
        if (!entries.length) { confirmed = true; signoutForm.submit(); return; }
        signoutNote.innerHTML = '';
        const p = document.createElement('p');
        p.textContent = entries.length + (entries.length === 1 ? ' event is' : ' events are')
          + ' still waiting to upload. They stay on this phone and upload after you sign in again.';
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'btn';
        go.textContent = 'Sign out anyway';
        go.addEventListener('click', () => { confirmed = true; signoutForm.submit(); });
        signoutNote.append(p, go);
        signoutNote.hidden = false;
        go.focus();
      }, () => { confirmed = true; signoutForm.submit(); });
    });
  }

  if (!window.SRCAOutbox) return;

  // Upload anything waiting whenever the app is opened or the signal comes
  // back. The Add event and Sync pages do their own syncing so they can show
  // progress; every other page does it quietly here.
  const pageSyncs = document.getElementById('event-form') || document.getElementById('sync-btn');
  if (!pageSyncs) {
    const trySync = () => {
      if (!navigator.onLine) return;
      window.SRCAOutbox.sync().then((r) => {
        // Didn't finish: ask the browser to wake the app when the signal is better.
        if (!r.ok && navigator.serviceWorker) {
          navigator.serviceWorker.ready.then((reg) => { if (reg.sync) reg.sync.register('outbox'); }).catch(() => {});
        }
      }).catch(() => {});
    };
    window.addEventListener('online', trySync);
    trySync();
  }

  // The number on the Sync tab: events still waiting on this phone.
  const badge = document.getElementById('tab-count');
  if (badge && 'indexedDB' in window) {
    const count = () => window.SRCAOutbox.all().then((entries) => {
      badge.textContent = entries.length;
      badge.hidden = entries.length === 0;
      badge.setAttribute('aria-label', entries.length + ' waiting');
    }).catch(() => {});
    window.addEventListener('outbox-changed', count);
    count();
  }
})();
