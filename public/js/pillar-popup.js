// The link still opens the story page when the browser cannot show a dialog.
document.querySelectorAll('[data-pillar-popup]').forEach(function (link) {
  var dialog = document.getElementById(link.dataset.pillarPopup);
  if (!dialog || typeof dialog.showModal !== 'function') return;

  link.setAttribute('aria-haspopup', 'dialog');
  link.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    dialog.showModal();
    dialog.scrollTop = 0;
    event.preventDefault();
  });
  dialog.addEventListener('close', function () { link.focus({ preventScroll: true }); });
});
