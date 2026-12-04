// Story editor: shows the guardian fields when a child is in the story, and
// grows the text boxes as you type. The photo is chosen with the shared
// "Select photo" field (views/admin/_photo-select.ejs, public/js/photo-select.js).
'use strict';

const guardianFields = document.getElementById('guardian-fields');
const guardianInputs = guardianFields ? guardianFields.querySelectorAll('input') : [];
function updateGuardian() {
  if (!guardianFields) return;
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
