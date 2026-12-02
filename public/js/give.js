// Impact page gift picker. Payments are not connected.
(function () {
  const give = document.getElementById('give');
  const dialog = document.getElementById('pay-dialog');
  if (!give || !dialog) return;
  give.querySelectorAll('.js-only').forEach((el) => { el.hidden = false; });

  const money = (n) => `${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)} USD`;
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

  openBtn.addEventListener('click', () => dialog.showModal());
  // Clicking the dimmed background closes the window too.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  render();
}());
