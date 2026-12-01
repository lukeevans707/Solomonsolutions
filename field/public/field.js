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
  // Upload anything waiting whenever the app is opened or the signal comes
  // back. The visit page does its own syncing (visit.js) so it can show progress.
  if (window.SRCAOutbox && !document.getElementById('visit-form')) {
    const trySync = () => { if (navigator.onLine) window.SRCAOutbox.sync().catch(() => {}); };
    window.addEventListener('online', trySync);
    trySync();
  }

  // Event form: default the date to today on this phone.
  const dateInput = document.querySelector('[data-default-today]');
  if (dateInput && !dateInput.value) {
    const now = new Date();
    dateInput.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }

  // Event form: show only the number fields that match the event type.
  const type = document.getElementById('entryType');
  if (type) {
    const blocks = document.querySelectorAll('[data-for-type]');
    const sync = () => blocks.forEach((el) => { el.hidden = !el.dataset.forType.split(' ').includes(type.value); });
    type.addEventListener('change', sync);
    sync();
  }

  // Event form: fill GPS from the phone. Works offline (uses the GPS chip).
  const gpsBtn = document.getElementById('gps-btn');
  if (gpsBtn) {
    const status = document.getElementById('gps-status');
    const lat = document.getElementById('lat');
    const lng = document.getElementById('lng');
    gpsBtn.addEventListener('click', () => {
      if (!('geolocation' in navigator)) { status.textContent = 'This phone cannot share its location.'; return; }
      status.textContent = 'Finding your location…';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          lat.value = pos.coords.latitude.toFixed(5);
          lng.value = pos.coords.longitude.toFixed(5);
          status.textContent = 'Location added (accurate to about ' + Math.round(pos.coords.accuracy) + ' m).';
        },
        () => { status.textContent = 'Could not get your location. You can still save the event.'; },
        { enableHighAccuracy: true, timeout: 15000 }
      );
    });
  }
})();
