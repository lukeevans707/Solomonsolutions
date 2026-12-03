// Clickable table rows on staff pages. A row with data-href goes to that page;
// a row with data-dialog opens that <dialog> on top. Links and buttons inside
// a row keep working on their own, and each row also has a real link or button
// for keyboard users. Delegated from the document, so rows swapped in by the
// live search (beneficiary-search.js) work too.
(function () {
  document.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-open]');
    if (opener) { document.getElementById(opener.dataset.open).showModal(); return; }
    const closer = event.target.closest('dialog [data-close]');
    if (closer) { closer.closest('dialog').close(); return; }
    // Clicking the dimmed background closes a dialog.
    if (event.target.tagName === 'DIALOG') {
      const r = event.target.getBoundingClientRect();
      const outside = event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
      if (outside) event.target.close();
      return;
    }
    const row = event.target.closest('tr.row-link');
    if (!row || event.target.closest('a, button, input, select, label')) return;
    if (row.dataset.href) window.location.assign(row.dataset.href);
    else if (row.dataset.dialog) document.getElementById(row.dataset.dialog).showModal();
  });
}());
