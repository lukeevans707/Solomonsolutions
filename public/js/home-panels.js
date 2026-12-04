// Home page pillar panels. Hover and keyboard focus are handled in CSS; this file only
// adds what CSS cannot: tap-to-open on touch screens (no hover there) and the
// before/after slider. Without JavaScript the panels still show their name and the
// story link works.
(function () {
  var panels = Array.prototype.slice.call(document.querySelectorAll('.tri .tp'));
  // Only on touch screens: with a mouse, hover already opens a panel, and a click would pin it open.
  var touch = window.matchMedia('(hover: none)').matches;
  panels.forEach(function (panel) {
    if (!touch) return;
    panel.addEventListener('click', function (event) {
      if (event.target.closest('a, input')) return;
      var wasOpen = panel.classList.contains('on');
      panels.forEach(function (p) { p.classList.remove('on'); });
      if (!wasOpen) panel.classList.add('on');
    });
  });

  document.querySelectorAll('.tri .ba').forEach(function (box) {
    var range = box.querySelector('input[type="range"]');
    if (!range) return;
    range.addEventListener('input', function () { box.style.setProperty('--p', range.value + '%'); });
  });
}());
