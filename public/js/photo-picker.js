// Photo picker (views/admin/photos.ejs), shown in an iframe inside a popup on
// the website editor, business profiles and stories. Clicking a photo selects
// it; Save sends the choice to the parent page with postMessage, addressed to
// our own origin only, so no other site can receive it. Cancel or Escape
// closes the popup. Also sends the shared upload popup (_photo-upload-dialog).
'use strict';
const inFrame = window.parent !== window;
const tell = (message) => { if (inFrame) window.parent.postMessage(message, window.location.origin); };
const saveButton = document.getElementById('picker-save');
let chosen = null;
// Marks one photo as selected (aria-selected) and enables Save only while something is selected.
function choose(button) {
  document.querySelectorAll('.photo-select[aria-selected="true"]').forEach((b) => b.setAttribute('aria-selected', 'false'));
  chosen = button;
  if (button) button.setAttribute('aria-selected', 'true');
  if (saveButton) saveButton.disabled = !button;
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('.photo-select');
  if (button) choose(button);
});
if (saveButton) {
  const main = document.getElementById('main');
  // Reopen with the current photo (or one just uploaded) already selected and scrolled into view.
  const preselected = main && main.dataset.selected && document.querySelector(`.photo-select[data-id="${CSS.escape(main.dataset.selected)}"]`);
  if (preselected) { choose(preselected); preselected.scrollIntoView({ block: 'center' }); }
  saveButton.addEventListener('click', () => {
    if (!chosen) return;
    const id = chosen.dataset.id;
    tell({ type: 'srca-photo-selected', id, src: `/media/${id}`, alt: chosen.dataset.alt });
  });
  document.getElementById('picker-cancel').addEventListener('click', () => tell({ type: 'srca-photo-escape' }));
  const original = document.getElementById('picker-original');
  if (original) original.addEventListener('click', () => tell({ type: 'srca-photo-original' }));
}
// Escape inside the iframe asks the parent page to close the popup, unless a dialog inside the picker is open.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && inFrame && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    tell({ type: 'srca-photo-escape' });
  }
});

const upload = document.querySelector('.photo-upload');
if (upload) {
  const input = upload.querySelector('input[type=file]');
  const drop = upload.querySelector('.photo-drop');
  const button = upload.querySelector('button[type=submit]');
  const progress = upload.querySelector('.photo-progress');
  const status = upload.querySelector('.photo-upload-status');
  let uploading = false;
  // Quick client-side size check for fast feedback.
  const checkFile = () => {
    const file = input.files[0];
    const error = file && file.size > 3 * 1024 * 1024 ? 'Choose a photo no larger than 3 MB.' : '';
    input.setCustomValidity(error);
    status.textContent = error;
    return !error;
  };
  input.addEventListener('change', checkFile);
  for (const name of ['dragenter', 'dragover']) drop.addEventListener(name, (event) => {
    event.preventDefault();
    if (!uploading) drop.classList.add('dragging');
  });
  for (const name of ['dragleave', 'drop']) drop.addEventListener(name, (event) => {
    event.preventDefault();
    drop.classList.remove('dragging');
    if (name === 'drop' && !uploading && event.dataTransfer.files.length) {
      input.files = event.dataTransfer.files;
      checkFile();
    }
  });
  upload.addEventListener('submit', (event) => {
    event.preventDefault();
    if (uploading || !checkFile() || !upload.reportValidity()) return;
    const body = new FormData(upload);
    uploading = true;
    button.disabled = true;
    input.disabled = true;
    progress.hidden = false;
    progress.value = 0;
    status.textContent = 'Uploading photo…';
    // XMLHttpRequest rather than fetch, because it reports upload progress for the progress bar.
    const request = new XMLHttpRequest();
    request.open('POST', upload.action);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) progress.value = Math.round(event.loaded / event.total * 100);
    });
    const fail = (message) => {
      uploading = false;
      button.disabled = false;
      input.disabled = false;
      progress.hidden = true;
      status.textContent = message;
    };
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300 && request.responseURL) {
        // In the picker, stay on the picker (keeping its options) with the new photo selected.
        const selected = new URL(request.responseURL).searchParams.get('selected');
        if (saveButton && selected) {
          const here = new URL(window.location.href);
          here.searchParams.set('selected', selected);
          window.location.assign(here.href);
        } else window.location.assign(request.responseURL);
      } else {
        fail(request.responseText && !request.responseText.trimStart().startsWith('<') ? request.responseText : 'Photo upload failed. Try again.');
      }
    });
    request.addEventListener('error', () => fail('Photo upload failed. Check your connection and try again.'));
    request.send(body);
  });
}
