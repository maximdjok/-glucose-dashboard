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
    var points = Array.isArray(data.points) ? data.points : [];
    var times = points.slice(-10).map(function (point) { return Number(point.time); }).filter(function (time) { return isFinite(time); });
    var deltas = [];
    for (var i = 1; i < times.length; i += 1) {
      var delta = times[i] - times[i - 1];
      if (delta >= 60000 && delta <= 900000) deltas.push(delta);
    }
    deltas.sort(function (a, b) { return a - b; });
    var interval = deltas.length ? deltas[Math.floor(deltas.length / 2)] : 300000;
    var latestTime = points.length ? Number(points[points.length - 1].time) : 0;
    var now = new Date().getTime();
    data.latestTime = latestTime;
    data.estimatedIntervalMs = interval;
    data.serverNow = now;
    data.nextPollAt = latestTime > 0 ? latestTime + interval + 1000 : now + interval;
    data.nextPollMs = Math.max(1000, data.nextPollAt - now);
    data.pollPhase = 'scheduled';
    data.cached = false;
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
