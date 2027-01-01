const APP_VERSION = '2026-12-28-cycle3-weather-layout11-ios-paint-safe';
const DISCOVERY_INTERVAL_MS = 1000;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;
const MAX_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_RETRY_INTERVAL_MS = 15 * 1000;
const BACKOFF_INTERVAL_MS = 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 12 * 1000;
const GLUCOSE_CACHE_KEY = new Request('https://glucose-dashboard-cache.internal/api/glucose');
const GLUCOSE_HISTORY_KEY = 'glucose-history-v1';
const HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000;
const STALE_AFTER_MS = 15 * 60 * 1000;
const CLIENT_LOG_MIN_INTERVAL_MS = 15 * 60 * 1000;
const SERVER_ERROR_LOG_MIN_INTERVAL_MS = 10 * 60 * 1000;

// Shared by requests handled by the same warm Worker isolate. This keeps all
// open dashboards on one Gluroo poller instead of one poller per device.
const glucoseState = {
  payload: null,
  latestTime: 0,
  fetchedAt: 0,
  intervalMs: 0,
  stableSamples: 0,
  phase: 'discovery',
  nextFetchAt: 0,
  missedRefreshes: 0,
  historyPoints: [],
  inFlight: null,
  persistedHistorySignature: null
};

// Isolate-local throttles complement the deterministic KV keys below.  The
// client also batches ordinary events, so diagnostics cannot become a write
// stream of their own.
const clientLogLastWrite = new Map();
const serverErrorLogLastWrite = new Map();

function jsonResponse(value, status, extraHeaders) {
  const headers = new Headers({
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    ...(extraHeaders || {})
  });
  return new Response(JSON.stringify(value), { status: status || 200, headers });
}

function clientLogResponse(status, value) {
  // A 204 response must have a null body. Passing an empty string is rejected
  // by the Fetch implementation used by Cloudflare (and older WebKit clients
  // surface that rejection as a failed diagnostics request).
  return new Response(value ? String(value) : null, {
    status: status || 204,
    headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' }
  });
}

async function storeClientLog(request, env) {
  if (request.method !== 'POST') return clientLogResponse(405);
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 65536) return clientLogResponse(413);
  let body;
  try { body = await request.json(); } catch (error) { return clientLogResponse(400); }
  if (!body || typeof body !== 'object' || typeof body.clientId !== 'string' || !Array.isArray(body.events)) return clientLogResponse(400);
  const safe = {
    clientId: body.clientId.slice(0, 80),
    sentAt: Number(body.sentAt) || Date.now(),
    context: body.context && typeof body.context === 'object' ? body.context : {},
    events: body.events.slice(-240).map(event => ({
      type: String(event && event.type || 'event').slice(0, 80),
      at: Number(event && event.at) || Date.now(),
      detail: event && event.detail && typeof event.detail === 'object' ? event.detail : {}
    }))
  };
  if (!safe.events.length) return clientLogResponse(204);
  const receivedAt = Date.now();
  const lastWrite = clientLogLastWrite.get(safe.clientId) || 0;
  if (receivedAt - lastWrite < CLIENT_LOG_MIN_INTERVAL_MS) return clientLogResponse(204);
  clientLogLastWrite.set(safe.clientId, receivedAt);
  const value = JSON.stringify(safe);
  if (env.CLIENT_LOGS && typeof env.CLIENT_LOGS.put === 'function') {
    const bucket = Math.floor(receivedAt / CLIENT_LOG_MIN_INTERVAL_MS);
    const key = `client-log:${safe.clientId}:${bucket}`;
    await env.CLIENT_LOGS.put(key, value, { expirationTtl: 60 * 60 * 24 * 30 });
  } else {
    console.log('client-log', value);
  }
  return clientLogResponse(204);
}

async function storeServerLog(env, type, detail) {
  const safe = {
    type: String(type || 'server-event').slice(0, 80),
    at: Date.now(),
    detail: detail && typeof detail === 'object' ? detail : {}
  };
  // Successful polls go to Worker console logs, not KV.  KV is reserved for
  // actionable failures, and repeated failures are sampled to avoid a retry
  // storm exhausting the daily write allowance.
  const isError = /error|fail|unavailable|warning/i.test(safe.type);
  if (!isError) {
    console.log('server-log', JSON.stringify(safe));
    return;
  }
  const lastWrite = serverErrorLogLastWrite.get(safe.type) || 0;
  if (safe.at - lastWrite < SERVER_ERROR_LOG_MIN_INTERVAL_MS) {
    console.log('server-log-suppressed', safe.type);
    return;
  }
  serverErrorLogLastWrite.set(safe.type, safe.at);
  if (!env.CLIENT_LOGS || typeof env.CLIENT_LOGS.put !== 'function') {
    console.log('server-log', JSON.stringify(safe));
    return;
  }
  try {
    const bucket = Math.floor(safe.at / SERVER_ERROR_LOG_MIN_INTERVAL_MS);
    const key = `server-log:${safe.type}:${bucket}`;
    await env.CLIENT_LOGS.put(key, JSON.stringify(safe), { expirationTtl: 60 * 60 * 24 * 30 });
  } catch (error) {
    // Diagnostics must never make the glucose response fail.
  }
}

function historySignature(points) {
  return (Array.isArray(points) ? points : []).map(point => `${point.time}:${point.value}:${point.direction || ''}`).join('|');
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function estimateInterval(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  const times = points.slice(-10).map(point => Number(point.time)).filter(Number.isFinite);
  const deltas = [];
  for (let i = 1; i < times.length; i++) {
    const delta = times[i] - times[i - 1];
    if (delta >= MIN_INTERVAL_MS && delta <= MAX_INTERVAL_MS) deltas.push(delta);
  }
  const inferred = median(deltas);
  return inferred ? Math.round(inferred / 1000) * 1000 : 0;
}

function chooseInterval(inferred) {
  if (!inferred) return glucoseState.intervalMs || DEFAULT_INTERVAL_MS;
  if (!glucoseState.intervalMs) return inferred;
  const closeEnough = Math.abs(inferred - glucoseState.intervalMs) <= glucoseState.intervalMs * 0.2;
  return closeEnough ? Math.round((glucoseState.intervalMs * 0.7 + inferred * 0.3) / 1000) * 1000 : inferred;
}

function scheduleAfterRefresh(now, latestChanged, inferredInterval) {
  if (inferredInterval) glucoseState.intervalMs = chooseInterval(inferredInterval);
  if (latestChanged) {
    glucoseState.missedRefreshes = 0;
    glucoseState.stableSamples += 1;
  } else if (glucoseState.payload) {
    glucoseState.missedRefreshes += 1;
  }

  if (glucoseState.intervalMs) glucoseState.phase = 'scheduled';
  if (glucoseState.phase === 'scheduled') {
    const predicted = glucoseState.latestTime + glucoseState.intervalMs + 1000;
    if (latestChanged || glucoseState.missedRefreshes === 0) {
      glucoseState.nextFetchAt = Math.max(now + 1000, predicted);
    } else if (glucoseState.missedRefreshes <= 4) {
      // Sensor/API delivery can be a few seconds late. Retry briefly, then back off.
      glucoseState.nextFetchAt = now + FIRST_RETRY_INTERVAL_MS;
    } else {
      glucoseState.nextFetchAt = now + BACKOFF_INTERVAL_MS;
    }
  } else {
    glucoseState.nextFetchAt = now + DISCOVERY_INTERVAL_MS;
  }
}

function responsePayload(now, cached, refreshError) {
  const latestTime = Number(glucoseState.latestTime || 0);
  const stale = !latestTime || now - latestTime > STALE_AFTER_MS;
  return {
    ...glucoseState.payload,
    stale,
    cached: !!cached,
    refreshError: !!refreshError,
    // A stale sensor reading and a failed transport are different states. The
    // client uses this flag to reserve the red STOP indicator for a real
    // connectivity failure, not for a delayed Gluroo sample.
    transportOk: !refreshError,
    serverNow: now,
    fetchedAt: glucoseState.fetchedAt,
    latestTime: glucoseState.latestTime,
    nextPollAt: glucoseState.nextFetchAt,
    nextPollMs: Math.max(1000, glucoseState.nextFetchAt - now),
    pollPhase: glucoseState.phase,
    estimatedIntervalMs: glucoseState.intervalMs || null
  };
}

function normalisePoints(points, now) {
  const byTime = new Map();
  for (const point of Array.isArray(points) ? points : []) {
    const time = Number(point && point.time);
    const rawValue = point && point.value;
    if (rawValue === null || typeof rawValue === 'undefined' || rawValue === '') continue;
    const value = Number(rawValue);
    if (!Number.isFinite(time) || time < now - HISTORY_WINDOW_MS || time > now + 5 * 60 * 1000) continue;
    if (!Number.isFinite(value)) continue;
    byTime.set(time, { value, time, direction: point.direction || null });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function mergePoints(oldPoints, newPoints, now) {
  return normalisePoints([...(Array.isArray(oldPoints) ? oldPoints : []), ...(Array.isArray(newPoints) ? newPoints : [])], now);
}

function makeNoDataPayload(now, reason) {
  const points = glucoseState.historyPoints || [];
  const last = points.at(-1);
  glucoseState.payload = {
    current: last ? { value: last.value, unit: 'mg/dL', direction: last.direction || '→' } : { value: null, unit: 'mg/dL', direction: null, noData: true },
    points,
    noData: !last,
    noDataReason: reason || 'upstream-unavailable',
    stale: true
  };
  glucoseState.fetchedAt = now;
  glucoseState.phase = 'discovery';
  glucoseState.nextFetchAt = now + (points.length ? BACKOFF_INTERVAL_MS : FIRST_RETRY_INTERVAL_MS);
}

async function restorePersistentHistory(env, now) {
  if (!env.GLUCOSE_CACHE || typeof env.GLUCOSE_CACHE.get !== 'function') return false;
  try {
    const data = await env.GLUCOSE_CACHE.get(GLUCOSE_HISTORY_KEY, 'json');
    if (!data || !Array.isArray(data.points)) return false;
    const points = normalisePoints(data.points, now);
    glucoseState.historyPoints = points;
    glucoseState.latestTime = Number(data.latestTime || (points.at(-1) && points.at(-1).time) || 0);
    glucoseState.fetchedAt = Number(data.fetchedAt || now);
    glucoseState.intervalMs = Number(data.estimatedIntervalMs || 0);
    glucoseState.phase = data.pollPhase || (glucoseState.intervalMs ? 'scheduled' : 'discovery');
    glucoseState.nextFetchAt = Number(data.nextPollAt) || now;
    glucoseState.persistedHistorySignature = historySignature(points);
    const last = points.at(-1);
    glucoseState.payload = {
      current: last ? { value: last.value, unit: 'mg/dL', direction: last.direction || '→' } : { value: null, unit: 'mg/dL', direction: null, noData: true },
      points,
      noData: !last,
      stale: !last || now - last.time > STALE_AFTER_MS
    };
    return true;
  } catch (error) {
    return false;
  }
}

async function persistHistory(env, now) {
  if (!env.GLUCOSE_CACHE || typeof env.GLUCOSE_CACHE.put !== 'function') return;
  const points = normalisePoints(glucoseState.historyPoints, now);
  glucoseState.historyPoints = points;
  const signature = historySignature(points);
  // KV stores durable history, not the next-poll timestamp. Rewriting the
  // same 24-hour array on every five-minute poll was the main source of the
  // daily write exhaustion. Persist only when a reading or backfill changed.
  if (signature === glucoseState.persistedHistorySignature) return;
  const value = {
    points,
    latestTime: glucoseState.latestTime,
    fetchedAt: glucoseState.fetchedAt,
    estimatedIntervalMs: glucoseState.intervalMs || null,
    nextPollAt: glucoseState.nextFetchAt,
    pollPhase: glucoseState.phase
  };
  await env.GLUCOSE_CACHE.put(GLUCOSE_HISTORY_KEY, JSON.stringify(value), { expirationTtl: 3 * 24 * 60 * 60 });
  glucoseState.persistedHistorySignature = signature;
}

async function restoreSharedCache(now) {
  try {
    const hit = await caches.default.match(GLUCOSE_CACHE_KEY);
    if (!hit) return false;
    const data = await hit.json();
    if (!data || !data.current || !Array.isArray(data.points)) return false;
    const points = normalisePoints(data.points, now);
    glucoseState.historyPoints = points;
    glucoseState.payload = { current: data.current, points, noData: !!data.noData, stale: !!data.stale || Number(data.nextPollAt) <= now };
    glucoseState.latestTime = Number(data.latestTime || (points.at(-1) && points.at(-1).time) || 0);
    glucoseState.fetchedAt = Number(data.fetchedAt || now);
    glucoseState.intervalMs = Number(data.estimatedIntervalMs || 0);
    glucoseState.phase = data.pollPhase || (glucoseState.intervalMs ? 'scheduled' : 'discovery');
    glucoseState.nextFetchAt = Number(data.nextPollAt) || now;
    glucoseState.missedRefreshes = 0;
    return true;
  } catch (error) {
    return false;
  }
}

async function writeSharedCache(value) {
  try {
    await caches.default.put(GLUCOSE_CACHE_KEY, new Response(JSON.stringify(value), {
      headers: { 'cache-control': 'public, max-age=600', 'content-type': 'application/json' }
    }));
  } catch (error) {
    // The in-memory state remains the fallback if the edge cache is unavailable.
  }
}

async function fetchGlucoseFromGluroo(env) {
  const headers = { 'api-secret': env.GLUROO_API_SECRET, 'api-secret-token': env.GLUROO_API_TOKEN };
  const apiUrl = `${env.GLUROO_URL.replace(/\/$/, '')}/api/v1/entries.json?count=730`;
  const startedAt = Date.now();
  let response;
  let controller = null;
  let timeoutId = null;
  try {
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    }
    response = await fetch(apiUrl, controller ? { headers, signal: controller.signal } : { headers });
  } catch (error) {
    await storeServerLog(env, 'gluroo-fetch-error', { stage: controller && controller.signal.aborted ? 'timeout' : 'network', durationMs: Date.now() - startedAt, timeoutMs: UPSTREAM_TIMEOUT_MS, error: String(error && error.message || error).slice(0, 120) });
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  if (!response.ok) {
    await storeServerLog(env, 'gluroo-fetch-error', { stage: 'http', status: response.status, durationMs: Date.now() - startedAt });
    throw new Error('Gluroo API error');
  }
  let entries;
  try {
    entries = await response.json();
  } catch (error) {
    await storeServerLog(env, 'gluroo-fetch-error', { stage: 'json', status: response.status, durationMs: Date.now() - startedAt, error: String(error && error.message || error).slice(0, 120) });
    throw error;
  }
  const fetchedPoints = entries.filter(e => Number.isFinite(Number(e.sgv ?? e.glucose))).map(e => {
    const rawTime = Number(e.date ?? Date.parse(e.dateString ?? ''));
    return {
      value: Number(e.sgv ?? e.glucose),
      time: rawTime > 0 && rawTime < 100000000000 ? rawTime * 1000 : rawTime,
      direction: e.direction || e.trend || null
    };
  }).filter(e => Number.isFinite(e.time)).sort((a, b) => a.time - b.time);
  const now = Date.now();
  const points = mergePoints(glucoseState.historyPoints, fetchedPoints, now);
  const latest = points.at(-1);
  if (!latest) {
    makeNoDataPayload(now, 'gluroo-empty');
    await persistHistory(env, now);
    return responsePayload(now, false, false);
  }
  const previous = points.length > 1 ? points[points.length - 2] : null;
  const delta = previous ? latest.value - previous.value : 0;
  const direction = latest.direction || (delta > 3 ? '↗' : delta < -3 ? '↘' : '→');
  const latestChanged = latest.time > glucoseState.latestTime;
  const historyChanged = points.length !== glucoseState.historyPoints.length || fetchedPoints.some(point => !glucoseState.historyPoints.some(old => old.time === point.time && old.value === point.value));
  glucoseState.historyPoints = points;
  glucoseState.payload = {
    current: { value: latest.value, unit: 'mg/dL', direction },
    points,
    noData: false,
    stale: now - Number(latest.time || 0) > STALE_AFTER_MS
  };
  glucoseState.latestTime = latest.time;
  glucoseState.fetchedAt = now;
  scheduleAfterRefresh(now, latestChanged || historyChanged, estimateInterval(points));
  const result = responsePayload(now, false, false);
  await storeServerLog(env, 'gluroo-fetch-success', {
    status: response.status,
    durationMs: Date.now() - startedAt,
    fetchedCount: fetchedPoints.length,
    historyCount: points.length,
    latestTime: latest.time,
    latestAgeMs: Math.max(0, now - latest.time),
    stale: !!glucoseState.payload.stale,
    phase: glucoseState.phase,
    nextPollMs: result.nextPollMs
  });
  await persistHistory(env, now);
  await writeSharedCache(result);
  return result;
}

async function getGlucose(env) {
  const now = Date.now();
  if (!glucoseState.payload) {
    await restorePersistentHistory(env, now);
    if (!glucoseState.payload) await restoreSharedCache(now);
  }
  if (glucoseState.payload && now < glucoseState.nextFetchAt) {
    return jsonResponse(responsePayload(now, true, false));
  }
  if (glucoseState.inFlight) {
    // Do not make every dashboard wait for the one upstream poll. A slow
    // Gluroo response used to hold old Safari XHRs until their 30-second
    // timeout, which looked like a lost connection and produced STOP. Return
    // the last known state immediately while the poller continues in the
    // original request.
    if (glucoseState.payload) return jsonResponse(responsePayload(now, true, false));
    try {
      await glucoseState.inFlight;
      return jsonResponse(responsePayload(Date.now(), true, false));
    } catch (error) {
      if (glucoseState.payload) return jsonResponse(responsePayload(Date.now(), true, true));
      makeNoDataPayload(Date.now(), 'gluroo-connection-failed');
      await persistHistory(env, Date.now());
      return jsonResponse(responsePayload(Date.now(), false, true));
    }
  }
  glucoseState.inFlight = fetchGlucoseFromGluroo(env);
  try {
    return jsonResponse(await glucoseState.inFlight);
  } catch (error) {
    glucoseState.nextFetchAt = Date.now() + (glucoseState.payload ? BACKOFF_INTERVAL_MS : DISCOVERY_INTERVAL_MS);
    if (glucoseState.payload) return jsonResponse(responsePayload(Date.now(), true, true));
    makeNoDataPayload(Date.now(), 'gluroo-connection-failed');
    await persistHistory(env, Date.now());
    return jsonResponse(responsePayload(Date.now(), false, true));
  } finally {
    glucoseState.inFlight = null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/offline.appcache') {
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      headers.set('content-type', 'text/cache-manifest; charset=utf-8');
      headers.set('cache-control', 'no-cache');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    if (url.pathname === '/api/version') return jsonResponse({ version: APP_VERSION });
    if (url.pathname === '/api/client-log') return storeClientLog(request, env);
    if (url.pathname === '/api/glucose') return getGlucose(env);
    if (url.pathname === '/api/weather') {
      try {
        const api = 'https://api.open-meteo.com/v1/forecast?latitude=55.7558&longitude=37.6173&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=Europe%2FMoscow';
        const response = await fetch(api, { cf: { cacheTtl: 600, cacheEverything: true } });
        if (!response.ok) return jsonResponse({ error: 'Weather API error' }, 502);
        const data = await response.json();
        const c = data.current;
        const code = Number(c.weather_code);
        const condition = code === 71 || code === 73 || code === 75 || code === 77 ? 'Снег' : code >= 95 ? 'Гроза' : code === 51 || code === 53 || code === 55 || code === 56 || code === 57 ? 'Морось' : code === 61 || code === 63 || code === 65 || code === 66 || code === 67 ? 'Дождь' : code === 1 || code === 2 ? 'Переменная облачность' : code === 3 ? 'Пасмурно' : code === 45 || code === 48 ? 'Туман' : 'Ясно';
        return jsonResponse({ temperature: Math.round(c.temperature_2m), feelsLike: Math.round(c.apparent_temperature), humidity: Math.round(c.relative_humidity_2m), wind: Math.round(c.wind_speed_10m), condition }, 200, { 'cache-control': 'public, max-age=600' });
      } catch (error) {
        return jsonResponse({ error: 'Weather connection failed' }, 502);
      }
    }
    return env.ASSETS.fetch(request);
  }
};
