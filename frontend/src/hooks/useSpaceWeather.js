import { useState, useEffect, useCallback, useRef } from 'react';
import { getSpaceWeather, getOvation, getKpForecast, getLatestSubstorm, openEventStream } from '../services/api';

const WEATHER_POLL_MS  = 60  * 1000;   // 60s — matches backend cron
const OVATION_POLL_MS  = 30  * 60 * 1000; // 30 min — matches NOAA cadence
const RETRY_MS         = 10  * 1000;   // retry quickly until the first load succeeds
const WEATHER_CACHE_KEY = 'aurora:last-spaceweather';
const OVATION_CACHE_KEY = 'aurora:last-ovation';
const MAX_SUBSTORM_ALERT_AGE_MS = 60 * 60 * 1000;

function safeReadCache(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeWriteCache(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function useSpaceWeather() {
  const [solarWind,    setSolarWind]    = useState(null);
  const [kp,           setKp]           = useState(null);
  const [kpForecast,   setKpForecast]   = useState([]);
  const [ovation,      setOvation]      = useState(null);
  const [alerts,       setAlerts]       = useState([]);
  const [substormAlert,setSubstormAlert]= useState(null);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState(null);
  const [isStale,      setIsStale]      = useState(false);
  const [dataSource,   setDataSource]   = useState(null);
  const lastOvationFetch = useRef(0);

  function normalizeSubstormAlert(alert) {
    if (!alert) return null;
    const tsRaw = alert.ts || null;
    const parsedTs = tsRaw ? Date.parse(tsRaw) : NaN;
    if (!Number.isFinite(parsedTs)) return null;
    if (Date.now() - parsedTs > MAX_SUBSTORM_ALERT_AGE_MS) return null;
    return {
      ...alert,
      ts: new Date(parsedTs).toISOString(),
    };
  }

  const fetchWeather = useCallback(async () => {
    try {
      const data = await getSpaceWeather();
      setSolarWind(data.solar_wind);
      setKp(data.kp);
      setAlerts(data.alerts || []);
      if (data.substorm_latest) {
        setSubstormAlert(normalizeSubstormAlert(data.substorm_latest));
      } else {
        const substormRes = await getLatestSubstorm().catch(() => null);
        if (substormRes?.substorm) {
          setSubstormAlert(normalizeSubstormAlert(substormRes.substorm));
        } else {
          setSubstormAlert(null);
        }
      }
      setDataSource(data.source || null);
      setIsStale(data.stale?.solar_wind || false);
      safeWriteCache(WEATHER_CACHE_KEY, data);
      setError(null);
      getKpForecast().then(r => setKpForecast(r.forecast || [])).catch(() => {});
      return true;
    } catch (err) {
      setError(err.message);
      setIsStale(true);

      const cached = safeReadCache(WEATHER_CACHE_KEY);
      if (cached) {
        setSolarWind(cached.solar_wind || null);
        setKp(cached.kp || null);
        setAlerts(cached.alerts || []);
        if (cached.substorm_latest) {
          setSubstormAlert(prev => prev || normalizeSubstormAlert(cached.substorm_latest));
        }
      }
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchOvation = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastOvationFetch.current < OVATION_POLL_MS) return;
    lastOvationFetch.current = now;
    try {
      const data = await getOvation();
      setOvation(data);
      safeWriteCache(OVATION_CACHE_KEY, data);
      return true;
    } catch (err) {
      console.warn('[useSpaceWeather] OVATION fetch failed:', err.message);
      const cached = safeReadCache(OVATION_CACHE_KEY);
      if (cached?.points?.length) setOvation(cached);
      return false;
    }
  }, []);

  useEffect(() => {
    // Kick off immediately
    let stopped = false;
    const retryTimers = new Set();
    const loadUntilReady = async (load) => {
      const ok = await load();
      if (ok === false && !stopped) {
        const id = setTimeout(() => { retryTimers.delete(id); loadUntilReady(load); }, RETRY_MS);
        retryTimers.add(id);
      }
    };
    loadUntilReady(fetchWeather);
    loadUntilReady(() => fetchOvation(true));

    const weatherTimer = setInterval(fetchWeather, WEATHER_POLL_MS);
    const ovationTimer = setInterval(() => fetchOvation(true), OVATION_POLL_MS);

    // SSE: real-time solar wind + substorm alerts
    const cleanup = openEventStream({
      solar_wind_update: (data) => {
        setSolarWind(prev => prev ? { ...prev, ...data, fetchedAt: data.ts } : data);
        setIsStale(false);
      },
      substorm_alert: (data) => {
        setSubstormAlert(normalizeSubstormAlert(data));
      },
      onError: () => setIsStale(true),
    });

    return () => {
      stopped = true;
      retryTimers.forEach(clearTimeout);
      clearInterval(weatherTimer);
      clearInterval(ovationTimer);
      cleanup();
    };
  }, [fetchWeather, fetchOvation]);

  // Expose manual OVATION refresh (called from App when needed)
  const refreshOvation = useCallback(() => fetchOvation(true), [fetchOvation]);

  return { solarWind, kp, kpForecast, ovation, alerts, substormAlert, loading, error, isStale, dataSource, refreshOvation };
}