// Each Get involved card opens a popup about that group. Its button closes the
// popup, picks the type in the form and scrolls to it. Without JavaScript (or
// dialog support) the card and button are plain links to the form.
(function () {
  var select = document.getElementById('interest');
  var source = document.querySelector('input[name="sourcePage"]');
  var starting = false; // true while a start link closes a popup, so focus goes to the form, not back to the card
  document.querySelectorAll('[data-involved-popup]').forEach(function (card) {
    var dialog = document.getElementById(card.dataset.involvedPopup);
    if (!dialog || typeof dialog.showModal !== 'function') return;
    card.setAttribute('aria-haspopup', 'dialog');
    card.addEventListener('click', function (event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      dialog.showModal();
      dialog.scrollTop = 0;
    });
    dialog.addEventListener('close', function () { if (!starting) card.focus({ preventScroll: true }); starting = false; });
    dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
  });

  // Every "start" link (in a popup, or the Write to us link) reveals the form with that type chosen.
  document.querySelectorAll('[data-involved-start]').forEach(function (start) {
    if (!select) return;
    start.addEventListener('click', function (event) {
      event.preventDefault();
      var dialog = start.closest('dialog');
      starting = Boolean(dialog);
      if (dialog) dialog.close();
      select.value = start.dataset.involvedStart;
      select.dispatchEvent(new Event('change'));
      if (source) source.value = '/get-involved?type=' + start.dataset.involvedStart;
      var section = document.getElementById('involved-section');
      if (section) section.hidden = false;
      if (section) section.scrollIntoView({ block: 'start' });
      var name = document.getElementById('name');
      if (name) name.focus({ preventScroll: true });
    });
  });
})();
