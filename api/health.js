// /api/health — quick check that the deployment is live (no Snowflake call)
module.exports = (req, res) => {
  res.status(200).json({ ok: true, service: 'snowflake-test-api', hint: 'try /api/instamart' });
};
