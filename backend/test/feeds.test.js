const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { parseMag, parsePlasma, parseKp, parseKpForecast } = require('../services/noaaPoller');

test('solar wind follows the active satellite, newest reading first', () => {
  const row = (time_tag, source, active, bz_gsm) => ({ time_tag, source, active, bz_gsm, bt: 5 });
  const mag = parseMag([
    row('2026-12-26T07:51:00', 'IMAP', false, 9),
    row('2026-12-26T07:50:00', 'SOLAR1', true, null),
    row('2026-12-26T07:48:00', 'SOLAR1', true, 2),
    row('2026-12-26T07:49:00', 'SOLAR1', true, -3.5),
  ]);
  assert.equal(mag.source, 'SOLAR1');
  assert.equal(mag.bz, -3.5);
  assert.equal(mag.ts, '2026-12-26T07:49:00.000Z');
});

test('summary fallback feeds parse', () => {
  assert.equal(parseMag([{ bt: 3, bz_gsm: 2, time_tag: '2026-12-26T07:48:00Z' }]).bz, 2);
  assert.equal(parsePlasma([{ proton_speed: 458, time_tag: '2026-12-26T07:48:00Z' }]).speed, 458);
  assert.equal(parseMag([]), null);
  assert.equal(parsePlasma({ error: 'x' }), null);
});

test('Kp parses in both the new and the old NOAA format', () => {
  const now = parseKp([{ time_tag: '2026-12-26T00:00:00', Kp: 1 }, { time_tag: '2026-12-26T03:00:00', Kp: 2.33 }]);
  const old = parseKp([['time_tag', 'Kp'], ['2026-12-26 00:00:00.000', '1.00'], ['2026-12-26 03:00:00.000', '2.33']]);
  assert.deepEqual(now, old);
  assert.equal(now.kp, 2.33);
});

test('Kp forecast drops past values', () => {
  const f = parseKpForecast(
    [{ time_tag: '2026-12-25T00:00:00', kp: 4 }, { time_tag: '2026-12-26T09:00:00', kp: 3 }],
    Date.parse('2026-12-26T08:00:00Z'),
  );
  assert.deepEqual(f.map(x => x.kp), [3]);
});

test('cloud cover switches to MET Norway when Open-Meteo refuses, then stops asking it', async (t) => {
  const calls = [];
  t.mock.method(axios, 'get', async (url) => {
    calls.push(new URL(url).hostname);
    if (url.includes('open-meteo')) throw Object.assign(new Error('limited'), { response: { status: 429 } });
    return { data: { properties: { timeseries: [{ time: new Date().toISOString(), data: { instant: { details: { cloud_area_fraction: 12.5 } } } }] } } };
  });
  const { fetchCloudCover } = require('../services/cloudCover');
  assert.deepEqual(await fetchCloudCover(60, 10), { totalCloud: 12.5, source: 'met-norway' });
  await fetchCloudCover(62, 10);
  assert.deepEqual(calls, ['api.open-meteo.com', 'api.met.no', 'api.met.no']);
});

test('routing finds spots in the western hemisphere (NOAA uses 0-359 longitudes)', async (t) => {
  t.mock.method(axios, 'get', async (url) => (url.includes('nominatim')
    ? { data: { type: 'administrative', address: { hamlet: 'x' } } }
    : { data: { current: { cloud_cover: 5 }, properties: { timeseries: [{ time: new Date().toISOString(), data: { instant: { details: { cloud_area_fraction: 5 } } } }] } } }));
  const { findBestNearbyPoint } = require('../services/visibilityEngine');
  const r = await findBestNearbyPoint(65, -150, [{ lon: 210, lat: 66, aurora: 80 }, { lon: 30, lat: 66, aurora: 90 }], 200);
  assert.equal(r.found, true);
  assert.equal(r.destination.lon, -150);
  assert.equal(r.destination.distanceKm, 111.2);
});
