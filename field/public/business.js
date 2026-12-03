// Record labor day: "Add another expense" copies the last expense row.
(function () {
  const list = document.getElementById('expense-list');
  const add = document.getElementById('add-expense');
  if (!list || !add) return;
  add.hidden = false;
  add.addEventListener('click', () => {
    const rows = list.querySelectorAll('.expense-row');
    if (rows.length >= 20) return;
    const row = rows[rows.length - 1].cloneNode(true);
    const n = rows.length;
    row.querySelectorAll('select, input').forEach((el) => { el.value = ''; el.id = el.id.replace(/-\d+$/, `-${n}`); });
    row.querySelectorAll('label').forEach((el) => { el.htmlFor = el.htmlFor.replace(/-\d+$/, `-${n}`); });
    list.appendChild(row);
    row.querySelector('select').focus();
  });
}());
