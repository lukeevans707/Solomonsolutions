// CSV for exports that staff open in Excel or Sheets.
//
// A cell that starts with = + - @ (or a tab or return) is run as a formula by
// spreadsheets, so a donor named "=HYPERLINK(...)" could do harm when an admin
// opens the file. Those cells get a leading apostrophe, which spreadsheets show
// as plain text. Everything is quoted, and the file starts with a byte-order
// mark so Excel reads names with accents correctly.
function cell(value) {
  let s = value == null ? '' : value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** columns: [{ header, value: (row) => any }] */
function toCsv(rows, columns) {
  const lines = [columns.map((c) => cell(c.header)).join(',')];
  rows.forEach((r) => lines.push(columns.map((c) => cell(c.value(r))).join(',')));
  return `﻿${lines.join('\r\n')}\r\n`;
}

module.exports = { toCsv, cell };
