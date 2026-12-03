// Impact map, loaded only when the visitor presses "Load map". Leaflet and the
// map tiles are a few hundred KB, too much to download on every visit over slow
// 3G. The list of areas on the page works without the map.
// Libraries come from unpkg with integrity hashes (Subresource Integrity), so
// the browser refuses them if the CDN copy was ever tampered with. Tiles are
// OpenStreetMap. Each file gets 15 seconds; after that a clear error shows instead of hanging.
(() => {
  const button = document.getElementById('load-impact-map');
  if (!button) return;
  const status = document.getElementById('impact-map-status');
  const container = document.getElementById('impact-map');
  const areas = document.querySelectorAll('.impact-map-areas li');
  button.hidden = false;

  function load(tag, url, integrity) {
    return new Promise((resolve, reject) => {
      const element = document.createElement(tag);
      if (tag === 'link') {
        element.rel = 'stylesheet';
        element.href = url;
      } else {
        element.src = url;
      }
      element.integrity = integrity;
      element.crossOrigin = 'anonymous';
      const timer = setTimeout(() => reject(new Error('Map resource timed out')), 15000);
      element.onload = () => { clearTimeout(timer); resolve(); };
      element.onerror = () => { clearTimeout(timer); reject(new Error('Map resource unavailable')); };
      document.head.append(element);
    });
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Loading map…';
    try {
      await Promise.all([
        load('link', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='),
        load('link', 'https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css', 'sha384-pmjIAcz2bAn0xukfxADbZIb3t8oRT9Sv0rvO+BR5Csr6Dhqq+nZs59P0pPKQJkEV'),
        load('link', 'https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css', 'sha384-wgw+aLYNQ7dlhK47ZPK7FRACiq7ROZwgFNg0m04avm4CaXS+Z9Y7nMu8yNjBKYC+'),
        load('script', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='),
      ]);
      await load('script', 'https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js', 'sha384-eXVCORTRlv4FUUgS/xmOyr66XBVraen8ATNLMESp92FKXLAMiKkerixTiBvXriZr');
      container.hidden = false;
      const map = L.map(container, { scrollWheelZoom: false, maxBounds: [[-15, 152], [-4, 173]] })
        .fitBounds([[-12.5, 154], [-5, 170]]);
      map.setMinZoom(map.getZoom());
      map.setMaxZoom(11);
      const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 11,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      tiles.on('tileerror', () => {
        status.textContent = 'Some map tiles could not load. Please check your connection.';
      });
      const markers = L.markerClusterGroup({ showCoverageOnHover: false });
      areas.forEach((area) => {
        const position = [Number(area.dataset.lat), Number(area.dataset.lng)];
        const popup = document.createElement('p');
        popup.textContent = area.textContent;
        L.marker(position, { title: area.textContent }).bindPopup(popup).addTo(markers);
        L.circle(position, { radius: 8000, interactive: false }).addTo(map);
      });
      markers.addTo(map);
      status.textContent = areas.length
        ? 'Select a marker to see projects. Use the map controls to zoom.'
        : 'Use the map controls to explore.';
      button.hidden = true;
    } catch (error) {
      container.hidden = true;
      status.textContent = 'The map could not load. Check your connection and try again.';
      button.disabled = false;
    }
  });
})();
