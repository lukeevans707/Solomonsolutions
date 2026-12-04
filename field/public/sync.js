// SRCA Field: the Sync page. Uploads events waiting on this phone and
// downloads people for offline search. It never tries without a connection.
(function () {
  'use strict';
  if (!window.SRCAOutbox || !('indexedDB' in window)) {
    document.getElementById('net-status').textContent = 'This phone\'s browser is too old to save events offline.';
    return;
  }

  var net = document.getElementById('net-status');
  var btn = document.getElementById('sync-btn');
  var result = document.getElementById('sync-result');
  var lastSync = document.getElementById('last-sync');
  var contactsInfo = document.getElementById('contacts-info');
  var signinBox = document.getElementById('signin-box');
  var summary = document.getElementById('queue-summary');
  var list = document.getElementById('queue-list');
  var busy = false;
  // Events that already exist on the server and can be downloaded for offline editing (from the last sync).
  var available = [];

  // Formats an ISO timestamp for display; null when it is missing or invalid.
  function when(iso) {
    if (!iso) return null;
    var d = new Date(iso);
    if (isNaN(d)) return null;
    return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  // Sync needs a connection and only one run at a time, so the button follows both.
  function showNet() {
    if (navigator.onLine) {
      net.textContent = 'Online. You can sync now.';
      net.className = 'status-line ok';
    } else {
      net.textContent = 'No signal. Sync will be ready when you\'re back online.';
      net.className = 'status-line off';
    }
    btn.disabled = busy || !navigator.onLine;
  }

  function showFacts() {
    return Promise.all([SRCAOutbox.getMeta('lastSync'), SRCAOutbox.allContacts(), SRCAOutbox.getMeta('contactsAt')])
      .then(function (r) {
        lastSync.textContent = when(r[0]) || 'Never on this phone';
        var n = r[1].length;
        contactsInfo.textContent = n
          ? n + (n === 1 ? ' person' : ' people') + (r[2] ? ' (downloaded ' + when(r[2]) + ')' : '')
          : 'None yet. Sync to download them.';
      }).catch(function () {});
  }

  function chip(kind, text) {
    var s = document.createElement('span');
    s.className = 'chip ' + (kind === 'ok' ? 'ok' : 'rev');
    s.innerHTML = '<svg width="14" height="14" aria-hidden="true"><use href="#' + (kind === 'ok' ? 'ok' : 'rev') + '"/></svg>';
    s.appendChild(document.createTextNode(text)); // status is always icon + words, never colour alone
    return s;
  }

  // Lists events still in this phone's outbox. Entries in 'error' need a person to fix them;
  // the rest are waiting or still uploading photos.
  function showQueue() {
    return SRCAOutbox.all().then(function (entries) {
      list.innerHTML = '';
      var bad = entries.filter(function (e) { return e.status === 'error'; }).length;
      var waiting = entries.length - bad;
      var parts = [];
      if (waiting) parts.push(waiting + (waiting === 1 ? ' event' : ' events') + ' waiting to upload.');
      if (bad) parts.push(bad + (bad === 1 ? ' event needs' : ' events need') + ' attention before upload can finish.');
      summary.textContent = parts.length ? parts.join(' ') : 'Nothing waiting. Everything has uploaded.';

      entries.forEach(function (entry) {
        var d = entry.data || {};
        var li = document.createElement('li');
        var title = document.createElement('div');
        title.className = 'outbox-title';
        var b = document.createElement('b');
        b.textContent = d.typeLabel || d.site || 'Event';
        var date = document.createElement('span');
        date.className = 'hint';
        date.textContent = [d.date, d.site && d.typeLabel ? d.site : ''].filter(Boolean).join(' · ');
        title.append(b, date);
        li.appendChild(title);

        var people = (d.contactNames || []).concat((d.newContacts || []).map(function (p) {
          return typeof p === 'string' ? p : (p.first + ' ' + (p.last || '')).trim();
        }));
        if (people.length) {
          var who = document.createElement('span');
          who.className = 'hint';
          who.textContent = 'With ' + people.join(', ');
          li.appendChild(who);
        }

        if (entry.status === 'error') {
          li.appendChild(chip('rev', entry.conflict ? 'Conflict; photo needs attention' : 'Needs fixing'));
          var ul = document.createElement('ul');
          (entry.errors || []).forEach(function (msg) { var x = document.createElement('li'); x.textContent = msg; ul.appendChild(x); });
          li.appendChild(ul);
          // An event never sent and not an edit of a shared event can be reopened in the form to fix.
          // An update to an existing shared event can't, so the person is pointed to staff.
          if (!entry.sent && !d.eventId) {
            var fix = document.createElement('a');
            fix.className = 'btn';
            fix.href = '/field/events/new?fix=' + encodeURIComponent(entry.clientId);
            fix.textContent = 'Open to fix';
            li.appendChild(fix);
          } else if (!entry.sent && d.eventId) {
            var help = document.createElement('p');
            help.textContent = 'This older update remains on this phone. Contact staff for help uploading it.';
            li.appendChild(help);
          }
        } else {
          var left = (entry.photos || []).filter(function (p) { return !p.uploaded; }).length;
          var isPaused = SRCAOutbox.isPaused() || !navigator.onLine;
          var state = isPaused
            ? (entry.sent ? 'Paused: ' + left + ' photo' + (left === 1 ? '' : 's') + ' left; resumes when you have signal' : 'Paused; resumes when you have signal')
            : (entry.sent ? 'Uploading photos (' + left + ' left)' : 'Waiting to upload');
          li.appendChild(chip('rev', entry.conflict ? 'Conflict: ' + state.charAt(0).toLowerCase() + state.slice(1) : state));
        }
        list.appendChild(li);
      });
    });
  }

  // Shows shared events already downloaded to this phone for offline editing,
  // and conflicts the server reported back for staff review.
  function showShared() {
    return Promise.all([SRCAOutbox.allEvents(), SRCAOutbox.conflicts()]).then(function (rows) {
      var shared = document.getElementById('shared-list');
      shared.innerHTML = '';
      document.getElementById('shared-empty').hidden = rows[0].length > 0;
      rows[0].forEach(function (event) {
        var li = document.createElement('li');
        var link = document.createElement('a');
        link.className = 'btn';
        link.href = '/field/events/new?edit=' + encodeURIComponent(event.eventId);
        link.textContent = 'Edit ' + [event.data.eventType, event.data.date].filter(Boolean).join(' · ');
        li.appendChild(link);
        shared.appendChild(li);
      });
      var summary = document.getElementById('conflicts-summary');
      summary.textContent = rows[1].length
        ? rows[1].length + ' event(s) need staff review.'
        : 'No conflicts reported on this phone.';
      var existing = document.getElementById('conflicts-list');
      existing.innerHTML = '';
      rows[1].forEach(function (receipt) {
        var li = document.createElement('li');
        var label = document.createElement('span');
        label.textContent = [receipt.date, receipt.site].filter(Boolean).join(' · ') || receipt.eventId;
        li.appendChild(label);
        existing.appendChild(li);
      });
    });
  }
  // Lists events from the last sync that can be downloaded. A failed download leaves any copy
  // already on the phone untouched, which is what the message tells the person.
  function showAvailable() {
    var list = document.getElementById('available-list');
    var status = document.getElementById('available-status');
    list.innerHTML = '';
    status.textContent = available.length ? 'Choose an event to save or update its offline copy.' : 'No available events found.';
    available.forEach(function (event) {
      var li = document.createElement('li');
      var label = document.createElement('span');
      label.textContent = [event.summary.eventType, event.summary.date].filter(Boolean).join(' · ') || 'Event';
      var button = document.createElement('button');
      button.className = 'btn';
      button.type = 'button';
      button.textContent = 'Download for offline editing';
      button.disabled = !navigator.onLine;
      button.addEventListener('click', function () {
        button.disabled = true;
        status.textContent = 'Downloading ' + label.textContent + '…';
        SRCAOutbox.downloadEvent(event.eventId).then(function () {
          status.textContent = label.textContent + ' saved on this phone.';
          return showShared();
        }).catch(function (err) {
          if (err && err.signin) signinBox.hidden = false;
          status.textContent = 'Could not download ' + label.textContent + '. Any saved copy remains on this phone. Sync and try again.';
        }).then(function () { button.disabled = !navigator.onLine; });
      });
      li.append(label, button);
      list.appendChild(li);
    });
  }
  function refresh() { showNet(); return Promise.all([showQueue(), showFacts(), showShared()]); }


  // `busy` stops overlapping syncs: both the button and the 'online' event can start one.
  function syncNow() {
    if (busy) return Promise.resolve();
    if (!navigator.onLine) { showNet(); return Promise.resolve(); } // never try with no signal
    busy = true;
    showNet();
    btn.textContent = 'Syncing…';
    result.textContent = '';
    signinBox.hidden = true;
    return SRCAOutbox.fullSync().then(function (r) {
      if (r.offline) { result.textContent = 'No signal. Nothing was sent.'; return; }
      if (r.signin) { signinBox.hidden = false; result.textContent = 'Not synced: please sign in again.'; return; }
      var bits = [];
      bits.push(r.sent ? r.sent + (r.sent === 1 ? ' event' : ' events') + ' uploaded.' : 'No new events to upload.');
      if (!r.ok) bits.push('Some events couldn\'t upload yet. They\'ll try again.');
      if (r.contactsFailed) bits.push('People couldn\'t be downloaded. Try again soon.');
      else if (typeof r.contacts === 'number') bits.push(r.contacts + (r.contacts === 1 ? ' person' : ' people') + ' downloaded.');
      if (r.eventsFailed) {
        available = [];
        showAvailable();
        bits.push('Shared event list couldn\'t be loaded. Saved copies remain on this phone.');
      } else if (Array.isArray(r.events) && navigator.onLine) {
        available = r.events;
        showAvailable();
      }
      result.textContent = bits.join(' ');
      SRCAOutbox.takeReceipts().catch(function () {}); // the upload count above already said so
    }, function () {
      result.textContent = 'Sync didn\'t finish. Check your signal and try again.';
    }).then(function () {
      busy = false;
      btn.textContent = 'Sync now';
      return refresh();
    });
  }

  // Regaining signal syncs automatically; losing it clears the download list because downloads can't work offline.
  btn.addEventListener('click', syncNow);
  window.addEventListener('online', function () { showNet(); syncNow(); });
  window.addEventListener('offline', function () { available = []; showAvailable(); showNet(); });
  // The outbox changed elsewhere in the app. Redraw now unless a sync is running (it redraws when it finishes).
  window.addEventListener('outbox-changed', function () { if (!busy) { showQueue(); showShared(); } });

  // Opening Sync with signal syncs straight away; without signal it just shows what's waiting.
  refresh().then(function () { if (navigator.onLine) return syncNow(); });
})();
