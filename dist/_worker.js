const APP_VERSION = '2026-12-17-offline35';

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
    if (url.pathname === '/api/version') {
      return Response.json({ version: APP_VERSION }, { headers: { 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/api/glucose') {
      try {
        const headers = { 'api-secret': env.GLUROO_API_SECRET, 'api-secret-token': env.GLUROO_API_TOKEN };
        const apiUrl = `${env.GLUROO_URL.replace(/\/$/, '')}/api/v1/entries.json?count=730`;
        const response = await fetch(apiUrl, { headers });
        if (!response.ok) return Response.json({ error: 'Gluroo API error' }, { status: 502 });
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
        if (!latest) return Response.json({ error: 'No glucose readings' }, { status: 404 });
        const previous = points.at(-2);
        const delta = previous ? latest.value - previous.value : 0;
        const direction = latest.direction || (delta > 3 ? '↗' : delta < -3 ? '↘' : '→');
        const age = Date.now() - Number(latest.time || 0);
        return Response.json({ current: { value: latest.value, unit: 'mg/dL', direction }, points, stale: age > 15 * 60 * 1000 }, { headers: { 'cache-control': 'no-store' } });
      } catch { return Response.json({ error: 'Gluroo connection failed' }, { status: 502 }); }
    }
    if (url.pathname === '/api/weather') {
      try {
        const api = 'https://api.open-meteo.com/v1/forecast?latitude=55.7558&longitude=37.6173&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=Europe%2FMoscow';
        const response = await fetch(api, { cf: { cacheTtl: 600, cacheEverything: true } });
        if (!response.ok) return Response.json({ error: 'Weather API error' }, { status: 502 });
        const data = await response.json();
        const c = data.current;
        const code = Number(c.weather_code);
        const condition = code === 71 || code === 73 || code === 75 || code === 77 ? 'Снег' : code >= 95 ? 'Гроза' : code === 51 || code === 53 || code === 55 || code === 56 || code === 57 ? 'Морось' : code === 61 || code === 63 || code === 65 || code === 66 || code === 67 ? 'Дождь' : code === 1 || code === 2 ? 'Переменная облачность' : code === 3 ? 'Пасмурно' : code === 45 || code === 48 ? 'Туман' : 'Ясно';
        return Response.json({ temperature: Math.round(c.temperature_2m), feelsLike: Math.round(c.apparent_temperature), humidity: Math.round(c.relative_humidity_2m), wind: Math.round(c.wind_speed_10m), condition }, { headers: { 'cache-control': 'public, max-age=600' } });
      } catch { return Response.json({ error: 'Weather connection failed' }, { status: 502 }); }
    }
    return env.ASSETS.fetch(request);
  }
};
