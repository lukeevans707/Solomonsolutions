// Runs inside the picker iframe (see public/js/story-photo.js). Clicking a photo
// or pressing Escape sends a message to the parent page, addressed to our own
// origin only, so no other site can receive it.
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

const upload = document.querySelector('.photo-upload');
if (upload) {
  const input = upload.querySelector('input[type=file]');
  const drop = upload.querySelector('.photo-drop');
  const button = upload.querySelector('button[type=submit]');
  const progress = upload.querySelector('.photo-progress');
  const status = upload.querySelector('.photo-upload-status');
  let uploading = false;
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
        window.location.assign(request.responseURL);
      } else {
        fail(request.responseText && !request.responseText.trimStart().startsWith('<') ? request.responseText : 'Photo upload failed. Try again.');
      }
    });
    request.addEventListener('error', () => fail('Photo upload failed. Check your connection and try again.'));
    request.send(body);
  });
}
