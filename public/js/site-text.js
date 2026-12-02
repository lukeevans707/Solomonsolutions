'use strict';

(() => {
  const toolbar = document.getElementById('site-text-toolbar');
  const status = document.getElementById('site-text-status');
  const dialog = document.getElementById('site-text-dialog');
  const input = document.getElementById('site-text-input');
  const form = document.getElementById('site-text-form');
  const error = document.getElementById('site-text-error');
  let target;
  let saving = false;

  document.querySelectorAll('[data-site-text]').forEach((element) => {
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `Edit text: ${element.textContent}`);
    const open = () => {
      target = element;
      input.value = element.textContent;
      error.textContent = '';
      dialog.showModal();
      input.focus();
    };
    element.addEventListener('click', (event) => { event.preventDefault(); open(); });
    element.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
    });
  });
  document.querySelectorAll('a[href]').forEach((link) => {
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && !url.pathname.startsWith('/admin') && !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/staff') && !url.pathname.startsWith('/field') && !link.hasAttribute('download') && !link.hasAttribute('data-site-text-exit')) {
      url.searchParams.set('edit', '1');
      link.href = url.href;
    }
  });
  document.getElementById('site-text-cancel').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    saving = true;
    form.querySelector('button[type="submit"]').disabled = true;
    error.textContent = '';
    try {
      const response = await fetch('/site-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Site-Text-Token': toolbar.dataset.token },
        body: JSON.stringify({ key: target.dataset.siteText, text: input.value }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save. Try again.');
      target.textContent = input.value;
      target.setAttribute('aria-label', `Edit text: ${input.value}`);
      status.textContent = 'Change saved.';
      dialog.close();
      target.focus();
    } catch (err) {
      error.textContent = err.message || 'Could not save. Try again.';
    } finally {
      saving = false;
      form.querySelector('button[type="submit"]').disabled = false;
    }
  });
})();
