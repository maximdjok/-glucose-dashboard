var LOG_SINK = 'https://glucose-dashboard-buz.pages.dev/api/client-log';

function safeClientLog(body) {
  if (!body || typeof body !== 'object') return { eventCount: 0 };
  var events = Array.isArray(body.events) ? body.events : [];
  var counts = {}, i, event, type;
  for (i = 0; i < events.length; i++) {
    event = events[i] || {};
    type = String(event.type || 'event').slice(0, 80);
    counts[type] = (counts[type] || 0) + 1;
  }
  return {
    clientId: String(body.clientId || '').slice(0, 80),
    sentAt: Number(body.sentAt) || 0,
    context: body.context && typeof body.context === 'object' ? {
      appVersion: body.context.appVersion || '',
      userAgent: String(body.context.userAgent || '').slice(0, 180),
      oldSafari: !!body.context.oldSafari,
      gridSupported: !!body.context.gridSupported,
      viewport: body.context.viewport || null,
      layout: body.context.layout || null
    } : {},
    eventCount: events.length,
    eventTypes: counts,
    events: events.slice(-120)
  };
}

module.exports = async function (req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  try {
    var body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    var safe = safeClientLog(body);
    var diagnosticLine = JSON.stringify(safe);
    console.log('glucose-client-log', diagnosticLine.slice(0, 12000));
    var response = await fetch(LOG_SINK, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    res.status(response.ok ? 204 : 502).end();
  } catch (error) {
    res.status(502).end();
  }
};
