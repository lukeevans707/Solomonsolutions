// Impact page gift picker. Payments are not connected.
(function () {
  const give = document.getElementById('give');
  if (!give) return;
  give.querySelectorAll('.js-only').forEach((el) => { el.hidden = false; });

  const money = (n) => {
    const currency = give.dataset.currency;
    const formatted = new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n / 100);
    return formatted.includes(currency) ? formatted : `${formatted} ${currency}`;
  };
  const gifts = [...give.querySelectorAll('.gift')].map((el) => ({
    el,
    name: el.dataset.name,
    amount: Math.round(Number(el.dataset.amount) * 100),
    count: 0,
    out: el.querySelector('output'),
    minus: el.querySelector('[data-step="-1"]'),
  }));
  const summary = document.getElementById('give-summary');
  const amount = document.getElementById('give-amount');
  const checkout = document.getElementById('give-checkout');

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
      : 'No gifts selected.';
    const formatted = money(total());
    amount.textContent = formatted;
    checkout.textContent = `Checkout — ${formatted}`;
    checkout.disabled = items.length === 0;
  }

  gifts.forEach((g) => {
    g.el.querySelectorAll('.qty-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        g.count = Math.max(0, Math.min(99, g.count + Number(btn.dataset.step)));
        render();
      });
    });
  });
  checkout.addEventListener('click', () => {
    if (!checkout.disabled) window.location.assign('/checkout');
  });


  render();
}());
