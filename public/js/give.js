// Impact page gift picker (Giving Machine style). Visitors add gifts with
// + and −, then "Submit donation" opens a payment window.
//
// DEMO ONLY: payments are not connected. The card fields have no name
// attributes and the form uses method="dialog", so nothing typed into them is
// ever sent or saved. Submitting just says no payment was taken.
(function () {
  const give = document.getElementById('give');
  const dialog = document.getElementById('pay-dialog');
  if (!give || !dialog) return;
  give.querySelectorAll('.js-only').forEach((el) => { el.hidden = false; });

  const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
  const gifts = [...give.querySelectorAll('.gift')].map((el) => ({
    el,
    name: el.dataset.name,
    amount: Number(el.dataset.amount),
    count: 0,
    out: el.querySelector('output'),
    minus: el.querySelector('[data-step="-1"]'),
  }));
  const summary = document.getElementById('give-summary');
  const amount = document.getElementById('give-amount');
  const openBtn = document.getElementById('give-open');

  const chosen = () => gifts.filter((g) => g.count > 0);
  const total = () => gifts.reduce((s, g) => s + g.count * g.amount, 0);

  function render() {
    gifts.forEach((g) => {
      g.out.textContent = g.count;
      g.minus.disabled = g.count === 0;
      g.el.classList.toggle('on', g.count > 0);
    });
    const items = chosen();
    summary.textContent = items.length
      ? items.map((g) => `${g.count} × ${g.name}`).join(', ')
      : 'Choose a gift above.';
    amount.textContent = money(total());
    openBtn.disabled = items.length === 0;
  }

  gifts.forEach((g) => {
    g.el.querySelectorAll('.qty-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        g.count = Math.max(0, Math.min(99, g.count + Number(btn.dataset.step)));
        render();
      });
    });
  });

  // ---------- Payment window (demo) ----------
  const form = document.getElementById('pay-form');
  const fields = document.getElementById('pay-fields');
  const done = document.getElementById('pay-done');
  const submit = document.getElementById('pay-submit');

  openBtn.addEventListener('click', () => {
    const lines = document.getElementById('pay-lines');
    lines.replaceChildren(...chosen().map((g) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${g.count} × ${g.name}`;
      const value = document.createElement('b');
      value.textContent = money(g.count * g.amount);
      li.append(label, value);
      return li;
    }));
    document.getElementById('pay-total').textContent = money(total());
    document.getElementById('pay-submit-amount').textContent = money(total());
    form.reset();
    fields.hidden = false;
    done.hidden = true;
    submit.hidden = false;
    dialog.showModal();
    document.getElementById('pay-name').focus();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    form.reset(); // clear anything typed straight away
    fields.hidden = true;
    submit.hidden = true;
    done.hidden = false;
    done.textContent = `Thank you! This is a demo, so no payment was taken and nothing was saved. Your ${money(total())} gift was not charged.`;
    document.getElementById('pay-cancel').focus();
  });

  document.getElementById('pay-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => form.reset());
  // Clicking the dimmed background closes the window too.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  render();
}());
