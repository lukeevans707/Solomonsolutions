// SRCA Field: the Add event form, made to work with no signal.
// Without this script the form still works as a plain post (see field/router.js).
// With it, Save puts the event in the phone's queue (outbox.js), so it is never
// lost to a dropped connection, and it uploads as soon as there is signal.
(function () {
  'use strict';

  var form = document.getElementById('event-form');
  if (!form) return;

  var MAX_PHOTOS = 5;
  var MAX_PEOPLE = 20;
  var MAX_EDGE = 1280; // px on the long side: sharp on a phone or laptop, ~100-200 KB per photo
  var canQueue = 'indexedDB' in window && window.SRCAOutbox && window.Blob;

  var clientIdInput = document.getElementById('clientId');
  var errorsBox = document.getElementById('form-errors');
  var errorsList = document.getElementById('form-errors-list');
  var savedBox = document.getElementById('saved-msg');
  var savedText = document.getElementById('saved-text');
  var dateInput = document.getElementById('date');
  var types = form.querySelectorAll('input[name="eventType"]');

  function today() {
    var now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  if (!dateInput.value) dateInput.value = today();
  dateInput.max = today();

  // ---------- Show the checklist that goes with the event type ----------
  function chosenType() {
    var t = form.querySelector('input[name="eventType"]:checked');
    return t || null;
  }
  function showChecklist() {
    var t = chosenType();
    var key = t ? t.getAttribute('data-checklist') : '';
    form.querySelectorAll('[data-checklist-for]').forEach(function (sec) {
      sec.hidden = sec.getAttribute('data-checklist-for') !== key;
    });
  }
  types.forEach(function (t) { t.addEventListener('change', showChecklist); });
  showChecklist();

  // ---------- GPS: fill it in automatically (works without signal) ----------
  var gpsStatus = document.getElementById('gps-status');
  var lat = document.getElementById('lat');
  var lng = document.getElementById('lng');
  function locate(fromButton) {
    if (!('geolocation' in navigator)) { gpsStatus.textContent = 'This phone can\'t share its location. You can still save the event.'; return; }
    gpsStatus.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(function (pos) {
      lat.value = pos.coords.latitude.toFixed(5);
      lng.value = pos.coords.longitude.toFixed(5);
      gpsStatus.textContent = 'Location added (accurate to about ' + Math.round(pos.coords.accuracy) + ' m).';
    }, function () {
      gpsStatus.textContent = fromButton
        ? 'Couldn\'t get your location. Check location is turned on. You can still save the event.'
        : 'Location not added. Tap "Use my location" to try again.';
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  }
  document.getElementById('gps-btn').addEventListener('click', function () { locate(true); });
  if (!lat.value) locate(false);

  if (!canQueue) return; // very old browser: keep the plain form post

  // The HTML may come from the service worker's cache, so the client ID the
  // server put in it could be shared by many events. Always make a new one here.
  clientIdInput.value = SRCAOutbox.newId();

  // ---------- People: search the phone's copy, add chips ----------
  document.getElementById('people-js').hidden = false;
  var noJs = document.getElementById('people-nojs');
  noJs.hidden = true;
  document.getElementById('people').disabled = true; // the chips replace the typed list

  var search = document.getElementById('people-search');
  var results = document.getElementById('people-results');
  var chosenList = document.getElementById('people-chosen');
  var hint = document.getElementById('people-hint');
  var chosen = []; // [{ id, name, place }] for people already in the database
  var added = []; // [{ first, last }] for new people

  function peopleCount() { return chosen.length + added.length; }

  function renderChosen() {
    chosenList.innerHTML = '';
    function chipFor(label, sub, onRemove) {
      var li = document.createElement('li');
      li.className = 'person-chip';
      var span = document.createElement('span');
      span.textContent = label;
      if (sub) { var s = document.createElement('small'); s.textContent = sub; span.appendChild(s); }
      var x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.setAttribute('aria-label', 'Remove ' + label);
      x.addEventListener('click', function () { onRemove(); renderChosen(); search.focus(); });
      li.append(span, x);
      chosenList.appendChild(li);
    }
    chosen.forEach(function (p, i) { chipFor(p.name, p.place, function () { chosen.splice(i, 1); }); });
    added.forEach(function (p, i) { chipFor((p.first + ' ' + p.last).trim(), 'New', function () { added.splice(i, 1); }); });
  }

  function pick(person) {
    if (peopleCount() >= MAX_PEOPLE) { hint.textContent = 'You can add up to ' + MAX_PEOPLE + ' people to one event.'; return; }
    if (!chosen.some(function (p) { return p.id === person.id; })) chosen.push(person);
    search.value = '';
    results.innerHTML = '';
    renderChosen();
    search.focus();
  }

  var searchSeq = 0;
  function runSearch() {
    var q = search.value.trim();
    var seq = ++searchSeq;
    if (!q) { results.innerHTML = ''; return; }
    SRCAOutbox.searchContacts(q, 8).then(function (rows) {
      if (seq !== searchSeq) return; // a newer search finished first
      results.innerHTML = '';
      rows = rows.filter(function (r) { return !chosen.some(function (p) { return p.id === r.id; }); });
      if (!rows.length) {
        var none = document.createElement('li');
        none.className = 'none';
        none.textContent = 'No one found. Add them as a new person below.';
        results.appendChild(none);
        return;
      }
      rows.forEach(function (r) {
        var li = document.createElement('li');
        var b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'option');
        var name = document.createElement('b');
        name.textContent = r.name;
        b.appendChild(name);
        if (r.place) { var pl = document.createElement('span'); pl.textContent = r.place; b.appendChild(pl); }
        b.addEventListener('click', function () { pick(r); });
        li.appendChild(b);
        results.appendChild(li);
      });
    });
  }
  search.addEventListener('input', runSearch);
  // Enter in the search box adds the top match instead of submitting the form.
  search.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var first = results.querySelector('button');
    if (first) first.click();
  });

  var npFirst = document.getElementById('np-first');
  var npLast = document.getElementById('np-last');
  document.getElementById('np-add').addEventListener('click', function () {
    var first = npFirst.value.trim();
    var last = npLast.value.trim();
    if (!first) { npFirst.focus(); return; }
    if (peopleCount() >= MAX_PEOPLE) { hint.textContent = 'You can add up to ' + MAX_PEOPLE + ' people to one event.'; return; }
    added.push({ first: first, last: last });
    npFirst.value = '';
    npLast.value = '';
    renderChosen();
  });
  [npFirst, npLast].forEach(function (el) {
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); document.getElementById('np-add').click(); }
    });
  });

  // Tell the agent if the phone has no people yet, and fetch them if there's
  // signal (normally the Sync page does this).
  SRCAOutbox.allContacts().then(function (rows) {
    if (rows.length) return;
    if (navigator.onLine) {
      return SRCAOutbox.downloadContacts().catch(function () {
        hint.textContent = 'People aren\'t on this phone yet. Open Sync when you have signal. You can still add new people.';
      });
    }
    hint.textContent = 'People aren\'t on this phone yet. Open Sync when you have signal. You can still add new people.';
  }).catch(function () {});

  // ---------- Photos: shrink on the phone before they're stored or sent ----------
  var photos = []; // [{ id, blob, url }]
  var photoInput = document.getElementById('photos');
  var thumbs = document.getElementById('thumbs');
  document.getElementById('photo-field').hidden = false;

  // Draw the photo smaller on a canvas and re-encode it. A 4 MB camera photo
  // becomes ~150 KB: the difference between seconds and many minutes on slow
  // 3G, and it saves the agent's prepaid data.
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
    var photoHint = document.getElementById('photo-hint');
    photoHint.textContent = 'Shrinking photos…';
    // One at a time keeps memory low on cheap phones.
    files.reduce(function (chain, f) {
      return chain.then(function () { return shrink(f).then(function (b) { addPhoto(b); }); });
    }, Promise.resolve()).then(function () {
      photoHint.textContent = 'Photos are shrunk on this phone to save data.';
    }, function () {
      photoHint.textContent = 'One photo couldn\'t be read. Try taking it again.';
    }).then(function () {
      photoInput.value = '';
      renderThumbs();
    });
  });

  // ---------- Read and check the form ----------
  function readForm() {
    var fd = new FormData(form);
    var t = chosenType();
    var key = t ? t.getAttribute('data-checklist') : '';
    var answers = {};
    if (key) {
      form.querySelectorAll('[data-checklist-for="' + key + '"] input:checked').forEach(function (r) {
        answers[r.name.slice(2)] = r.value;
      });
    }
    return {
      clientId: clientIdInput.value,
      eventType: t ? t.value : '',
      typeLabel: t ? t.parentNode.textContent.trim() : '', // only for the phone's queue list
      date: fd.get('date') || '',
      site: (fd.get('site') || '').trim(),
      contactIds: chosen.map(function (p) { return p.id; }),
      contactNames: chosen.map(function (p) { return p.name; }), // only for the phone's queue list
      newContacts: added.slice(),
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

  // Same rules as validateEvent() on the server, so agents find problems
  // while they're still standing there, not days later after upload.
  function check(v) {
    var errors = [];
    if (!v.eventType) errors.push('Choose what kind of event this was.');
    if (!v.date) errors.push('Enter the date of the event.');
    else if (v.date > today()) errors.push('The date can\'t be in the future.');
    var t = chosenType();
    var key = t ? t.getAttribute('data-checklist') : '';
    if (key) {
      var left = 0;
      form.querySelectorAll('[data-checklist-for="' + key + '"] .q').forEach(function (q) {
        if (!q.querySelector('input:checked')) left += 1;
      });
      if (left) errors.push('Answer every checklist question (' + left + ' left). Use "Not checked" if you couldn\'t see it.');
    }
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
    chosen = [];
    added = [];
    renderThumbs();
    renderChosen();
    results.innerHTML = '';
    clientIdInput.value = SRCAOutbox.newId();
    dateInput.value = today();
    showChecklist();
    // Keep the location: the next event is usually in the same place.
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = readForm();
    var errors = check(v);
    showErrors(errors);
    if (errors.length) return;

    var btn = document.getElementById('save-btn');
    btn.disabled = true;
    var keepLat = lat.value;
    var keepLng = lng.value;
    SRCAOutbox.add(v, photos.map(function (p) { return { id: p.id, blob: p.blob }; }))
      .then(function () {
        resetForm();
        lat.value = keepLat;
        lng.value = keepLng;
        savedText.textContent = navigator.onLine
          ? 'Event saved on this phone. Uploading now…'
          : 'Event saved on this phone. It will upload when you have signal.';
        savedBox.hidden = false;
        savedBox.focus();
        window.scrollTo(0, 0);
        SRCAOutbox.notify();
        return syncNow();
      })
      .catch(function () {
        showErrors(['This phone couldn\'t save the event. Check it has free storage space, then try again.']);
      })
      .then(function () { btn.disabled = false; });
  });

  // ---------- Upload, and say when SRCA has it ----------
  function showReceipts() {
    if (document.hidden) return Promise.resolve();
    return SRCAOutbox.takeReceipts().then(function (receipts) {
      if (!receipts.length) return;
      savedText.textContent = receipts.length === 1
        ? 'Event received by SRCA. Staff will review it.'
        : receipts.length + ' events received by SRCA. Staff will review them.';
      if (receipts.some(function (r) { return r.photoRejected; })) savedText.textContent += ' Some photos were not accepted.';
      savedBox.hidden = false;
    });
  }

  function syncNow() {
    if (!navigator.onLine) return Promise.resolve();
    return SRCAOutbox.sync().then(function (r) {
      if (!r.ok && navigator.serviceWorker && navigator.serviceWorker.ready) {
        // Didn't finish: ask the browser to wake us when the signal is better.
        navigator.serviceWorker.ready.then(function (reg) { if (reg.sync) reg.sync.register('outbox'); }).catch(function () {});
      }
      if (r.signin) {
        savedText.textContent = 'Event saved on this phone. Sign in again to upload it (open Sync).';
        savedBox.hidden = false;
      }
      return showReceipts();
    }, function () {});
  }

  window.addEventListener('outbox-changed', showReceipts);
  document.addEventListener('visibilitychange', showReceipts);

  // ---------- Fix mode: the Sync page sends rejected events back here ----------
  var fixId = new URLSearchParams(location.search).get('fix');
  if (fixId) {
    SRCAOutbox.take(fixId).then(function (entry) {
      if (!entry) return;
      var d = entry.data;
      clientIdInput.value = d.clientId; // same ID: the server never stored it
      ['date', 'site', 'note', 'lat', 'lng', 'consentBy'].forEach(function (k) {
        if (form.elements[k]) form.elements[k].value = d[k] || '';
      });
      ['photoConsent', 'storyConsent', 'guardianConsent'].forEach(function (k) { form.elements[k].checked = !!d[k]; });
      types.forEach(function (t) { t.checked = t.value === d.eventType; });
      Object.keys(d.answers || {}).forEach(function (code) {
        var r = form.querySelector('input[name="a_' + code + '"][value="' + d.answers[code] + '"]');
        if (r) r.checked = true;
      });
      (d.contactIds || []).forEach(function (id, i) {
        chosen.push({ id: id, name: (d.contactNames && d.contactNames[i]) || 'Person #' + id, place: '' });
      });
      added = (d.newContacts || []).map(function (p) { return typeof p === 'string' ? { first: p, last: '' } : p; });
      entry.photos.forEach(function (p) { if (p.blob) addPhoto(p.blob, p.id); });
      if (d.lat) gpsStatus.textContent = 'Location added.';
      renderThumbs();
      renderChosen();
      showChecklist();
      showErrors(entry.errors);
      SRCAOutbox.notify();
      history.replaceState(null, '', location.pathname); // a refresh shouldn't try to take it again
    });
  } else {
    showReceipts().then(syncNow);
  }
})();
