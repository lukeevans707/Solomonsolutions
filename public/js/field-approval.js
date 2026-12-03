// Admin > Field approval: clicking a row opens that report in a window on top
// of the list; sync problems go to their comparison page.
(function () {
  document.querySelectorAll('.fa-row').forEach((row) => {
    row.addEventListener('click', (event) => {
      if (event.target.closest('a, button')) return;
      if (row.dataset.href) window.location.assign(row.dataset.href);
      else document.getElementById(row.dataset.dialog).showModal();
    });
  });
  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById(btn.dataset.open).showModal());
  });
  document.querySelectorAll('.fa-dialog').forEach((dialog) => {
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    // Clicking the dimmed background closes it too.
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  });
}());
