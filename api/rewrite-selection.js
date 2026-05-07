// POST /api/rewrite-selection
// Rewrites a selected text block to a specified academic tone.
// Uses OpenAI if OPENAI_API_KEY is set; otherwise applies a rule-based
// academic tone transformation so something always works.

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

const TONE_PROMPTS = {
  formal:      'Rewrite the following text in a formal, concise academic tone suitable for a peer-reviewed scientific paper. Preserve all factual content and citations.',
  simplified:  'Simplify the following academic text so it is clear and accessible to a graduate student reader. Keep accuracy but reduce jargon.',
  expanded:    'Expand the following text with more scientific detail and mechanistic depth, as appropriate for an academic chapter. Do not invent facts.',
  concise:     'Make the following text more concise. Remove redundancy and passive voice. Preserve all factual claims and citations.',
  critical:    'Rewrite the following text from a critical scientific perspective, highlighting limitations and evidence quality. Keep a balanced, scholarly tone.',
};

// ── Rule-based fallback ───────────────────────────────────────────────────
// A lightweight transformation that improves formality without an AI key.
function ruleBasedRewrite(text, tone) {
  // Replace informal contractions
  let out = text
    .replace(/\bdon't\b/gi,    'do not')
    .replace(/\bcan't\b/gi,    'cannot')
    .replace(/\bwon't\b/gi,    'will not')
    .replace(/\bisn't\b/gi,    'is not')
    .replace(/\baren't\b/gi,   'are not')
    .replace(/\bwasn't\b/gi,   'was not')
    .replace(/\bweren't\b/gi,  'were not')
    .replace(/\bhasn't\b/gi,   'has not')
    .replace(/\bhaven't\b/gi,  'have not')
    .replace(/\bhadn't\b/gi,   'had not')
    .replace(/\bshould've\b/gi,'should have')
    .replace(/\bcould've\b/gi, 'could have')
    .replace(/\bwould've\b/gi, 'would have')
    .replace(/\bit's\b/gi,     'it is')
    .replace(/\bthat's\b/gi,   'that is')
    .replace(/\bthere's\b/gi,  'there is')
    .replace(/\bthey're\b/gi,  'they are')
    .replace(/\bwe're\b/gi,    'we are')
    .replace(/\byou're\b/gi,   'you are');

  if (tone === 'formal' || tone === 'expanded') {
    // Elevate common informal phrases
    out = out
      .replace(/\bshows that\b/gi,     'demonstrates that')
      .replace(/\bfound that\b/gi,     'reported that')
      .replace(/\buse of\b/gi,         'utilisation of')
      .replace(/\bused\b/gi,           'employed')
      .replace(/\bhelps to\b/gi,       'facilitates')
      .replace(/\bgood results\b/gi,   'favourable outcomes')
      .replace(/\bbig\b/gi,            'substantial')
      .replace(/\bsmall\b/gi,          'modest')
      .replace(/\blot of\b/gi,         'considerable')
      .replace(/\blooks like\b/gi,     'appears to be')
      .replace(/\bget\b/gi,            'obtain')
      .replace(/\bgot\b/gi,            'obtained');
  }

  if (tone === 'concise') {
    // Strip redundant phrases
    out = out
      .replace(/\bin order to\b/gi,          'to')
      .replace(/\bdue to the fact that\b/gi, 'because')
      .replace(/\bat this point in time\b/gi,'currently')
      .replace(/\bit is important to note that\b/gi, '')
      .replace(/\bit should be noted that\b/gi, '')
      .replace(/\bbasically\b/gi,            '')
      .replace(/\bactually\b/gi,             '')
      .replace(/\bvery\b/gi,                 '')
      .replace(/\breally\b/gi,               '');
    out = out.replace(/\s{2,}/g, ' ').trim();
  }

  return out;
}

// ── OpenAI rewrite ────────────────────────────────────────────────────────
async function rewriteWithOpenAI(text, tone) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const systemPrompt = TONE_PROMPTS[tone] || TONE_PROMPTS.formal;

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body:    JSON.stringify({
      model:       'gpt-4o-mini',
      max_tokens:  800,
      temperature: 0.4,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: text },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) return null;
  const data = await res.json();
  return data.choices?.[0]?.message?.content?.trim() || null;
}

// ── Handler ───────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).set(CORS).end();
  if (req.method !== 'POST')    return res.status(405).set(CORS).json({ error: 'POST only' });

  try {
    const { text, tone = 'formal' } = req.body || {};
    if (!text?.trim()) return res.status(400).set(CORS).json({ error: 'text is required' });

    const validTones = Object.keys(TONE_PROMPTS);
    const safeTone   = validTones.includes(tone) ? tone : 'formal';

    // Try AI first, fallback to rule-based
    let rewritten = null;
    try {
      rewritten = await rewriteWithOpenAI(text.trim(), safeTone);
    } catch {
      // AI unavailable
    }

    const mode = rewritten ? 'ai' : 'rule_based';
    if (!rewritten) rewritten = ruleBasedRewrite(text.trim(), safeTone);

    return res.status(200).set(CORS).json({
      original: text.trim(),
      rewritten,
      tone:     safeTone,
      mode,
    });
  } catch (err) {
    return res.status(500).set(CORS).json({ error: err.message || 'Internal error' });
  }
}
