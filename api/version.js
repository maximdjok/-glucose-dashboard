module.exports = function (req, res) {
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
  res.setHeader('Content-Encoding', 'identity');
  res.status(200).json({ version: '2027-01-01-refresh-diagnostics6' });
};
