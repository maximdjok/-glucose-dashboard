var UPSTREAM = 'https://glucose-dashboard-buz.pages.dev/api/glucose';
var UPSTREAM_TIMEOUT_MS = 15000;

async function fetchUpstream() {
  var controller = null, timer = null;
  try {
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timer = setTimeout(function () { controller.abort(); }, UPSTREAM_TIMEOUT_MS);
    }
    return await fetch(UPSTREAM, controller ? {
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' },
      signal: controller.signal
    } : {
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' }
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = async function (req, res) {
  var startedAt = new Date().getTime();
  try {
    // Vercel must not serve an old API response from its CDN. The shared
    // cache lives in the Cloudflare worker, which is also the only layer
    // allowed to decide when Gluroo should be queried.
    var response = await fetchUpstream();
    var data = await response.json();
    data = data && typeof data === 'object' ? data : {};
    var points = Array.isArray(data.points) ? data.points : [];
    var now = new Date().getTime();
    /* Keep the response contract stable for old Safari clients.  During a
       worker cold start it is possible to receive the 24-hour history before
       the convenience `current` field has been populated.  The newest valid
       point is the same reading and is safe to promote here. */
    var newest = null, i, point, value, time;
    for (i = 0; i < points.length; i++) {
      point = points[i] || {};
      value = point.value === null || typeof point.value === 'undefined' || point.value === '' ? null : Number(point.value);
      time = Number(point.time);
      if (value === null || !isFinite(value) || !isFinite(time) || point.noData) continue;
      if (!newest || time > newest.time) newest = { value: value, time: time, direction: point.direction || null };
    }
    var currentRaw = data.current && data.current.value;
    var currentValue = currentRaw === null || typeof currentRaw === 'undefined' || currentRaw === '' ? null : Number(currentRaw);
    if ((currentValue === null || !isFinite(currentValue)) && newest) {
      data.current = {
        value: newest.value,
        time: newest.time,
        unit: data.current && data.current.unit || 'mg/dL',
        direction: data.current && data.current.direction || newest.direction || '→'
      };
      data.noData = false;
    } else if (!data.current) {
      data.current = { value: null, unit: 'mg/dL', direction: null, noData: true };
    }
    var latestTime = Number(data.latestTime || (data.current && data.current.time) || 0);
    if (newest && newest.time > latestTime) latestTime = newest.time;
    var interval = Number(data.estimatedIntervalMs);
    if (!isFinite(interval) || interval <= 0) interval = 300000;

    /* Cloudflare is the single Gluroo poller and already returns the shared
       cache state. Preserve that state through Vercel instead of turning every
       cache hit into a fresh response (or discarding the retry schedule). */
    data.latestTime = latestTime;
    data.estimatedIntervalMs = interval;
    data.serverNow = now;
    if (!Number(data.nextPollAt)) {
      data.nextPollAt = latestTime > 0 ? latestTime + interval + 1000 : now + interval;
    }
    data.nextPollMs = Number(data.nextPollMs) > 0
      ? Math.max(1000, Number(data.nextPollMs))
      : Math.max(1000, Number(data.nextPollAt) - now);
    data.pollPhase = data.pollPhase || (latestTime > 0 ? 'scheduled' : 'discovery');
    data.cached = !!data.cached;
    data.refreshError = !!data.refreshError;
    data.stale = !!data.stale;
    /* This flag is for diagnostics only: it is the worker/Gluroo leg, not the
       user's browser connection.  Keep it truthful when a cached response was
       returned after an upstream refresh failure. */
    data.transportOk = data.transportOk !== false && !data.refreshError;
    var latestAgeMs = latestTime > 0 ? Math.max(0, now - latestTime) : null;
    console.log('glucose-api', JSON.stringify({
      status: response.status,
      durationMs: new Date().getTime() - startedAt,
      pointCount: points.length,
      latestAgeMs: latestAgeMs,
      stale: !!data.stale,
      refreshError: !!data.refreshError,
      transportOk: data.transportOk,
      cached: !!data.cached,
      pollPhase: data.pollPhase || '',
      nextPollMs: Number(data.nextPollMs) || null
    }));
    var body = JSON.stringify(data);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
    /* Old iOS WebKit versions used by the wall iPads do not reliably decode
       Vercel's Brotli transfer for dynamic JSON.  Explicit identity keeps the
       legacy response plain while modern clients continue to work normally. */
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(response.status).send(body);
  } catch (error) {
    console.error('glucose-api-error', JSON.stringify({
      durationMs: new Date().getTime() - startedAt,
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      error: String(error && error.message || error).slice(0, 160)
    }));
    res.status(502).json({ error: 'Glucose upstream unavailable' });
  }
};
