var UPSTREAM = 'https://glucose-dashboard-buz.pages.dev/api/weather';

module.exports = async function (req, res) {
  try {
    var response = await fetch(UPSTREAM);
    var body = await response.text();
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=600, stale-while-revalidate=120');
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(response.status).send(body);
  } catch (error) {
    res.status(502).json({ error: 'Weather upstream unavailable' });
  }
};
