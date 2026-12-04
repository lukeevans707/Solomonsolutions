// Drag-to-order lists with "Shown on the website" and "Not shown" sections
// (Site Editor > Businesses and Site Editor > Stories). Each change saves at
// once to the form's action. If the server refuses (for example a story that
// isn't ready to show), its message is shown and the move is undone.
// Keyboard: focus a handle, then up / down.
'use strict';
(() => {
  document.querySelectorAll('form[data-sort-order]').forEach((form) => {
    const lists = [...form.querySelectorAll('.sort-list')];
    const status = form.querySelector('.sort-status');
    let dragging = null;
    let before = null;
    let from = null;

    const ids = (list) => [...list.querySelectorAll('.sort-row')].map((row) => row.dataset.id);
    // snapshot/restore keep the row elements of each list so a refused save can put them back.
    const snapshot = () => lists.map((list) => [...list.children]);
    const restore = (saved) => saved.forEach((rows, i) => rows.forEach((row) => lists[i].appendChild(row)));
    const refreshEmpty = () => lists.forEach((list) => {
      const empty = list.parentNode.querySelector('.sort-empty');
      if (empty) empty.hidden = list.children.length > 0;
    });
    const label = (row) => row.dataset.name || '';

    async function save(previous, moved) {
      refreshEmpty();
      const body = new URLSearchParams({ csrfToken: form.dataset.token });
      lists.forEach((list) => body.set(list.dataset.list, ids(list).join(',')));
      status.textContent = 'Saving…';
      status.classList.remove('is-error');
      try {
        const res = await fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'The order could not be saved. Reload the page and try again.');
        }
        status.textContent = 'Order saved.';
        // Stories: moving between the lists publishes or unpublishes, so reload
        // to show the new status on the row.
        if (moved && form.hasAttribute('data-reload-on-move')) window.location.reload();
        return true;
      } catch (err) {
        if (previous) { restore(previous); refreshEmpty(); }
        status.textContent = err.message;
        status.classList.add('is-error');
        return false;
      }
    }

    // Only the handle starts a drag, so clicking the row still opens it.
    form.addEventListener('pointerdown', (event) => {
      const handle = event.target.closest('.drag-handle');
      if (handle) handle.closest('.sort-row').draggable = true;
    });
    form.addEventListener('dragstart', (event) => {
      const row = event.target.closest('.sort-row');
      if (!row || !row.draggable) { event.preventDefault(); return; }
      dragging = row;
      before = snapshot();
      from = row.parentNode;
      row.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', row.dataset.id);
    });
    form.addEventListener('dragend', () => {
      if (!dragging) return;
      const moved = dragging.parentNode !== from;
      dragging.classList.remove('dragging');
      dragging.draggable = false;
      dragging = null;
      lists.forEach((list) => list.closest('.sort-group').classList.remove('drop-target'));
      save(before, moved);
    });
    lists.forEach((list) => {
      const section = list.closest('.sort-group');
      // Insert the dragged row before the first row whose midpoint is below the pointer, or at the end.
      section.addEventListener('dragover', (event) => {
        if (!dragging) return;
        event.preventDefault();
        section.classList.add('drop-target');
        const after = [...list.querySelectorAll('.sort-row:not(.dragging)')]
          .find((row) => event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2);
        if (after) list.insertBefore(dragging, after); else list.appendChild(dragging);
      });
      section.addEventListener('dragleave', (event) => {
        if (!section.contains(event.relatedTarget)) section.classList.remove('drop-target');
      });
      // dragover already placed the row; stop the browser's default drop handling.
      section.addEventListener('drop', (event) => event.preventDefault());
    });

    // Keyboard: up / down move one place, crossing between the two lists.
    form.addEventListener('keydown', (event) => {
      const handle = event.target.closest('.drag-handle');
      if (!handle || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      event.preventDefault();
      const previous = snapshot();
      const row = handle.closest('.sort-row');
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
      save(previous, row.parentNode !== list).then((ok) => {
        if (!ok) { handle.focus(); return; }
        const where = row.parentNode.dataset.list === 'shown' ? 'Shown' : 'Not shown';
        status.textContent = `${label(row)} moved: ${where}, position ${ids(row.parentNode).indexOf(row.dataset.id) + 1}. Order saved.`;
      });
    });
  });
})();
