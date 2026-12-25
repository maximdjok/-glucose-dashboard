const APP_VERSION = '2026-12-25-responsive-diagnostics1';
const DISCOVERY_INTERVAL_MS = 1000;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const MIN_INTERVAL_MS = 60 * 1000;
const MAX_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_RETRY_INTERVAL_MS = 15 * 1000;
const BACKOFF_INTERVAL_MS = 60 * 1000;
const GLUCOSE_CACHE_KEY = new Request('https://glucose-dashboard-cache.internal/api/glucose');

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
  inFlight: null
};

function jsonResponse(value, status, extraHeaders) {
  const headers = new Headers({
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    ...(extraHeaders || {})
  });
  return new Response(JSON.stringify(value), { status: status || 200, headers });
}

function clientLogResponse(status, value) {
  return new Response(value || '', {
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
  const value = JSON.stringify(safe);
  if (env.CLIENT_LOGS && typeof env.CLIENT_LOGS.put === 'function') {
    const key = `client-log:${safe.sentAt}:${safe.clientId}:${crypto.randomUUID()}`;
    await env.CLIENT_LOGS.put(key, value, { expirationTtl: 60 * 60 * 24 * 30 });
  } else {
    console.log('client-log', value);
  }
  return clientLogResponse(204);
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
  return {
    ...glucoseState.payload,
    cached: !!cached,
    refreshError: !!refreshError,
    serverNow: now,
    fetchedAt: glucoseState.fetchedAt,
    latestTime: glucoseState.latestTime,
    nextPollAt: glucoseState.nextFetchAt,
    nextPollMs: Math.max(1000, glucoseState.nextFetchAt - now),
    pollPhase: glucoseState.phase,
    estimatedIntervalMs: glucoseState.intervalMs || null
  };
}

async function restoreSharedCache(now) {
  try {
    const hit = await caches.default.match(GLUCOSE_CACHE_KEY);
    if (!hit) return false;
    const data = await hit.json();
    if (!data || !data.current || !Array.isArray(data.points) || Number(data.nextPollAt) <= now) return false;
    glucoseState.payload = { current: data.current, points: data.points, stale: !!data.stale };
    glucoseState.latestTime = Number(data.latestTime || data.current.time || 0);
    glucoseState.fetchedAt = Number(data.fetchedAt || now);
    glucoseState.intervalMs = Number(data.estimatedIntervalMs || 0);
    glucoseState.phase = data.pollPhase || (glucoseState.intervalMs ? 'scheduled' : 'discovery');
    glucoseState.nextFetchAt = Number(data.nextPollAt);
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
  const response = await fetch(apiUrl, { headers });
  if (!response.ok) throw new Error('Gluroo API error');
  const entries = await response.json();
  const points = entries.filter(e => Number.isFinite(Number(e.sgv ?? e.glucose))).map(e => {
    const rawTime = Number(e.date ?? Date.parse(e.dateString ?? ''));
    return {
      value: Number(e.sgv ?? e.glucose),
      time: rawTime > 0 && rawTime < 100000000000 ? rawTime * 1000 : rawTime,
      direction: e.direction || e.trend || null
    };
  }).filter(e => Number.isFinite(e.time)).sort((a, b) => a.time - b.time);
  const latest = points.at(-1);
  if (!latest) throw new Error('No glucose readings');
  const previous = points.at(-2);
  const delta = previous ? latest.value - previous.value : 0;
  const direction = latest.direction || (delta > 3 ? '↗' : delta < -3 ? '↘' : '→');
  const now = Date.now();
  const latestChanged = latest.time > glucoseState.latestTime;
  glucoseState.payload = {
    current: { value: latest.value, unit: 'mg/dL', direction },
    points,
    stale: now - Number(latest.time || 0) > 15 * 60 * 1000
  };
  glucoseState.latestTime = latest.time;
  glucoseState.fetchedAt = now;
  scheduleAfterRefresh(now, latestChanged, estimateInterval(points));
  const result = responsePayload(now, false, false);
  await writeSharedCache(result);
  return result;
}

async function getGlucose(env) {
  const now = Date.now();
  if (!glucoseState.payload || now >= glucoseState.nextFetchAt) await restoreSharedCache(now);
  if (glucoseState.payload && now < glucoseState.nextFetchAt) {
    return jsonResponse(responsePayload(now, true, false));
  }
  if (glucoseState.inFlight) {
    try {
      await glucoseState.inFlight;
      return jsonResponse(responsePayload(Date.now(), true, false));
    } catch (error) {
      if (glucoseState.payload) return jsonResponse(responsePayload(Date.now(), true, true));
      return jsonResponse({ error: 'Gluroo connection failed' }, 502);
    }
  }
  glucoseState.inFlight = fetchGlucoseFromGluroo(env);
  try {
    return jsonResponse(await glucoseState.inFlight);
  } catch (error) {
    glucoseState.nextFetchAt = Date.now() + (glucoseState.payload ? BACKOFF_INTERVAL_MS : DISCOVERY_INTERVAL_MS);
    if (glucoseState.payload) return jsonResponse(responsePayload(Date.now(), true, true));
    return jsonResponse({ error: 'Gluroo connection failed' }, 502);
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
