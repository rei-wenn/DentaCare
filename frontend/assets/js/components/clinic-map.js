// Contact page map (pages/contact.html).
// - An interactive Leaflet map (OpenStreetMap tiles; no API key) with the clinic pin.
// - "Locate me" asks the browser for the visitor's position (HTML5 Geolocation), marks
//   it with a blue dot, flies the map so both places fit, and draws the road route from
//   the public OSRM router (a dashed straight line if routing is unavailable).
// - "Get directions" then opens Google Maps from the visitor's spot to the clinic.
// - If Leaflet cannot load, the Google Maps embed is shown instead, and the button still
//   measures the distance and prepares "Get directions".
// The helpers above mountClinicMap() are pure, so tests can import this file in Node.

const LEAFLET_CSS = {
  href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  integrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
};
const LEAFLET_JS = {
  src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  integrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
};
// OpenStreetMap's own tiles: free, no API key, attribution required. (CARTO's
// basemaps now need a key and draw "API key required" over the map without one.)
const TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
};
const ROUTE_API = 'https://router.project-osrm.org/route/v1/driving';
const GEO_OPTIONS = { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 };

export const LOCATION_DENIED_MESSAGE = 'Location access denied. Please enable location services to get directions.';
const LOCATION_TIMEOUT_MESSAGE = 'We could not find your location in time. Please enable location services to get directions, then try again.';
const LOCATION_UNAVAILABLE_MESSAGE = 'Your location is not available right now. Please enable location services to get directions, then try again.';
const LOCATION_UNSUPPORTED_MESSAGE = 'This browser cannot share your location. Use “Get directions” to open Google Maps instead.';
const LOCATION_INSECURE_MESSAGE = 'Your location can only be shared when this page is opened over https. Use “Get directions” to open Google Maps instead.';

/** The friendly message for a GeolocationPositionError (1 denied, 2 unavailable, 3 timeout). */
export function locationErrorMessage(error) {
  switch (error?.code) {
    case 1:
      return LOCATION_DENIED_MESSAGE;
    case 2:
      return LOCATION_UNAVAILABLE_MESSAGE;
    case 3:
      return LOCATION_TIMEOUT_MESSAGE;
    default:
      return LOCATION_UNAVAILABLE_MESSAGE;
  }
}

/** 650 -> "650 m", 3240 -> "3.2 km", 25400 -> "25 km". */
export function formatDistance(meters) {
  const m = Math.max(0, Number(meters) || 0);
  if (m < 950) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** 540 -> "9 min", 3900 -> "1 h 5 min" (never less than 1 min). */
export function formatDuration(seconds) {
  const min = Math.max(1, Math.round((Number(seconds) || 0) / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** Great-circle distance in meters between two { lat, lng } points. */
export function haversineMeters(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const fixed = (p) => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`;

/** Google Maps directions to the clinic, from `origin` when it is known. */
export function googleDirectionsUrl(destination, origin = null) {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (origin) url.searchParams.set('origin', fixed(origin));
  url.searchParams.set('destination', fixed(destination));
  return url.toString();
}

/** OSRM route request (OSRM takes longitude first). */
export function osrmRouteUrl(from, to) {
  const point = (p) => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`;
  return `${ROUTE_API}/${point(from)};${point(to)}?overview=full&geometries=geojson`;
}

/** OSRM response -> { distance, duration, latlngs } or null when there is no usable route. */
export function parseOsrmRoute(body) {
  const route = body?.code === 'Ok' ? body.routes?.[0] : null;
  const coords = route?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  return {
    distance: Number(route.distance) || 0,
    duration: Number(route.duration) || 0,
    latlngs: coords.map(([lng, lat]) => [lat, lng]),
  };
}

// ---------- Browser side ----------

let leafletPromise = null;

function loadStylesheet({ href, integrity }) {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.integrity = integrity;
    link.crossOrigin = '';
    link.onload = resolve;
    link.onerror = () => reject(new Error('Leaflet styles failed to load'));
    document.head.append(link);
  });
}

function loadScript({ src, integrity }) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.integrity = integrity;
    script.crossOrigin = '';
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Leaflet failed to load'));
    document.head.append(script);
  });
}

/** Loads Leaflet once (pinned version, checked with SRI); rejects after `timeoutMs`. */
export function loadLeaflet({ timeoutMs = 12000 } = {}) {
  if (globalThis.L?.map) return Promise.resolve(globalThis.L);
  if (!leafletPromise) {
    const loaded = Promise.all([loadStylesheet(LEAFLET_CSS), loadScript(LEAFLET_JS)]).then(() => {
      if (!globalThis.L?.map) throw new Error('Leaflet did not start');
      return globalThis.L;
    });
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Leaflet timed out')), timeoutMs));
    leafletPromise = Promise.race([loaded, timeout]);
    leafletPromise.catch(() => {});
  }
  return leafletPromise;
}

const prefersReducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function cssColor(name, fallback) {
  const value = getComputedStyle(document.body).getPropertyValue(name).trim();
  return value || fallback;
}

const PIN_HTML =
  '<svg width="36" height="46" viewBox="0 0 36 46" aria-hidden="true">' +
  '<path d="M18 1C8.6 1 1 8.4 1 17.6 1 29.4 18 45 18 45s17-15.6 17-27.4C35 8.4 27.4 1 18 1Z" fill="currentColor" stroke="#FFFFFF" stroke-width="2"/>' +
  '<circle cx="18" cy="17.5" r="6.5" fill="#FFFFFF"/></svg>';

function buildMap(L, canvas, clinic, label) {
  canvas.textContent = '';
  const map = L.map(canvas, {
    center: [clinic.lat, clinic.lng],
    zoom: 16,
    scrollWheelZoom: false, // the page scrolls past the map; zoom with the buttons or a pinch
    dragging: !L.Browser.mobile, // one finger scrolls the page on phones
  });
  L.tileLayer(TILES.url, { attribution: TILES.attribution, maxZoom: TILES.maxZoom }).addTo(map);

  L.marker([clinic.lat, clinic.lng], {
    title: label,
    icon: L.divIcon({ className: 'map-pin', html: PIN_HTML, iconSize: [36, 46], iconAnchor: [18, 45], tooltipAnchor: [0, -44] }),
  })
    .addTo(map)
    .bindTooltip(label, { permanent: true, direction: 'top', className: 'map-label' });
  return map;
}

function showEmbed(canvas, clinic) {
  const iframe = document.createElement('iframe');
  iframe.title = 'Clinic location map';
  iframe.loading = 'lazy';
  iframe.src = `https://www.google.com/maps?q=${fixed(clinic)}&z=16&output=embed`;
  canvas.textContent = '';
  canvas.append(iframe);
}

function getPosition() {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, GEO_OPTIONS));
}

async function fetchRoute(from, to, { timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(osrmRouteUrl(from, to), { signal: controller.signal });
    return res.ok ? parseOsrmRoute(await res.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function setSummary(el, strongText, rest) {
  if (!el) return;
  el.textContent = '';
  if (strongText) {
    const strong = document.createElement('strong');
    strong.textContent = strongText;
    el.append(strong, ' ');
  }
  el.append(rest);
}

function setButton(button, mode) {
  if (!button) return;
  button.setAttribute('aria-busy', String(mode === 'busy'));
  const label = button.querySelector('.contact-locate-label');
  if (label) label.textContent = { busy: 'Locating…', done: 'Update my location' }[mode] || 'Locate me';
}

function moveMap(ctx, bounds) {
  const options = { padding: [56, 56], maxZoom: 16 };
  if (prefersReducedMotion()) {
    ctx.map.fitBounds(bounds, { ...options, animate: false });
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    ctx.map.once('moveend', resolve);
    setTimeout(resolve, 2200); // never wait on a flight that was interrupted
    ctx.map.flyToBounds(bounds, { ...options, duration: 1.4 });
  });
}

function showVisitor(ctx, origin) {
  const { L, map } = ctx;
  const blue = cssColor('--map-you', '#2563EB');
  ctx.layers.forEach((layer) => layer.remove());
  ctx.layers = [];
  if (origin.accuracy && origin.accuracy < 3000) {
    ctx.layers.push(
      L.circle([origin.lat, origin.lng], {
        radius: origin.accuracy,
        color: blue,
        weight: 1,
        opacity: 0.35,
        fillColor: blue,
        fillOpacity: 0.1,
        interactive: false,
      }).addTo(map),
    );
  }
  ctx.layers.push(
    L.marker([origin.lat, origin.lng], {
      title: 'Your location',
      zIndexOffset: 500,
      icon: L.divIcon({ className: 'map-you', html: '<span class="map-you-dot"></span>', iconSize: [22, 22], iconAnchor: [11, 11], tooltipAnchor: [12, 0] }),
    })
      .addTo(map)
      .bindTooltip('You are here', { direction: 'right', className: 'map-label map-label--you' }),
  );
}

function drawRoute(ctx, origin, route) {
  const { L, map } = ctx;
  const line = route
    ? [
        L.polyline(route.latlngs, { color: '#FFFFFF', weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }),
        L.polyline(route.latlngs, { color: cssColor('--ap-teal', '#0E7C82'), weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false }),
      ]
    : [
        L.polyline(
          [
            [origin.lat, origin.lng],
            [ctx.clinic.lat, ctx.clinic.lng],
          ],
          { color: cssColor('--ap-ink-2', '#3D5654'), weight: 3, dashArray: '2 10', lineCap: 'round', interactive: false },
        ),
      ];
  line.forEach((layer) => ctx.layers.push(layer.addTo(map)));
  return line.at(-1).getBounds().extend([ctx.clinic.lat, ctx.clinic.lng]).extend([origin.lat, origin.lng]);
}

async function locate(ctx) {
  const { button, alert, summary } = ctx.el;
  if (ctx.busy) return;
  if (alert) alert.textContent = '';
  if (!globalThis.isSecureContext) {
    if (alert) alert.textContent = LOCATION_INSECURE_MESSAGE;
    return;
  }
  if (!navigator.geolocation) {
    if (alert) alert.textContent = LOCATION_UNSUPPORTED_MESSAGE;
    return;
  }

  ctx.busy = true;
  setButton(button, 'busy');
  let position;
  try {
    [position] = await Promise.all([getPosition(), ctx.mapReady]);
  } catch (error) {
    ctx.busy = false;
    setButton(button, ctx.origin ? 'done' : 'idle');
    if (alert) alert.textContent = locationErrorMessage(error);
    return;
  }

  const origin = { lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy };
  ctx.origin = origin;
  ctx.busy = false;
  setButton(button, 'done');
  if (ctx.el.directions) ctx.el.directions.href = googleDirectionsUrl(ctx.clinic, origin);
  setSummary(summary, '', 'Finding the best route…');

  let flight = Promise.resolve();
  if (ctx.map) {
    showVisitor(ctx, origin);
    flight = moveMap(ctx, ctx.L.latLngBounds([[origin.lat, origin.lng], [ctx.clinic.lat, ctx.clinic.lng]]));
  }

  const route = await fetchRoute(origin, ctx.clinic);
  if (ctx.origin !== origin) return; // a newer "Update my location" took over

  if (route) {
    setSummary(summary, `${formatDistance(route.distance)} away`, `· about ${formatDuration(route.duration)} by car. Use Get directions for turn-by-turn navigation.`);
  } else {
    setSummary(
      summary,
      `About ${formatDistance(haversineMeters(origin, ctx.clinic))} away`,
      'in a straight line. Use Get directions for the road route.',
    );
  }

  if (ctx.map) {
    await flight;
    if (ctx.origin !== origin) return;
    const bounds = drawRoute(ctx, origin, route);
    if (!ctx.map.getBounds().contains(bounds)) moveMap(ctx, bounds);
  }
}

/**
 * Mounts the map into `canvas` and wires the "Locate me" button.
 * `clinic` is a { lat, lng } point or a promise of one (it must not reject).
 */
export function mountClinicMap({ canvas, button, summary, alert, directions, clinic, label = 'DentaCare Clinic' }) {
  if (!canvas) return;
  const ctx = { el: { button, summary, alert, directions }, L: null, map: null, clinic: null, origin: null, busy: false, layers: [] };
  const clinicReady = Promise.resolve(clinic).then((point) => {
    ctx.clinic = point;
    if (directions && !ctx.origin) directions.href = googleDirectionsUrl(point);
    return point;
  });

  ctx.mapReady = Promise.all([clinicReady, loadLeaflet()])
    .then(([point, L]) => {
      ctx.L = L;
      ctx.map = buildMap(L, canvas, point, label);
    })
    .catch(async () => {
      showEmbed(canvas, await clinicReady);
    });

  button?.addEventListener('click', () => locate(ctx));
}
