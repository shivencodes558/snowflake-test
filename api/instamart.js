// ─────────────────────────────────────────────────────────────────────────
//  Vercel serverless function: /api/instamart
//  Queries the Snowflake Instamart view and returns dashboard-shaped JSON.
//  Runs ON Vercel's servers (allowed IP), so the VERCEL user's network policy permits it.
//  All credentials come from Vercel Environment Variables — nothing is committed.
// ─────────────────────────────────────────────────────────────────────────
const snowflake = require('snowflake-sdk');

const VIEW = 'DECONSTRUCT_DC.DATACHANNEL.GD_SWIGGY_ADS_MAPPED';

// The private key is stored as an env var. Vercel env vars can hold multi-line text,
// but to be safe we also accept a version where newlines were pasted as literal "\n".
function getPrivateKey() {
  let k = process.env.SNOWFLAKE_PRIVATE_KEY || '';
  if (!k) throw new Error('SNOWFLAKE_PRIVATE_KEY env var is not set');
  if (k.includes('\\n')) k = k.replace(/\\n/g, '\n'); // un-escape if pasted with literal \n
  return k;
}

function makeConnection() {
  const opts = {
    account: process.env.SNOWFLAKE_ACCOUNT,
    username: process.env.SNOWFLAKE_USERNAME,
    authenticator: 'SNOWFLAKE_JWT',
    privateKey: getPrivateKey(),
    warehouse: process.env.SNOWFLAKE_WAREHOUSE,
    role: process.env.SNOWFLAKE_ROLE,
    database: process.env.SNOWFLAKE_DATABASE || 'DECONSTRUCT_DC',
    schema: process.env.SNOWFLAKE_SCHEMA || 'DATACHANNEL',
  };
  if (process.env.SNOWFLAKE_PRIVATE_KEY_PASSPHRASE) {
    opts.privateKeyPass = process.env.SNOWFLAKE_PRIVATE_KEY_PASSPHRASE;
  }
  return snowflake.createConnection(opts);
}

function runQuery(sqlText, binds = []) {
  return new Promise((resolve, reject) => {
    const conn = makeConnection();
    conn.connect((err) => {
      if (err) return reject(new Error('Connect failed: ' + err.message));
      conn.execute({
        sqlText, binds,
        complete: (e2, stmt, rows) => {
          try { conn.destroy(() => {}); } catch (_) {}
          if (e2) return reject(new Error('Query failed: ' + e2.message));
          resolve(rows || []);
        },
      });
    });
  });
}

function mapRow(r) {
  const num = v => (v == null || v === '' ? 0 : (typeof v === 'number' ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, '')) || 0));
  const str = v => (v == null ? '' : String(v).trim());
  let date = r.METRICS_DATE;
  if (date instanceof Date) date = date.toISOString().slice(0, 10);
  else if (date != null) date = String(date).slice(0, 10);
  const adProp = str(r.AD_PROPERTY);
  const isBanner = /banner/i.test(adProp);
  return {
    date,
    adType: isBanner ? 'Banner Ads' : 'Keyword Ads',
    funnel: isBanner ? 'banner' : 'atc',
    leafLevel: 'keyword',
    campaign: str(r.CAMPAIGN),
    adProperty: adProp,
    keyword: str(r.KEYWORD),
    targetingType: str(r.MATCH_TYPE) || null,
    matchType: str(r.MATCH_TYPE) || null,
    product: str(r.PRODUCT) || str(r.PRODUCT_NAME) || null,
    productName: str(r.PRODUCT_NAME) || null,
    city: str(r.CITY) || null,
    category: str(r.CATEGORY) || null,
    kwType: str(r.KW_TYPE) || null,
    adRank: r.AD_RANK == null ? null : num(r.AD_RANK),
    impressions: num(r.TOTAL_IMPRESSIONS),
    clicks: num(r.TOTAL_CLICKS),
    spends: num(r.TOTAL_BUDGET_BURNT),
    revenue: num(r.TOTAL_GMV),
    units: num(r.TOTAL_CONVERSIONS),
    atc: 0,
  };
}

module.exports = async (req, res) => {
  // allow the dashboard (same domain in prod; permissive here for safety) to call it
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate'); // cache 30 min at the edge → low Snowflake load
  try {
    const from = req.query && req.query.from;
    const to = req.query && req.query.to;
    let sql = `SELECT * FROM ${VIEW}`;
    const binds = [];
    if (from && to) { sql += ' WHERE METRICS_DATE BETWEEN ? AND ?'; binds.push(from, to); }
    sql += ' ORDER BY METRICS_DATE';
    const rows = await runQuery(sql, binds);
    const mapped = rows.map(mapRow).filter(r => r.date);
    res.status(200).json({ ok: true, platform: 'Instamart', count: mapped.length, rows: mapped });
  } catch (err) {
    console.error('[/api/instamart]', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
};
