(() => {
  const form = document.getElementById('inquiry-status-form');
  if (!form || !window.fetch) return;
  const status = document.getElementById('inquiry-status');
  const message = document.getElementById('inquiry-status-message');
  const overdue = document.getElementById('inquiry-overdue');
  const buttons = Array.from(form.querySelectorAll('button[name="status"]'));

  form.addEventListener('submit', async (event) => {
    const button = event.submitter;
    if (!button) return;
    event.preventDefault();
    const body = new URLSearchParams(new FormData(form));
    body.set('status', button.value);
    buttons.forEach((item) => { item.disabled = true; });
    message.textContent = 'Saving status…';
    try {
      const response = await fetch(form.action, {
        method: 'POST', headers: { Accept: 'application/json' }, body, credentials: 'same-origin',
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Status could not be saved. Try again.');
      if (result.status === 'not_interested') {
        window.location.assign('/admin/inquiries');
        return;
      }
      // Each button carries its status's label (data-label), so this works for
      // every pipeline status without a hard-coded list here.
      const shown = buttons.find((item) => item.value === result.status);
      if (!shown) throw new Error('Status could not be confirmed. Reload this page.');
      if (overdue) overdue.hidden = result.status !== 'new';
      status.textContent = (shown.dataset && shown.dataset.label) || result.status;
      buttons.forEach((item) => { item.hidden = item.value === result.status; });
      message.textContent = 'Status saved.';
    } catch (err) {
      message.textContent = err.message || 'Status could not be saved. Try again.';
    } finally {
      buttons.forEach((item) => { item.disabled = false; });
    }
  });
})();
