// Story editor: "Choose photo" opens the photo library picker in a dialog
// (an iframe of /admin/photos/picker). The picker tells us which photo was
// chosen with postMessage; we accept the message only from our own origin and
// our own iframe, and only if the ID looks like a photo ID.
'use strict';

const dialog = document.getElementById('story-photo-dialog');
const picker = document.getElementById('story-photo-picker');
const photoId = document.getElementById('photoId');
const preview = document.getElementById('story-photo-preview');
const image = document.getElementById('story-photo-image');
const remove = document.getElementById('removePhoto');

document.getElementById('choose-story-photo').addEventListener('click', () => {
  picker.src = '/admin/photos/picker';
  dialog.showModal();
});
document.getElementById('close-story-photo').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { picker.removeAttribute('src'); document.getElementById('choose-story-photo').focus(); });
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.source !== picker.contentWindow || !event.data) return;
  if (event.data.type === 'srca-photo-escape') { dialog.close(); return; }
  if (event.data.type !== 'srca-photo-selected' || typeof event.data.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.data.id)) return;
  photoId.value = event.data.id;
  image.hidden = false;
  document.getElementById('story-photo-unavailable').hidden = true;
  image.src = '/media/' + encodeURIComponent(event.data.id);
  image.alt = typeof event.data.alt === 'string' ? event.data.alt : '';
  preview.hidden = false;
  remove.checked = false;
  dialog.close();
});

const guardianFields = document.getElementById('guardian-fields');
const guardianInputs = guardianFields.querySelectorAll('input');
function updateGuardian() {
  const isChild = document.querySelector('input[name="child"]:checked')?.value === 'yes';
  guardianFields.hidden = !isChild;
  guardianInputs.forEach((input) => { input.required = isChild; });
}
document.querySelectorAll('input[name="child"]').forEach((input) => input.addEventListener('change', updateGuardian));
updateGuardian();

document.querySelectorAll('.story-form textarea').forEach((textarea) => {
  function resize() {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
  }
  textarea.addEventListener('input', resize);
  resize();
});
