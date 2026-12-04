// SRCA Field: the Home page's "what's on this phone" line.
(function () {
  'use strict';
  var text = document.getElementById('home-status-text');
  if (!text) return;
  if (!window.SRCAOutbox || !('indexedDB' in window)) { text.textContent = 'This browser can\'t save events offline.'; return; }

  // Counts what is on this phone: events waiting, events needing a fix, and conflicts awaiting staff review.
  function show() {
    return Promise.all([SRCAOutbox.all(), SRCAOutbox.conflicts()]).then(function (data) {
      var entries = data[0];
      var conflicts = data[1].length;
      var bad = entries.filter(function (e) { return e.status === 'error'; }).length;
      var waiting = entries.length - bad;
      var parts = [];
      if (waiting) parts.push(waiting + (waiting === 1 ? ' event' : ' events') + ' waiting to upload' + (navigator.onLine ? '.' : ' (no signal now).'));
      if (bad) parts.push(bad + ' need' + (bad === 1 ? 's' : '') + ' fixing.');
      if (conflicts) parts.push(conflicts + (conflicts === 1 ? ' conflict needs' : ' conflicts need') + ' staff review.');
      if (!parts.length) parts.push('All events uploaded.');
      return SRCAOutbox.getMeta('lastSync').then(function (at) {
        text.textContent = parts.join(' ');
        text.className = 'status-line ' + (entries.length || conflicts ? 'off' : 'ok');
        if (at) {
          var d = new Date(at);
          text.textContent += ' Last synced ' + d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + '.';
        }
      });
    }).catch(function () { text.textContent = 'Couldn\'t read this phone\'s saved events.'; });
  }

  // ---------- "Saved" message after Add event ----------
  var savedBox = document.getElementById('saved-msg');
  var savedText = document.getElementById('saved-text');
  try {
    var msg = sessionStorage.getItem('srca-saved');
    if (msg) {
      sessionStorage.removeItem('srca-saved');
      savedText.textContent = msg;
      savedBox.hidden = false;
      savedBox.focus();
    }
  } catch (err) { /* private mode */ }

  // When an upload finishes (here or in the background), say SRCA has it.
  // Receipts are kept on the phone when an upload finishes (here or in the background worker); show them once, then clear them.
  function showReceipts() {
    if (document.hidden) return;
    SRCAOutbox.takeReceipts().then(function (receipts) {
      if (!receipts.length) return;
      savedText.textContent = receipts.length === 1
        ? 'Event received by SRCA.'
        : receipts.length + ' events received by SRCA.';
      if (receipts.some(function (r) { return r.photoRejected; })) savedText.textContent += ' Some photos were not accepted.';
      savedBox.hidden = false;
    }).catch(function () {});
  }

  window.addEventListener('outbox-changed', function () { show(); showReceipts(); });
  document.addEventListener('visibilitychange', showReceipts);
  showReceipts();
  window.addEventListener('online', show);
  window.addEventListener('offline', show);
  show();
})();
