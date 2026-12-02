// SRCA Field: the Home page's "what's on this phone" line.
(function () {
  'use strict';
  var text = document.getElementById('home-status-text');
  if (!text) return;
  if (!window.SRCAOutbox || !('indexedDB' in window)) { text.textContent = 'This browser can\'t save events offline.'; return; }

  function show() {
    return SRCAOutbox.all().then(function (entries) {
      var bad = entries.filter(function (e) { return e.status === 'error'; }).length;
      var waiting = entries.length - bad;
      var parts = [];
      if (waiting) parts.push(waiting + (waiting === 1 ? ' event' : ' events') + ' waiting to upload' + (navigator.onLine ? '.' : ' (no signal now).'));
      if (bad) parts.push(bad + ' need' + (bad === 1 ? 's' : '') + ' fixing.');
      if (!parts.length) parts.push('All events uploaded.');
      return SRCAOutbox.getMeta('lastSync').then(function (at) {
        text.textContent = parts.join(' ');
        text.className = 'status-line ' + (entries.length ? 'off' : 'ok');
        if (at) {
          var d = new Date(at);
          text.textContent += ' Last synced ' + d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + '.';
        }
      });
    }).catch(function () { text.textContent = 'Couldn\'t read this phone\'s saved events.'; });
  }

  window.addEventListener('outbox-changed', show);
  window.addEventListener('online', show);
  window.addEventListener('offline', show);
  show();
})();
