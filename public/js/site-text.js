'use strict';

(() => {
  const toolbar = document.getElementById('site-text-toolbar');
  const status = document.getElementById('site-text-status');
  const saveButton = document.getElementById('site-text-save');
  const draftKey = `srca-site-draft-${toolbar.dataset.token}`;
  let draft = { changes: {}, approvals: {}, selections: {}, withdrawals: [] };
  try {
    const stored = JSON.parse(sessionStorage.getItem(draftKey));
    if (stored && stored.changes && stored.approvals && stored.selections && Array.isArray(stored.withdrawals)) draft = stored;
  } catch (_) { /* A missing draft starts empty. */ }
  let target;
  let imageTarget;
  let catalog;
  let saving = false;
  let storageUnavailable = false;
  const pending = () => Object.keys(draft.changes).length + Object.keys(draft.approvals).length + Object.keys(draft.selections).length + draft.withdrawals.length;
  const notice = () => { if (pending()) status.textContent = storageUnavailable ? 'Unsaved changes stay on this page only. Save before leaving.' : 'Unsaved changes. Select Save changes when ready.'; };
  function store() {
    try { sessionStorage.setItem(draftKey, JSON.stringify(draft)); }
    catch (_) { storageUnavailable = true; }
  }
  function preview(img, key, etag) {
    img.hidden = !key;
    if (key && etag) img.src = `/site-images/preview?key=${encodeURIComponent(key)}&etag=${encodeURIComponent(etag)}`;
    else img.removeAttribute('src');
  }
  async function loadCatalog() {
    if (catalog) return catalog;
    const response = await fetch('/site-images/catalog');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Photo library unavailable.');
    catalog = result;
    return result;
  }
  function fill(select, entries, prompt) {
    select.replaceChildren(new Option(prompt, ''));
    entries.forEach(({ key, label }) => select.add(new Option(label || key, key)));
  }
  function draftImage(element) {
    const key = draft.selections[element.dataset.siteImage];
    if (key === null) {
      element.src = element.dataset.originalSrc;
      element.alt = element.dataset.originalAlt;
    } else if (typeof key === 'string') {
      const approved = draft.approvals[key] || (catalog && catalog.approved.find((a) => a.objectkey === key));
      if (approved) element.src = `/site-images/preview?key=${encodeURIComponent(key)}&etag=${encodeURIComponent(approved.objectetag)}`;
      if (approved) element.alt = approved.alttext;
    }
    element.setAttribute('aria-label', `Change photo: ${element.alt}`);
  }

  const textDialog = document.getElementById('site-text-dialog');
  const textInput = document.getElementById('site-text-input');
  const textError = document.getElementById('site-text-error');
  document.querySelectorAll('[data-site-text]').forEach((element) => {
    if (Object.hasOwn(draft.changes, element.dataset.siteText)) element.textContent = draft.changes[element.dataset.siteText];
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `Edit text: ${element.textContent}`);
    const open = () => { if (saving) return; target = element; textInput.value = element.textContent; textError.textContent = ''; textDialog.showModal(); textInput.focus(); };
    element.addEventListener('click', (event) => { event.preventDefault(); open(); });
    element.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
  });
  document.getElementById('site-text-cancel').addEventListener('click', () => textDialog.close());
  document.getElementById('site-text-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!textInput.value.trim()) { textError.textContent = 'Enter some text.'; return; }
    draft.changes[target.dataset.siteText] = textInput.value;
    document.querySelectorAll('[data-site-text]').forEach((el) => { if (el.dataset.siteText === target.dataset.siteText) { el.textContent = textInput.value; el.setAttribute('aria-label', `Edit text: ${textInput.value}`); } });
    store(); notice(); textDialog.close(); target.focus();
  });

  const imageDialog = document.getElementById('site-image-dialog');
  const imageChoice = document.getElementById('site-image-choice');
  const imageError = document.getElementById('site-image-error');
  const imagePreview = document.getElementById('site-image-selected-preview');
  function approvedEtag(key) {
    return (draft.approvals[key] && draft.approvals[key].objectetag) || (catalog && catalog.approved.find((a) => a.objectkey === key)?.objectetag);
  }
  imageChoice.addEventListener('change', () => preview(imagePreview, imageChoice.value, approvedEtag(imageChoice.value)));
  document.querySelectorAll('[data-site-image]').forEach((element) => {
    draftImage(element);
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `Change photo: ${element.alt}`);
    const open = async () => {
      if (saving) return;
      imageTarget = element; imageError.textContent = ''; imageDialog.showModal();
      try {
        const data = await loadCatalog();
        const approved = data.approved.filter((a) => !draft.withdrawals.includes(a.objectkey)).map((a) => ({ key: a.objectkey, label: a.alttext }));
        Object.entries(draft.approvals).forEach(([key, a]) => { if (!approved.some((x) => x.key === key)) approved.push({ key, label: a.alttext }); });
        fill(imageChoice, approved, approved.length ? 'Choose an approved photo' : 'No approved photos yet');
        imageChoice.value = draft.selections[element.dataset.siteImage] || '';
        preview(imagePreview, imageChoice.value, approvedEtag(imageChoice.value));
      } catch (err) { imageError.textContent = err.message; }
    };
    element.addEventListener('click', (event) => { event.preventDefault(); open(); });
    element.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
  });
  if (Object.values(draft.selections).some((key) => typeof key === 'string')) {
    loadCatalog().then(() => document.querySelectorAll('[data-site-image]').forEach(draftImage)).catch(() => {});
  }
  document.getElementById('site-image-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!imageChoice.value) return;
    draft.selections[imageTarget.dataset.siteImage] = imageChoice.value;
    document.querySelectorAll('[data-site-image]').forEach((el) => { if (el.dataset.siteImage === imageTarget.dataset.siteImage) draftImage(el); });
    store(); notice(); imageDialog.close(); imageTarget.focus();
  });
  document.getElementById('site-image-default').addEventListener('click', () => {
    draft.selections[imageTarget.dataset.siteImage] = null;
    document.querySelectorAll('[data-site-image]').forEach((el) => { if (el.dataset.siteImage === imageTarget.dataset.siteImage) draftImage(el); });
    store(); notice(); imageDialog.close();
  });
  document.getElementById('site-image-cancel').addEventListener('click', () => imageDialog.close());

  const reviewDialog = document.getElementById('site-image-review-dialog');
  const reviewForm = document.getElementById('site-image-review-form');
  const bucket = document.getElementById('site-image-bucket');
  const reviewError = document.getElementById('site-image-review-error');
  const reviewPreview = document.getElementById('site-image-review-preview');
  const withdrawChoice = document.getElementById('site-image-withdraw-choice');
  const child = document.getElementById('site-image-child');
  const guardian = document.getElementById('site-image-guardian');
  const byId = (id) => document.getElementById(`site-image-${id}`);
  bucket.addEventListener('change', () => preview(reviewPreview, bucket.value, catalog && catalog.bucket.find((a) => a.key === bucket.value)?.etag));
  child.addEventListener('change', () => {
    const needed = child.value === 'yes'; guardian.hidden = !needed;
    byId('guardian-by').required = needed; byId('guardian-date').required = needed;
  });
  document.getElementById('site-image-review').addEventListener('click', async () => {
    if (saving) return;
    reviewForm.reset(); guardian.hidden = true; byId('guardian-by').required = false; byId('guardian-date').required = false; preview(reviewPreview, ''); reviewError.textContent = ''; reviewDialog.showModal();
    try {
      const data = await loadCatalog();
      fill(bucket, data.bucket, data.bucket.length ? 'Choose a photo to review' : 'No photos found in storage');
      const available = data.approved.filter((a) => !draft.withdrawals.includes(a.objectkey)).map((a) => ({ key: a.objectkey, label: a.alttext }));
      fill(withdrawChoice, available, available.length ? 'Choose an approved photo' : 'No approved photos yet');
    }
    catch (err) { reviewError.textContent = err.message; }
  });
  document.getElementById('site-image-review-cancel').addEventListener('click', () => reviewDialog.close());
  reviewForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const item = catalog.bucket.find((entry) => entry.key === bucket.value);
    if (!item) { reviewError.textContent = 'Choose a photo to review.'; return; }
    draft.approvals[bucket.value] = { objectetag: item.etag, alttext: byId('alt').value, consentby: byId('consent-by').value, consentdate: byId('consent-date').value, includeschild: child.value === 'yes', guardianby: byId('guardian-by').value, guardiandate: byId('guardian-date').value, confirmed: true };
    draft.withdrawals = draft.withdrawals.filter((key) => key !== bucket.value);
    store(); notice(); reviewDialog.close();
  });
  document.getElementById('site-image-withdraw').addEventListener('click', () => {
    const key = withdrawChoice.value;
    if (!key) return;
    if (!draft.withdrawals.includes(key)) draft.withdrawals.push(key);
    delete draft.approvals[key];
    Object.keys(draft.selections).forEach((slot) => { if (draft.selections[slot] === key) delete draft.selections[slot]; });
    store(); notice(); reviewDialog.close();
  });

  document.querySelectorAll('a[href]').forEach((link) => {
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && !url.pathname.startsWith('/admin') && !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/staff') && !url.pathname.startsWith('/field') && !link.hasAttribute('download') && !link.hasAttribute('data-site-text-exit')) {
      url.searchParams.set('edit', '1'); link.href = url.href;
    }
  });
  try {
    if (!pending() && sessionStorage.getItem(`${draftKey}-saved`)) {
      status.textContent = 'Changes saved.';
      sessionStorage.removeItem(`${draftKey}-saved`);
    }
  } catch (_) { /* Status is optional when storage is unavailable. */ }
  notice();
  saveButton.addEventListener('click', async () => {
    if (saving || !pending()) return;
    saving = true; saveButton.disabled = true; status.textContent = 'Saving changes…';
    try {
      const response = await fetch('/site-text/batch', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Site-Text-Token': toolbar.dataset.token }, body: JSON.stringify(draft) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save. Try again.');
      draft = { changes: {}, approvals: {}, selections: {}, withdrawals: [] }; catalog = null;
      try { sessionStorage.removeItem(draftKey); sessionStorage.setItem(`${draftKey}-saved`, '1'); } catch (_) { /* Draft storage may be unavailable. */ }
      status.textContent = 'Changes saved.';
      // Refresh so approved images use the public URL rather than the private preview.
      location.reload();
    } catch (err) { status.textContent = err.message || 'Could not save. Try again.'; }
    finally { saving = false; saveButton.disabled = false; }
  });
  document.querySelector('[data-site-text-exit]').addEventListener('click', (event) => {
    if (saving) { event.preventDefault(); return; }
    if (pending() && !window.confirm('You have unsaved changes. Leave editing without saving?')) event.preventDefault();
    else if (pending()) { draft = { changes: {}, approvals: {}, selections: {}, withdrawals: [] }; try { sessionStorage.removeItem(draftKey); } catch (_) {} }
  });
  window.addEventListener('beforeunload', (event) => {
    if (saving || (storageUnavailable && pending())) { event.preventDefault(); event.returnValue = ''; }
  });
})();
