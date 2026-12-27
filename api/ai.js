// POST /api/ai  { prompt }  ->  { text }
// Requires a valid Supabase session (Authorization: Bearer <access token>) so only signed-in users can spend AI credits.
// Env: ANTHROPIC_API_KEY (required), ANTHROPIC_MODEL (optional), SUPABASE_URL / SUPABASE_KEY (optional overrides).
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://tqjlusoilmzzujodifkz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_K7yuPviBgvftsV3V5f76Zw_WWaA2Cc7';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-6';
const MAX_PROMPT = 20000;
const LIMIT = 30, WINDOW = 60 * 60 * 1000; // best-effort per-instance limit: 30 calls / user / hour
const hits = new Map();

function limited(uid) {
  const now = Date.now();
  const arr = (hits.get(uid) || []).filter(t => now - t < WINDOW);
  if (arr.length >= LIMIT) { hits.set(uid, arr); return true; }
  arr.push(now); hits.set(uid, arr); return false;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'ai_not_configured' });

  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'unauthenticated' });
  let user;
  try {
    const r = await fetch(SUPABASE_URL + '/auth/v1/user', { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token } });
    if (!r.ok) return res.status(401).json({ error: 'unauthenticated' });
    user = await r.json();
  } catch (e) { return res.status(502).json({ error: 'auth_unreachable' }); }
  if (!user || !user.id) return res.status(401).json({ error: 'unauthenticated' });
  if (limited(user.id)) return res.status(429).json({ error: 'rate_limited' });

  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body;
  const prompt = body && typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt || prompt.length > MAX_PROMPT) return res.status(400).json({ error: 'bad_prompt' });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 2000, messages: [{ role: 'user', content: prompt }] })
    });
    if (r.status === 429) return res.status(429).json({ error: 'rate_limited' });
    if (!r.ok) return res.status(502).json({ error: 'upstream_' + r.status });
    const j = await r.json();
    const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    return res.status(200).json({ text });
  } catch (e) { return res.status(502).json({ error: 'upstream_unreachable' }); }
};
function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
