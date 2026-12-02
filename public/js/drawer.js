// Slide-out drawers (public mobile menu, admin account panel).
// The checkbox and labels work without JavaScript. Add focus management
// here so keyboard users can open and close the drawers from either end.
(function () {
  var toggles = document.querySelectorAll('.drawer-toggle');
  Array.prototype.forEach.call(toggles, function (toggle) {
    var drawer = document.getElementById(toggle.getAttribute('aria-controls'));
    if (!drawer) return;

    var isModal = drawer.hasAttribute('data-modal-drawer');
    if (isModal) {
      drawer.setAttribute('role', 'dialog');
      drawer.setAttribute('aria-modal', 'true');
    }

    function isOpen() {
      return toggle.checked && drawer.getClientRects().length > 0;
    }

    function controls() {
      return drawer.querySelectorAll('a[href], button:not([disabled]), [tabindex="0"]');
    }

    function close() {
      toggle.checked = false;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus();
    }

    toggle.addEventListener('change', function () {
      toggle.setAttribute('aria-expanded', toggle.checked ? 'true' : 'false');
      if (isOpen()) {
        var first = controls()[0];
        if (first) first.focus();
      } else if (isModal && !toggle.checked) {
        toggle.focus();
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
      if (!isOpen()) return;
      if (e.key === 'Escape') {
        close();
        return;
      }
      if (!isModal || e.key !== 'Tab') return;

      // The backdrop covers the page. Keep Tab on controls the user can see.
      var items = controls();
      var first = items[0];
      var last = items[items.length - 1];
      var active = document.activeElement;
      if (!first) return;
      if (!drawer.contains(active) || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    });
  });
})();
