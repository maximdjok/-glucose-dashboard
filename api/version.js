module.exports = function (req, res) {
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
  res.status(200).json({ version: '2026-12-25-responsive-diagnostics1' });
};
