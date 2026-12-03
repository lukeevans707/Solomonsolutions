// Version history: confirm before restoring.
(function () {
  const form = document.querySelector('.vh-restore');
  if (form) form.addEventListener('submit', (e) => { if (!window.confirm(form.dataset.confirm)) e.preventDefault(); });
}());
