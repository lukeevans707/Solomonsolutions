// Site Editor > Businesses: drag the handle to reorder businesses, or move one
// between "Shown on the website" and "Not shown". Each change saves at once
// (POST /admin/businesses/order). Keyboard: focus a handle, then up / down.
'use strict';
(() => {
  const form = document.getElementById('biz-order');
  if (!form) return;
  const lists = [...form.querySelectorAll('.biz-sortable')];
  const status = form.querySelector('.biz-order-status');
  let dragging = null;

  const ids = (list) => [...list.querySelectorAll('.biz-row')].map((row) => row.dataset.id);
  const refreshEmpty = () => lists.forEach((list) => {
    const empty = list.parentNode.querySelector('.biz-empty');
    if (empty) empty.hidden = list.children.length > 0;
  });

  async function save() {
    refreshEmpty();
    const body = new URLSearchParams({ csrfToken: form.dataset.token });
    lists.forEach((list) => body.set(list.dataset.list, ids(list).join(',')));
    status.textContent = 'Saving…';
    try {
      const res = await fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      status.textContent = 'Order saved.';
    } catch (err) {
      status.textContent = 'The order could not be saved. Reload the page and try again.';
    }
  }

  // Only the handle starts a drag, so clicking the row still opens the business.
  form.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.drag-handle');
    if (handle) handle.closest('.biz-row').draggable = true;
  });
  form.addEventListener('dragstart', (event) => {
    const row = event.target.closest('.biz-row');
    if (!row || !row.draggable) { event.preventDefault(); return; }
    dragging = row;
    row.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', row.dataset.id);
  });
  form.addEventListener('dragend', () => {
    if (!dragging) return;
    dragging.classList.remove('dragging');
    dragging.draggable = false;
    dragging = null;
    lists.forEach((list) => list.classList.remove('drop-target'));
    save();
  });
  lists.forEach((list) => {
    const section = list.closest('.biz-group');
    section.addEventListener('dragover', (event) => {
      if (!dragging) return;
      event.preventDefault();
      list.classList.add('drop-target');
      const after = [...list.querySelectorAll('.biz-row:not(.dragging)')]
        .find((row) => event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2);
      if (after) list.insertBefore(dragging, after); else list.appendChild(dragging);
    });
    section.addEventListener('dragleave', (event) => {
      if (!section.contains(event.relatedTarget)) list.classList.remove('drop-target');
    });
    section.addEventListener('drop', (event) => event.preventDefault());
  });

  // Keyboard: up / down move one place, crossing between the two lists.
  form.addEventListener('keydown', (event) => {
    const handle = event.target.closest('.drag-handle');
    if (!handle || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const row = handle.closest('.biz-row');
    const list = row.parentNode;
    const index = lists.indexOf(list);
    if (event.key === 'ArrowUp') {
      if (row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
      else if (index > 0) lists[index - 1].appendChild(row);
      else return;
    } else if (row.nextElementSibling) {
      list.insertBefore(row.nextElementSibling, row);
    } else if (index < lists.length - 1) {
      lists[index + 1].insertBefore(row, lists[index + 1].firstChild);
    } else return;
    handle.focus();
    const where = row.parentNode.dataset.list === 'shown' ? 'Shown' : 'Not shown';
    save().then(() => { status.textContent = `${row.querySelector('h2').textContent} moved: ${where}, position ${ids(row.parentNode).indexOf(row.dataset.id) + 1}. Order saved.`; });
  });
})();
