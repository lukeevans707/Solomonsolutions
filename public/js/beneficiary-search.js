// Beneficiary list: search as you type. Without JavaScript the filter form
// still works with its Apply button.
//   * Waits 300 ms after typing stops, so we don't send a request per key.
//   * Cancels the previous request (AbortController) and ignores late answers
//     (the revision counter), so results never jump back to an older search.
//   * Fetches the same server-rendered page and swaps in the results, so there
//     is one source of truth for filtering (the server).
//   * Announces the result count to screen readers through a status region.
(function () {
  const form = document.getElementById('beneficiary-filters');
  const results = document.getElementById('beneficiary-results');
  const status = document.getElementById('beneficiary-search-status');
  const search = form.elements.q;
  let timer;
  let controller;
  let revision = 0;
  let hasSearchHistory = false;

  function cancel() {
    revision += 1;
    clearTimeout(timer);
    if (controller) controller.abort();
    results.removeAttribute('aria-busy');
    status.textContent = '';
  }

  function schedule() {
    cancel();
    const current = revision;
    results.setAttribute('aria-busy', 'true');
    status.className = 'sr-only';
    status.textContent = 'Searching beneficiaries';
    timer = setTimeout(async function () {
      const url = new URL(form.action, window.location.href);
      for (const name of ['q', 'seen', 'village', 'sort']) {
        const value = form.elements[name].value;
        if (value) url.searchParams.set(name, value);
      }
      controller = new AbortController();
      try {
        const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok || response.redirected) throw new Error('Search failed');
        const html = await response.text();
        if (current !== revision) return;
        const page = new DOMParser().parseFromString(html, 'text/html');
        const updated = page.getElementById('beneficiary-results');
        const summary = updated && updated.querySelector('.pager [role="status"]');
        if (!updated || !summary) throw new Error('Search results missing');
        results.replaceChildren(...updated.childNodes);
        status.textContent = summary.textContent.trim();
        results.removeAttribute('aria-busy');
        if (url.href !== window.location.href) {
          window.history[hasSearchHistory ? 'replaceState' : 'pushState'](null, '', url);
          hasSearchHistory = true;
        }
      } catch (err) {
        if (current !== revision) return;
        results.removeAttribute('aria-busy');
        status.className = 'hint';
        status.textContent = 'Search could not update. Press Apply to try again.';
      }
    }, 300);
  }

  search.addEventListener('compositionstart', cancel);
  search.addEventListener('compositionend', schedule);
  search.addEventListener('input', function (event) {
    if (!event.isComposing) schedule();
  });
  for (const name of ['seen', 'village', 'sort']) {
    form.elements[name].addEventListener('change', schedule);
  }
  window.addEventListener('popstate', function () {
    cancel();
    window.location.reload();
  });
})();
