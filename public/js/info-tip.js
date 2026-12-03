// "i" icon bubbles (details.info-tip). Only one is open at a time, a click
// anywhere else or Escape closes it, and the bubble's pointer is lined up with
// the icon. Without JavaScript the icon still opens and closes on click.
(function () {
  'use strict';
  const tips = () => Array.from(document.querySelectorAll('details.info-tip'));

  function point(tip) {
    const bubble = tip.querySelector('p');
    const parent = tip.parentElement;
    if (!bubble || !parent) return;
    const icon = tip.querySelector('summary span').getBoundingClientRect();
    const box = bubble.getBoundingClientRect();
    // Icon centre measured from the bubble's left edge, kept inside its rounded corners.
    const x = icon.left + icon.width / 2 - box.left;
    bubble.style.setProperty('--tip-x', Math.max(18, Math.min(box.width - 18, x)) + 'px');
  }

  document.addEventListener('toggle', (event) => {
    const tip = event.target;
    if (!(tip instanceof HTMLDetailsElement) || !tip.classList.contains('info-tip') || !tip.open) return;
    tips().forEach((other) => { if (other !== tip) other.open = false; });
    point(tip);
  }, true);

  document.addEventListener('click', (event) => {
    tips().forEach((tip) => { if (tip.open && !tip.contains(event.target)) tip.open = false; });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const open = tips().find((tip) => tip.open);
    if (!open) return;
    open.open = false;
    open.querySelector('summary').focus();
    // Closing the bubble shouldn't also close the popup around it.
    event.stopPropagation();
    event.preventDefault();
  }, true);
})();
