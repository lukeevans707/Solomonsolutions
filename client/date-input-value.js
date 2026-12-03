function dateInputValue(value) {
  if (value == null) return '';
  return value.isValid() ? value.format('YYYY-MM-DD') : null;
}

module.exports = { dateInputValue };
