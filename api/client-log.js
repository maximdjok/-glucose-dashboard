var LOG_SINK = 'https://glucose-dashboard-buz.pages.dev/api/client-log';

module.exports = async function (req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  try {
    var body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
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
