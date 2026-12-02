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
  if (!window.SRCAOutbox) return;

  // Upload anything waiting whenever the app is opened or the signal comes
  // back. The Add event and Sync pages do their own syncing so they can show
  // progress; every other page does it quietly here.
  const pageSyncs = document.getElementById('event-form') || document.getElementById('sync-btn');
  if (!pageSyncs) {
    const trySync = () => { if (navigator.onLine) window.SRCAOutbox.sync().catch(() => {}); };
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
