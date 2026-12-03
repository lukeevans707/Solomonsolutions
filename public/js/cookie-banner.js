// Cookie banner enhancement. Without JavaScript the banner's buttons are plain
// forms that post to /cookies and reload the page (lib/cookies.js). With it, we
// post in the background and hide the banner, so the visitor keeps their place.
(() => {
  const banner = document.querySelector('.cookie-banner');
  if (!banner || !window.fetch) return;

  const error = banner.querySelector('.cookie-error');
  let pending = false;
  banner.querySelectorAll('form').forEach(form => {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (pending) return;
      pending = true;
      error.textContent = '';
      try {
        const response = await fetch(form.action, {
          method: 'POST',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
          body: new URLSearchParams(new FormData(form)),
        });
        if (!response.ok) throw new Error('Cookie choice not saved');
        const focused = banner.contains(document.activeElement);
        banner.remove();
        if (focused) document.querySelector('.footer-legal a[href^="/cookies"]')?.focus({ preventScroll: true });
      } catch {
        error.textContent = 'Your choice could not be saved. Please try again.';
      } finally {
        pending = false;
      }
    });
  });
})();
