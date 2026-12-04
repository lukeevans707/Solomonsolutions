// People > Partners: after a failed save, re-open the popup that has the errors.
'use strict';
document.querySelectorAll('dialog[data-open-on-load]').forEach((dialog) => dialog.showModal());
// Delete asks first; it cannot be undone.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-confirm]');
  if (button && !window.confirm(button.dataset.confirm)) event.preventDefault();
});
