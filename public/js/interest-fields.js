// Shows only the extra questions that match the chosen type. Without this
// script every group stays visible, so the form still works.
(function () {
  var select = document.getElementById('interest');
  var groups = document.querySelectorAll('.interest-group');
  if (!select || !groups.length) return;
  var box = document.getElementById('involved-form');
  var tones = { donate: 'sun', university: 'blue', partner: 'green' };
  function update() {
    if (box) box.className = box.className.replace(/ tone-\w+/g, '') + ' tone-' + (tones[select.value] || 'blue');
    groups.forEach(function (group) {
      group.hidden = group.getAttribute('data-for') !== select.value;
    });
  }
  select.addEventListener('change', update);
  update();
})();
