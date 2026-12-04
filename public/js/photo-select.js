// "Select photo" fields (views/admin/_photo-select.ejs). Select photo opens the
// photo picker (/admin/photos/picker) in a popup; its Save sends the chosen
// photo back with postMessage. We accept the message only from our own origin
// and our own iframe, and only if the ID looks like a photo ID.
'use strict';
(() => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  document.querySelectorAll('[data-photo-select]').forEach((field) => {
    const input = field.querySelector('[data-photo-input]');
    const preview = field.querySelector('[data-photo-preview]');
    const none = field.querySelector('[data-photo-none]');
    const remove = field.querySelector('[data-photo-remove]');
    const open = field.querySelector('[data-photo-open]');
    const dialog = field.querySelector('[data-photo-dialog]');
    const frame = field.querySelector('[data-photo-frame]');
    const show = (src) => {
      preview.hidden = !src; none.hidden = Boolean(src); remove.hidden = !src;
      if (src) preview.src = src; else preview.removeAttribute('src');
    };
    open.addEventListener('click', () => {
      frame.src = '/admin/photos/picker' + (UUID.test(input.value) ? '?selected=' + encodeURIComponent(input.value) : '');
      dialog.showModal();
    });
    remove.addEventListener('click', () => { input.value = ''; show(''); });
    dialog.addEventListener('close', () => { frame.removeAttribute('src'); open.focus(); });
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin || event.source !== frame.contentWindow || !event.data || !dialog.open) return;
      if (event.data.type === 'srca-photo-escape') { dialog.close(); return; }
      if (event.data.type !== 'srca-photo-selected' || typeof event.data.id !== 'string' || !UUID.test(event.data.id)) return;
      input.value = event.data.id;
      show('/admin/photos/' + encodeURIComponent(event.data.id) + '/preview');
      dialog.close();
    });
  });
})();
