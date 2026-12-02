// Copy buttons for approved replies. The text is also in a read-only box staff
// can select by hand, so the page works without this script; it only reveals
// the buttons and does the copying.
document.querySelectorAll('[data-copy]').forEach(function (b) { b.hidden = false; });
document.addEventListener('click', function (e) {
  var btn = e.target.closest('[data-copy]');
  if (!btn) return;
  var el = document.getElementById(btn.getAttribute('data-copy'));
  if (!el) return;
  var done = function () {
    var live = document.getElementById('copy-status');
    if (live) { live.textContent = 'Copied.'; setTimeout(function () { live.textContent = ''; }, 2500); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(el.value).then(done, function () { el.select(); document.execCommand('copy'); done(); });
  } else { el.select(); document.execCommand('copy'); done(); }
});
