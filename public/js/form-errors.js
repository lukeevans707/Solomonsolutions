// When a staff form comes back with errors, move focus to the error summary
// (views/admin/_form-errors.ejs) so keyboard and screen reader users land on
// it instead of the top of the page (WCAG 3.3.1, 2.4.3).
(function () {
  var summary = document.getElementById('form-errors');
  if (summary) summary.focus();
})();
