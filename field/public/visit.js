// SRCA Field: the visit form, made to work offline.
// Without this script the form still works as a plain post (see field/router.js).
// With it, Save puts the visit in the phone's queue (outbox.js) instead, so
// it is never lost to a dropped connection, and uploads happen in the background.
(function () {
  'use strict';

  var form = document.getElementById('visit-form');
  if (!form) return;

  var MAX_PHOTOS = 5;
  var MAX_EDGE = 1280; // px on the long side: sharp on a phone or laptop, ~100-200 KB per photo
  var canQueue = 'indexedDB' in window && window.SRCAOutbox && window.Blob;

  var clientIdInput = document.getElementById('clientId');
  var errorsBox = document.getElementById('form-errors');
  var errorsList = document.getElementById('form-errors-list');
  var savedBox = document.getElementById('saved-msg');
  var savedText = document.getElementById('saved-text');

  // ---------- Show only the checklists the agent ticked ----------
  var toggles = form.querySelectorAll('[data-checklist-toggle]');
  function showChecklists() {
    toggles.forEach(function (t) {
      form.querySelector('[data-checklist="' + t.value + '"]').hidden = !t.checked;
    });
  }
  toggles.forEach(function (t) { t.addEventListener('change', showChecklists); });
  showChecklists();

  if (!canQueue) return; // very old browser: keep the plain form post

  // The HTML may come from the service worker's cache, so the client ID the
  // server put in it could be shared by many visits. Always make a new one here.
  clientIdInput.value = SRCAOutbox.newId();

  // ---------- Photos: shrink on the phone before they're stored or sent ----------
  var photos = []; // [{ id, blob, url }]
  var photoField = document.getElementById('photo-field');
  var photoInput = document.getElementById('photos');
  var thumbs = document.getElementById('thumbs');
  photoField.hidden = false;

  // Draw the photo smaller on a canvas and re-encode it. A 4 MB camera photo
  // becomes ~150 KB: that's the difference between seconds and many minutes
  // on slow 3G, and it saves the agent's prepaid data.
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        // WebP is smallest. Browsers that can't make WebP quietly return PNG
        // (much bigger), so check the type and use JPEG instead.
        canvas.toBlob(function (webp) {
          if (webp && webp.type === 'image/webp') return resolve(webp);
          canvas.toBlob(function (jpeg) { return jpeg ? resolve(jpeg) : reject(new Error('encode')); }, 'image/jpeg', 0.72);
        }, 'image/webp', 0.7);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  function renderThumbs() {
    thumbs.innerHTML = '';
    photos.forEach(function (p, i) {
      var li = document.createElement('li');
      var img = document.createElement('img');
      img.src = p.url;
      img.alt = 'Photo ' + (i + 1);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.textContent = 'Remove';
      btn.setAttribute('aria-label', 'Remove photo ' + (i + 1));
      btn.addEventListener('click', function () {
        URL.revokeObjectURL(p.url);
        photos.splice(i, 1);
        renderThumbs();
        photoInput.focus();
      });
      var size = document.createElement('span');
      size.className = 'hint';
      size.textContent = Math.max(1, Math.round(p.blob.size / 1024)) + ' KB';
      li.append(img, size, btn);
      thumbs.appendChild(li);
    });
    photoInput.disabled = photos.length >= MAX_PHOTOS;
  }

  function addPhoto(blob, id) {
    photos.push({ id: id || SRCAOutbox.newId(), blob: blob, url: URL.createObjectURL(blob) });
  }

  photoInput.addEventListener('change', function () {
    var files = Array.prototype.slice.call(photoInput.files, 0, MAX_PHOTOS - photos.length);
    var hint = document.getElementById('photo-hint');
    hint.textContent = 'Shrinking photos…';
    // One at a time keeps memory low on cheap phones.
    files.reduce(function (chain, f) {
      return chain.then(function () { return shrink(f).then(function (b) { addPhoto(b); }); });
    }, Promise.resolve()).then(function () {
      hint.textContent = 'Photos are shrunk on this phone to save data.';
    }, function () {
      hint.textContent = 'One photo couldn\'t be read. Try taking it again.';
    }).then(function () {
      photoInput.value = '';
      renderThumbs();
    });
  });

  // ---------- Read and check the form ----------
  function readForm() {
    var fd = new FormData(form);
    var answers = {};
    fd.forEach(function (v, k) { if (k.indexOf('a_') === 0) answers[k.slice(2)] = v; });
    return {
      clientId: clientIdInput.value,
      date: fd.get('date') || '',
      site: (fd.get('site') || '').trim(),
      projectId: fd.get('projectId') || '',
      checks: fd.getAll('checks'),
      answers: answers,
      note: (fd.get('note') || '').trim(),
      lat: fd.get('lat') || '',
      lng: fd.get('lng') || '',
      photoConsent: fd.get('photoConsent') === 'true',
      storyConsent: fd.get('storyConsent') === 'true',
      guardianConsent: fd.get('guardianConsent') === 'true',
      consentBy: (fd.get('consentBy') || '').trim(),
      recordedAt: new Date().toISOString(),
    };
  }

  // Same rules as validateVisit() on the server, so agents find problems
  // while they're still standing at the site, not days later after upload.
  function check(v) {
    var errors = [];
    if (!v.date) errors.push('Enter the date of the visit.');
    if (!v.site) errors.push('Enter the school, site or family you visited.');
    if (!v.checks.length) errors.push('Choose at least one checklist: WASH or schooling.');
    var left = 0;
    v.checks.forEach(function (key) {
      form.querySelectorAll('[data-checklist="' + key + '"] .q').forEach(function (q) {
        if (!q.querySelector('input:checked')) left += 1;
      });
    });
    if (left) errors.push('Answer every checklist question (' + left + ' left). Use "Not checked" if you couldn\'t see it.');
    if ((v.photoConsent || v.storyConsent || v.guardianConsent) && !v.consentBy) errors.push('Write the names of the people who gave consent.');
    return errors;
  }

  function showErrors(errors) {
    errorsList.innerHTML = '';
    errors.forEach(function (e) {
      var li = document.createElement('li');
      li.textContent = e;
      errorsList.appendChild(li);
    });
    errorsBox.hidden = errors.length === 0;
    if (errors.length) errorsBox.focus();
  }

  function resetForm() {
    form.reset();
    photos.forEach(function (p) { URL.revokeObjectURL(p.url); });
    photos = [];
    renderThumbs();
    clientIdInput.value = SRCAOutbox.newId();
    document.getElementById('lat').value = '';
    document.getElementById('lng').value = '';
    document.getElementById('gps-status').textContent = 'Optional. Works without signal.';
    var d = document.getElementById('date');
    var now = new Date();
    d.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    showChecklists();
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = readForm();
    var errors = check(v);
    showErrors(errors);
    if (errors.length) return;

    var btn = document.getElementById('save-btn');
    btn.disabled = true;
    SRCAOutbox.add(v, photos.map(function (p) { return { id: p.id, blob: p.blob }; }))
      .then(function () {
        resetForm();
        receivedCount = 0;
        hasRejectedPhotos = false;
        savedText.textContent = navigator.onLine
          ? 'Visit saved on this phone. Uploading now…'
          : 'Visit saved on this phone. It will upload when you have signal.';
        savedBox.hidden = false;
        savedBox.focus();
        return renderOutbox().then(syncNow);
      })
      .catch(function () {
        showErrors(['This phone couldn\'t save the visit. Check it has free storage space, then try again.']);
      })
      .then(function () { btn.disabled = false; });
  });

  // ---------- The queue panel ----------
  var outbox = document.getElementById('outbox');
  var list = document.getElementById('outbox-list');
  var summary = document.getElementById('outbox-summary');
  var syncBtn = document.getElementById('outbox-sync');
  var receivedCount = 0;
  var hasRejectedPhotos = false;

  function showReceipts() {
    if (document.hidden) return Promise.resolve();
    return SRCAOutbox.takeReceipts().then(function (receipts) {
      if (!receipts.length) return;
      receivedCount += receipts.length;
      hasRejectedPhotos = hasRejectedPhotos || receipts.some(function (receipt) { return receipt.photoRejected; });
      savedText.textContent = receivedCount === 1
        ? 'Visit received by SRCA. Staff will review it.'
        : receivedCount + ' visits received by SRCA. Staff will review them.';
      if (hasRejectedPhotos) savedText.textContent += ' Some photos were not accepted.';
      savedBox.hidden = false;
    });
  }

  function refreshOutbox() {
    return renderOutbox().then(showReceipts);
  }

  function chip(kind, text) {
    var s = document.createElement('span');
    s.className = 'chip ' + (kind === 'ok' ? 'ok' : 'rev');
    s.innerHTML = '<svg width="14" height="14" aria-hidden="true"><use href="#' + (kind === 'ok' ? 'ok' : 'rev') + '"/></svg>';
    s.appendChild(document.createTextNode(text)); // status is always icon + words, never colour alone
    return s;
  }

  function renderOutbox() {
    return SRCAOutbox.all().then(function (entries) {
      outbox.hidden = entries.length === 0;
      list.innerHTML = '';
      var bad = entries.filter(function (e) { return e.status === 'error'; }).length;
      var waiting = entries.length - bad;
      var parts = [];
      if (waiting) parts.push(waiting + (waiting === 1 ? ' visit' : ' visits') + ' waiting to upload' + (navigator.onLine ? '.' : ' (no signal now).'));
      if (bad) parts.push(bad + ' need fixing.');
      summary.textContent = parts.join(' ');

      entries.forEach(function (entry) {
        var li = document.createElement('li');
        var title = document.createElement('div');
        title.className = 'outbox-title';
        var b = document.createElement('b');
        b.textContent = entry.data.site;
        var date = document.createElement('span');
        date.className = 'hint';
        date.textContent = entry.data.date;
        title.append(b, date);
        li.appendChild(title);

        if (entry.status === 'error') {
          li.appendChild(chip('rev', 'Needs fixing'));
          var ul = document.createElement('ul');
          entry.errors.forEach(function (msg) { var x = document.createElement('li'); x.textContent = msg; ul.appendChild(x); });
          li.appendChild(ul);
          var fix = document.createElement('button');
          fix.type = 'button';
          fix.className = 'btn';
          fix.textContent = 'Open to fix';
          fix.addEventListener('click', function () { openToFix(entry.clientId); });
          li.appendChild(fix);
        } else {
          var left = entry.photos.filter(function (p) { return !p.uploaded; }).length;
          li.appendChild(chip('rev', entry.sent ? 'Uploading photos (' + left + ' left)' : 'Waiting for signal'));
        }
        list.appendChild(li);
      });
    });
  }

  // Put a rejected visit back in the form so the agent can correct it.
  function openToFix(clientId) {
    SRCAOutbox.take(clientId).then(function (entry) {
      if (!entry) return;
      resetForm();
      var d = entry.data;
      clientIdInput.value = d.clientId; // same ID: the server never stored it
      ['date', 'site', 'projectId', 'note', 'lat', 'lng', 'consentBy'].forEach(function (k) {
        if (form.elements[k]) form.elements[k].value = d[k] || '';
      });
      ['photoConsent', 'storyConsent', 'guardianConsent'].forEach(function (k) { form.elements[k].checked = !!d[k]; });
      toggles.forEach(function (t) { t.checked = d.checks.indexOf(t.value) !== -1; });
      Object.keys(d.answers).forEach(function (code) {
        var r = form.querySelector('input[name="a_' + code + '"][value="' + d.answers[code] + '"]');
        if (r) r.checked = true;
      });
      entry.photos.forEach(function (p) { if (p.blob) addPhoto(p.blob, p.id); });
      renderThumbs();
      showChecklists();
      showErrors(entry.errors);
      renderOutbox();
    });
  }

  function syncNow() {
    if (!navigator.onLine) return Promise.resolve();
    summary.textContent = 'Uploading…';
    return SRCAOutbox.sync().then(function (r) {
      if (!r.ok && navigator.serviceWorker && navigator.serviceWorker.ready) {
        // Didn't finish: ask the browser to wake us when the signal is better.
        navigator.serviceWorker.ready.then(function (reg) { if (reg.sync) reg.sync.register('outbox'); }).catch(function () {});
      }
      return refreshOutbox();
    }, refreshOutbox);
  }

  syncBtn.addEventListener('click', syncNow);
  window.addEventListener('outbox-changed', refreshOutbox);
  window.addEventListener('online', syncNow);
  window.addEventListener('offline', renderOutbox);
  document.addEventListener('visibilitychange', showReceipts);
  refreshOutbox().then(syncNow);
})();
