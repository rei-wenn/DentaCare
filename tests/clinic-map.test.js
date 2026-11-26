import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LOCATION_DENIED_MESSAGE,
  locationErrorMessage,
  formatDistance,
  formatDuration,
  haversineMeters,
  googleDirectionsUrl,
  osrmRouteUrl,
  parseOsrmRoute,
} from '../frontend/assets/js/components/clinic-map.js';

const CLINIC = { lat: 13.78408, lng: 121.07439 };

test('A denied location request shows the exact friendly message', () => {
  assert.equal(locationErrorMessage({ code: 1 }), 'Location access denied. Please enable location services to get directions.');
  assert.equal(LOCATION_DENIED_MESSAGE, locationErrorMessage({ code: 1 }));
  for (const code of [2, 3, undefined]) {
    assert.match(locationErrorMessage({ code }), /Please enable location services to get directions/);
  }
  assert.match(locationErrorMessage({ code: 3 }), /in time/);
});

test('Distances and drive times read naturally', () => {
  assert.equal(formatDistance(0), '0 m');
  assert.equal(formatDistance(654), '650 m');
  assert.equal(formatDistance(3240), '3.2 km');
  assert.equal(formatDistance(25400), '25 km');
  assert.equal(formatDuration(20), '1 min');
  assert.equal(formatDuration(540), '9 min');
  assert.equal(formatDuration(3600), '1 h');
  assert.equal(formatDuration(3900), '1 h 5 min');
});

test('Straight-line distance from Batangas City proper to the campus is about 3.4 km', () => {
  const d = haversineMeters({ lat: 13.7565, lng: 121.0583 }, CLINIC);
  assert.ok(d > 3200 && d < 3600, `got ${d}`);
});

test('Google directions start at the visitor once their location is known', () => {
  const plain = new URL(googleDirectionsUrl(CLINIC));
  assert.equal(plain.searchParams.get('api'), '1');
  assert.equal(plain.searchParams.get('destination'), '13.78408,121.07439');
  assert.equal(plain.searchParams.has('origin'), false);

  const fromVisitor = new URL(googleDirectionsUrl(CLINIC, { lat: 13.7565, lng: 121.0583 }));
  assert.equal(fromVisitor.searchParams.get('origin'), '13.75650,121.05830');
});

test('OSRM is asked longitude first and its route is turned into Leaflet points', () => {
  assert.equal(
    osrmRouteUrl({ lat: 13.7565, lng: 121.0583 }, CLINIC),
    'https://router.project-osrm.org/route/v1/driving/121.05830,13.75650;121.07439,13.78408?overview=full&geometries=geojson',
  );
  const route = parseOsrmRoute({
    code: 'Ok',
    routes: [{ distance: 4905.6, duration: 472.5, geometry: { coordinates: [[121.0583, 13.7565], [121.07439, 13.78408]] } }],
  });
  assert.deepEqual(route, { distance: 4905.6, duration: 472.5, latlngs: [[13.7565, 121.0583], [13.78408, 121.07439]] });
  assert.equal(parseOsrmRoute({ code: 'NoRoute', routes: [] }), null);
  assert.equal(parseOsrmRoute(null), null);
});

test('Contact page wires the interactive map, Locate me button and alert', () => {
  const html = fs.readFileSync(path.resolve('frontend/pages/contact.html'), 'utf8');
  const js = fs.readFileSync(path.resolve('frontend/assets/js/pages/contact.js'), 'utf8');
  assert.match(html, /<button type="button" class="ap-btn ap-btn--primary contact-locate" id="locateBtn"/);
  assert.match(html, /class="contact-locate-spinner"/);
  assert.match(html, /id="routeSummary" aria-live="polite"/);
  assert.match(html, /id="mapAlert" role="alert"/);
  assert.ok(!html.includes('<iframe'), 'the static Google iframe is replaced by the Leaflet map');
  assert.ok(js.includes("import { mountClinicMap } from '../components/clinic-map.js'"));
});
