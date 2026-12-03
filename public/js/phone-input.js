// Phone fields: as the person types, keep only digits (max 13, enough for
// +677 and international numbers), spaces, brackets and dashes. The cursor is
// put back where it was so editing the middle of a number still works.
// The server validates the number again; this is only a convenience.
'use strict';

document.querySelectorAll('input[type="tel"][name="phone"]').forEach((input) => {
  const limit = (value) => {
    let digits = 0;
    return Array.from(value).filter((char) => {
      if (/[0-9]/.test(char)) return ++digits <= 13;
      return /[ ()-]/.test(char);
    }).join('');
  };
  input.addEventListener('input', () => {
    const position = limit(input.value.slice(0, input.selectionStart)).length;
    input.value = limit(input.value);
    input.setSelectionRange(position, position);
  });
});
