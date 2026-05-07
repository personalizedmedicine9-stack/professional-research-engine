import Anthropic from "npm:@anthropic-ai/sdk";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

// ── Evidence level from study type ───────────────────────────────────────
const EVIDENCE_LEVEL: Record<string, string> = {
  "Meta-analysis": "A", "Systematic Review": "A", "RCT": "A",
  "Cohort Study": "B", "Case-Control": "B", "Case Report": "C",
  "In Vitro": "D", "Animal Study": "D", "Pharmacokinetic Study": "D",
  "Mechanistic Study": "D", "Formulation Study": "D", "Other": "D",
};
const LEVEL_ORDER: Record<string, number> = { A: 4, B: 3, C: 2, D: 1 };

function getLevel(paper: Record<string, unknown>): string {
  const st = String(paper.study_type || "");
  return (paper._level as string) || (paper.level as string) || EVIDENCE_LEVEL[st] || "D";
}

// ── Pre-processing: dedup → rank → limit 25 ───────────────────────────────
function preprocessPapers(papers: Record<string, unknown>[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const deduped: Record<string, unknown>[] = [];
  for (const p of papers) {
    const key = (p.doi as string) || (p.title as string || "").toLowerCase().slice(0, 60);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(p);
  }

  deduped.sort((a, b) => {
    const la = LEVEL_ORDER[getLevel(a)] ?? 1;
    const lb = LEVEL_ORDER[getLevel(b)] ?? 1;
    if (lb !== la) return lb - la;
    return ((b.citations as number) || 0) - ((a.citations as number) || 0);
  });

  return deduped.slice(0, 25);
}

// ── Claim extraction sub-prompt ───────────────────────────────────────────
async function extractClaims(
  client: Anthropic,
  paper: Record<string, unknown>,
  idx: number
): Promise<string> {
  const title    = String(paper.title    || "");
  const abstract = String(paper.abstract || "");
  if (!abstract || abstract.length < 40) {
    return `[${idx + 1}] ${title} — no abstract available`;
  }
  try {
    const msg = await client.messages.create({
      // FIXED: Changed from claude-haiku-4-5 to real model name
      model:      "claude-3-5-haiku-20241022", 
      max_tokens: 120,
      messages: [{
        role:    "user",
        content: `Extract the single main scientific claim from this abstract in one sentence. Include the mechanism if stated. Do not generalize. Do not add external knowledge.\n\nTitle: ${title}\nAbstract: ${abstract.slice(0, 800)}`,
      }],
    });
    const text = msg.content[0]?.type === "text" ? msg.content[0].text.trim() : "";
    return `[${idx + 1}] ${text}`;
  } catch {
    return `[${idx + 1}] ${title}`;
  }
}

// ── Validate citations in output ─────────────────────────────────────────
function validateCitations(
  data: Record<string, unknown>,
  maxIdx: number
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  function checkClaims(claims: unknown[], section: string) {
    if (!Array.isArray(claims)) return;
    for (let i = 0; i < claims.length; i++) {
      const claim = claims[i] as Record<string, unknown>;
      const text  = String(claim.text || "");
      const cites = (claim.citations as number[]) || [];

      if (!text.trim()) errors.push(`${section}[${i}]: empty text`);
      if (!cites.length) errors.push(`${section}[${i}]: no citations`);
      for (const c of cites) {
        if (c < 1 || c > maxIdx) errors.push(`${section}[${i}]: citation [${c}] out of range (1–${maxIdx})`);
      }
    }
  }

  checkClaims(data.mechanistic_insights as unknown[], "mechanistic_insights");
  checkClaims(data.clinical_evidence    as unknown[], "clinical_evidence");

  return { valid: errors.length === 0, errors };
}

// ── Synthesis system prompt ───────────────────────────────────────────────
const SYSTEM_PROMPT = `You are a scientific synthesis engine specialized in pharmacology, pharmacognosy, and biomedical research.

STRICT RULES:
- Use ONLY the provided papers. Do NOT introduce external knowledge.
- Do NOT fabricate citations. Every scientific claim MUST cite at least one provided source.
- Use neutral, academic tone. Avoid exaggerated certainty.
- Preserve scientific nuance and contradictions between studies.
- Max 2–3 citations per claim.
- Prioritize higher evidence levels (A > B > C > D).
- Clearly distinguish mechanistic (in vitro/animal) from clinical findings.

CITATION FORMAT: Use numbered citations [1], [2] etc. corresponding exactly to the provided paper indices.

Return ONLY valid JSON — no extra text, no markdown, no code fences.`;

// ── Main handler ──────────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "ANTHROPIC_API_KEY not configured." }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { query, papers: rawPapers } = await req.json() as {
      query:  string;
      papers: Record<string, unknown>[];
    };

    if (!query || !rawPapers?.length) {
      return new Response(
        JSON.stringify({ error: "query and papers[] are required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const client = new Anthropic({ apiKey });

    const papers  = preprocessPapers(rawPapers);
    const maxIdx  = papers.length;

    const claimSummaries = await Promise.all(
      papers.map((p, i) => extractClaims(client, p, i))
    );

    const refsForPrompt = papers.map((p, i) => ({
      index: i + 1,
      title: p.title,
      doi:   p.doi   || null,
      pmid:  p.pmid  || null,
      year:  p.year  || null,
      study_type:     p.study_type     || "Other",
      evidence_level: getLevel(p),
      claim_summary:  claimSummaries[i],
    }));

    const papersJson = JSON.stringify(refsForPrompt, null, 2);

    const userPrompt = `QUERY: ${query}

PAPERS (${maxIdx} selected, pre-ranked by evidence level):
 ${papersJson}

INSTRUCTIONS:
1. Select the most relevant 15–25 papers from those provided.
2. Group claims into: Mechanistic (in vitro / animal / molecular) and Clinical (human trials, cohort, case studies).
3. For each claim: cite max 2–3 papers. Include evidence_summary (e.g. "2 in vitro studies, 1 RCT").
4. Highlight molecular targets, pharmacokinetic aspects, herb–drug interaction signals if present.
5. Note contradictions or limitations between studies.

OUTPUT JSON SCHEMA (return ONLY this JSON):
{
  "overview": "2–4 sentence summary of overall evidence",
  "mechanistic_insights": [
    {
      "text": "claim text with inline [n] citations",
      "citations": [1, 3],
      "evidence_summary": "2 in vitro studies"
    }
  ],
  "clinical_evidence": [
    {
      "text": "claim text with inline [n] citations",
      "citations": [2, 4],
      "evidence_summary": "1 RCT, 1 cohort"
    }
  ],
  "limitations": "paragraph describing methodological gaps, small sample sizes, lack of clinical translation, contradictions",
  "conclusion": "2–3 sentence balanced conclusion",
  "references": [
    {
      "index": 1,
      "doi": "10.xxxx/...",
      "title": "Paper title",
      "year": 2022,
      "study_type": "RCT",
      "evidence_level": "A"
    }
  ]
}`;

    const synthesis = await client.messages.create({
      // FIXED: Changed from claude-sonnet-4-5 to real model name
      model:      "claude-3-5-sonnet-20241022", 
      max_tokens: 4096,
      system:     SYSTEM_PROMPT,
      messages:   [{ role: "user", content: userPrompt }],
    });

    const rawText = synthesis.content[0]?.type === "text" ? synthesis.content[0].text : "";

    const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
    let result: Record<string, unknown>;
    try {
      result = JSON.parse(cleaned);
    } catch {
      return new Response(
        JSON.stringify({ error: "Model returned invalid JSON", raw: rawText.slice(0, 500) }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const validation = validateCitations(result, maxIdx);
    if (!validation.valid) {
      result._citation_warnings = validation.errors;
    }

    return new Response(
      JSON.stringify({ ...result, query, papers_used: maxIdx }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // FIXED: Added console.error so the error shows in Bolt's terminal/logs
    console.error("Edge Function Crash:", msg); 
    return new Response(
      JSON.stringify({ error: msg }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});