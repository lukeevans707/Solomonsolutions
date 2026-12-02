// Shared helpers for the admin list pages (Contacts, Donors, Inquiries):
// paging, whitelisted filter values, and links that keep the current filters.
const PAGE_SIZE = 25; // a screenful on a phone; short pages stay fast on slow 3G

/** A filter value that must be one of `allowed`; anything else means "no filter" (''). */
const pick = (value, allowed) => (allowed.includes(value) ? value : '');

/** Free text from the address bar, trimmed and capped. */
const text = (value, max = 100) => String(value == null ? '' : value).trim().slice(0, max);

function pageNumber(value) {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n > 0 && n < 100000 ? n : 1;
}

/** Page arithmetic for `total` rows. A page past the end falls back to the last one. */
function pager(total, requestedPage, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(requestedPage, pages);
  const offset = (page - 1) * size;
  return { page, pages, total, size, offset, from: total ? offset + 1 : 0, to: Math.min(total, offset + size) };
}

/**
 * Returns qs(overrides) -> "?a=b&c=d", built from the current filters so a
 * link to another page, tab or sort keeps everything else. Empty values and
 * page 1 are left out, which keeps addresses short and readable.
 */
function makeQs(current) {
  return (overrides = {}) => {
    const merged = { ...current, ...overrides };
    const sp = new URLSearchParams();
    Object.entries(merged).forEach(([k, v]) => {
      if (v === '' || v == null || v === false) return;
      if (k === 'page' && Number(v) === 1) return;
      sp.set(k, v);
    });
    const s = sp.toString();
    return s ? `?${s}` : '';
  };
}

module.exports = { PAGE_SIZE, pick, text, pageNumber, pager, makeQs };
