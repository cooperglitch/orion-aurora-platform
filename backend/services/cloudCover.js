/**
 * cloudCover.js
 *
 * Current cloud cover with a provider chain:
 *   1) Open-Meteo
 *   2) MET Norway Locationforecast (global, no key)
 *   3) last known value for this cell, up to 3 h old
 *   4) neutral 50%, reported as 'unavailable'
 *
 * Open-Meteo limits requests per IP, and free hosts share IPs, so after a
 * failure it is skipped for a while instead of being retried on every call.
 */
const axios = require('axios');

const CLOUD_TTL      = 10 * 60 * 1000;
const STALE_TTL      = 3 * 60 * 60 * 1000;
const PRIMARY_COOLDOWN_MS = 10 * 60 * 1000;
const MET_MAX_PARALLEL    = 5; // stay well under MET Norway's rate limit

const cache    = new Map();
const inFlight = new Map();
let primaryBlockedUntil = 0;

function cellKey(lat, lon) {
  return `${Math.round(lat * 2) / 2},${Math.round(lon * 2) / 2}`;
}

function getCachedCloud(lat, lon) {
  const hit = cache.get(cellKey(lat, lon));
  return hit && Date.now() - hit.ts < CLOUD_TTL ? hit : null;
}

function validPct(v) {
  return typeof v === 'number' && v >= 0 && v <= 100 ? v : null;
}

async function fromOpenMeteo(lat, lon) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=cloud_cover&forecast_days=1&timezone=auto`;
  const res = await axios.get(url, { timeout: 6000 });
  return validPct(res.data?.current?.cloud_cover);
}

let metActive = 0;
const metQueue = [];
async function fromMetNorway(lat, lon) {
  if (metActive >= MET_MAX_PARALLEL) await new Promise(r => metQueue.push(r));
  else metActive += 1;
  try {
    const contact = (process.env.CONTACT_EMAIL || '').trim();
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`;
    const res = await axios.get(url, {
      timeout: 8000,
      headers: { 'User-Agent': `orion-aurora-platform/1.0${contact ? ` (${contact})` : ''}` },
    });
    const series = res.data?.properties?.timeseries || [];
    // Series is hourly from the current hour; use the entry closest to now.
    const now = Date.now();
    let best = null;
    for (const s of series.slice(0, 6)) {
      const gap = Math.abs(Date.parse(s.time) - now);
      if (!best || gap < best.gap) best = { gap, s };
    }
    return validPct(best?.s?.data?.instant?.details?.cloud_area_fraction);
  } finally {
    const next = metQueue.shift();
    if (next) next(); // hand the slot over
    else metActive -= 1;
  }
}

async function lookup(lat, lon, key) {
  const providers = [
    { name: 'open-meteo', fetch: fromOpenMeteo, skip: Date.now() < primaryBlockedUntil },
    { name: 'met-norway', fetch: fromMetNorway },
  ];
  for (const p of providers) {
    if (p.skip) continue;
    try {
      const totalCloud = await p.fetch(lat, lon);
      if (totalCloud === null) throw new Error('no cloud value in response');
      cache.set(key, { totalCloud, source: p.name, ts: Date.now() });
      return { totalCloud, source: p.name };
    } catch (err) {
      console.warn(`[cloudCover] ${p.name} failed: ${err.response?.status || err.code || err.message}`);
      if (p.name === 'open-meteo') primaryBlockedUntil = Date.now() + PRIMARY_COOLDOWN_MS;
    }
  }
  const old = cache.get(key);
  if (old && Date.now() - old.ts < STALE_TTL) return { totalCloud: old.totalCloud, source: 'stale-cache' };
  return { totalCloud: 50, source: 'unavailable' };
}

async function fetchCloudCover(lat, lon) {
  const hit = getCachedCloud(lat, lon);
  if (hit) return { totalCloud: hit.totalCloud, source: hit.source };
  const key = cellKey(lat, lon);
  if (!inFlight.has(key)) {
    inFlight.set(key, lookup(lat, lon, key).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

module.exports = { fetchCloudCover, getCachedCloud };
