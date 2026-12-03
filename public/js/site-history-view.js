// Version history preview (a public page opened with ?history=<version> inside
// Site Editor > Version history). View only: links and forms do nothing. Text
// this version changed is highlighted; hovering or focusing it darkens the
// highlight and shows the text from before the change.
(function () {
  const data = document.getElementById('site-history-data');
  if (!data) return;
  const { changes } = JSON.parse(data.textContent);
  document.documentElement.classList.add('site-history-view');

  // View only.
  document.addEventListener('click', (e) => { if (e.target.closest('a, button, summary, label')) e.preventDefault(); }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);
  const banner = document.querySelector('.cookie-banner, #cookie-banner');
  if (banner) banner.hidden = true;

  const tip = document.createElement('div');
  tip.className = 'sh-tip';
  tip.setAttribute('role', 'tooltip');
  tip.id = 'sh-tip';
  tip.hidden = true;
  const tipLabel = document.createElement('span');
  tipLabel.className = 'sh-tip-label';
  tipLabel.textContent = 'Before';
  const tipText = document.createElement('span');
  tip.append(tipLabel, tipText);
  document.body.append(tip);

  function show(el) {
    tipText.textContent = el.dataset.shPrevious;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const width = Math.min(420, window.innerWidth - 24);
    tip.style.width = `${width}px`;
    tip.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - width - 12)) + window.scrollX}px`;
    const below = r.bottom + 8 + tip.offsetHeight < window.innerHeight;
    tip.style.top = `${(below ? r.bottom + 8 : r.top - tip.offsetHeight - 8) + window.scrollY}px`;
  }
  const hide = () => { tip.hidden = true; };

  let first = null;
  changes.forEach((c) => {
    document.querySelectorAll(`[data-site-text="${CSS.escape(c.key)}"]`).forEach((el) => {
      el.classList.add('sh-changed');
      el.dataset.shPrevious = c.previous;
      el.tabIndex = 0;
      el.setAttribute('aria-describedby', 'sh-tip');
      el.addEventListener('mouseenter', () => show(el));
      el.addEventListener('mouseleave', hide);
      el.addEventListener('focus', () => show(el));
      el.addEventListener('blur', hide);
      if (!first) first = el;
    });
  });
  // Bring the first change into view, like a document's version history.
  if (first) first.scrollIntoView({ block: 'center' });
}());
