// Copy buttons for approved replies. The text is also in a read-only box staff
// can select by hand, so the page works without this script; it only reveals
// the buttons and does the copying.
document.querySelectorAll('[data-copy]').forEach(function (b) { b.hidden = false; });
document.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-copy]');
  if (!btn) return;
  var el = document.getElementById(btn.getAttribute('data-copy'));
  if (!el) return;
  var status = function (message) {
    var live = document.getElementById('copy-status');
    if (live) { live.textContent = message; setTimeout(function () { live.textContent = ''; }, 2500); }
  };
  var fallback = function () {
    el.select();
    status(document.execCommand('copy') ? 'Copied.' : 'Copy failed. Select and copy the text by hand.');
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(el.value).then(function () { status('Copied.'); }, fallback);
  } else { fallback(); }
});
