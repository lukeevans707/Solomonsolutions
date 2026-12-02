'use strict';
document.addEventListener('click', (event) => {
  const button = event.target.closest('.photo-select');
  if (!button || window.parent === window) return;
  const id = button.dataset.id;
  window.parent.postMessage({ type: 'srca-photo-selected', id, src: `/media/${id}`, alt: button.dataset.alt }, window.location.origin);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && window.parent !== window) {
    event.preventDefault();
    window.parent.postMessage({ type: 'srca-photo-escape' }, window.location.origin);
  }
});
