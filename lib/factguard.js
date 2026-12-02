// A cheap, deterministic check on AI-written text: it lists every web address,
// email address and number in the draft that does NOT appear in the material
// the AI was allowed to use (the approved facts, the visitor's message, or the
// editor's notes). It cannot prove a draft is true, but it reliably catches the
// most damaging inventions (a made-up amount, date, link or phone number) and
// puts them in front of the person who approves the text.
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"')]+/gi;
const NUMBER_RE = /\$?\d[\d,]*(?:\.\d+)?%?/g;

const norm = (s) => String(s).toLowerCase().replace(/[.,;:!?)\]]+$/, '');
const normNumber = (s) => s.replace(/[$,]/g, '').replace(/\.0+$/, '');

function itemsIn(text) {
  const t = String(text || '');
  const emails = t.match(EMAIL_RE) || [];
  const withoutEmails = t.replace(EMAIL_RE, ' ');
  const urls = withoutEmails.match(URL_RE) || [];
  const rest = withoutEmails.replace(URL_RE, ' ');
  const numbers = (rest.match(NUMBER_RE) || []).filter((n) => /\d/.test(n));
  return { emails, urls, numbers };
}

/** Everything in `text` that none of `sources` contains. Returns unique strings. */
function findUnsupported(text, sources) {
  const src = sources.map((s) => String(s || ''));
  const srcLower = src.map((s) => s.toLowerCase());
  const srcNumbers = new Set(src.flatMap((s) => itemsIn(s).numbers.map(normNumber)));
  const { emails, urls, numbers } = itemsIn(text);
  const out = new Set();
  [...emails, ...urls].forEach((x) => { if (!srcLower.some((s) => s.includes(norm(x)))) out.add(x.replace(/[.,;:!?)\]]+$/, '')); });
  numbers.forEach((n) => { if (!srcNumbers.has(normNumber(n.replace(/[.,;:!?)\]]+$/, '')))) out.add(n.replace(/[.,]+$/, '')); });
  return [...out];
}

// Words that look like the NAMES of people or places: capitalised words in the
// middle of a sentence that none of `sources` contains. (A word that starts a
// sentence is capitalised anyway, so it is skipped.) Used on story notes, to
// stop names slipping in, and on story drafts, to catch names the AI invented.
// It will sometimes flag an ordinary capitalised word; that is deliberate: it
// only asks a person to look, and the person decides.
const NAME_RE = /(^|[.!?]\s+|\n\s*)?\b([A-Z][a-z]{2,})\b/g;

function findNames(text, sources) {
  const src = sources.map((s) => String(s || '').toLowerCase()).join('\n');
  const out = new Set();
  let m;
  const t = String(text || '');
  NAME_RE.lastIndex = 0;
  while ((m = NAME_RE.exec(t)) !== null) {
    const atSentenceStart = m[1] !== undefined || m.index === 0;
    if (atSentenceStart) continue;
    if (!src.includes(m[2].toLowerCase())) out.add(m[2]);
  }
  return [...out];
}

module.exports = { findUnsupported, findNames };
