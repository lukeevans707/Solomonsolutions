// In-page website editor for admins (pages opened with ?edit=1).
// Edits are kept as a draft in sessionStorage until the admin presses Save,
// then sent in one request to /site-text/batch (routes/site-text.js) with the
// session's CSRF token in a header.
'use strict';

(() => {
  const toolbar = document.getElementById('site-text-toolbar');
  const status = document.getElementById('site-text-status');
  const saveButton = document.getElementById('site-text-save');
  const draftKey = `srca-site-draft-${toolbar.dataset.token}`;
  let draft = { changes: {}, selections: {}, imageAlts: {} };
  try {
    const stored = JSON.parse(sessionStorage.getItem(draftKey));
    if (stored && stored.changes && stored.selections) draft = { ...draft, ...stored, imageAlts: stored.imageAlts || {} };
  } catch (_) { /* A missing draft starts empty. */ }
  let saving = false;
  let storageUnavailable = false;
  const pending = () => Object.keys(draft.changes).length + Object.keys(draft.selections).length;
  function notice() {
    saveButton.disabled = saving || !pending() || saveButton.dataset.available !== 'true';
    if (pending()) status.textContent = storageUnavailable ? 'Unsaved changes stay on this page only. Save before leaving.' : 'Unsaved changes. Select Save changes when ready.';
    else if (saveButton.dataset.available === 'true') status.textContent = 'No unsaved changes.';
  }
  function store() {
    try { sessionStorage.setItem(draftKey, JSON.stringify(draft)); }
    catch (_) { storageUnavailable = true; }
    notice();
  }

  const textDialog = document.getElementById('site-text-dialog');
  const textInput = document.getElementById('site-text-input');
  const textError = document.getElementById('site-text-error');
  let textTarget;
  const textOriginals = {};
  document.querySelectorAll('#main [data-site-text]').forEach((element) => {
    const key = element.dataset.siteText;
    if (!Object.hasOwn(textOriginals, key)) textOriginals[key] = element.textContent;
    if (Object.hasOwn(draft.changes, key)) element.textContent = draft.changes[key];
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `Edit text: ${element.textContent}`);
    const open = () => { if (saving) return; textTarget = element; textInput.value = element.textContent; textError.textContent = ''; textDialog.showModal(); textInput.focus(); };
    element.addEventListener('click', (event) => { event.preventDefault(); open(); });
    element.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
  });
  document.getElementById('site-text-cancel').addEventListener('click', () => textDialog.close());
  document.getElementById('site-text-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!textInput.value.trim()) { textError.textContent = 'Enter some text.'; return; }
    const key = textTarget.dataset.siteText;
    if (textInput.value === textOriginals[key]) delete draft.changes[key];
    else draft.changes[key] = textInput.value;
    document.querySelectorAll('#main [data-site-text]').forEach((el) => { if (el.dataset.siteText === key) { el.textContent = textInput.value; el.setAttribute('aria-label', `Edit text: ${textInput.value}`); } });
    store(); textDialog.close(); textTarget.focus();
  });

  const imageDialog = document.getElementById('site-image-dialog');
  const picker = document.getElementById('site-image-picker');
  let imageTarget;
  let originals;
  function showDraft(element) {
    const key = element.dataset.siteImage;
    if (!Object.hasOwn(draft.selections, key)) return;
    const id = draft.selections[key];
    element.src = id ? `/media/${encodeURIComponent(id)}` : element.dataset.originalSrc;
    element.alt = id ? (draft.imageAlts[key] || '') : element.dataset.originalAlt;
    element.setAttribute('aria-label', `Change photo: ${element.alt}`);
  }
  document.querySelectorAll('[data-site-image]').forEach((element) => {
    element.dataset.savedSrc = element.getAttribute('src');
    element.dataset.savedAlt = element.alt;
    showDraft(element);
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `Change photo: ${element.alt}`);
    const open = async () => {
      if (saving) return;
      imageTarget = element;
      try {
        if (!originals) {
          const response = await fetch('/site-images/selections');
          if (!response.ok) throw new Error();
          originals = await response.json();
        }
      } catch (_) { status.textContent = 'Could not load the photo library. Please try again.'; return; }
      picker.src = '/admin/photos/picker';
      imageDialog.showModal();
    };
    element.addEventListener('click', (event) => { event.preventDefault(); open(); });
    element.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
  });
  function choose(id, alt) {
    const key = imageTarget.dataset.siteImage;
    if (id === (originals[key] || null)) delete draft.selections[key];
    else draft.selections[key] = id;
    draft.imageAlts[key] = alt;
    document.querySelectorAll('[data-site-image]').forEach((el) => {
      if (el.dataset.siteImage !== key) return;
      if (Object.hasOwn(draft.selections, key)) showDraft(el);
      else { el.src = el.dataset.savedSrc; el.alt = el.dataset.savedAlt; el.setAttribute('aria-label', `Change photo: ${el.alt}`); }
    });
    store(); imageDialog.close();
  }
  document.getElementById('site-image-default').addEventListener('click', () => choose(null, ''));
  document.getElementById('site-image-cancel').addEventListener('click', () => imageDialog.close());
  imageDialog.addEventListener('close', () => { picker.removeAttribute('src'); if (imageTarget) imageTarget.focus(); });
  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.source !== picker.contentWindow || !event.data || !imageDialog.open) return;
    if (event.data.type === 'srca-photo-escape') { imageDialog.close(); return; }
    if (event.data.type !== 'srca-photo-selected' || typeof event.data.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.data.id)) return;
    choose(event.data.id, typeof event.data.alt === 'string' ? event.data.alt : '');
  });

  document.querySelectorAll('a[href]').forEach((link) => {
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && !url.pathname.startsWith('/admin') && !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/staff') && !url.pathname.startsWith('/field') && !link.hasAttribute('download')) {
      url.searchParams.set('edit', '1'); link.href = url.href;
    }
  });
  notice();
  try {
    if (!pending() && sessionStorage.getItem(`${draftKey}-saved`)) {
      status.textContent = 'Changes saved.';
      sessionStorage.removeItem(`${draftKey}-saved`);
    }
  } catch (_) { /* Status is optional when storage is unavailable. */ }
  saveButton.addEventListener('click', async () => {
    if (saving || !pending()) return;
    saving = true; saveButton.disabled = true; status.textContent = 'Saving changes…';
    try {
      const response = await fetch('/site-text/batch', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Site-Text-Token': toolbar.dataset.token }, body: JSON.stringify({ changes: draft.changes, selections: draft.selections }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save. Try again.');
      draft = { changes: {}, selections: {}, imageAlts: {} };
      try { sessionStorage.removeItem(draftKey); sessionStorage.setItem(`${draftKey}-saved`, '1'); } catch (_) { /* Draft storage may be unavailable. */ }
      status.textContent = 'Changes saved.';
      location.reload();
    } catch (err) { status.textContent = err.message || 'Could not save. Try again.'; }
    finally { saving = false; saveButton.disabled = !pending() || saveButton.dataset.available !== 'true'; }
  });
  document.querySelector('[data-site-text-exit]').addEventListener('click', (event) => {
    if (saving) { event.preventDefault(); return; }
    if (pending() && !window.confirm('You have unsaved changes. Leave editing without saving?')) event.preventDefault();
    else if (pending()) { try { sessionStorage.removeItem(draftKey); } catch (_) {} }
  });
  window.addEventListener('beforeunload', (event) => {
    if (saving || (storageUnavailable && pending())) { event.preventDefault(); event.returnValue = ''; }
  });
})();
