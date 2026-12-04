// CRM > Inquiries board. Cards open a window with the inquiry and its contact
// log; reps log calls and emails and move cards between stages (drag a card,
// or use the Stage menu in the window). Admins convert Contract signed
// inquiries into donors. All requests carry the page's session token.
(function () {
  const board = document.getElementById('crm-board');
  const dialog = document.getElementById('crm-card');
  if (!board || !dialog) return;
  // Every request carries the page's session token; the server compares it with the one stored in the session (CSRF check).
  const token = board.dataset.token;
  const canWrite = board.dataset.canWrite === '1';
  const $ = (sel) => dialog.querySelector(sel);
  const errorBox = $('.crm-error');
  // The inquiry shown in the open card window (the last data loaded from the server).
  let current = null;

  // Form-encoded POST that returns the server's JSON; a non-OK reply becomes an Error carrying the server's message.
  const post = async (url, data) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, ...data }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Something went wrong. Try again.');
    return body;
  };
  const showError = (msg) => { errorBox.textContent = msg || ''; errorBox.hidden = !msg; };
  const fmtDate = (v) => (v ? new Date(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const fmtTime = (v) => (v ? new Date(v).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

  // After a card moves, fix each column's count by the number of cards added or removed since the last update, and show "Empty" when none are left.
  // (Counts can exceed the cards on screen when a column is longer than what was loaded, hence the difference rather than a recount.)
  function updateCounts() {
    board.querySelectorAll('.board-col').forEach((col) => {
      const n = col.querySelectorAll('.board-card').length;
      const count = col.querySelector('.board-count');
      const delta = n - Number(col.dataset.shown || n);
      col.dataset.shown = n;
      count.textContent = Math.max(0, Number(count.textContent) + delta);
      let empty = col.querySelector('.board-empty');
      if (!n && !empty) { empty = document.createElement('p'); empty.className = 'board-empty'; empty.textContent = 'Empty'; col.append(empty); }
      if (n && empty) empty.remove();
    });
  }
  board.querySelectorAll('.board-col').forEach((col) => { col.dataset.shown = col.querySelectorAll('.board-card').length; });

  // The server is asked first; the card only moves on screen once the change was saved.
  async function moveCard(id, status) {
    const card = board.querySelector(`.board-card[data-id="${id}"]`);
    const target = board.querySelector(`.board-col[data-status="${status}"] .board-cards`);
    await post(`/admin/inquiries/${id}/status`, { status });
    if (card && target && card.parentElement !== target) { target.prepend(card); updateCounts(); }
  }

  // Fills the card window from the server's data. Text is set with textContent (never as HTML), because names and messages come from the public.
  function render(d) {
    current = d;
    $('#crm-card-name').textContent = d.name || d.email || 'No name';
    $('.crm-card-type').textContent = d.type || 'Other';
    const facts = $('.crm-facts');
    facts.replaceChildren();
    const add = (label, value, href) => {
      if (!value) return;
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd');
      if (href) { const a = document.createElement('a'); a.href = href; a.textContent = value; dd.append(a); } else dd.textContent = value;
      facts.append(dt, dd);
    };
    add('Email', d.email, d.email ? `mailto:${d.email}` : null);
    add('Phone', d.phone, d.phone ? `tel:${d.phone.replace(/[^\d+]/g, '')}` : null);
    add('Organization', d.organization);
    add('Received', fmtDate(d.date));
    add('Newsletter', d.newsletter ? 'Yes' : 'No');
    $('.crm-note').textContent = d.message || '';
    $('.crm-note').hidden = !d.message;
    $('#crm-stage').value = d.status;
    $('.crm-convert').hidden = !(d.status === 'contract_signed' && !d.donorId);
    $('.crm-donor').hidden = !d.donorId;
    if (d.donorId) $('.crm-donor').href = `/admin/donors/${d.donorId}`;
    // Admins: the Delete popup acts on the card that is open.
    const del = document.querySelector('#person-delete form');
    if (del) { del.action = `/admin/inquiries/${d.id}/delete`; del.querySelector('.person-delete-name').textContent = d.name || 'This inquiry'; }
    const log = $('.crm-log');
    log.replaceChildren();
    if (!d.log.length) { const li = document.createElement('li'); li.className = 'crm-log-empty'; li.textContent = 'No contact yet'; log.append(li); }
    d.log.forEach((entry) => {
      const li = document.createElement('li');
      const head = document.createElement('p');
      const b = document.createElement('b'); b.textContent = entry.methodLabel;
      const meta = document.createElement('span'); meta.textContent = ` · ${fmtTime(entry.at)}${entry.by ? ` · ${entry.by}` : ''}`;
      head.append(b, meta);
      const note = document.createElement('p'); note.textContent = entry.note;
      li.append(head, note);
      log.append(li);
    });
  }

  // The card is always loaded fresh from the server, so staff see the latest status and contact log.
  async function open(id) {
    showError('');
    const form = $('.crm-log-form');
    if (form) { form.hidden = true; form.reset(); }
    try {
      const res = await fetch(`/admin/inquiries/${id}/card`, { headers: { Accept: 'application/json' } });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      render(body);
      if (!dialog.open) dialog.showModal();
    } catch (err) { alert(err.message || 'Could not open this inquiry.'); }
  }

  board.addEventListener('click', (e) => {
    const btn = e.target.closest('.board-open');
    if (btn) open(btn.closest('.board-card').dataset.id);
  });
  // /admin/inquiries?open=12 (links in staff emails) opens that card.
  const openId = new URLSearchParams(window.location.search).get('open');
  if (openId && /^\d{1,9}$/.test(openId)) {
    open(openId);
    window.history.replaceState(null, '', window.location.pathname);
  }
  $('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  // Changing the Stage menu moves the card; if the server refuses, the menu goes back to the current stage.
  $('#crm-stage').addEventListener('change', async (e) => {
    try { await moveCard(current.id, e.target.value); await open(current.id); } catch (err) { showError(err.message); e.target.value = current.status; }
  });

  const addBtn = $('[data-add-contact]');
  const form = $('.crm-log-form');
  if (addBtn && form) {
    addBtn.addEventListener('click', () => { form.hidden = false; form.querySelector('textarea').focus(); });
    form.querySelector('[data-cancel]').addEventListener('click', () => { form.hidden = true; form.reset(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      try {
        await post(`/admin/inquiries/${current.id}/log`, { method: data.get('method'), note: data.get('note') });
        // A first contact moves an Uncontacted card to Contacted on the server.
        if (current.status === 'new') {
          const card = board.querySelector(`.board-card[data-id="${current.id}"]`);
          const target = board.querySelector('.board-col[data-status="contacted"] .board-cards');
          if (card && target) { target.prepend(card); updateCounts(); }
        }
        await open(current.id);
      } catch (err) { showError(err.message); }
    });
  }

  const convert = $('[data-convert]');
  if (convert) {
    convert.addEventListener('click', async () => {
      if (!confirm('Create a donor record from this inquiry?')) return;
      try {
        const result = await post(`/admin/inquiries/${current.id}/convert`, {});
        // A converted inquiry leaves the board: it lives on as the donor record.
        const card = board.querySelector(`.board-card[data-id="${current.id}"]`);
        if (card) { card.remove(); updateCounts(); }
        dialog.close();
        if (result && result.donorId) window.location.assign(`/admin/donors/${result.donorId}`);
      } catch (err) { showError(err.message); }
    });
  }

  // Drag a card to another column to change its stage.
  if (canWrite) {
    let dragged = null;
    board.addEventListener('dragstart', (e) => {
      dragged = e.target.closest('.board-card');
      if (!dragged) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragged.dataset.id);
      dragged.classList.add('dragging');
    });
    board.addEventListener('dragend', () => { if (dragged) dragged.classList.remove('dragging'); dragged = null; board.querySelectorAll('.drop').forEach((c) => c.classList.remove('drop')); });
    board.querySelectorAll('.board-col').forEach((col) => {
      col.addEventListener('dragover', (e) => { if (dragged) { e.preventDefault(); col.classList.add('drop'); } });
      col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drop'); });
      col.addEventListener('drop', async (e) => {
        e.preventDefault();
        col.classList.remove('drop');
        if (!dragged || dragged.closest('.board-col') === col) return;
        try { await moveCard(dragged.dataset.id, col.dataset.status); } catch (err) { alert(err.message); }
      });
    });
  }
}());
