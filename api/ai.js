// POST /api/ai  { prompt }  ->  { text }
// Requires a valid Supabase session (Authorization: Bearer <access token>) so only signed-in users can spend AI credits.
// Env: GEMINI_API_KEY (required), GEMINI_MODEL (optional), SUPABASE_URL / SUPABASE_KEY (optional overrides).
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://tqjlusoilmzzujodifkz.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_K7yuPviBgvftsV3V5f76Zw_WWaA2Cc7';
// Fast first: gemini-2.5-flash with thinking disabled; fall back to the latest flash alias if it is unavailable.
const MODELS = [{ name: 'gemini-2.5-flash', thinking: true }, { name: 'gemini-2.5-flash-lite', thinking: true }, { name: 'gemini-flash-latest' }];
const sleep = ms => new Promise(r => setTimeout(r, ms));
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
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'ai_not_configured' });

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

  const models = process.env.GEMINI_MODEL ? [{ name: process.env.GEMINI_MODEL }] : MODELS;
  let last = 'upstream_unknown';
  try {
    for (let round = 0; round < 2; round++) {
    if (round) { if (!/gemini_(503|500|504|timeout)/.test(last)) break; await sleep(1200); }
    for (const m of models) {
      const model = m.name;
      const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 15000);
      let r;
      try { r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: Object.assign({ maxOutputTokens: 3000, responseMimeType: 'application/json' }, m.thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}) })
      }); } catch (e) { clearTimeout(timer); last = 'gemini_timeout'; continue; }
      clearTimeout(timer);
      if (r.status === 429) return res.status(429).json({ error: 'rate_limited' });
      if (!r.ok) {
        let msg = ''; try { msg = (await r.json()).error.message || ''; } catch (e) {}
        last = 'gemini_' + r.status + (msg ? ': ' + msg.slice(0, 160) : '');
        console.error('Gemini error', model, r.status, msg);
        if ([404, 400, 500, 503, 504].includes(r.status)) continue; // model unavailable or overloaded: try the next one
        return res.status(502).json({ error: last });
      }
      const j = await r.json();
      const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      const text = parts.map(p => p.text || '').join('');
      if (!text) { last = 'gemini_empty: ' + ((j.candidates && j.candidates[0] && j.candidates[0].finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) || 'no text'); console.error(last); continue; }
      return res.status(200).json({ text });
    }
    }
    return res.status(502).json({ error: last });
  } catch (e) { return res.status(502).json({ error: 'upstream_unreachable' }); }
};
function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
