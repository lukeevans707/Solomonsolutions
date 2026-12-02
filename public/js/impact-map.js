// Impact page map (Leaflet). Pin locations come from the page as JSON
// (approved events only, rounded to about 10 km by routes/public.js).
(function () {
  const dataEl = document.getElementById('map-data');
  const locations = dataEl ? JSON.parse(dataEl.textContent) : [];
  if (window.L) {
    const islands = L.latLngBounds([-12.5, 155.3], [-6.5, 170.3]);
    const map = L.map('map', {
      scrollWheelZoom: false,
      touchZoom: true,
      maxBounds: [[-15, 152], [-4, 173]],
      maxBoundsViscosity: 1,
    }).fitBounds(islands);
    map.setMinZoom(map.getZoom());
    map.setMaxZoom(map.getMinZoom() + 9);
    map.getContainer().addEventListener('wheel', (event) => {
      if (event.shiftKey) map.scrollWheelZoom.enable();
      else map.scrollWheelZoom.disable();
    }, { capture: true });
    let touchCenter;
    map.getContainer().addEventListener('touchstart', (event) => {
      if (event.touches.length === 2) {
        const [a, b] = event.touches;
        touchCenter = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
      }
    });
    map.getContainer().addEventListener('touchmove', (event) => {
      if (event.touches.length !== 2 || !touchCenter) return;
      const [a, b] = event.touches;
      const next = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
      if (Math.abs(next.distance - touchCenter.distance) < 2) {
        event.preventDefault();
        map.panBy([touchCenter.x - next.x, touchCenter.y - next.y], { animate: false });
      }
      touchCenter = next;
    }, { passive: false });
    map.getContainer().addEventListener('touchend', () => { touchCenter = null; });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    const areaZoom = map.getMinZoom() + 7;
    const pins = L.markerClusterGroup ? L.markerClusterGroup({
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: false,
      zoomToBoundsOnClick: false,
      iconCreateFunction(cluster) {
        const size = Math.max(24, 40 - (map.getZoom() - map.getMinZoom()) * 3);
        return L.divIcon({
          html: `<div style="--cluster-size:${size}px"><span>${cluster.getChildCount()}</span></div>`,
          className: 'map-cluster',
          iconSize: [44, 44],
        });
      },
    }) : L.layerGroup();
    pins.addTo(map);
    if (pins.refreshClusters) {
      pins.on('clusterclick', (event) => event.layer.zoomToBounds());
    }
    if (pins.refreshClusters) map.on('zoomend', () => pins.refreshClusters());
    const areas = L.layerGroup();
    const mappedLocations = locations.filter((l) => Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng)));
    mappedLocations.forEach((l) => {
      const pin = L.marker([Number(l.lat), Number(l.lng)], { title: l.title || 'Unnamed project' });
      pin.on('click', () => map.setView(pin.getLatLng(), areaZoom));
      L.circle(pin.getLatLng(), { radius: 2000 }).on('click', (event) => {
        const popup = document.createElement('div');
        mappedLocations.forEach((location) => {
          if (map.distance(event.latlng, [Number(location.lat), Number(location.lng)]) > 2000) return;
          const entry = document.createElement('div');
          const title = document.createElement('strong');
          title.textContent = location.title || 'Unnamed project';
          entry.append(title, document.createElement('br'), document.createTextNode(location.type || ''));
          popup.append(entry);
        });
        L.popup().setLatLng(event.latlng).setContent(popup).openOn(map);
      }).addTo(areas);
      pins.addLayer(pin);
    });
    function updateAreas() {
      if (map.getZoom() >= areaZoom) {
        map.removeLayer(pins);
        map.addLayer(areas);
      } else {
        map.removeLayer(areas);
        map.addLayer(pins);
      }
    }
    map.on('zoomend', updateAreas);
    updateAreas();
  } else {
    document.getElementById('map').innerHTML = '<p style="padding:20px">The map could not load. Check your connection and try again.</p>';
  }
})();
