/**
 * noaaPoller.js
 * Continuously polls NOAA SWPC endpoints and maintains an in-memory cache.
 * Follows whichever solar-wind satellite NOAA marks active, falls back to the
 * summary feeds, and flags data gaps.
 */
const axios = require('axios');

const BASE = 'https://services.swpc.noaa.gov';

const ENDPOINTS = {
  // NOAA retired /products/solar-wind/*; these 1-minute feeds replace them.
  solar_wind_mag:    `${BASE}/json/rtsw/rtsw_mag_1m.json`,
  solar_wind_plasma: `${BASE}/json/rtsw/rtsw_wind_1m.json`,
  ovation:           `${BASE}/json/ovation_aurora_latest.json`,
  kp:                `${BASE}/products/noaa-planetary-k-index.json`,
  kp_forecast:       `${BASE}/products/noaa-planetary-k-index-forecast.json`,
  alerts:            `${BASE}/products/alerts.json`,
};

// Small "latest value only" feeds, used when a 1-minute feed fails.
const SUMMARY_ENDPOINTS = {
  solar_wind_mag:    `${BASE}/products/summary/solar-wind-mag-field.json`,
  solar_wind_plasma: `${BASE}/products/summary/solar-wind-speed.json`,
};

// In-memory data store
const cache = {
  solar_wind: null,
  ovation: null,
  kp: null,
  kp_forecast: null,
  alerts: [],
  lastUpdated: {},
  dataGaps: {},
  source: null, // satellite name reported by NOAA, e.g. 'SOLAR1'
};

const MAX_STALENESS_MS = {
  solar_wind: 15 * 60 * 1000,  // 15 min since the satellite measured it
  ovation:    40 * 60 * 1000,  // 40 min
  kp:         4 * 60 * 60 * 1000, // 4 hrs
};

// NOAA timestamps are UTC but usually omit the trailing Z.
function toIsoUtc(tag) {
  if (!tag) return null;
  const s = String(tag).trim().replace(' ', 'T');
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Newest usable row: prefer the satellite NOAA marks active, otherwise any
 * satellite with a reading. Row order in the feed is not relied on.
 */
function latestReading(rows, field) {
  if (!Array.isArray(rows)) return null;
  let best = null;
  for (const r of rows) {
    if (!r || num(r[field]) === null) continue;
    const ts = toIsoUtc(r.time_tag);
    if (!ts) continue;
    const active = r.active === true;
    if (!best || (active && !best.active) || (active === best.active && ts > best.ts)) {
      best = { row: r, ts, active };
    }
  }
  return best;
}

function parseMag(rows) {
  const hit = latestReading(rows, 'bz_gsm');
  if (!hit) return null;
  const r = hit.row;
  return { ts: hit.ts, bx: num(r.bx_gsm), by: num(r.by_gsm), bz: num(r.bz_gsm), bt: num(r.bt), source: r.source || 'NOAA summary' };
}

function parsePlasma(rows) {
  const hit = latestReading(rows, 'proton_speed');
  if (!hit) return null;
  const r = hit.row;
  return { ts: hit.ts, density: num(r.proton_density), speed: num(r.proton_speed), temp: num(r.proton_temperature) };
}

/**
 * Parse OVATION aurora probability grid.
 * Returns array of { lon, lat, aurora } objects (aurora in 0-100%).
 */
function parseOvation(raw) {
  if (!raw || !raw.coordinates) return null;
  const coords = raw.coordinates;
  return {
    forecastTime: raw['Forecast Time'] || raw.forecastTime || null,
    observations: raw['Observation Time'] || null,
    points: coords.map(([lon, lat, aurora]) => ({ lon, lat, aurora })),
  };
}

/**
 * Parse the 3-hourly Kp index. NOAA now sends objects ({ time_tag, Kp });
 * the older array rows ([time_tag, kp, ...] after a header) still parse.
 */
function parseKp(raw) {
  if (!Array.isArray(raw)) return null;
  const rows = raw
    .map(r => (Array.isArray(r) ? { ts: toIsoUtc(r[0]), kp: num(r[1]) } : { ts: toIsoUtc(r?.time_tag), kp: num(r?.Kp ?? r?.kp) }))
    .filter(r => r.ts && r.kp !== null);
  if (rows.length === 0) return null;
  const latest = rows[rows.length - 1];
  return { ts: latest.ts, kp: latest.kp, history: rows.slice(-8) };
}

/** Upcoming Kp values only, as [{ ts, kp }]. */
function parseKpForecast(raw, now = Date.now()) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(r => (Array.isArray(r) ? { ts: toIsoUtc(r[0]), kp: num(r[1]) } : { ts: toIsoUtc(r?.time_tag), kp: num(r?.kp ?? r?.Kp) }))
    .filter(r => r.ts && r.kp !== null && Date.parse(r.ts) + 3 * 3600 * 1000 > now);
}

async function fetchWithFallback(primary, fallback, parser, label) {
  for (const [name, url] of [['primary', primary], ['fallback', fallback]]) {
    try {
      const res = await axios.get(url, { timeout: 20000 });
      const parsed = parser(res.data);
      if (parsed) return parsed;
      console.warn(`[noaaPoller] ${label} ${name} returned no usable rows`);
    } catch (err) {
      console.warn(`[noaaPoller] ${label} ${name} failed: ${err.message}`);
    }
  }
  return null;
}

let solarWindInFlight = false;
async function pollSolarWind() {
  if (solarWindInFlight) return; // a slow download must not pile up behind the 1-minute cron
  solarWindInFlight = true;
  try {
    const [mag, plasma] = await Promise.all([
      fetchWithFallback(ENDPOINTS.solar_wind_mag, SUMMARY_ENDPOINTS.solar_wind_mag, parseMag, 'mag'),
      fetchWithFallback(ENDPOINTS.solar_wind_plasma, SUMMARY_ENDPOINTS.solar_wind_plasma, parsePlasma, 'plasma'),
    ]);

    if (!mag || !plasma) {
      cache.dataGaps.solar_wind = new Date().toISOString();
      console.warn('[noaaPoller] solar wind data gap flagged');
      return;
    }

    delete cache.dataGaps.solar_wind;
    // ts is the older of the two readings, so staleness reflects both feeds.
    const ts = mag.ts < plasma.ts ? mag.ts : plasma.ts;
    cache.solar_wind = { ...mag, ...plasma, ts, fetchedAt: new Date().toISOString() };
    cache.source = mag.source;
    cache.lastUpdated.solar_wind = Date.parse(ts);
    console.log(`[noaaPoller] solar wind updated | ${mag.source} Bz=${mag.bz} speed=${plasma.speed}`);
  } finally {
    solarWindInFlight = false;
  }
}

async function pollOvation() {
  try {
    const res = await axios.get(ENDPOINTS.ovation, { timeout: 15000 });
    const parsed = parseOvation(res.data);
    if (!parsed) { cache.dataGaps.ovation = new Date().toISOString(); return; }
    delete cache.dataGaps.ovation;
    cache.ovation = { ...parsed, fetchedAt: new Date().toISOString() };
    cache.lastUpdated.ovation = Date.now();
    console.log(`[noaaPoller] OVATION updated | ${parsed.points.length} grid points`);
  } catch (err) {
    cache.dataGaps.ovation = new Date().toISOString();
    console.error(`[noaaPoller] OVATION fetch failed: ${err.message}`);
  }
}

async function pollKp() {
  const [kpRes, forecastRes] = await Promise.allSettled([
    axios.get(ENDPOINTS.kp, { timeout: 10000 }),
    axios.get(ENDPOINTS.kp_forecast, { timeout: 10000 }),
  ]);

  const kp = kpRes.status === 'fulfilled' ? parseKp(kpRes.value.data) : null;
  if (kp) {
    cache.kp = kp;
    cache.lastUpdated.kp = Date.now();
    delete cache.dataGaps.kp;
    console.log(`[noaaPoller] Kp updated | Kp=${kp.kp}`);
  } else {
    cache.dataGaps.kp = new Date().toISOString();
    console.error(`[noaaPoller] Kp fetch failed: ${kpRes.reason?.message || 'no usable rows'}`);
  }

  if (forecastRes.status === 'fulfilled') cache.kp_forecast = forecastRes.value.data;
  else console.error(`[noaaPoller] Kp forecast fetch failed: ${forecastRes.reason?.message}`);
}

async function pollAlerts() {
  try {
    const alertsRes = await axios.get(ENDPOINTS.alerts, { timeout: 10000 });
    cache.alerts = Array.isArray(alertsRes.data) ? alertsRes.data.slice(0, 20) : [];
    cache.lastUpdated.alerts = Date.now();
    console.log(`[noaaPoller] Alerts updated | count=${cache.alerts.length}`);
  } catch (err) {
    console.error(`[noaaPoller] Alerts fetch failed: ${err.message}`);
  }
}

function isStale(key) {
  const last = cache.lastUpdated[key];
  if (!last) return true;
  return (Date.now() - last) > (MAX_STALENESS_MS[key] || 60000);
}

async function startPolling(type) {
  switch (type) {
    case 'solar_wind': return pollSolarWind();
    case 'ovation':    return pollOvation();
    case 'kp':         return pollKp();
    case 'alerts':     return pollAlerts();
  }
}

function getCache() { return cache; }
function isDataStale(key) { return isStale(key); }

module.exports = { startPolling, getCache, isDataStale, parseMag, parsePlasma, parseKp, parseKpForecast };
