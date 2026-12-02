// Slide-out drawers (public mobile menu, admin account panel).
// They open and close without JavaScript: a hidden checkbox is toggled by its
// <label>s (the icon, the dimmed backdrop, and the Close button), and CSS
// slides the panel in. This script only adds keyboard comfort:
//   * Escape closes an open drawer;
//   * opening moves focus into the drawer, closing returns it to the opener;
//   * the Close label can be reached with Tab and pressed with Enter/Space.
(function () {
  var toggles = document.querySelectorAll('.drawer-toggle');
  Array.prototype.forEach.call(toggles, function (toggle) {
    var drawer = document.getElementById(toggle.getAttribute('aria-controls'));
    if (!drawer) return;

    function close() {
      if (!toggle.checked) return;
      toggle.checked = false;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus();
    }

    toggle.addEventListener('change', function () {
      toggle.setAttribute('aria-expanded', toggle.checked ? 'true' : 'false');
      if (toggle.checked) {
        var first = drawer.querySelector('a, button, [tabindex="0"]');
        if (first) setTimeout(function () { first.focus(); }, 50);
      }
    });

    Array.prototype.forEach.call(drawer.querySelectorAll('.drawer-close'), function (btn) {
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('role', 'button');
      btn.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); close(); }
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
  });
})();
