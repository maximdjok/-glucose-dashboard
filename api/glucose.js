var UPSTREAM = 'https://glucose-dashboard-buz.pages.dev/api/glucose';

module.exports = async function (req, res) {
  try {
    // Vercel must not serve an old API response from its CDN. The shared
    // cache lives in the Cloudflare worker, which is also the only layer
    // allowed to decide when Gluroo should be queried.
    var response = await fetch(UPSTREAM, {
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' }
    });
    var data = await response.json();
    data = data && typeof data === 'object' ? data : {};
    var points = Array.isArray(data.points) ? data.points : [];
    var now = new Date().getTime();
    var latestTime = Number(data.latestTime || (points.length ? points[points.length - 1].time : (data.current && data.current.time) || 0));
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
    var body = JSON.stringify(data);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(response.status).send(body);
  } catch (error) {
    res.status(502).json({ error: 'Glucose upstream unavailable' });
  }
};
