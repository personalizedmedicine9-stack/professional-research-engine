var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// api/_lib/elastic.js
import { Client } from "file:///home/project/node_modules/@elastic/elasticsearch/index.js";
function getClient() {
  if (_client) return _client;
  const url = process.env.ELASTIC_URL;
  const apiKey = process.env.ELASTIC_API_KEY;
  if (!url || !apiKey) {
    throw new Error("ELASTIC_URL and ELASTIC_API_KEY must be set");
  }
  _client = new Client({
    node: url,
    auth: { apiKey },
    requestTimeout: 1e4,
    sniffOnStart: false
  });
  return _client;
}
var _client, INDEX;
var init_elastic = __esm({
  "api/_lib/elastic.js"() {
    _client = null;
    INDEX = "papers_v1";
  }
});

// api/_lib/embed.js
async function embedText(text) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return new Array(EMBED_DIM).fill(0);
  }
  const input = text.slice(0, 8192);
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: "text-embedding-3-small",
      input,
      dimensions: EMBED_DIM,
      encoding_format: "float"
    })
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`OpenAI embed error ${res.status}: ${err}`);
  }
  const data = await res.json();
  return data.data[0].embedding;
}
var EMBED_DIM;
var init_embed = __esm({
  "api/_lib/embed.js"() {
    EMBED_DIM = 384;
  }
});

// api/_lib/query-intelligence.js
function extractCoreConcepts(raw) {
  let text = raw.trim();
  for (const pattern of NARRATIVE_PATTERNS) {
    text = text.replace(pattern, " ");
  }
  const tokens = text.toLowerCase().replace(/[^\w\s\-\/]/g, " ").split(/\s+/).map((t) => t.replace(/^[-\/]+|[-\/]+$/g, "")).filter((t) => t.length >= 3);
  const concepts = [];
  const seen = /* @__PURE__ */ new Set();
  const geneMatches = [...text.matchAll(GENE_SYMBOL_PATTERN)].map((m) => m[1].toLowerCase());
  for (const sym of geneMatches) {
    if (SCIENTIFIC_CONCEPT_TERMS.has(sym) && !seen.has(sym)) {
      concepts.push(sym);
      seen.add(sym);
    }
  }
  for (const token of tokens) {
    if (SCIENTIFIC_CONCEPT_TERMS.has(token) && !seen.has(token)) {
      concepts.push(token);
      seen.add(token);
    }
  }
  for (const token of tokens) {
    if (!seen.has(token) && !CONCEPT_STOPWORDS.has(token) && token.length >= 5) {
      if (!/^(about|after|along|among|apart|based|being|beyond|bring|carry|cause|comes|doing|given|going|hence|large|later|leads|light|makes|means|might|needs|often|other|place|plays|quite|range|since|small|taken|under|until|usage|using|where|which|while|whose|wider|within|would)$/.test(token)) {
        concepts.push(token);
        seen.add(token);
      }
    }
  }
  return concepts.slice(0, 15);
}
function detectIntent(query) {
  const q = query.toLowerCase();
  if (/interaction|herb.drug|drug.drug|combined|combination/i.test(q)) return "interaction";
  if (/mechanism|pathway|signaling|molecular|how does|mode of action/i.test(q)) return "mechanism";
  if (/clinical|trial|rct|patient|human|efficacy|safety|dose/i.test(q)) return "clinical";
  if (/in vitro|cell|cytotoxic|ic50|ic 50/i.test(q)) return "in_vitro";
  if (/review|overview|systematic|meta/i.test(q)) return "review";
  return "general";
}
function classifyGeneQuery(raw) {
  const rawTokens = raw.split(/\s+/);
  const symbolCandidates = rawTokens.map((t) => t.replace(/[^A-Z0-9]/g, "")).filter((t) => /^[A-Z][A-Z0-9]{2,}$/.test(t));
  const groups = { oncogene: [], enzyme: [], transporter: [] };
  for (const sym of symbolCandidates) {
    const group = GENE_SYMBOL_REGISTRY.get(sym);
    if (group && !groups[group].includes(sym)) {
      groups[group].push(sym);
    }
  }
  const activeGroups = Object.entries(groups).filter(([, syms]) => syms.length > 0).map(([g]) => g);
  if (activeGroups.length === 0) return null;
  const isValid = activeGroups.length >= 2;
  const contextTerms = [];
  for (const g of activeGroups) {
    contextTerms.push(...GROUP_CONTEXT[g].split(" "));
  }
  if (activeGroups.length >= 2) {
    contextTerms.push(MULTI_GROUP_CONTEXT);
  }
  const allSymbols = activeGroups.flatMap((g) => groups[g]);
  const finalQuery = [...allSymbols, ...new Set(contextTerms)].join(" ");
  return {
    isGeneQuery: true,
    isValid,
    groups,
    activeGroups,
    allSymbols,
    contextTerms: [...new Set(contextTerms)],
    finalQuery,
    // invalid message when <2 groups
    invalidReason: isValid ? null : `Only 1 gene group detected (${activeGroups[0]}). Require \u22652 of: oncogene, enzyme, transporter.`
  };
}
function normalizeQuery(raw) {
  const wordCount = raw.trim().split(/\s+/).length;
  const isSentence = wordCount > 12;
  const geneClassification = classifyGeneQuery(raw);
  if (geneClassification?.isGeneQuery && geneClassification.isValid) {
    const gq = geneClassification;
    const normalized = gq.finalQuery.toLowerCase();
    const keyTerms2 = [...gq.allSymbols.map((s) => s.toLowerCase()), ...gq.contextTerms.map((s) => s.toLowerCase())];
    const allTerms2 = [...new Set(keyTerms2)];
    return {
      original: raw.trim(),
      normalized,
      keyTerms: keyTerms2,
      allTerms: allTerms2,
      intent: "mechanism",
      expanded: true,
      conceptExtracted: true,
      extractedQuery: gq.finalQuery,
      geneClassification: gq
    };
  }
  let workingQuery = raw.trim();
  let conceptExtracted = false;
  if (isSentence) {
    const concepts = extractCoreConcepts(raw);
    if (concepts.length >= 2) {
      workingQuery = concepts.join(" ");
      conceptExtracted = true;
    }
  }
  let q = workingQuery.toLowerCase();
  const rawTokens = workingQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[^\w-]/g, ""));
  const expansions = [];
  for (const [key, expansion] of SYNONYMS) {
    if (q.includes(key)) {
      q = q.replace(key, expansion);
      expansions.push(...expansion.split(" "));
    }
  }
  for (const [concept, cluster] of CONCEPT_EXPANSIONS) {
    if (q.includes(concept)) {
      expansions.push(...cluster.split(" "));
    }
  }
  const tokens = q.split(/\s+/).filter((w) => w.length > 1 && !STOPWORDS.has(w));
  const cleaned = tokens.join(" ");
  const keyTerms = [.../* @__PURE__ */ new Set([
    ...rawTokens.filter((w) => w.length >= 2 && !STOPWORDS.has(w)),
    ...tokens.filter((w) => w.length > 3)
  ])];
  const allTerms = [.../* @__PURE__ */ new Set([
    ...keyTerms,
    ...expansions.filter((w) => w.length > 2 && !STOPWORDS.has(w))
  ])];
  return {
    original: raw.trim(),
    normalized: cleaned,
    keyTerms,
    allTerms,
    intent: detectIntent(workingQuery),
    expanded: expansions.length > 0,
    conceptExtracted,
    extractedQuery: conceptExtracted ? workingQuery : null
  };
}
function detectMechanismClusters(normalizedText) {
  const text = " " + normalizedText.toLowerCase() + " ";
  return MECHANISM_CLUSTERS.filter(
    (cluster) => cluster.terms.some((t) => {
      const escaped = t.replace(/[-/]/g, "\\$&");
      return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "i").test(text);
    })
  );
}
function makeSubQi(subQueryStr, parentQi, label) {
  const sub = normalizeQuery(subQueryStr);
  return {
    ...sub,
    // Preserve parent's original for logging/cache purposes
    _parentOriginal: parentQi.original,
    _subqueryLabel: label,
    // Merge allTerms so post-retrieval pipeline has the full picture
    allTerms: [.../* @__PURE__ */ new Set([...sub.allTerms, ...parentQi.allTerms])]
  };
}
function extractEntityTokens(qi) {
  const allMechanismTerms = new Set(
    MECHANISM_CLUSTERS.flatMap((c) => c.terms)
  );
  return qi.keyTerms.filter(
    (t) => !allMechanismTerms.has(t.toLowerCase()) && t.length >= 3
  );
}
function decomposeQuery(qi) {
  const keyText = qi.keyTerms.join(" ");
  const clusters = detectMechanismClusters(keyText);
  const entities = extractEntityTokens(qi);
  const isSentence = qi.conceptExtracted;
  const shouldDecompose = clusters.length >= 2 || isSentence;
  if (!shouldDecompose || clusters.length === 0) return [qi];
  const subqueries = [];
  const seen = /* @__PURE__ */ new Set();
  function addSub(str, label) {
    const key = str.trim().toLowerCase();
    if (seen.has(key) || !key) return;
    seen.add(key);
    subqueries.push(makeSubQi(str.trim(), qi, label));
  }
  if (entities.length > 0) {
    addSub(entities.join(" "), "core:entities");
  }
  addSub(qi.normalized, "core:full");
  const mechSubset = clusters.slice(0, 3);
  for (const cluster of mechSubset) {
    const entityPart = entities.slice(0, 4).join(" ");
    const mechPart = cluster.label;
    const subStr = entityPart ? `${entityPart} ${mechPart}` : mechPart;
    addSub(subStr, `mechanism:${cluster.label}`);
  }
  if (entities.length > 0 && clusters.length >= 2) {
    const top2 = clusters.slice(0, 2);
    const entityStr = entities.slice(0, 3).join(" ");
    addSub(
      `${entityStr} ${top2[0].label} ${top2[1].label}`,
      `combo:${top2[0].label}+${top2[1].label}`
    );
  }
  return subqueries.slice(0, 5);
}
var NARRATIVE_PATTERNS, SCIENTIFIC_CONCEPT_TERMS, CONCEPT_STOPWORDS, GENE_SYMBOL_PATTERN, SYNONYMS, STOPWORDS, CONCEPT_EXPANSIONS, GENE_SYMBOL_REGISTRY, GROUP_CONTEXT, MULTI_GROUP_CONTEXT, MECHANISM_CLUSTERS, DOMAIN_BOOST;
var init_query_intelligence = __esm({
  "api/_lib/query-intelligence.js"() {
    NARRATIVE_PATTERNS = [
      /\b(i am (looking|searching|trying) (for|to find)?)\b/gi,
      /\b(can you (find|search|look up|retrieve|give me|show me|help me))\b/gi,
      /\b(please (find|search|show|give|provide|list|retrieve))\b/gi,
      /\b(what (is|are|does|do) the (evidence|research|literature|studies|papers|data))\b/gi,
      /\b(tell me (about|regarding))\b/gi,
      /\b(research (on|about|regarding|into))\b/gi,
      /\b(papers? (on|about|regarding|related to|discussing))\b/gi,
      /\b(studies? (on|about|regarding|of|examining|investigating|exploring))\b/gi,
      /\b(literature (on|about|regarding))\b/gi,
      /\b(evidence (for|that|of|about|regarding|supporting))\b/gi,
      /\b(the (role|effect|impact|influence|function) of)\b/gi,
      /\b(how (does|do|can|is|are))\b/gi,
      /\b(which (compounds?|plants?|herbs?|molecules?|drugs?))\b/gi,
      /\b(that (can|could|may|might|will|would|has|have))\b/gi,
      /\b(in (the context of|relation to|terms of|cases of|patients with))\b/gi,
      /\b(with (regard to|respect to|reference to))\b/gi,
      /\b(through (a|the|their|its))\b/gi,
      /\b(via (a|the|their|its))\b/gi,
      /\b(as (a|an|the) (result|consequence|mechanism|pathway|approach|strategy|tool|method))\b/gi,
      /\b(multi.target(ed)?|network equilibrium|systems? approach|holistic approach)\b/gi,
      /\b(emerging (evidence|research|data|literature|field))\b/gi,
      /\b(current(ly)? (known|understood|established|recognized))\b/gi,
      /\b(there (is|are|exists?|have been))\b/gi,
      /\b(it (is|has been|was) (known|shown|demonstrated|reported|established|found))\b/gi
    ];
    SCIENTIFIC_CONCEPT_TERMS = /* @__PURE__ */ new Set([
      // Phytochemistry / botanicals
      "alkaloid",
      "flavonoid",
      "terpenoid",
      "saponin",
      "phenolic",
      "polyphenol",
      "tannin",
      "anthocyanin",
      "carotenoid",
      "isoflavone",
      "lignan",
      "stilbene",
      "coumarin",
      "quinone",
      "curcumin",
      "quercetin",
      "resveratrol",
      "berberine",
      "artemisinin",
      "epigallocatechin",
      "silymarin",
      "ginsenoside",
      "withanolide",
      "thymoquinone",
      "piperine",
      "eugenol",
      "camptothecin",
      "taxol",
      "paclitaxel",
      "vincristine",
      "colchicine",
      "morphine",
      "phytochemical",
      "botanical",
      "plant-derived",
      "natural product",
      "herbal extract",
      "essential oil",
      "plant extract",
      "medicinal plant",
      "traditional medicine",
      "ethnopharmacology",
      "pharmacognosy",
      "phytotherapy",
      "nutraceutical",
      // Mechanism / pharmacology
      "pharmacokinetic",
      "bioavailability",
      "pharmacodynamic",
      "pharmacology",
      "anti-inflammatory",
      "antioxidant",
      "anticancer",
      "antimicrobial",
      "antiviral",
      "neuroprotective",
      "hepatoprotective",
      "cardioprotective",
      "immunomodulatory",
      "apoptosis",
      "autophagy",
      "angiogenesis",
      "metastasis",
      "cytotoxic",
      "nf-kb",
      "nf-\u03BAb",
      "cox",
      "tnf",
      "il-6",
      "il-1\u03B2",
      "mapk",
      "pi3k",
      "akt",
      "mtor",
      "reactive oxygen species",
      "ros",
      "oxidative stress",
      "free radical",
      "mitochondrial",
      "endoplasmic reticulum",
      "proteasome",
      "receptor",
      "agonist",
      "antagonist",
      "inhibitor",
      "inducer",
      "transporter",
      "cyp450",
      "cyp3a4",
      "cyp2c9",
      "p-glycoprotein",
      "enzyme",
      "biomarker",
      "cytokine",
      "chemokine",
      "interleukin",
      "interferon",
      // Systems biology / network pharmacology
      "network pharmacology",
      "polypharmacology",
      "multi-target",
      "systems biology",
      "molecular docking",
      "molecular dynamics",
      "in silico",
      "computational",
      "protein-protein interaction",
      "gene ontology",
      "kegg pathway",
      "reactome",
      "gene expression",
      "transcriptomics",
      "proteomics",
      "metabolomics",
      "lipidomics",
      // Disease areas
      "cancer",
      "tumor",
      "carcinoma",
      "neoplasm",
      "oncology",
      "chemotherapy",
      "diabetes",
      "insulin",
      "glucose",
      "hyperglycemia",
      "metabolic syndrome",
      "inflammation",
      "arthritis",
      "sepsis",
      "neuroinflammation",
      "alzheimer",
      "parkinson",
      "dementia",
      "neurodegeneration",
      "cardiovascular",
      "hypertension",
      "atherosclerosis",
      "ischemia",
      "infection",
      "antimicrobial",
      "antibiotic",
      "antifungal",
      "liver",
      "hepatic",
      "hepatoprotective",
      "cirrhosis",
      "fibrosis",
      // Formulation / delivery
      "nanoparticle",
      "liposome",
      "nanoemulsion",
      "micelle",
      "hydrogel",
      "nanoformulation",
      "drug delivery",
      "controlled release",
      "encapsulation",
      "biofilm",
      // Gene symbols / oncogenes (lowercase — matching is case-insensitive)
      "kras",
      "egfr",
      "her2",
      "erbb2",
      "braf",
      "alk",
      "met",
      "ros1",
      "ret",
      "ntrk",
      "tp53",
      "brca1",
      "brca2",
      "pten",
      "rb1",
      "apc",
      "vhl",
      "cdh1",
      "smad4",
      "stk11",
      "myc",
      "nras",
      "hras",
      "kras",
      "jak2",
      "stat3",
      "ctnnb1",
      "notch1",
      "fbxw7",
      "abl1",
      "bcr-abl",
      "pml-rara",
      "npm1",
      "flt3",
      "dnmt3a",
      "tet2",
      "idh1",
      "idh2",
      // Metabolic enzymes / CYP family
      "cyp3a4",
      "cyp2d6",
      "cyp2c9",
      "cyp2c19",
      "cyp1a2",
      "cyp2b6",
      "cyp2e1",
      "cyp2a6",
      "cyp450",
      "ugt1a1",
      "ugt2b7",
      "sult1a1",
      "nat2",
      "tpmt",
      "dpyd",
      "comt",
      "mao-a",
      "mao-b",
      "aldh",
      "adh",
      "gst",
      "nos",
      "cox-2",
      "cox-1",
      // Transporters / membrane proteins
      "abcb1",
      "abcg2",
      "abcc1",
      "abcc2",
      "slco1b1",
      "slco1b3",
      "slc22a1",
      "slc22a2",
      "p-glycoprotein",
      "mdr1",
      "mrp1",
      "mrp2",
      "bcrp",
      "oatp1b1",
      "oatp1b3",
      "oct1",
      "oct2",
      "mate1",
      "mate2",
      "oat1",
      "oat3",
      "ent1",
      "cnt3"
    ]);
    CONCEPT_STOPWORDS = /* @__PURE__ */ new Set([
      "a",
      "an",
      "the",
      "in",
      "on",
      "at",
      "of",
      "for",
      "to",
      "by",
      "with",
      "and",
      "or",
      "not",
      "is",
      "are",
      "was",
      "were",
      "be",
      "has",
      "have",
      "do",
      "does",
      "did",
      "that",
      "this",
      "those",
      "these",
      "it",
      "its",
      "about",
      "from",
      "between",
      "among",
      "new",
      "novel",
      "recent",
      "current",
      "potential",
      "possible",
      "various",
      "several",
      "important",
      "significant",
      "major",
      "key",
      "main",
      "primary",
      "secondary",
      "including",
      "such",
      "many",
      "most",
      "some",
      "few",
      "more",
      "less",
      "very",
      "quite",
      "also",
      "well",
      "even",
      "still",
      "yet",
      "but",
      "however",
      "therefore",
      "thus",
      "which",
      "who",
      "what",
      "where",
      "when",
      "how",
      "why",
      "both",
      "either",
      "neither",
      "their",
      "them",
      "they",
      "we",
      "our",
      "us",
      "you",
      "your",
      "he",
      "she",
      "him",
      "her",
      "show",
      "shows",
      "shown",
      "demonstrate",
      "demonstrates",
      "demonstrated",
      "suggest",
      "suggests",
      "suggested",
      "indicate",
      "indicates",
      "indicated",
      "result",
      "results",
      "resulted",
      "find",
      "finds",
      "found",
      "report",
      "reports",
      "reported",
      "known",
      "unknown",
      "clear",
      "unclear",
      "remain",
      "remains",
      "remained",
      "different",
      "similar",
      "same",
      "other",
      "another",
      "additional",
      "further",
      "compound",
      "compounds",
      "molecule",
      "molecules",
      "substance",
      "substances",
      "activity",
      "activities",
      "action",
      "actions",
      "ability",
      "abilities",
      "level",
      "levels",
      "amount",
      "amounts",
      "concentration",
      "concentrations",
      "model",
      "models",
      "system",
      "systems",
      "process",
      "processes",
      "pathway",
      "pathways",
      "type",
      "types",
      "form",
      "forms",
      "group",
      "groups",
      "class",
      "classes"
    ]);
    GENE_SYMBOL_PATTERN = /\b([A-Z]{2,6}\d*[A-Z0-9]*)\b/g;
    SYNONYMS = /* @__PURE__ */ new Map([
      // Common names → scientific + related terms
      ["st john's wort", "Hypericum perforatum hypericin hyperforin"],
      ["st. john's wort", "Hypericum perforatum hypericin hyperforin"],
      ["hypericum", "Hypericum perforatum hypericin hyperforin"],
      ["garlic", "Allium sativum allicin allyl sulfide organosulfur"],
      ["turmeric", "Curcuma longa curcumin curcuminoids diferuloylmethane"],
      ["ginger", "Zingiber officinale gingerol shogaol zingerone"],
      ["green tea", "Camellia sinensis epigallocatechin EGCG catechin polyphenol"],
      ["black seed", "Nigella sativa thymoquinone thymohydroquinone carvacrol"],
      ["black cumin", "Nigella sativa thymoquinone thymohydroquinone"],
      ["ginkgo", "Ginkgo biloba flavonoids terpenoids bilobalide ginkgolides"],
      ["ginseng", "Panax ginseng ginsenosides panaxadiol saponins"],
      ["echinacea", "Echinacea purpurea alkylamides polysaccharides cichoric acid"],
      ["milk thistle", "Silybum marianum silymarin silybin flavonolignan"],
      ["valerian", "Valeriana officinalis valerenic acid isovaleric valeropetriates"],
      ["ashwagandha", "Withania somnifera withanolides adaptogens"],
      ["moringa", "Moringa oleifera isothiocyanates glucosinolates moringin"],
      ["pomegranate", "Punica granatum punicalagins ellagic acid urolithin"],
      ["resveratrol", "resveratrol stilbene Vitis vinifera polyphenol sirtuin"],
      ["quercetin", "quercetin flavonol bioavailability polyphenol anti-inflammatory"],
      ["curcumin", "curcumin Curcuma longa anti-inflammatory NF-kB turmeric"],
      ["artemisinin", "artemisinin Artemisia annua antimalarial artesunate artemether"],
      ["cinnamon", "Cinnamomum verum cinnamaldehyde cinnamic acid cassia"],
      ["licorice", "Glycyrrhiza glabra glycyrrhizin glycyrrhizinic acid"],
      ["elderberry", "Sambucus nigra anthocyanins flavonoids immunostimulant"],
      ["berberine", "berberine Berberis alkaloid isoquinoline anti-diabetic"],
      ["colchicine", "colchicine Colchicum autumnale alkaloid gout"],
      ["taxol", "paclitaxel Taxus brevifolia taxane anticancer"],
      ["vincristine", "vincristine Catharanthus roseus vinca alkaloid chemotherapy"],
      // Drug interaction terms
      ["interaction", "drug interaction pharmacokinetic herb-drug CYP enzyme"],
      ["herb drug", "herb-drug interaction pharmacokinetic inhibitor inducer"],
      ["warfarin", "warfarin anticoagulant bleeding INR coumarin antiplatelet"],
      // Study design abbreviations
      ["rct", "randomized controlled trial placebo-controlled double-blind"],
      ["sr", "systematic review meta-analysis evidence synthesis"],
      ["copd", "chronic obstructive pulmonary disease bronchitis emphysema"],
      ["t2dm", "type 2 diabetes mellitus insulin resistance hyperglycemia"],
      ["cvd", "cardiovascular disease heart failure coronary artery disease"],
      ["htn", "hypertension high blood pressure antihypertensive"],
      ["ibd", "inflammatory bowel disease Crohn colitis"],
      // Mechanism terms
      ["anti-inflammatory", "anti-inflammatory anti-inflammation COX prostaglandin NF-kB cytokine"],
      ["antioxidant", "antioxidant reactive oxygen species ROS free radical superoxide"],
      ["anticancer", "anticancer antitumor cytotoxic apoptosis cancer tumor"],
      ["antimicrobial", "antimicrobial antibacterial antifungal MIC bactericidal"],
      ["antiviral", "antiviral antivirus viral inhibition replication"]
    ]);
    STOPWORDS = /* @__PURE__ */ new Set([
      "a",
      "an",
      "the",
      "in",
      "on",
      "at",
      "of",
      "for",
      "to",
      "by",
      "with",
      "and",
      "or",
      "not",
      "is",
      "are",
      "was",
      "were",
      "be",
      "has",
      "have",
      "do",
      "does",
      "did",
      "that",
      "this",
      "those",
      "these",
      "it",
      "its",
      "about",
      "from",
      "between",
      "among",
      "study",
      "studies",
      "review",
      "effect",
      "effects",
      "role",
      "use",
      "using",
      "based",
      "related",
      "new",
      "novel",
      "recent",
      "current",
      "potential",
      "possible",
      "human",
      "patient",
      "patients",
      "clinical",
      "clinical trial",
      "treatment",
      "therapy",
      "therapeutic",
      "versus",
      "compared"
    ]);
    CONCEPT_EXPANSIONS = /* @__PURE__ */ new Map([
      ["cancer", "cancer tumor neoplasm carcinoma malignant oncology"],
      ["diabetes", "diabetes mellitus insulin glucose glycemic hyperglycemia"],
      ["inflammation", "inflammation inflammatory cytokines TNF interleukin NF-kB"],
      ["infection", "infection bacterial viral fungal antimicrobial antibiotic"],
      ["pain", "pain analgesic nociception anti-nociceptive"],
      ["anxiety", "anxiety anxiolytic GABA benzodiazepine stress"],
      ["depression", "depression antidepressant serotonin dopamine SSRI"],
      ["liver", "liver hepatic hepatoprotective hepatotoxicity ALT AST"],
      ["kidney", "kidney renal nephrotoxicity creatinine GFR"],
      ["heart", "heart cardiac cardioprotective myocardial ischemia"],
      ["alzheimer", "Alzheimer dementia neurodegeneration amyloid tau cognitive"],
      ["parkinson", "Parkinson dopaminergic neurodegeneration alpha-synuclein"],
      ["obesity", "obesity adipose adipogenesis leptin adipokine BMI metabolic"]
    ]);
    GENE_SYMBOL_REGISTRY = new Map([
      // Oncogenes
      ...[
        "KRAS",
        "EGFR",
        "HER2",
        "ERBB2",
        "BRAF",
        "ALK",
        "MET",
        "ROS1",
        "RET",
        "NTRK",
        "TP53",
        "BRCA1",
        "BRCA2",
        "PTEN",
        "RB1",
        "APC",
        "VHL",
        "CDH1",
        "SMAD4",
        "STK11",
        "MYC",
        "NRAS",
        "HRAS",
        "JAK2",
        "STAT3",
        "CTNNB1",
        "NOTCH1",
        "FBXW7",
        "ABL1",
        "NPM1",
        "FLT3",
        "DNMT3A",
        "TET2",
        "IDH1",
        "IDH2",
        "ERBB3",
        "ERBB4",
        "FGFR1",
        "FGFR2",
        "FGFR3",
        "PDGFRA",
        "PDGFRB",
        "KIT",
        "CDK4",
        "CDKN2A",
        "MDM2",
        "VEGFA",
        "SRC",
        "RAC1",
        "RHOA",
        "GLI1"
      ].map((s) => [s, "oncogene"]),
      // Metabolic enzymes
      ...[
        "CYP3A4",
        "CYP2D6",
        "CYP2C9",
        "CYP2C19",
        "CYP1A2",
        "CYP2B6",
        "CYP2E1",
        "CYP2A6",
        "CYP450",
        "UGT1A1",
        "UGT2B7",
        "UGT1A9",
        "SULT1A1",
        "NAT2",
        "TPMT",
        "DPYD",
        "COMT",
        "MAOA",
        "MAOB",
        "ALDH",
        "ADH",
        "GST",
        "NOS",
        "COX2",
        "COX1",
        "CYP3A5",
        "CYP4F2",
        "CYP2J2",
        "UGT1A3",
        "UGT1A4",
        "UGT2B15",
        "FMO3",
        "PON1",
        "BCHE",
        "CES1",
        "CES2",
        "EPHX1",
        "NQO1",
        "HMGCR",
        "AMPK",
        "PARP",
        "HDAC",
        "DNMT",
        "EZH2"
      ].map((s) => [s, "enzyme"]),
      // Transporters
      ...[
        "ABCB1",
        "ABCG2",
        "ABCC1",
        "ABCC2",
        "ABCC4",
        "ABCA1",
        "ABCB4",
        "ABCB11",
        "SLCO1B1",
        "SLCO1B3",
        "SLC22A1",
        "SLC22A2",
        "SLC22A6",
        "SLC22A8",
        "OAT1",
        "OAT3",
        "OCT1",
        "OCT2",
        "MATE1",
        "MATE2",
        "ENT1",
        "CNT3",
        "PEPT1",
        "PEPT2",
        "MCT1",
        "MCT4",
        "LAT1",
        "ASCT2",
        "GLUT1",
        "GLUT4",
        "MDR1",
        "MRP1",
        "MRP2",
        "MRP4",
        "BCRP"
      ].map((s) => [s, "transporter"])
    ]);
    GROUP_CONTEXT = {
      oncogene: "oncogene mutation cancer",
      enzyme: "drug metabolism CYP enzyme",
      transporter: "drug transport efflux membrane"
    };
    MULTI_GROUP_CONTEXT = "pharmacogenomics";
    MECHANISM_CLUSTERS = [
      {
        label: "anti-inflammatory",
        terms: [
          "anti-inflammatory",
          "nf-kb",
          "nf-\u03BAb",
          "cox-2",
          "cox2",
          "prostaglandin",
          "tnf",
          "il-6",
          "il-1",
          "cytokine",
          "interleukin",
          "nlrp3",
          "inflammasome",
          "neuroinflammation",
          "microglia",
          "macrophage",
          "inflammation"
        ]
      },
      {
        label: "antioxidant",
        terms: [
          "antioxidant",
          "oxidative stress",
          "reactive oxygen species",
          "ros",
          "free radical",
          "superoxide",
          "malondialdehyde",
          "mda",
          "nrf2",
          "glutathione",
          "catalase",
          "superoxide dismutase",
          "sod",
          "lipid peroxidation"
        ]
      },
      {
        label: "apoptosis",
        terms: [
          "apoptosis",
          "caspase",
          "bcl-2",
          "bax",
          "cytochrome c",
          "p53",
          "cell death",
          "programmed death",
          "mitochondrial pathway",
          "intrinsic pathway",
          "extrinsic pathway",
          "death receptor",
          "trail",
          "fas"
        ]
      },
      {
        label: "autophagy",
        terms: [
          "autophagy",
          "autophagic",
          "beclin",
          "lc3",
          "mtor",
          "atg",
          "lysosome",
          "mitophagy",
          "selective autophagy",
          "autophagic flux"
        ]
      },
      {
        label: "serotonergic",
        terms: [
          "serotonin",
          "serotonergic",
          "5-ht",
          "5ht",
          "ssri",
          "serotonin transporter",
          "sert",
          "serotonin receptor",
          "tryptophan",
          "5-hydroxytryptamine"
        ]
      },
      {
        label: "dopaminergic",
        terms: [
          "dopamine",
          "dopaminergic",
          "d1",
          "d2",
          "dopamine receptor",
          "dopamine transporter",
          "dat",
          "tyrosine hydroxylase",
          "levodopa",
          "catecholamine"
        ]
      },
      {
        label: "gabaergic",
        terms: [
          "gaba",
          "gabaergic",
          "gaba receptor",
          "gabaa",
          "gabab",
          "benzodiazepine",
          "gaba transaminase",
          "glutamic acid decarboxylase",
          "gad"
        ]
      },
      {
        label: "neurotrophic",
        terms: [
          "bdnf",
          "ngf",
          "gdnf",
          "neurotrophic",
          "neurotrophin",
          "trk",
          "p75ntr",
          "neuroplasticity",
          "synaptic plasticity",
          "long-term potentiation",
          "ltp",
          "creb",
          "neuroprotective",
          "neurogenesis"
        ]
      },
      {
        label: "mitochondrial",
        terms: [
          "mitochondrial dysfunction",
          "mitochondria",
          "electron transport chain",
          "atp synthesis",
          "membrane potential",
          "mitochondrial membrane",
          "complex i",
          "complex ii",
          "complex iii",
          "complex iv",
          "respiratory chain"
        ]
      },
      {
        label: "pi3k-akt-mtor",
        terms: [
          "pi3k",
          "akt",
          "mtor",
          "phosphoinositide",
          "pten",
          "s6k",
          "4ebp1",
          "rapamycin",
          "insulin signaling",
          "igf",
          "growth factor receptor"
        ]
      },
      {
        label: "mapk",
        terms: [
          "mapk",
          "erk",
          "jnk",
          "p38",
          "ras",
          "raf",
          "mek",
          "kinase cascade",
          "stress kinase",
          "mitogen-activated"
        ]
      },
      {
        label: "anticancer",
        terms: [
          "anticancer",
          "antitumor",
          "cytotoxic",
          "apoptosis",
          "cell cycle arrest",
          "angiogenesis",
          "metastasis",
          "invasion",
          "migration",
          "proliferation",
          "tumor suppressor",
          "oncogene",
          "chemotherapy",
          "cancer"
        ]
      },
      {
        label: "antimicrobial",
        terms: [
          "antimicrobial",
          "antibacterial",
          "antifungal",
          "antiviral",
          "mic",
          "bactericidal",
          "bacteriostatic",
          "pathogen",
          "biofilm",
          "resistance"
        ]
      },
      {
        label: "pharmacokinetic",
        terms: [
          "bioavailability",
          "pharmacokinetic",
          "absorption",
          "distribution",
          "metabolism",
          "cyp450",
          "cyp3a4",
          "p-glycoprotein",
          "first pass",
          "half-life",
          "clearance",
          "adme"
        ]
      },
      {
        label: "metabolic",
        terms: [
          "insulin resistance",
          "glucose",
          "glycolysis",
          "gluconeogenesis",
          "ampk",
          "glut4",
          "ppar",
          "fatty acid",
          "lipogenesis",
          "lipolysis",
          "adipogenesis",
          "diabetes",
          "obesity",
          "metabolic syndrome"
        ]
      }
    ];
    DOMAIN_BOOST = {
      "Pharmacognosy": 1.2,
      "Natural Products": 1.15,
      "Phytochemistry": 1.1,
      "Pharmacology": 1.05,
      "Pharmaceutics": 1,
      "Biology": 0.95
    };
  }
});

// api/_lib/classify.js
function classifyStudy(text) {
  const t = (text || "").toLowerCase();
  for (const s of STUDY_TYPES) {
    if (s.pattern.test(t)) return { studyType: s.type, level: s.level };
  }
  return { studyType: "Other", level: "D" };
}
function classifyDomain(text) {
  const t = (text || "").toLowerCase();
  for (const d of DOMAINS) {
    if (d.pattern.test(t)) return d.domain;
  }
  return "Pharmacology";
}
function classifyJournalQuality(journal) {
  const j = (journal || "").toLowerCase().trim();
  for (const k of HIGH_IMPACT_JOURNALS) {
    if (j.includes(k)) return "High";
  }
  for (const k of MEDIUM_IMPACT_JOURNALS) {
    if (j.includes(k)) return "Medium";
  }
  return "Low";
}
var STUDY_TYPES, DOMAINS, HIGH_IMPACT_JOURNALS, MEDIUM_IMPACT_JOURNALS, EVIDENCE_SCORE, QUALITY_SCORE;
var init_classify = __esm({
  "api/_lib/classify.js"() {
    STUDY_TYPES = [
      { pattern: /meta.?analy/i, type: "Meta-analysis", level: "A" },
      { pattern: /systematic.?review/i, type: "Systematic Review", level: "A" },
      { pattern: /\brct\b|randomized.{0,10}trial|randomised.{0,10}trial|randomized controlled/i, type: "RCT", level: "A" },
      { pattern: /\bcohort\b/i, type: "Cohort Study", level: "B" },
      { pattern: /case.control/i, type: "Case-Control", level: "B" },
      { pattern: /case report|case series/i, type: "Case Report", level: "C" },
      { pattern: /in.?vitro|cell line|cell culture|cell-based/i, type: "In Vitro", level: "D" },
      { pattern: /\bin vivo\b|animal model|rat model|mouse model|mice|murine|rodent/i, type: "Animal Study", level: "D" },
      { pattern: /pharmacokinetic|bioavailability|ADME|absorption|distribution|metabolism/i, type: "Pharmacokinetic Study", level: "D" },
      { pattern: /formulat|nanoparticle|liposome|nanocapsul|encapsulat|nanoemul/i, type: "Formulation Study", level: "D" },
      { pattern: /mechanism|molecular pathway|signaling pathway|molecular docking/i, type: "Mechanistic Study", level: "D" }
    ];
    DOMAINS = [
      { pattern: /pharmacokinet|bioavailability|ADME|drug metabolism|cytochrome|CYP450/i, domain: "Pharmacology" },
      { pattern: /formulat|nanoparticle|liposome|tablet|capsule|drug delivery|controlled release/i, domain: "Pharmaceutics" },
      { pattern: /phytochem|alkaloid|flavonoid|terpenoid|phenolic|saponin|secondary metabol/i, domain: "Phytochemistry" },
      { pattern: /ethnopharmacol|herbal medicine|medicinal plant|traditional medicine|folk medicine/i, domain: "Pharmacognosy" },
      { pattern: /natural product|plant extract|botanical|plant-derived|phytocompound/i, domain: "Natural Products" },
      { pattern: /pharmacol|anti.?inflamm|antiox|cytotoxic|anti.?cancer|anti.?microbial|anti.?viral|receptor|agonist|antagonist/i, domain: "Pharmacology" },
      { pattern: /molecular biology|gene expression|protein|enzyme|pathway|signaling|genomic|proteom/i, domain: "Biology" }
    ];
    HIGH_IMPACT_JOURNALS = /* @__PURE__ */ new Set([
      "nature",
      "lancet",
      "jama",
      "new england journal of medicine",
      "nejm",
      "science",
      "cell",
      "bmj",
      "annals of internal medicine",
      "circulation",
      "journal of clinical oncology",
      "gut",
      "hepatology",
      "diabetes care",
      "gastroenterology",
      "blood",
      "brain",
      "annals of oncology",
      "european heart journal",
      "journal of hepatology",
      "clinical infectious diseases",
      "american journal of respiratory and critical care medicine",
      "chest",
      "kidney international",
      "journal of the american college of cardiology",
      "plos medicine",
      "clinical pharmacology and therapeutics",
      "british journal of pharmacology",
      "journal of medicinal chemistry",
      "biomaterials",
      "advanced materials",
      "acta pharmaceutica sinica b",
      "phytomedicine",
      "journal of ethnopharmacology",
      "food and chemical toxicology",
      "molecular pharmacology",
      "journal of pharmacology and experimental therapeutics",
      "international journal of pharmaceutics",
      "journal of controlled release"
    ]);
    MEDIUM_IMPACT_JOURNALS = /* @__PURE__ */ new Set([
      "plos one",
      "scientific reports",
      "frontiers in pharmacology",
      "frontiers in chemistry",
      "molecules",
      "nutrients",
      "international journal of molecular sciences",
      "evidence-based complementary and alternative medicine",
      "journal of natural products",
      "phytotherapy research",
      "fitoterapia",
      "natural product research",
      "pharmacognosy magazine",
      "pharmacognosy reviews",
      "drug design development and therapy",
      "pharmaceutical biology",
      "biochemistry and biophysics reports",
      "toxicology letters",
      "toxicology in vitro",
      "oxidative medicine and cellular longevity",
      "inflammation research",
      "biomedicine pharmacotherapy",
      "biomed pharmacother",
      "biomedical reports",
      "journal of food science",
      "food chemistry",
      "antioxidants",
      "cancers",
      "metabolites",
      "plants",
      "marine drugs",
      "antibiotics",
      "pharmaceutics",
      "drug and chemical toxicology",
      "cellular and molecular biology",
      "journal of herbs spices and medicinal plants"
    ]);
    EVIDENCE_SCORE = { A: 1, B: 0.75, C: 0.5, D: 0.25 };
    QUALITY_SCORE = { High: 1, Medium: 0.6, Low: 0.2 };
  }
});

// api/_lib/rerank.js
function recencyScore(year) {
  if (!year || year <= 0) return 0;
  const age = CURRENT_YEAR - year;
  if (age <= 1) return 1;
  if (age <= 3) return 0.8;
  if (age <= 5) return 0.6;
  if (age <= 10) return 0.35;
  if (age <= 20) return 0.15;
  return 0.05;
}
function citationScore(count) {
  if (!count || count <= 0) return 0;
  return Math.min(1, Math.log1p(count) / Math.log1p(1e3));
}
function computeFinalScore({
  retrievalScore,
  studyType,
  level,
  citations,
  journalQuality,
  year,
  domain,
  contentType,
  isReference = false,
  isCitation = false,
  locationBonus = 0
  // +40 for title/abstract, +20 for text/refs, +0 for extended
}) {
  const relevance = Math.min(1, Math.max(0, retrievalScore || 0));
  const evidence = EVIDENCE_SCORE[level] || 0.1;
  const quality = QUALITY_SCORE[journalQuality] || 0.1;
  const recency = recencyScore(year);
  const cite = citationScore(citations);
  const domBoost = DOMAIN_BOOST[domain] || 1;
  const baseRaw = relevance * 0.4 + evidence * 0.2 + cite * 0.15 + quality * 0.1 + recency * 0.1 + (domBoost - 1) * 0.05;
  let score = Math.round(Math.min(95, Math.max(0, baseRaw * 100)));
  score += locationBonus;
  const effectiveType = contentType || studyType || "Other";
  score += TYPE_BONUS[effectiveType] || TYPE_BONUS["Other"];
  if (isReference) score += EXPANSION_BONUS.reference;
  if (isCitation) score += EXPANSION_BONUS.citation;
  return Math.min(200, score);
}
function reciprocalRankFusion(lexicalHits, semanticHits, k = 60) {
  const scores = /* @__PURE__ */ new Map();
  function addList(hits, weight) {
    hits.forEach((hit, rank) => {
      const id = hit._id || hit.id;
      const existing = scores.get(id) || { score: 0, hit };
      existing.score += weight * (1 / (k + rank + 1));
      existing.hit = hit;
      scores.set(id, existing);
    });
  }
  addList(lexicalHits, 0.5);
  addList(semanticHits, 0.3);
  return [...scores.values()].sort((a, b) => b.score - a.score).map(({ hit, score }) => ({ ...hit, _rrfScore: score }));
}
function detectMatchType(hit, queryKeywords) {
  if (!queryKeywords?.length) return "semantic";
  const src = hit._source || hit;
  const title = (src.title || "").toLowerCase();
  const abstract = (src.abstract || "").toLowerCase();
  const titleMatches = queryKeywords.filter((w) => title.includes(w)).length;
  if (titleMatches >= Math.ceil(queryKeywords.length * 0.5)) return "exact";
  if (queryKeywords.some((w) => abstract.includes(w))) return "partial";
  return "semantic";
}
function detectLocationTier(paper, queryKeywords) {
  if (!queryKeywords?.length) return 2;
  const kws = queryKeywords.map((w) => w.toLowerCase());
  const ct = (paper.content_type || "").toLowerCase();
  const isExtended = ct === "book chapter" || ct === "patent" || ct === "clinical trial" || ct === "guideline";
  const title = (paper.title || "").toLowerCase();
  const abstract = (paper.abstract || "").toLowerCase();
  const inTitleOrAbstract = kws.some((w) => title.includes(w) || abstract.includes(w));
  if (isExtended) {
    return inTitleOrAbstract ? 1 : 3;
  }
  if (inTitleOrAbstract) return 1;
  const secondaryText = [
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  if (kws.some((w) => secondaryText.includes(w)) || paper._is_reference || paper._is_citation) return 2;
  return 2;
}
function tieredSort(papers) {
  return [...papers].sort((a, b) => {
    const ta = a._tier || 2;
    const tb = b._tier || 2;
    if (ta !== tb) return ta - tb;
    if (b.score !== a.score) return b.score - a.score;
    if (b.citations !== a.citations) return b.citations - a.citations;
    if ((b.year || 0) !== (a.year || 0)) return (b.year || 0) - (a.year || 0);
    return (a.title || "").localeCompare(b.title || "");
  });
}
function keywordOverlapScore(paper, allTerms) {
  if (!allTerms?.length) return 0;
  const text = [
    paper.title || "",
    paper.abstract || "",
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  const matched = allTerms.filter((t) => text.includes(t.toLowerCase())).length;
  return matched / allTerms.length;
}
function passesRelevanceFilter(paper, keyTerms, threshold = 0.08) {
  if (!keyTerms?.length) return true;
  const title = (paper.title || "").toLowerCase();
  if (keyTerms.some((t) => title.includes(t.toLowerCase()))) return true;
  return keywordOverlapScore(paper, keyTerms) >= threshold;
}
function enforceSeedDiversity(seeds, candidates) {
  if (!seeds.length) return seeds;
  const MAX_RATIO = 0.5;
  const maxAllowed = Math.ceil(seeds.length * MAX_RATIO);
  const typeCounts = {};
  const result = [];
  const overflow = [];
  for (const s of seeds) {
    const t = s.study_type || "Other";
    typeCounts[t] = (typeCounts[t] || 0) + 1;
    if (typeCounts[t] <= maxAllowed) {
      result.push(s);
    } else {
      overflow.push(s);
    }
  }
  const resultIds = new Set(result.map((p) => p.id));
  const pool = (candidates || []).filter((p) => !resultIds.has(p.id) && !overflow.some((o) => o.id === p.id));
  for (const candidate of pool) {
    if (result.length >= seeds.length) break;
    result.push(candidate);
  }
  return result.sort((a, b) => (b._prescore || 0) - (a._prescore || 0));
}
var CURRENT_YEAR, TYPE_BONUS, EXPANSION_BONUS, LOCATION_WEIGHT;
var init_rerank = __esm({
  "api/_lib/rerank.js"() {
    init_classify();
    init_query_intelligence();
    CURRENT_YEAR = (/* @__PURE__ */ new Date()).getFullYear();
    TYPE_BONUS = {
      "Guideline": 30,
      "Clinical Trial": 25,
      "Meta-analysis": 20,
      "Systematic Review": 20,
      "RCT": 20,
      "Article": 15,
      "Book Chapter": 10,
      "Patent": 5,
      "Other": 10
    };
    EXPANSION_BONUS = {
      reference: 15,
      citation: 10
    };
    LOCATION_WEIGHT = { 1: 40, 2: 20, 3: 0 };
  }
});

// api/_lib/ratelimit.js
function rateLimit(ip, limit = 30, windowMs = 6e4) {
  const now = Date.now();
  const times = (windows.get(ip) || []).filter((t) => now - t < windowMs);
  times.push(now);
  windows.set(ip, times);
  if (windows.size > 5e3) {
    for (const [key, val] of windows) {
      if (val.every((t) => now - t >= windowMs)) windows.delete(key);
    }
  }
  return {
    allowed: times.length <= limit,
    remaining: Math.max(0, limit - times.length),
    reset: times[0] + windowMs
  };
}
function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}
function setCached(key, data, ttlMs = 12e4) {
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
  if (cache.size > 500) {
    const now = Date.now();
    for (const [k, v] of cache) {
      if (now > v.expiresAt) cache.delete(k);
    }
  }
}
var windows, cache;
var init_ratelimit = __esm({
  "api/_lib/ratelimit.js"() {
    windows = /* @__PURE__ */ new Map();
    cache = /* @__PURE__ */ new Map();
  }
});

// api/_lib/logger.js
function log(level, message, meta = {}) {
  const entry = {
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    level,
    msg: message,
    ...meta
  };
  if (level === "error") {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}
function startTimer() {
  const start = Date.now();
  return () => Date.now() - start;
}
var logger;
var init_logger = __esm({
  "api/_lib/logger.js"() {
    logger = {
      info: (msg, meta) => log("info", msg, meta),
      warn: (msg, meta) => log("warn", msg, meta),
      error: (msg, meta) => log("error", msg, meta),
      debug: (msg, meta) => {
        if (process.env.LOG_LEVEL === "debug") log("debug", msg, meta);
      }
    };
  }
});

// api/_lib/connectors.js
async function fetchWithRetry(url, opts = {}, retries = 1) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), opts.timeout || 8e3);
      const res = await fetch(url, { ...opts, signal: controller.signal });
      clearTimeout(tid);
      if (res.status === 429) {
        throw new Error(`Rate limited by ${url.split("/").slice(0, 3).join("/")}`);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (err) {
      lastErr = err;
      if (i < retries - 1 && !err.message.startsWith("HTTP")) await delay(500 * (i + 1));
    }
  }
  throw lastErr;
}
function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function ssHeaders() {
  const h = {};
  if (process.env.SEMANTIC_SCHOLAR_API_KEY) {
    h["x-api-key"] = process.env.SEMANTIC_SCHOLAR_API_KEY;
  }
  return h;
}
async function fetchPubMed(query, maxResults = 100) {
  const searchUrl = `${PUBMED_BASE}esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=${maxResults}&retmode=json&sort=relevance${PUBMED_KEY}`;
  const searchRes = await fetchWithRetry(searchUrl, { timeout: 1e4 });
  const searchData = await searchRes.json();
  const ids = searchData.esearchresult?.idlist || [];
  if (!ids.length) return [];
  const summaryUrl = `${PUBMED_BASE}esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json${PUBMED_KEY}`;
  const summaryRes = await fetchWithRetry(summaryUrl, { timeout: 1e4 });
  const summaryData = await summaryRes.json();
  const abstractMap = {};
  const authorMap = {};
  const yearMap = {};
  const meshTermsMap = {};
  try {
    const efetchUrl = `${PUBMED_BASE}efetch.fcgi?db=pubmed&id=${ids.join(",")}&retmode=xml&rettype=abstract${PUBMED_KEY}`;
    const xmlText = await (await fetchWithRetry(efetchUrl, { timeout: 12e3 })).text();
    const DOMParser2 = await importDOMParser();
    const xmlDoc = new DOMParser2().parseFromString(xmlText, "text/xml");
    const getTag = (el, tag) => el.getElementsByTagName(tag);
    const getText = (el, tag) => el.getElementsByTagName(tag)[0]?.textContent?.trim() || "";
    const toArr = (htmlColl) => Array.from({ length: htmlColl.length }, (_, i) => htmlColl[i]);
    const articles = toArr(xmlDoc.getElementsByTagName("PubmedArticle"));
    for (const article of articles) {
      const pmid = getText(article, "PMID");
      if (!pmid) continue;
      const abstractEls = toArr(getTag(article, "AbstractText"));
      const parts = abstractEls.map((el) => {
        const label = el.getAttribute("Label");
        const text = el.textContent.trim();
        return label ? `${label}: ${text}` : text;
      }).filter(Boolean);
      if (parts.length) abstractMap[pmid] = parts.join(" ");
      authorMap[pmid] = toArr(getTag(article, "Author")).slice(0, 8).map((a) => {
        const last = getText(a, "LastName");
        const init = getText(a, "Initials");
        return init ? `${last} ${init}` : last;
      }).filter(Boolean);
      const yearText = getText(article, "Year") || getText(article, "MedlineDate");
      if (yearText) yearMap[pmid] = yearText.slice(0, 4);
      meshTermsMap[pmid] = toArr(getTag(article, "DescriptorName")).map((el) => el.textContent.trim()).filter(Boolean).slice(0, 20);
    }
  } catch (_) {
  }
  const results = [];
  for (const id of ids) {
    const art = summaryData.result?.[id];
    if (!art) continue;
    let doi = null;
    for (const aid of art.articleids || []) {
      if ((aid.idtype || "").toLowerCase() === "doi") {
        const raw = (aid.value || "").trim();
        if (raw.startsWith("10.") && !raw.includes(" ") && raw.length > 6) {
          doi = raw;
          break;
        }
      }
    }
    const summaryAuthors = authorMap[id] || (art.authors || []).slice(0, 8).map((a) => {
      const name = a.name || "";
      return name;
    }).filter(Boolean);
    results.push({
      art,
      pmid: id,
      doi,
      abstract: abstractMap[id] || "",
      authors: summaryAuthors,
      year: yearMap[id] || art.pubdate?.slice(0, 4) || "",
      meshTerms: meshTermsMap[id] || []
    });
  }
  return results;
}
async function fetchCrossRef(query, rows = 100, offset = 0) {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${rows}&offset=${offset}&select=DOI,title,container-title,type,published,author,is-referenced-by-count,subject&filter=type:journal-article&mailto=research@dr-hafiz-engine.com`;
  const res = await fetchWithRetry(url, { timeout: 2e4 });
  const data = await res.json();
  return data.message?.items || [];
}
async function fetchCrossRefBooks(query, rows = 30) {
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${rows}&select=DOI,title,container-title,type,published,author,is-referenced-by-count,subject&filter=type:book-chapter,type:book&mailto=research@dr-hafiz-engine.com`;
  try {
    const res = await fetchWithRetry(url, { timeout: 15e3 });
    const data = await res.json();
    return (data.message?.items || []).map((item) => ({ ...item, _content_type: "Book Chapter" }));
  } catch (_) {
    return [];
  }
}
async function fetchOpenAlex(query, perPage = 100, page = 1) {
  const filter = "type:article,has_abstract:true";
  const fields = "id,title,abstract_inverted_index,authorships,primary_location,publication_year,cited_by_count,doi,ids,concepts";
  const url = `${OPENALEX_BASE}/works?search=${encodeURIComponent(query)}&filter=${encodeURIComponent(filter)}&per-page=${perPage}&page=${page}&select=${fields}&mailto=research@dr-hafiz-engine.com`;
  const res = await fetchWithRetry(url, { timeout: 2e4 });
  const data = await res.json();
  return data.results || [];
}
async function fetchOpenAlexBooks(query, perPage = 30) {
  const filter = "type:book-chapter|type:book";
  const fields = "id,title,abstract_inverted_index,authorships,primary_location,publication_year,cited_by_count,doi,ids,concepts";
  try {
    const url = `${OPENALEX_BASE}/works?search=${encodeURIComponent(query)}&filter=${encodeURIComponent(filter)}&per-page=${perPage}&page=1&select=${fields}&mailto=research@dr-hafiz-engine.com`;
    const res = await fetchWithRetry(url, { timeout: 15e3 });
    const data = await res.json();
    return (data.results || []).map((w) => ({ ...w, _content_type: "Book Chapter" }));
  } catch (_) {
    return [];
  }
}
async function fetchSemanticScholar(query, limit = 100, offset = 0) {
  const fields = "title,abstract,authors,journal,year,citationCount,externalIds,url,venue,fieldsOfStudy,paperId";
  const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}&fields=${fields}`;
  const res = await fetchWithRetry(url, { headers: ssHeaders(), timeout: 2e4 });
  const data = await res.json();
  return data.data || [];
}
async function resolveSemanticScholarId(doi, title, year) {
  if (doi) {
    try {
      const url = `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=paperId,externalIds`;
      const res = await fetchWithRetry(url, { headers: ssHeaders(), timeout: 8e3 });
      const data = await res.json();
      if (data?.paperId) return data.paperId;
    } catch (_) {
    }
  }
  if (title) {
    try {
      const q = encodeURIComponent(title.slice(0, 100));
      const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${q}&limit=5&fields=paperId,title,year`;
      const res = await fetchWithRetry(url, { headers: ssHeaders(), timeout: 8e3 });
      const data = await res.json();
      const hit = (data.data || []).find((p) => {
        const titleMatch = p.title?.toLowerCase().trim() === title.toLowerCase().trim();
        const yearMatch = !year || !p.year || Math.abs(p.year - year) <= 1;
        return titleMatch && yearMatch;
      });
      if (hit?.paperId) return hit.paperId;
    } catch (_) {
    }
  }
  return null;
}
async function fetchReferences(paperId, limit = 50) {
  if (!paperId) return [];
  try {
    const fields = "title,abstract,authors,journal,year,citationCount,externalIds,url,venue,fieldsOfStudy,paperId";
    const url = `https://api.semanticscholar.org/graph/v1/paper/${paperId}/references?limit=${limit}&fields=${fields}`;
    const res = await fetchWithRetry(url, { headers: ssHeaders(), timeout: 15e3 });
    const data = await res.json();
    return (data.data || []).map((r) => ({
      ...r.citedPaper,
      _is_reference: true,
      _source_paper: paperId
    })).filter((p) => p?.paperId);
  } catch (_) {
    return [];
  }
}
async function fetchCitations(paperId, limit = 50) {
  if (!paperId) return [];
  try {
    const fields = "title,abstract,authors,journal,year,citationCount,externalIds,url,venue,fieldsOfStudy,paperId";
    const url = `https://api.semanticscholar.org/graph/v1/paper/${paperId}/citations?limit=${limit}&fields=${fields}`;
    const res = await fetchWithRetry(url, { headers: ssHeaders(), timeout: 15e3 });
    const data = await res.json();
    return (data.data || []).map((r) => ({
      ...r.citingPaper,
      _is_citation: true,
      _source_paper: paperId
    })).filter((p) => p?.paperId);
  } catch (_) {
    return [];
  }
}
async function fetchClinicalTrials(query, maxResults = 20) {
  try {
    const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(query)}&pageSize=${maxResults}&format=json&fields=NCTId,BriefTitle,OfficialTitle,BriefSummary,Condition,InterventionName,Phase,StudyType,StartDate,CompletionDate,OverallStatus,EnrollmentCount`;
    const res = await fetchWithRetry(url, { timeout: 12e3 });
    const data = await res.json();
    return (data.studies || []).map((s) => ({
      ...s,
      _content_type: "Clinical Trial"
    }));
  } catch (_) {
    return [];
  }
}
async function fetchPatents(query, size = 10) {
  if (!process.env.LENS_API_KEY) return [];
  try {
    const url = "https://api.lens.org/patent/search";
    const body = {
      query: { query_string: { query, fields: ["title", "abstract", "claims"] } },
      size,
      include: ["lens_id", "title", "abstract", "inventor", "date_published", "jurisdiction", "doc_number"]
    };
    const res = await fetchWithRetry(url, {
      method: "POST",
      headers: { "Authorization": `Bearer ${process.env.LENS_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      timeout: 12e3
    });
    const data = await res.json();
    return (data.data || []).map((p) => ({ ...p, _content_type: "Patent" }));
  } catch (_) {
    return [];
  }
}
async function fetchGuidelines(query, maxResults = 10) {
  try {
    const guideQuery = `${query} AND (guideline[pt] OR practice guideline[pt] OR "clinical practice guideline"[ti])`;
    const url = `${PUBMED_BASE}esearch.fcgi?db=pubmed&term=${encodeURIComponent(guideQuery)}&retmax=${maxResults}&retmode=json&sort=relevance${PUBMED_KEY}`;
    const res = await fetchWithRetry(url, { timeout: 1e4 });
    const data = await res.json();
    const ids = data.esearchresult?.idlist || [];
    if (!ids.length) return [];
    const summUrl = `${PUBMED_BASE}esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json${PUBMED_KEY}`;
    const sumRes = await fetchWithRetry(summUrl, { timeout: 1e4 });
    const sumData = await sumRes.json();
    return ids.map((id) => {
      const art = sumData.result?.[id];
      if (!art) return null;
      return {
        pmid: id,
        title: art.title || "",
        journal: art.fulljournalname || art.source || "",
        year: art.pubdate ? parseInt(art.pubdate) : null,
        _content_type: "Guideline",
        _pubmed_raw: art
      };
    }).filter(Boolean);
  } catch (_) {
    return [];
  }
}
async function importDOMParser() {
  if (typeof DOMParser !== "undefined") return DOMParser;
  try {
    const { DOMParser: NodeDP } = await import("file:///home/project/node_modules/@xmldom/xmldom/lib/index.js");
    return NodeDP;
  } catch (_) {
    return class {
      parseFromString() {
        return { querySelectorAll: () => [] };
      }
    };
  }
}
var PUBMED_BASE, PUBMED_KEY, OPENALEX_BASE;
var init_connectors = __esm({
  "api/_lib/connectors.js"() {
    PUBMED_BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
    PUBMED_KEY = process.env.PUBMED_API_KEY ? `&api_key=${process.env.PUBMED_API_KEY}` : "";
    OPENALEX_BASE = "https://api.openalex.org";
  }
});

// api/_lib/normalize.js
import crypto from "crypto";
function normalizeDoi(raw) {
  if (!raw) return null;
  let d = (raw + "").trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
  return d.startsWith("10.") && !d.includes(" ") && d.length > 6 ? d : null;
}
function normalizeTitle(raw) {
  if (!raw) return "";
  return (raw + "").toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}
function makeId(doi, title, year) {
  if (doi) return `doi:${normalizeDoi(doi) || doi}`;
  const hash = crypto.createHash("sha256").update(`${normalizeTitle(title)}|${year || ""}`).digest("hex").slice(0, 16);
  return `hash:${hash}`;
}
function dedupKey(title, year) {
  return `${normalizeTitle(title).slice(0, 60)}|${year || ""}`;
}
function normalizePubMed({ art, pmid, doi, abstract, authors, year, meshTerms }) {
  const title = (art.title || "Untitled").replace(/<[^>]+>/g, "").trim();
  const journal = art.fulljournalname || art.source || "";
  const d = normalizeDoi(doi);
  const id = makeId(d, title, year);
  const classif = classifyStudy(title + " " + abstract);
  const domain = classifyDomain(title + " " + abstract);
  const quality = classifyJournalQuality(journal);
  return {
    id,
    doi: d,
    title,
    abstract: abstract || "",
    authors: authors || [],
    journal,
    year: year ? parseInt(year) : null,
    source: ["pubmed"],
    mesh_terms: meshTerms || [],
    keywords: [],
    citations: 0,
    study_type: classif.studyType,
    domain,
    journal_quality: quality,
    pmid: pmid || null,
    link: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    _level: classif.level,
    content_type: null
  };
}
function normalizeCrossRef(item) {
  const title = (item.title?.[0] || "Untitled").trim();
  const journal = item["container-title"]?.[0] || "";
  const d = normalizeDoi(item.DOI);
  const yearArr = item.published?.["date-parts"]?.[0];
  const year = yearArr?.[0] ? parseInt(yearArr[0]) : null;
  const id = makeId(d, title, year);
  const classif = classifyStudy(title);
  const domain = classifyDomain(title + " " + journal);
  const quality = classifyJournalQuality(journal);
  const authors = (item.author || []).slice(0, 8).map((a) => {
    const last = a.family || "";
    const init = a.given ? a.given.charAt(0) + "." : "";
    return init ? `${last} ${init}` : last;
  }).filter(Boolean);
  const contentType = item._content_type || (["book-chapter", "book"].includes(item.type) ? "Book Chapter" : null);
  return {
    id,
    doi: d,
    title,
    abstract: "",
    authors,
    journal,
    year,
    source: ["crossref"],
    mesh_terms: [],
    keywords: (item.subject || []).slice(0, 10),
    citations: item["is-referenced-by-count"] || 0,
    study_type: classif.studyType,
    domain,
    journal_quality: quality,
    pmid: null,
    link: d ? `https://doi.org/${d}` : null,
    _level: classif.level,
    content_type: contentType
  };
}
function normalizeOpenAlex(work) {
  const title = (work.title || "Untitled").trim();
  const journal = work.primary_location?.source?.display_name || "";
  const d = normalizeDoi(work.doi);
  const year = work.publication_year ? parseInt(work.publication_year) : null;
  const id = makeId(d, title, year);
  const classif = classifyStudy(title);
  const domain = classifyDomain(title + " " + journal);
  const quality = classifyJournalQuality(journal);
  const authors = (work.authorships || []).slice(0, 8).map((a) => {
    const name = a.author?.display_name || "";
    const parts = name.split(" ");
    return parts.length >= 2 ? `${parts[parts.length - 1]} ${parts[0].charAt(0)}.` : name;
  }).filter(Boolean);
  let abstract = "";
  if (work.abstract_inverted_index) {
    try {
      const maxPos = Math.max(...Object.values(work.abstract_inverted_index).flat());
      const words = new Array(maxPos + 1).fill("");
      for (const [word, positions] of Object.entries(work.abstract_inverted_index)) {
        for (const pos of positions) words[pos] = word;
      }
      abstract = words.join(" ").trim();
    } catch (_) {
    }
  }
  const concepts = (work.concepts || []).filter((c) => c.score > 0.3).map((c) => c.display_name).slice(0, 10);
  const contentType = work._content_type || (["book-chapter", "book"].includes(work.type) ? "Book Chapter" : null);
  return {
    id,
    doi: d,
    title,
    abstract,
    authors,
    journal,
    year,
    source: ["openalex"],
    mesh_terms: [],
    keywords: concepts,
    citations: work.cited_by_count || 0,
    study_type: classif.studyType,
    domain,
    journal_quality: quality,
    pmid: work.ids?.pmid?.replace("https://pubmed.ncbi.nlm.nih.gov/", "") || null,
    link: d ? `https://doi.org/${d}` : work.id || null,
    _level: classif.level,
    content_type: contentType
  };
}
function normalizeSemanticScholar(paper) {
  const title = (paper.title || "Untitled").trim();
  const journal = paper.journal?.name || paper.venue || "";
  const d = normalizeDoi(paper.externalIds?.DOI);
  const year = paper.year ? parseInt(paper.year) : null;
  const id = makeId(d, title, year);
  const classif = classifyStudy(title + " " + (paper.abstract || ""));
  const domain = classifyDomain(title + " " + journal);
  const quality = classifyJournalQuality(journal);
  const authors = (paper.authors || []).slice(0, 8).map((a) => a.name || "").filter(Boolean);
  const pmid = paper.externalIds?.PubMed || null;
  const link = pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : d ? `https://doi.org/${d}` : paper.url || null;
  return {
    id,
    doi: d,
    title,
    abstract: paper.abstract || "",
    authors,
    journal,
    year,
    source: ["semanticscholar"],
    mesh_terms: [],
    keywords: (paper.fieldsOfStudy || []).slice(0, 10),
    citations: paper.citationCount || 0,
    study_type: classif.studyType,
    domain,
    journal_quality: quality,
    pmid,
    link,
    _level: classif.level,
    content_type: null,
    // Expansion tags (set externally after normalization)
    _is_reference: paper._is_reference || false,
    _is_citation: paper._is_citation || false,
    _source_paper: paper._source_paper || null
  };
}
function normalizeClinicalTrial(study) {
  const prot = study.protocolSection || study;
  const idMod = prot.identificationModule || {};
  const descMod = prot.descriptionModule || {};
  const statMod = prot.statusModule || {};
  const desMod = prot.designModule || {};
  const armsMod = prot.armsInterventionsModule || {};
  const nctId = study.NCTId || idMod.nctId || "";
  const title = study.OfficialTitle || study.BriefTitle || idMod.officialTitle || idMod.briefTitle || "Untitled";
  const brief = study.BriefSummary || descMod.briefSummary || "";
  const phase = study.Phase || desMod.phases?.join(", ") || "";
  const status = study.OverallStatus || statMod.overallStatus || "";
  const interventions = study.InterventionName ? Array.isArray(study.InterventionName) ? study.InterventionName : [study.InterventionName] : (armsMod.interventions || []).map((i) => i.name).filter(Boolean);
  const yearStr = study.StartDate || statMod.startDateStruct?.date || "";
  const year = yearStr ? parseInt(yearStr) : null;
  const id = makeId(null, title, year);
  return {
    id,
    doi: null,
    title: title.replace(/<[^>]+>/g, "").trim(),
    abstract: brief,
    authors: [],
    journal: `ClinicalTrials.gov (${phase || status})`.trim(),
    year,
    source: ["clinicaltrials"],
    mesh_terms: [],
    keywords: interventions.slice(0, 10),
    citations: 0,
    study_type: "RCT",
    domain: "Pharmacology",
    journal_quality: "Medium",
    pmid: null,
    link: nctId ? `https://clinicaltrials.gov/study/${nctId}` : null,
    _level: "A",
    content_type: "Clinical Trial"
  };
}
function normalizePatent(patent) {
  const title = (patent.title?.[0]?.text || patent.title || "Untitled").trim();
  const year = patent.date_published ? parseInt(patent.date_published) : null;
  const id = makeId(null, title, year);
  const inventors = (patent.inventor || []).map((i) => i.name || "").filter(Boolean).slice(0, 6);
  return {
    id,
    doi: null,
    title,
    abstract: patent.abstract?.[0]?.text || patent.abstract || "",
    authors: inventors,
    journal: `Patent (${patent.jurisdiction || ""})`.trim(),
    year,
    source: ["lens"],
    mesh_terms: [],
    keywords: [],
    citations: 0,
    study_type: "Other",
    domain: "Pharmacology",
    journal_quality: "Low",
    pmid: null,
    link: patent.lens_id ? `https://lens.org/lens/patent/${patent.lens_id}` : null,
    _level: "D",
    content_type: "Patent"
  };
}
function mergeRecords(existing, incoming) {
  const mergedPmid = existing.pmid || incoming.pmid || null;
  const mergedLink = mergedPmid ? `https://pubmed.ncbi.nlm.nih.gov/${mergedPmid}/` : existing.link || incoming.link || null;
  return {
    ...existing,
    title: incoming.title.length > existing.title.length ? incoming.title : existing.title,
    abstract: (incoming.abstract || "").length > (existing.abstract || "").length ? incoming.abstract : existing.abstract,
    source: [.../* @__PURE__ */ new Set([...existing.source, ...incoming.source])],
    mesh_terms: [.../* @__PURE__ */ new Set([...existing.mesh_terms, ...incoming.mesh_terms])],
    keywords: [.../* @__PURE__ */ new Set([...existing.keywords, ...incoming.keywords])],
    citations: Math.max(existing.citations || 0, incoming.citations || 0),
    authors: incoming.authors.length > existing.authors.length ? incoming.authors : existing.authors,
    journal_quality: ["High", "Medium", "Low"].indexOf(incoming.journal_quality) < ["High", "Medium", "Low"].indexOf(existing.journal_quality) ? incoming.journal_quality : existing.journal_quality,
    pmid: mergedPmid,
    link: mergedLink,
    // Preserve expansion tags from either record
    _is_reference: existing._is_reference || incoming._is_reference || false,
    _is_citation: existing._is_citation || incoming._is_citation || false,
    content_type: existing.content_type || incoming.content_type || null
  };
}
var init_normalize = __esm({
  "api/_lib/normalize.js"() {
    init_classify();
  }
});

// api/_lib/res-compat.js
function wrapReq(req) {
  if (req.query) return req;
  const url = new URL(req.url, "http://localhost");
  const query = {};
  for (const [k, v] of url.searchParams) query[k] = v;
  return new Proxy(req, {
    get(target, prop) {
      if (prop === "query") return query;
      const val = target[prop];
      return typeof val === "function" ? val.bind(target) : val;
    }
  });
}
function wrapRes(res) {
  if (typeof res.json === "function" && typeof res.set === "function") return res;
  let _status = 200;
  const _headers = {};
  const shim = {
    headersSent: false,
    status(code) {
      _status = code;
      return shim;
    },
    set(keyOrObj, value) {
      if (keyOrObj && typeof keyOrObj === "object") {
        for (const [k, v] of Object.entries(keyOrObj)) _headers[k] = v;
      } else if (typeof keyOrObj === "string") {
        _headers[keyOrObj] = value;
      }
      return shim;
    },
    json(data) {
      if (shim.headersSent) return;
      shim.headersSent = true;
      _headers["Content-Type"] = "application/json";
      res.writeHead(_status, _headers);
      res.end(JSON.stringify(data));
    },
    end(body) {
      if (shim.headersSent) return;
      shim.headersSent = true;
      res.writeHead(_status, _headers);
      res.end(body || "");
    }
  };
  return shim;
}
var init_res_compat = __esm({
  "api/_lib/res-compat.js"() {
  }
});

// api/_lib/biomedical-pipeline.js
function passesDomainFilter(paper) {
  const sources = paper.source || [];
  if (NON_BIOMEDICAL_PATTERNS.some((p) => p.test(paper.title || ""))) return false;
  if (sources.includes("pubmed") || paper.pmid) return true;
  const journalLower = (paper.journal || "").toLowerCase();
  if (sources.includes("clinicaltrials")) {
    const ctText = ((paper.title || "") + " " + (paper.abstract || "") + " " + journalLower).toLowerCase();
    return BIOMEDICAL_SIGNALS.some((sig) => ctText.includes(sig));
  }
  if (BIOMEDICAL_JOURNAL_SIGNALS.some((s) => journalLower.includes(s))) return true;
  const searchableText = [
    paper.title || "",
    paper.abstract || "",
    paper.journal || "",
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  return BIOMEDICAL_SIGNALS.some((sig) => searchableText.includes(sig));
}
function classifyMatchStep(paper, keyTerms) {
  if (!keyTerms?.length) return 2;
  const kws = keyTerms.map((w) => w.toLowerCase());
  const title = (paper.title || "").toLowerCase();
  const abst = (paper.abstract || "").toLowerCase();
  if (kws.some((w) => title.includes(w) || abst.includes(w))) return 1;
  return 2;
}
function isBotanicalQuery(keyTerms, allTerms) {
  const combined = [...keyTerms || [], ...allTerms || []].map((w) => w.toLowerCase()).join(" ");
  return BOTANICAL_QUERY_SIGNALS.some((sig) => combined.includes(sig));
}
function passesBotanicalFilter(paper, isBotanical) {
  if (!isBotanical) return true;
  const text = [
    paper.title || "",
    paper.abstract || "",
    paper.journal || "",
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  return BOTANICAL_RESULT_SIGNALS.some((sig) => text.includes(sig));
}
function isNeuroscienceQuery(keyTerms, allTerms) {
  const combined = [...keyTerms || [], ...allTerms || []].map((w) => w.toLowerCase()).join(" ");
  const matchCount = NEURO_QUERY_SIGNALS.filter((sig) => combined.includes(sig)).length;
  return matchCount >= 2;
}
function passesAnchorFilter(paper, isNeuro) {
  if (!isNeuro) return true;
  const text = [
    paper.title || "",
    paper.abstract || "",
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  const matched = ANCHOR_TERMS.filter((a) => text.includes(a)).length;
  return matched >= 2;
}
function extractQueryConceptGroups(keyTerms, allTerms) {
  const combined = [...keyTerms || [], ...allTerms || []].map((w) => w.toLowerCase()).join(" ");
  const entities = ENTITY_TERMS.filter((t) => combined.includes(t));
  const mechanisms = MECHANISM_TERMS.filter((t) => combined.includes(t));
  const systems = SYSTEM_TERMS.filter((t) => combined.includes(t));
  const forcedEntities = DOMAIN_SPECIFIC_ENTITIES.filter((t) => combined.includes(t));
  return {
    hasEntities: entities.length > 0,
    hasMechanisms: mechanisms.length > 0,
    hasSystems: systems.length > 0,
    entities,
    mechanisms,
    systems,
    forcedEntities,
    hasForcedEntities: forcedEntities.length > 0,
    // Coherence check is active only when query has both entity AND mechanism concepts
    coherenceActive: entities.length > 0 && mechanisms.length > 0
  };
}
function passesCoherenceFilter(paper, conceptGroups) {
  if (!conceptGroups.coherenceActive) return true;
  const text = [
    paper.title || "",
    paper.abstract || "",
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  const hasEntity = conceptGroups.entities.some((t) => text.includes(t));
  const hasMechanism = conceptGroups.mechanisms.some((t) => text.includes(t));
  if (!hasEntity || !hasMechanism) return false;
  if (conceptGroups.hasForcedEntities) {
    const hasForcedEntity = conceptGroups.forcedEntities.some((t) => text.includes(t));
    if (!hasForcedEntity) return false;
  }
  return true;
}
function computeEntityBoost(paper, conceptGroups) {
  if (!conceptGroups.hasForcedEntities) return 0;
  const title = (paper.title || "").toLowerCase();
  const abst = (paper.abstract || "").toLowerCase();
  const inTitle = conceptGroups.forcedEntities.some((t) => title.includes(t));
  const inAbstract = conceptGroups.forcedEntities.some((t) => abst.includes(t));
  const inAnyText = inTitle || inAbstract || (() => {
    const rest = [...paper.mesh_terms || [], ...paper.keywords || []].join(" ").toLowerCase();
    return conceptGroups.forcedEntities.some((t) => rest.includes(t));
  })();
  if (inTitle) return 8;
  if (inAbstract) return 5;
  if (!inAnyText) return -15;
  return 0;
}
function detectGeneGroups(keyTerms, allTerms) {
  const combined = [...keyTerms || [], ...allTerms || []].map((w) => w.toLowerCase());
  const combinedSet = new Set(combined);
  const combinedStr = combined.join(" ");
  const result = { oncogenes: [], enzymes: [], transporters: [] };
  for (const [group, symbols] of Object.entries(GENE_GROUPS)) {
    for (const sym of symbols) {
      const escaped = sym.replace(/[-]/g, "\\-");
      const re = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "i");
      if (combinedSet.has(sym) || re.test(combinedStr)) {
        result[group].push(sym);
      }
    }
  }
  const activeGroups = Object.entries(result).filter(([, hits]) => hits.length > 0).map(([name]) => name);
  return {
    oncogenes: result.oncogenes,
    enzymes: result.enzymes,
    transporters: result.transporters,
    activeGroups,
    isGeneQuery: activeGroups.length > 0,
    multiGroup: activeGroups.length >= 2,
    allQueryGenes: [...result.oncogenes, ...result.enzymes, ...result.transporters]
  };
}
function computeGeneGroupScore(paper, geneGroups) {
  if (!geneGroups.isGeneQuery) return 0;
  const title = (paper.title || "").toLowerCase();
  const abst = (paper.abstract || "").toLowerCase();
  const rest = [
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  const fullText = title + " " + abst + " " + rest;
  const allGenes = geneGroups.allQueryGenes;
  const inTitle = allGenes.some((g) => {
    const re = new RegExp(`(?<![\\w-])${g.replace(/[-]/g, "\\-")}(?![\\w-])`, "i");
    return re.test(title);
  });
  const inAbstract = !inTitle && allGenes.some((g) => {
    const re = new RegExp(`(?<![\\w-])${g.replace(/[-]/g, "\\-")}(?![\\w-])`, "i");
    return re.test(abst);
  });
  const inAny = inTitle || inAbstract || allGenes.some((g) => {
    const re = new RegExp(`(?<![\\w-])${g.replace(/[-]/g, "\\-")}(?![\\w-])`, "i");
    return re.test(fullText);
  });
  let delta = 0;
  if (inTitle) delta += 8;
  else if (inAbstract) delta += 5;
  else if (!inAny) delta -= 12;
  if (geneGroups.multiGroup) {
    let matchedGroups = 0;
    for (const [group, symbols] of Object.entries(GENE_GROUPS)) {
      if (!geneGroups[group]?.length) continue;
      const hasGroupMatch = symbols.size > 0 && [...symbols].some((g) => {
        if (!geneGroups[group].includes(g)) return false;
        const re = new RegExp(`(?<![\\w-])${g.replace(/[-]/g, "\\-")}(?![\\w-])`, "i");
        return re.test(fullText);
      });
      if (hasGroupMatch) matchedGroups++;
    }
    if (matchedGroups < 2) delta -= 5;
  }
  return delta;
}
function computePipelineScore(paper, keyTerms, conceptGroups, geneGroups) {
  let score = 0;
  const kws = (keyTerms || []).map((w) => w.toLowerCase());
  const title = (paper.title || "").toLowerCase();
  const abst = (paper.abstract || "").toLowerCase();
  const refs = [...paper.mesh_terms || [], ...paper.keywords || []].join(" ").toLowerCase();
  const inTitle = kws.some((w) => title.includes(w));
  const inAbstract = kws.some((w) => abst.includes(w));
  const inFullText = kws.some((w) => refs.includes(w));
  const inRefs = paper._is_reference || paper._is_citation;
  if (inTitle) score += 5;
  if (inAbstract) score += 3;
  if (inFullText) score += 2;
  if (inRefs) score += 1;
  const sources = paper.source || [];
  if (sources.includes("pubmed") || paper.pmid) score += 5;
  const st = (paper.study_type || "").toLowerCase();
  if (st.includes("rct") || st.includes("clinical") || st.includes("trial") || st.includes("systematic") || st.includes("meta")) {
    score += 3;
  } else if (st.includes("mechanistic") || st.includes("in vitro") || st.includes("animal") || st.includes("pharmacokinetic")) {
    score += 2;
  }
  if (conceptGroups) {
    score += computeEntityBoost(paper, conceptGroups);
  }
  if (geneGroups) {
    score += computeGeneGroupScore(paper, geneGroups);
  }
  if (!passesDomainFilter(paper)) score -= 10;
  return score;
}
function passesGeneHardFilter(paper, geneGroups) {
  if (!geneGroups.isGeneQuery || !geneGroups.multiGroup) return true;
  const text = [
    paper.title || "",
    paper.abstract || "",
    ...paper.mesh_terms || [],
    ...paper.keywords || []
  ].join(" ").toLowerCase();
  let matchedGroups = 0;
  for (const group of geneGroups.activeGroups) {
    const querySymbols = geneGroups[group] || [];
    if (querySymbols.some((sym) => {
      const re = new RegExp(`(?<![\\w-])${sym.replace(/[-]/g, "\\-")}(?![\\w-])`, "i");
      return re.test(text);
    })) {
      matchedGroups++;
    }
  }
  if (matchedGroups >= 2) return true;
  const hasContext = GENE_CONTEXT_SIGNALS.some((sig) => text.includes(sig));
  return hasContext;
}
function applyBiomedicalPipeline(papers, keyTerms, allTerms) {
  const isNeuro = isNeuroscienceQuery(keyTerms, allTerms);
  const isBotanical = isBotanicalQuery(keyTerms, allTerms);
  const conceptGroups = extractQueryConceptGroups(keyTerms, allTerms);
  const geneGroups = detectGeneGroups(keyTerms, allTerms);
  const step1 = [];
  const step2 = [];
  for (const paper of papers) {
    if (!passesDomainFilter(paper)) continue;
    if (!passesBotanicalFilter(paper, isBotanical)) continue;
    if (!passesCoherenceFilter(paper, conceptGroups)) continue;
    if (!passesAnchorFilter(paper, isNeuro)) continue;
    if (!passesGeneHardFilter(paper, geneGroups)) continue;
    const pScore = computePipelineScore(paper, keyTerms, conceptGroups, geneGroups);
    if (pScore < 8) continue;
    const step = classifyMatchStep(paper, keyTerms);
    const tagged = { ...paper, _pipeline_step: step, _pipeline_score: pScore };
    if (step === 1) {
      step1.push(tagged);
    } else {
      step2.push(tagged);
    }
  }
  const hasExactMatches = step1.length > 0;
  const isEmpty = step1.length === 0 && step2.length === 0;
  return { step1, step2, hasExactMatches, isEmpty, isNeuro, isBotanical, conceptGroups, geneGroups };
}
var NON_BIOMEDICAL_PATTERNS, BIOMEDICAL_SIGNALS, BIOMEDICAL_JOURNAL_SIGNALS, BOTANICAL_QUERY_SIGNALS, BOTANICAL_RESULT_SIGNALS, NEURO_QUERY_SIGNALS, ANCHOR_TERMS, ENTITY_TERMS, MECHANISM_TERMS, SYSTEM_TERMS, DOMAIN_SPECIFIC_ENTITIES, GENE_GROUPS, GENE_CONTEXT_SIGNALS;
var init_biomedical_pipeline = __esm({
  "api/_lib/biomedical-pipeline.js"() {
    NON_BIOMEDICAL_PATTERNS = [
      /\b(marketing strateg|brand awareness|consumer behav|customer relation|customer.based|sales strateg|market segmentation|market share)/i,
      /\b(human resources|HR management|talent acquisition|employee retention|workforce planning|organizational behav)/i,
      /\b(financial statement|balance sheet|stock market|investment strateg|portfolio manag|capital market|asset pricing)/i,
      /\b(business administration|supply chain|logistics management|operations management|business performance|firm performance)/i,
      /\b(pedagogical|curriculum design|e-learning|student learning|academic performance|classroom|higher education.*learning)/i,
      /\b(sociolog|ethnograph|qualitative research.*social|focus group.*social|social capital|social media strateg)/i,
      /\b(legal framework|jurisprudence|constitutional law|criminal law|civil law)\b/i,
      /\b(architecture design|urban planning|real estate market|construction management)/i,
      /\b(machine learning.*image classif|deep learning.*object detect|computer vision.*recognition|natural language processing.*text classif)/i,
      /\b(tourism destination|hospitality industry|hotel management|travel behavior)/i,
      /\b(corporate governance|stakeholder theory|shareholder value|mergers? and acquisitions?)/i,
      /\b(strategic management|competitive advantage|business strateg|organizational strateg)/i
    ];
    BIOMEDICAL_SIGNALS = [
      "pharmacol",
      "drug",
      "medicine",
      "clinical",
      "patient",
      "disease",
      "therapy",
      "treatment",
      "diagnosis",
      "symptom",
      "syndrome",
      "molecular",
      "cell",
      "gene",
      "protein",
      "enzyme",
      "receptor",
      "pathway",
      "biomarker",
      "plasma",
      "serum",
      "cancer",
      "tumor",
      "carcinoma",
      "oncol",
      "chemotherapy",
      "radiation",
      "infect",
      "bacteria",
      "virus",
      "fungal",
      "pathogen",
      "antibiotic",
      "antiviral",
      "inflam",
      "cytokine",
      "immune",
      "antibody",
      "antigen",
      "vaccine",
      "metabol",
      "biochem",
      "pharma",
      "toxicol",
      "oxidative",
      "antioxidant",
      "neural",
      "neuro",
      "brain",
      "cognitive",
      "psychiatric",
      "dopamine",
      "serotonin",
      "cardiovascular",
      "cardiac",
      "hypertension",
      "diabetes",
      "insulin",
      "hepat",
      "renal",
      "pulmonar",
      "respiratory",
      "gastrointestinal",
      "herb",
      "plant",
      "phyto",
      "extract",
      "alkaloid",
      "flavonoid",
      "terpenoid",
      "nanoparticle",
      "formulation",
      "bioavailability",
      "pharmacokinetic",
      "in vitro",
      "in vivo",
      "randomized",
      "placebo",
      "double-blind",
      "systematic review",
      "meta-analysis",
      "clinical trial"
    ];
    BIOMEDICAL_JOURNAL_SIGNALS = [
      "journal",
      "medicine",
      "medical",
      "clinical",
      "pharmacol",
      "biomed",
      "biochem",
      "cell",
      "molecular",
      "nature",
      "lancet",
      "plos",
      "frontiers",
      "toxicol",
      "oncol",
      "neuro",
      "immun",
      "pathol",
      "physiol",
      "nutrit"
    ];
    BOTANICAL_QUERY_SIGNALS = [
      "botanical",
      "phytochemical",
      "plant-derived",
      "plant derived",
      "herbal",
      "medicinal plant",
      "natural product",
      "phytotherapy",
      "ethnopharmacology",
      "pharmacognosy",
      "phytomedicine",
      "plant extract",
      "herb",
      "alkaloid",
      "flavonoid",
      "terpenoid",
      "polyphenol",
      "phenolic",
      "saponin",
      "tannin",
      "essential oil",
      "nutraceutical",
      "phytocompound",
      "plant compound",
      "curcumin",
      "quercetin",
      "resveratrol",
      "berberine",
      "artemisinin",
      "silymarin",
      "ginsenoside",
      "withanolide",
      "thymoquinone",
      "piperine",
      "curcuma",
      "zingiber",
      "allium",
      "panax",
      "nigella",
      "hypericum",
      "silybum",
      "withania",
      "camellia sinensis",
      "ginkgo",
      "valerian",
      "polypharmacology",
      "network pharmacology",
      "multi-target"
    ];
    BOTANICAL_RESULT_SIGNALS = [
      "plant",
      "herb",
      "botanical",
      "phytochem",
      "phyto",
      "natural product",
      "alkaloid",
      "flavonoid",
      "terpenoid",
      "polyphenol",
      "phenolic",
      "saponin",
      "tannin",
      "anthocyanin",
      "stilbene",
      "coumarin",
      "isoflavone",
      "lignan",
      "essential oil",
      "extract",
      "curcum",
      "quercetin",
      "resveratrol",
      "berberine",
      "artemisinin",
      "silymarin",
      "ginsenoside",
      "withanolide",
      "thymoquinone",
      "piperine",
      "eugenol",
      "camphor",
      "menthol",
      "limonene",
      "linalool",
      "medicinal",
      "ethnopharmacol",
      "pharmacognosy",
      "nutraceutical",
      "traditional medicine",
      "ayurvedic",
      "chinese medicine",
      "folk medicine"
    ];
    NEURO_QUERY_SIGNALS = [
      "serotonin",
      "dopamine",
      "norepinephrine",
      "noradrenaline",
      "mitochondrial dysfunction",
      "mitochondria",
      "oxidative stress",
      "microglia",
      "neuroinflammation",
      "neurodegenerative",
      "alzheimer",
      "parkinson",
      "depression",
      "anxiety",
      "schizophrenia",
      "autism",
      "neuroprotect",
      "neurogenesis",
      "synapt",
      "glutamate",
      "gaba",
      "blood-brain barrier",
      "bbb",
      "hippocampus",
      "amygdala",
      "cortex"
    ];
    ANCHOR_TERMS = [
      "serotonin",
      "dopamine",
      "mitochondrial dysfunction",
      "oxidative stress",
      "microglia",
      "neuroinflammation"
    ];
    ENTITY_TERMS = [
      // Compound classes
      "phytochemical",
      "botanical",
      "herbal",
      "flavonoid",
      "alkaloid",
      "terpenoid",
      "polyphenol",
      "phenolic",
      "saponin",
      "tannin",
      "anthocyanin",
      "stilbene",
      "coumarin",
      "lignan",
      "isoflavone",
      "essential oil",
      "plant extract",
      "natural product",
      "nutraceutical",
      // Named compounds
      "curcumin",
      "quercetin",
      "resveratrol",
      "berberine",
      "artemisinin",
      "silymarin",
      "ginsenoside",
      "withanolide",
      "thymoquinone",
      "piperine",
      "epigallocatechin",
      "egcg",
      "allicin",
      "gingerol",
      "eugenol",
      "apigenin",
      "luteolin",
      "kaempferol",
      "naringenin",
      "catechin",
      "rutin",
      "hesperidin",
      "emodin",
      "baicalein",
      "wogonin",
      "oroxylin",
      "hypericin",
      "hyperforin",
      "valerenic acid",
      "andrographolide",
      "boswellic acid",
      // Drug classes (pharmaceutical entities)
      "antibiotic",
      "antiviral",
      "antifungal",
      "anticancer",
      "anti-inflammatory",
      "antioxidant",
      "antidiabetic",
      "antihypertensive",
      "neuroprotective",
      "hepatoprotective",
      "immunomodulatory",
      "anticoagulant",
      "analgesic",
      "sedative",
      "anxiolytic",
      // Conventional drugs (when queried as entity)
      "metformin",
      "aspirin",
      "ibuprofen",
      "paracetamol",
      "warfarin",
      "statins",
      "insulin",
      "glucocorticoid",
      "nsaid",
      "ssri",
      "snri",
      "maoi"
    ];
    MECHANISM_TERMS = [
      // Signaling pathways
      "nf-kb",
      "nf-\u03BAb",
      "nfkb",
      "mapk",
      "pi3k",
      "akt",
      "mtor",
      "jak-stat",
      "wnt",
      "hedgehog",
      "notch",
      "p53",
      "bcl-2",
      "caspase",
      "cytochrome c",
      "erk",
      "jnk",
      "p38",
      // Neurotransmitter / receptor systems
      "serotonin",
      "serotonergic",
      "dopamine",
      "dopaminergic",
      "gaba",
      "gabaergic",
      "glutamate",
      "glutamatergic",
      "acetylcholine",
      "cholinergic",
      "norepinephrine",
      "adrenergic",
      "opioid",
      "cannabinoid",
      "adenosine",
      "histamine",
      // Receptor types
      "receptor",
      "agonist",
      "antagonist",
      "inhibitor",
      "inducer",
      "modulator",
      "ligand",
      "binding",
      "affinity",
      "ic50",
      "ki",
      "ec50",
      // Cellular mechanisms
      "apoptosis",
      "autophagy",
      "necrosis",
      "ferroptosis",
      "pyroptosis",
      "senescence",
      "oxidative stress",
      "ros",
      "reactive oxygen species",
      "free radical",
      "lipid peroxidation",
      "mitochondrial dysfunction",
      "mitochondria",
      "electron transport",
      "atp synthesis",
      "endoplasmic reticulum stress",
      "unfolded protein response",
      "dna damage",
      "dna repair",
      "cell cycle",
      "g1",
      "s phase",
      "g2",
      "mitosis",
      "angiogenesis",
      "metastasis",
      "invasion",
      "migration",
      "proliferation",
      // Inflammation mechanisms
      "cytokine",
      "interleukin",
      "il-6",
      "il-1",
      "tnf",
      "interferon",
      "chemokine",
      "cox-2",
      "cox2",
      "prostaglandin",
      "leukotriene",
      "arachidonic acid",
      "nlrp3",
      "inflammasome",
      "nod",
      "toll-like receptor",
      "tlr",
      "microglia",
      "macrophage",
      "neutrophil",
      "lymphocyte",
      "t cell",
      "b cell",
      "nk cell",
      // Metabolic mechanisms
      "insulin resistance",
      "glucose uptake",
      "glycolysis",
      "gluconeogenesis",
      "lipogenesis",
      "lipolysis",
      "fatty acid oxidation",
      "beta oxidation",
      "ampk",
      "glut4",
      "ppar",
      "lxr",
      "foxo",
      // Epigenetic / gene regulation
      "histone",
      "methylation",
      "acetylation",
      "epigenetic",
      "microrna",
      "mirna",
      "sirna",
      "transcription factor",
      "gene expression",
      "mrna",
      "protein expression",
      // Bioavailability / PK mechanisms
      "bioavailability",
      "pharmacokinetic",
      "absorption",
      "distribution",
      "metabolism",
      "cyp450",
      "cyp3a4",
      "p-glycoprotein",
      "first pass",
      "half-life",
      "clearance"
    ];
    SYSTEM_TERMS = [
      "stress system",
      "hpa axis",
      "hypothalamic",
      "neurotrophic",
      "bdnf",
      "ngf",
      "gdnf",
      "immune system",
      "adaptive immunity",
      "innate immunity",
      "complement system",
      "cardiovascular system",
      "renin-angiotensin",
      "coagulation cascade",
      "gastrointestinal",
      "gut microbiome",
      "microbiota",
      "intestinal barrier",
      "liver",
      "hepatic",
      "renal",
      "kidney",
      "pulmonary",
      "respiratory",
      "endocrine",
      "nervous system",
      "central nervous system",
      "peripheral nervous system",
      "blood-brain barrier",
      "bbb",
      "neuroplasticity",
      "synaptic plasticity",
      "hypothalamus",
      "pituitary",
      "adrenal",
      "thyroid",
      "pancreas"
    ];
    DOMAIN_SPECIFIC_ENTITIES = [
      "phytochemical",
      "herbal",
      "botanical",
      "plant-derived",
      "plant derived",
      "natural product",
      "medicinal plant",
      "phytotherapy",
      "ethnopharmacology",
      "pharmacognosy"
    ];
    GENE_GROUPS = {
      oncogenes: /* @__PURE__ */ new Set([
        "kras",
        "egfr",
        "her2",
        "erbb2",
        "braf",
        "alk",
        "met",
        "ros1",
        "ret",
        "ntrk",
        "tp53",
        "brca1",
        "brca2",
        "pten",
        "rb1",
        "apc",
        "vhl",
        "cdh1",
        "smad4",
        "stk11",
        "myc",
        "nras",
        "hras",
        "jak2",
        "stat3",
        "ctnnb1",
        "notch1",
        "fbxw7",
        "abl1",
        "bcr-abl",
        "pml-rara",
        "npm1",
        "flt3",
        "dnmt3a",
        "tet2",
        "idh1",
        "idh2",
        "erbb3",
        "erbb4",
        "fgfr1",
        "fgfr2",
        "fgfr3",
        "pdgfra",
        "pdgfrb",
        "kit",
        "cdk4",
        "cdkn2a",
        "mdm2",
        "vegfa",
        "vegfr2",
        "src",
        "fak",
        "rac1",
        "rho",
        "rhoa",
        "wnt1",
        "wnt3a",
        "\u03B2-catenin",
        "axin",
        "gsk3b",
        "gli1",
        "shh",
        "smo",
        "ptch1"
      ]),
      enzymes: /* @__PURE__ */ new Set([
        "cyp3a4",
        "cyp2d6",
        "cyp2c9",
        "cyp2c19",
        "cyp1a2",
        "cyp2b6",
        "cyp2e1",
        "cyp2a6",
        "cyp450",
        "ugt1a1",
        "ugt2b7",
        "ugt1a9",
        "sult1a1",
        "nat2",
        "tpmt",
        "dpyd",
        "comt",
        "mao-a",
        "mao-b",
        "aldh",
        "adh",
        "gst",
        "nos",
        "cox-2",
        "cox-1",
        "cox2",
        "cox1",
        "cyp3a5",
        "cyp4f2",
        "cyp2j2",
        "ugt1a3",
        "ugt1a4",
        "ugt2b15",
        "fmo3",
        "pon1",
        "bche",
        "achs",
        "ces1",
        "ces2",
        "ephx1",
        "nqo1",
        "hmgcr",
        "ampk",
        "parp",
        "hdac",
        "dnmt",
        "ezh2",
        "lsd1",
        "kdm5c",
        "hat"
      ]),
      transporters: /* @__PURE__ */ new Set([
        "abcb1",
        "abcg2",
        "abcc1",
        "abcc2",
        "abcc4",
        "abca1",
        "abcb4",
        "abcb11",
        "slco1b1",
        "slco1b3",
        "slc22a1",
        "slc22a2",
        "slc22a6",
        "slc22a8",
        "p-glycoprotein",
        "pgp",
        "mdr1",
        "mrp1",
        "mrp2",
        "mrp4",
        "bcrp",
        "oatp1b1",
        "oatp1b3",
        "oatp2b1",
        "oat1",
        "oat3",
        "oct1",
        "oct2",
        "mate1",
        "mate2",
        "ent1",
        "cnt3",
        "pept1",
        "pept2",
        "mct1",
        "mct4",
        "lat1",
        "4f2hc",
        "asct2",
        "slc7a5",
        "slc1a5",
        "glut1",
        "glut4"
      ])
    };
    GENE_CONTEXT_SIGNALS = [
      "drug",
      "metabol",
      "pharma",
      "transport",
      "resistance",
      "interaction",
      "genetic",
      "genomic",
      "mutation",
      "variant",
      "polymorphism",
      "genotype",
      "expression",
      "inhibit",
      "inducer",
      "substrate",
      "clearance",
      "disposition"
    ];
  }
});

// api/search.js
var search_exports = {};
__export(search_exports, {
  default: () => handler
});
async function handler(rawReq, rawRes) {
  const req = wrapReq(rawReq);
  const res = wrapRes(rawRes);
  if (req.method === "OPTIONS") return res.status(200).set(CORS).end();
  const elapsed = startTimer();
  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || "0.0.0.0";
  const rl = rateLimit(ip, 30, 6e4);
  if (!rl.allowed) {
    return res.status(429).set(CORS).json({
      error: "Rate limit exceeded.",
      retryAfter: Math.ceil((rl.reset - Date.now()) / 1e3)
    });
  }
  const {
    q = "",
    domain,
    study_type,
    year_min,
    year_max,
    journal_quality,
    page = "1",
    per_page = "20"
  } = req.query || {};
  const query = q.trim();
  if (!query || query.length < 2)
    return res.status(400).set(CORS).json({ error: "Query q required (min 2 chars)" });
  if (query.length > 500)
    return res.status(400).set(CORS).json({ error: "Query too long (max 500)" });
  const pageNum = Math.max(1, parseInt(page) || 1);
  const perPage = Math.min(50, Math.max(5, parseInt(per_page) || 20));
  const fromIdx = (pageNum - 1) * perPage;
  const cacheKey = `s3:${query}:${domain}:${study_type}:${year_min}:${year_max}:${journal_quality}:${pageNum}:${perPage}`;
  const cached = getCached(cacheKey);
  if (cached) {
    logger.info("cache_hit", { query, latencyMs: elapsed() });
    return res.status(200).set(CORS).json(cached);
  }
  try {
    const qi = normalizeQuery(query);
    logger.info("search_start", {
      original: qi.original,
      normalized: qi.normalized,
      intent: qi.intent,
      conceptExtracted: qi.conceptExtracted || false,
      extractedQuery: qi.extractedQuery || null,
      ip
    });
    const filterArgs = { domain, study_type, year_min, year_max, journal_quality };
    const subqueries = decomposeQuery(qi);
    const isDecomposed = subqueries.length > 1;
    if (isDecomposed) {
      logger.info("query_decomposed", {
        original: qi.original,
        subqueries: subqueries.map((s) => ({
          label: s._subqueryLabel,
          normalized: s.normalized.slice(0, 80)
        }))
      });
    }
    const subBudgetMs = isDecomposed ? Math.max(12e3, Math.floor(25e3 / subqueries.length)) : 25e3;
    const subMaxPerSource = isDecomposed ? Math.ceil(30 / subqueries.length) + 10 : 30;
    const [esSeeds, ...subLiveResults] = await Promise.all([
      fetchFromElasticsearch(qi, filterArgs),
      ...subqueries.map(
        (sub) => Promise.race([
          fetchLiveSources(sub, subMaxPerSource),
          new Promise((resolve) => setTimeout(() => resolve([]), subBudgetMs))
        ])
      )
    ]);
    const liveRaw = subLiveResults.flat();
    const rawPool = deduplicatePapers([...esSeeds, ...liveRaw]);
    logger.info("PIPELINE_DEBUG raw_count", { count: rawPool.length });
    let filtered = rawPool.filter((p) => broadlyRelevant(p, qi));
    logger.info("PIPELINE_DEBUG filtered_count", { count: filtered.length });
    if (filtered.length < 10) {
      logger.info("relaxed_search_triggered", { before: filtered.length });
      const relaxedRaw = await Promise.race([
        fetchLiveSources({ ...qi, normalized: qi.original }, 50),
        new Promise((resolve) => setTimeout(() => resolve([]), 15e3))
      ]);
      const relaxedPool = deduplicatePapers([...rawPool, ...relaxedRaw]);
      const relaxedFiltered = relaxedPool.filter((p) => broadlyRelevant(p, qi));
      if (relaxedFiltered.length > filtered.length) filtered = relaxedFiltered;
      if (filtered.length < 10 && relaxedPool.length > 0) {
        filtered = relaxedPool;
      }
      logger.info("relaxed_search_result", { after: filtered.length });
    }
    const prescored = filtered.map((p) => {
      const tier = detectLocationTier(p, qi.keyTerms);
      const locationBonus = LOCATION_WEIGHT[tier] || 0;
      return {
        ...p,
        _tier: tier,
        _prescore: computeFinalScore({
          retrievalScore: p._retrievalScore || keywordOverlapScore(p, qi.allTerms),
          studyType: p.study_type,
          level: p._level,
          citations: p.citations,
          journalQuality: p.journal_quality,
          year: p.year,
          domain: p.domain,
          contentType: p.content_type,
          isReference: p._is_reference || false,
          isCitation: p._is_citation || false,
          locationBonus
        })
      };
    });
    prescored.sort((a, b) => {
      if (a._tier !== b._tier) return a._tier - b._tier;
      return (b._prescore || 0) - (a._prescore || 0);
    });
    const seedTarget = Math.min(20, Math.max(10, prescored.length));
    let seeds = prescored.slice(0, seedTarget);
    seeds = enforceSeedDiversity(seeds, prescored.slice(seedTarget, seedTarget + 30));
    logger.info("PIPELINE_DEBUG seeds_count", { count: seeds.length });
    let expandedPapers = [];
    try {
      const expansionSeeds = seeds.slice(0, Math.max(10, Math.min(15, seeds.length)));
      expandedPapers = await Promise.race([
        expandWithCitations(expansionSeeds, qi.allTerms, qi.keyTerms),
        new Promise((resolve) => setTimeout(() => resolve([]), 12e3))
      ]);
      logger.info("PIPELINE_DEBUG expanded_count", { count: expandedPapers.length });
    } catch (expErr) {
      logger.warn("expansion_failed_skipped", { err: expErr.message });
    }
    const combined = deduplicatePapers([...prescored, ...expandedPapers]);
    const userFiltered = applyUserFilters(combined, filterArgs);
    const reranked = userFiltered.map((p) => {
      const tier = p._tier ?? detectLocationTier(p, qi.keyTerms);
      const locationBonus = LOCATION_WEIGHT[tier] || 0;
      const matchType = detectMatchType({ _source: p }, qi.keyTerms);
      const score = computeFinalScore({
        retrievalScore: p._retrievalScore || keywordOverlapScore(p, qi.allTerms),
        studyType: p.study_type,
        level: p._level,
        citations: p.citations,
        journalQuality: p.journal_quality,
        year: p.year,
        domain: p.domain,
        contentType: p.content_type,
        isReference: p._is_reference || false,
        isCitation: p._is_citation || false,
        locationBonus
      });
      return { ...toOutput(p, score, matchType), _tier: tier };
    });
    if (reranked.length < 10) {
      logger.warn("LOW_RESULT_FIX_TRIGGERED", { reranked: reranked.length, prescored: prescored.length });
      const existingIds = new Set(reranked.map((p) => p.id));
      const injected = prescored.filter((p) => !existingIds.has(p.id)).slice(0, 30 - reranked.length).map((p) => {
        const tier = p._tier ?? detectLocationTier(p, qi.keyTerms);
        return { ...toOutput(p, p._prescore || 0, detectMatchType({ _source: p }, qi.keyTerms)), _tier: tier };
      });
      reranked.push(...injected);
    }
    const sorted = tieredSort(reranked);
    let limited = sorted.slice(0, 100);
    if (limited.length < 10 && prescored.length > 0) {
      logger.info("minimum_guarantee_inject", { current: limited.length });
      const existingIds = new Set(limited.map((p) => p.id));
      const injected = prescored.filter((p) => !existingIds.has(p.id)).slice(0, 30 - limited.length).map((p) => {
        const tier = p._tier ?? detectLocationTier(p, qi.keyTerms);
        return { ...toOutput(p, p._prescore || 0, detectMatchType({ _source: p }, qi.keyTerms)), _tier: tier };
      });
      limited = tieredSort([...limited, ...injected]).slice(0, 30);
    }
    limited = finalDedup(limited);
    logger.info("PIPELINE_DEBUG final_count", { count: limited.length });
    const bp = applyBiomedicalPipeline(limited, qi.keyTerms, qi.allTerms);
    logger.info("PIPELINE_DEBUG biomedical", {
      step1: bp.step1.length,
      step2: bp.step2.length,
      hasExact: bp.hasExactMatches,
      isNeuro: bp.isNeuro,
      isBotanical: bp.isBotanical,
      coherenceActive: bp.conceptGroups?.coherenceActive || false,
      forcedEntities: bp.conceptGroups?.forcedEntities || [],
      isGeneQuery: bp.geneGroups?.isGeneQuery || false,
      geneGroups: bp.geneGroups?.activeGroups || [],
      multiGroup: bp.geneGroups?.multiGroup || false,
      isEmpty: bp.isEmpty
    });
    let bioFiltered;
    let matchStage;
    if (bp.hasExactMatches) {
      bioFiltered = bp.step1;
      matchStage = "EXACT";
    } else if (!bp.isEmpty) {
      bioFiltered = bp.step2;
      matchStage = "SEMANTIC";
      logger.info("stage_fallback", { query: qi.original, reason: "NO EXACT MATCH \u2014 SWITCHING TO SEMANTIC" });
    } else {
      const emptyResponse = {
        query: qi.original,
        intent: qi.intent,
        total: 0,
        page: pageNum,
        per_page: perPage,
        results: [],
        facets: {},
        latency_ms: elapsed(),
        sources: {},
        no_results_reason: "NO HIGH-QUALITY BIOMEDICAL RESULTS FOUND"
      };
      setCached(cacheKey, emptyResponse, 1e4);
      logger.info("search_done_empty", { query, latencyMs: elapsed() });
      return res.status(200).set(CORS).json(emptyResponse);
    }
    limited = tieredSort(bioFiltered.map((p) => ({ ...p, match_stage: matchStage })));
    const total = limited.length;
    const pageData = limited.slice(fromIdx, fromIdx + perPage);
    const facets = buildFacets(limited);
    const response = {
      query: qi.original,
      cleaned_query: qi.geneClassification?.finalQuery || qi.extractedQuery || qi.normalized,
      intent: qi.intent,
      match_stage: matchStage,
      total,
      page: pageNum,
      per_page: perPage,
      results: pageData,
      facets,
      latency_ms: elapsed(),
      sources: summarizeSources(limited),
      ...isDecomposed && {
        decomposed: true,
        subqueries: subqueries.map((s) => s._subqueryLabel)
      },
      ...qi.geneClassification?.isValid && {
        gene_groups: qi.geneClassification.activeGroups,
        gene_symbols: qi.geneClassification.allSymbols
      }
    };
    setCached(cacheKey, response, 1e4);
    logger.info("search_done", { query, total, latencyMs: elapsed() });
    return res.status(200).set(CORS).json(response);
  } catch (err) {
    logger.error("search_error", { query, err: err.message, stack: err.stack });
    try {
      const fallback = await directPubMedFallback(query);
      return res.status(200).set(CORS).json(fallback);
    } catch (_) {
    }
    return res.status(500).set(CORS).json({ error: "Search service temporarily unavailable." });
  }
}
function toOutput(p, score, matchType) {
  return {
    id: p.id,
    title: p.title || "",
    abstract: p.abstract || "",
    authors: p.authors || [],
    journal: p.journal || "",
    year: p.year || null,
    doi: p.doi || null,
    pmid: p.pmid || null,
    citations: p.citations || 0,
    study_type: p.study_type || "Other",
    domain: p.domain || "Pharmacology",
    journal_quality: p.journal_quality || "Low",
    mesh_terms: p.mesh_terms || [],
    keywords: p.keywords || [],
    source: p.pmid && !(p.source || []).includes("pubmed") ? [...p.source || [], "pubmed"] : p.source || [],
    link: p.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/` : p.link || (p.doi ? `https://doi.org/${p.doi}` : null),
    content_type: p.content_type || null,
    is_reference: p._is_reference || false,
    is_citation: p._is_citation || false,
    score,
    match_type: matchType,
    _level: p._level || "D"
  };
}
function broadlyRelevant(p, qi) {
  if (!qi.keyTerms?.length) return true;
  const searchableText = [
    p.title || "",
    p.abstract || "",
    p.journal || "",
    ...p.mesh_terms || [],
    ...p.keywords || []
  ].join(" ").toLowerCase();
  if (qi.keyTerms.some((t) => searchableText.includes(t.toLowerCase()))) return true;
  if (keywordOverlapScore(p, qi.allTerms) > 0.02) return true;
  return false;
}
async function fetchFromElasticsearch(qi, filterArgs) {
  try {
    const es = getClient();
    const filters = buildFilters(filterArgs);
    const [lexicalRes, embedding] = await Promise.all([
      es.search({
        index: INDEX,
        size: 100,
        query: buildLexicalQuery(qi.normalized, filters),
        _source: true
      }).catch(() => null),
      embedText(qi.normalized).catch(() => new Array(384).fill(0))
    ]);
    const lexicalHits = lexicalRes?.hits?.hits || [];
    let semanticHits = [];
    if (!embedding.every((v) => v === 0)) {
      try {
        const knnRes = await es.search({
          index: INDEX,
          knn: {
            field: "embedding",
            query_vector: embedding,
            k: 100,
            num_candidates: 500,
            filter: filters.length ? filters : void 0
          },
          size: 100,
          _source: true
        });
        semanticHits = knnRes.hits?.hits || [];
      } catch (_) {
      }
    }
    if (!lexicalHits.length && !semanticHits.length) return [];
    const totalHits = lexicalRes?.hits?.total?.value || lexicalHits.length;
    const esSparse = totalHits < 1e4;
    const fused = reciprocalRankFusion(lexicalHits, semanticHits);
    const maxRRF = fused[0]?._rrfScore || 1;
    return fused.slice(0, 60).map((hit) => ({
      ...hit._source || {},
      id: hit._id,
      _retrievalScore: esSparse ? (hit._rrfScore || 0) / maxRRF * 0.3 : (hit._rrfScore || 0) / maxRRF
    }));
  } catch (_) {
    return [];
  }
}
async function fetchLiveSources(qi, maxPerSource) {
  const papers = [];
  const q = qi.original || qi.normalized;
  const [pm, cr, oa, ss, ct, gl, crBk, oaBk, pt] = await Promise.allSettled([
    fetchPubMed(qi.normalized, Math.min(maxPerSource, 30)),
    fetchCrossRef(qi.normalized, Math.min(maxPerSource, 30)),
    fetchOpenAlex(qi.normalized, Math.min(maxPerSource, 30)),
    fetchSemanticScholar(qi.normalized, Math.min(maxPerSource, 50)),
    fetchClinicalTrials(q, 15),
    fetchGuidelines(q, 10),
    fetchCrossRefBooks(q, 20),
    fetchOpenAlexBooks(q, 20),
    fetchPatents(q, 10)
  ]);
  for (const raw of pm.value || []) {
    try {
      papers.push(normalizePubMed(raw));
    } catch (_) {
    }
  }
  for (const raw of cr.value || []) {
    try {
      papers.push(normalizeCrossRef(raw));
    } catch (_) {
    }
  }
  for (const raw of oa.value || []) {
    try {
      papers.push(normalizeOpenAlex(raw));
    } catch (_) {
    }
  }
  for (const raw of ss.value || []) {
    try {
      papers.push(normalizeSemanticScholar(raw));
    } catch (_) {
    }
  }
  for (const raw of ct.value || []) {
    try {
      papers.push(normalizeClinicalTrial(raw));
    } catch (_) {
    }
  }
  for (const raw of gl.value || []) {
    try {
      const p = normalizePubMed({
        art: raw._pubmed_raw || raw,
        pmid: raw.pmid,
        doi: null,
        abstract: raw.abstract || "",
        authors: [],
        year: raw.year,
        meshTerms: []
      });
      papers.push({ ...p, content_type: "Guideline", _level: "A" });
    } catch (_) {
    }
  }
  for (const raw of crBk.value || []) {
    try {
      const p = normalizeCrossRef(raw);
      papers.push({ ...p, content_type: "Book Chapter" });
    } catch (_) {
    }
  }
  for (const raw of oaBk.value || []) {
    try {
      const p = normalizeOpenAlex(raw);
      papers.push({ ...p, content_type: "Book Chapter" });
    } catch (_) {
    }
  }
  for (const raw of pt.value || []) {
    try {
      papers.push(normalizePatent(raw));
    } catch (_) {
    }
  }
  logger.info("live_sources", {
    pubmed: pm.value?.length ?? 0,
    crossref: cr.value?.length ?? 0,
    openalex: oa.value?.length ?? 0,
    semanticscholar: ss.value?.length ?? 0,
    clinicaltrials: ct.value?.length ?? 0,
    guidelines: gl.value?.length ?? 0,
    books_cr: crBk.value?.length ?? 0,
    books_oa: oaBk.value?.length ?? 0,
    patents: pt.value?.length ?? 0
  });
  return papers;
}
async function expandWithCitations(seeds, allTerms, keyTerms) {
  const MAX_EXPANDED = 100;
  const KEEP_PER_TYPE = 20;
  const CONCURRENCY = 5;
  const expanded = [];
  const normalize = (arr, sourceType, sourcePaperId) => arr.map((p) => {
    if (!p?.title) return null;
    try {
      const norm = normalizeSemanticScholar(p);
      norm._is_reference = sourceType === "reference";
      norm._is_citation = sourceType === "citation";
      norm._source_paper = sourcePaperId;
      norm._overlapScore = keywordOverlapScore(norm, allTerms);
      norm._retrievalScore = norm._overlapScore;
      return norm;
    } catch (_) {
      return null;
    }
  }).filter(Boolean);
  for (let i = 0; i < seeds.length; i += CONCURRENCY) {
    const batch = seeds.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async (seed) => {
      let paperId = null;
      try {
        paperId = await resolveSemanticScholarId(seed.doi, seed.title, seed.year);
      } catch (_) {
      }
      if (!paperId) return [];
      const withTimeout = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r([]), 5e3))]);
      const [refsRes, citesRes] = await Promise.allSettled([
        withTimeout(fetchReferences(paperId, 50)),
        withTimeout(fetchCitations(paperId, 50))
      ]);
      const rawRefs = refsRes.value || [];
      const rawCites = citesRes.value || [];
      const normRefs = normalize(rawRefs, "reference", paperId);
      const normCites = normalize(rawCites, "citation", paperId);
      const filterFn = (p) => passesRelevanceFilter(p, keyTerms, 0.08) || keywordOverlapScore(p, allTerms) > 0.06;
      const filteredRefs = normRefs.filter(filterFn);
      const filteredCites = normCites.filter(filterFn);
      const rank = (arr) => arr.sort((a, b) => {
        const sa = (a.citations || 0) * 0.6 + (a._overlapScore || 0) * 0.4;
        const sb = (b.citations || 0) * 0.6 + (b._overlapScore || 0) * 0.4;
        return sb - sa;
      }).slice(0, KEEP_PER_TYPE);
      return [
        ...rank(filteredRefs),
        ...rank(filteredCites)
      ];
    }));
    for (const r of results) {
      if (r.status === "fulfilled") {
        expanded.push(...r.value);
      }
    }
  }
  if (expanded.length > MAX_EXPANDED) {
    expanded.sort((a, b) => {
      const sa = (a.citations || 0) * 0.6 + (a._overlapScore || 0) * 0.4;
      const sb = (b.citations || 0) * 0.6 + (b._overlapScore || 0) * 0.4;
      return sb - sa;
    });
    expanded.length = MAX_EXPANDED;
  }
  return expanded;
}
function deduplicatePapers(papers) {
  const byId = /* @__PURE__ */ new Map();
  const byTitle = /* @__PURE__ */ new Map();
  for (const p of papers) {
    if (!p?.title) continue;
    if (byId.has(p.id)) {
      byId.set(p.id, mergeRecords(byId.get(p.id), p));
      continue;
    }
    const tk = dedupKey(p.title, p.year);
    if (byTitle.has(tk)) {
      const existId = byTitle.get(tk);
      byId.set(existId, mergeRecords(byId.get(existId), p));
      continue;
    }
    byId.set(p.id, p);
    byTitle.set(tk, p.id);
  }
  return [...byId.values()];
}
function finalDedup(papers) {
  const seen = /* @__PURE__ */ new Set();
  return papers.filter((p) => {
    const key = p.doi ? `doi:${p.doi}` : dedupKey(p.title, p.year);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function applyUserFilters(papers, { domain, study_type, year_min, year_max, journal_quality }) {
  return papers.filter((p) => {
    if (domain && p.domain !== domain) return false;
    if (study_type && p.study_type !== study_type) return false;
    if (journal_quality && p.journal_quality !== journal_quality) return false;
    if (year_min && p.year && p.year < parseInt(year_min)) return false;
    if (year_max && p.year && p.year > parseInt(year_max)) return false;
    return true;
  });
}
function buildFilters({ domain, study_type, year_min, year_max, journal_quality }) {
  const f = [];
  if (domain) f.push({ term: { domain } });
  if (study_type) f.push({ term: { study_type } });
  if (journal_quality) f.push({ term: { journal_quality } });
  if (year_min || year_max) {
    f.push({ range: { year: {
      ...year_min ? { gte: parseInt(year_min) } : {},
      ...year_max ? { lte: parseInt(year_max) } : {}
    } } });
  }
  return f;
}
function buildLexicalQuery(normalized, filters) {
  return {
    bool: {
      must: {
        multi_match: {
          query: normalized,
          fields: ["title^3", "abstract^2", "mesh_terms^1.5", "keywords^1.5", "authors"],
          type: "best_fields",
          fuzziness: "AUTO",
          minimum_should_match: "50%"
        }
      },
      ...filters.length ? { filter: filters } : {}
    }
  };
}
function buildFacets(hits) {
  const domains = {}, types = {}, years = {}, quality = {};
  for (const h of hits) {
    domains[h.domain] = (domains[h.domain] || 0) + 1;
    types[h.study_type] = (types[h.study_type] || 0) + 1;
    quality[h.journal_quality] = (quality[h.journal_quality] || 0) + 1;
    if (h.year) {
      const dec = Math.floor(h.year / 10) * 10;
      years[dec] = (years[dec] || 0) + 1;
    }
  }
  const sorted = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
  return { domains: sorted(domains), study_types: sorted(types), years: sorted(years), journal_quality: sorted(quality) };
}
function summarizeSources(hits) {
  const c = {};
  for (const h of hits) for (const s of h.source || []) c[s] = (c[s] || 0) + 1;
  return c;
}
async function directPubMedFallback(query) {
  const base = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
  const sRes = await fetch(`${base}esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=20&retmode=json&sort=relevance`, { signal: AbortSignal.timeout(8e3) });
  const sData = await sRes.json();
  const ids = sData.esearchresult?.idlist || [];
  if (!ids.length) return { query, total: 0, results: [], facets: {}, fallback: true };
  const sumRes = await fetch(`${base}esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json`, { signal: AbortSignal.timeout(8e3) });
  const sumData = await sumRes.json();
  const results = ids.map((id) => {
    const art = sumData.result?.[id];
    if (!art) return null;
    return {
      id: `pubmed:${id}`,
      title: art.title || "",
      abstract: "",
      authors: [],
      journal: art.fulljournalname || art.source || "",
      year: art.pubdate ? parseInt(art.pubdate) : null,
      doi: null,
      pmid: id,
      citations: 0,
      study_type: "Other",
      domain: "Pharmacology",
      journal_quality: "Low",
      source: ["pubmed"],
      link: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      score: 50,
      match_type: "partial",
      _level: "D"
    };
  }).filter(Boolean);
  return { query, total: results.length, results, facets: {}, fallback: true, latency_ms: 0 };
}
var CORS;
var init_search = __esm({
  "api/search.js"() {
    init_elastic();
    init_embed();
    init_query_intelligence();
    init_rerank();
    init_ratelimit();
    init_logger();
    init_connectors();
    init_normalize();
    init_res_compat();
    init_biomedical_pipeline();
    CORS = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json"
    };
  }
});

// api/suggest.js
var suggest_exports = {};
__export(suggest_exports, {
  default: () => handler2
});
async function handler2(rawReq, rawRes) {
  const req = wrapReq(rawReq);
  const res = wrapRes(rawRes);
  if (req.method === "OPTIONS") return res.status(200).set(CORS2).end();
  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || "0.0.0.0";
  const rl = rateLimit(ip, 60, 6e4);
  if (!rl.allowed) {
    return res.status(429).set(CORS2).json({ suggestions: [] });
  }
  const q = (req.query?.q || "").trim();
  if (!q || q.length < 2) {
    return res.status(200).set(CORS2).json({ suggestions: [] });
  }
  const cacheKey = `suggest:${q.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return res.status(200).set(CORS2).json(cached);
  try {
    const es = getClient();
    const result = await es.search({
      index: INDEX,
      size: 10,
      _source: ["title", "domain", "year"],
      query: {
        bool: {
          should: [
            {
              match_phrase_prefix: {
                title: { query: q, max_expansions: 20, boost: 2 }
              }
            },
            {
              multi_match: {
                query: q,
                fields: ["keywords^2", "mesh_terms^1.5", "title"],
                type: "phrase_prefix"
              }
            }
          ],
          minimum_should_match: 1
        }
      }
    });
    const hits = result.hits?.hits || [];
    const suggestions = hits.map((h) => ({
      text: h._source.title,
      domain: h._source.domain,
      year: h._source.year
    }));
    const curated = getCuratedSuggestions(q);
    const combined = [...curated, ...suggestions].slice(0, 10);
    const response = { suggestions: combined };
    setCached(cacheKey, response, 3e5);
    return res.status(200).set(CORS2).json(response);
  } catch (err) {
    logger.warn("suggest_error", { err: err.message });
    return res.status(200).set(CORS2).json({ suggestions: [] });
  }
}
function getCuratedSuggestions(q) {
  const ql = q.toLowerCase();
  return CURATED.filter((s) => s.toLowerCase().startsWith(ql) || s.toLowerCase().includes(ql)).slice(0, 5).map((text) => ({ text, domain: null, year: null, curated: true }));
}
var CORS2, CURATED;
var init_suggest = __esm({
  "api/suggest.js"() {
    init_elastic();
    init_ratelimit();
    init_logger();
    init_res_compat();
    CORS2 = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json"
    };
    CURATED = [
      "curcumin anti-inflammatory",
      "curcumin bioavailability",
      "curcumin cancer",
      "quercetin antioxidant",
      "quercetin flavonoid bioavailability",
      "resveratrol cardiovascular",
      "resveratrol neuroprotective",
      "artemisinin antimalarial",
      "artemisinin drug resistance",
      "berberine diabetes",
      "berberine anti-inflammatory",
      "silymarin hepatoprotective",
      "silymarin liver disease",
      "thymoquinone Nigella sativa",
      "thymoquinone anticancer",
      "ginkgo biloba cognitive",
      "ginkgo biloba flavonoids",
      "ginsenosides Panax ginseng",
      "ginsenosides neuroprotection",
      "epigallocatechin green tea",
      "EGCG anticancer",
      "allicin garlic antimicrobial",
      "Allium sativum cardiovascular",
      "hypericum perforatum depression",
      "St Johns Wort antidepressant",
      "withaferin ashwagandha adaptogen",
      "Withania somnifera stress",
      "piperine bioavailability enhancer",
      "piperine pharmacokinetics",
      "naringenin flavanone antioxidant",
      "hesperidin citrus anti-inflammatory",
      "andrographolide Andrographis anti-inflammatory",
      "baicalin Scutellaria antiviral",
      "essential oil antimicrobial activity",
      "nanoparticle drug delivery natural product",
      "systematic review herbal medicine clinical trial",
      "meta-analysis phytotherapy",
      "pharmacokinetics herbal extract",
      "ethnopharmacology medicinal plants Africa",
      "traditional Chinese medicine pharmacology",
      "Ayurvedic herb clinical study"
    ];
  }
});

// api/health.js
var health_exports = {};
__export(health_exports, {
  default: () => handler3
});
async function handler3(rawReq, rawRes) {
  const req = wrapReq(rawReq);
  const res = wrapRes(rawRes);
  if (req.method === "OPTIONS") return res.status(200).set(CORS3).end();
  const elapsed = startTimer();
  const checks = {
    status: "ok",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    version: "2.0.0",
    services: {}
  };
  try {
    const es = getClient();
    const info = await es.cluster.health({ timeout: "5s" });
    checks.services.elasticsearch = {
      status: info.status || "unknown",
      latency_ms: elapsed()
    };
  } catch (err) {
    checks.services.elasticsearch = { status: "down", error: err.message };
    checks.status = "degraded";
  }
  checks.config = {
    elastic_configured: !!(process.env.ELASTIC_URL && process.env.ELASTIC_API_KEY),
    embedding_configured: !!process.env.OPENAI_API_KEY,
    pubmed_key_configured: !!process.env.PUBMED_API_KEY
  };
  const httpStatus = checks.status === "ok" ? 200 : 207;
  logger.info("health_check", { status: checks.status, latencyMs: elapsed() });
  return res.status(httpStatus).set(CORS3).json(checks);
}
var CORS3;
var init_health = __esm({
  "api/health.js"() {
    init_elastic();
    init_logger();
    init_res_compat();
    CORS3 = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Content-Type": "application/json"
    };
  }
});

// vite.config.js
import { defineConfig } from "file:///home/project/node_modules/vite/dist/node/index.js";
import react from "file:///home/project/node_modules/@vitejs/plugin-react/dist/index.js";
function apiPlugin() {
  return {
    name: "api-handler",
    async configureServer(server) {
      const [
        { default: searchHandler },
        { default: suggestHandler },
        { default: healthHandler }
      ] = await Promise.all([
        Promise.resolve().then(() => (init_search(), search_exports)),
        Promise.resolve().then(() => (init_suggest(), suggest_exports)),
        Promise.resolve().then(() => (init_health(), health_exports))
      ]);
      function shimRes(nodeRes) {
        let statusCode = 200;
        const headers = {};
        const shim = {
          headersSent: false,
          status(code) {
            statusCode = code;
            return shim;
          },
          set(obj) {
            if (obj && typeof obj === "object") {
              for (const [k, v] of Object.entries(obj)) headers[k] = v;
            }
            return shim;
          },
          json(data) {
            shim.headersSent = true;
            const body = JSON.stringify(data);
            headers["Content-Type"] = "application/json";
            nodeRes.writeHead(statusCode, headers);
            nodeRes.end(body);
          },
          end() {
            shim.headersSent = true;
            nodeRes.writeHead(statusCode, headers);
            nodeRes.end();
          }
        };
        return shim;
      }
      function shimReq(nodeReq, body) {
        const url = new URL(nodeReq.url, "http://localhost");
        const query = {};
        for (const [k, v] of url.searchParams) query[k] = v;
        return {
          method: nodeReq.method,
          url: nodeReq.url,
          headers: nodeReq.headers,
          query,
          body
        };
      }
      server.middlewares.use(async (nodeReq, nodeRes, next) => {
        const path = new URL(nodeReq.url, "http://localhost").pathname;
        let handler4 = null;
        if (path === "/api/search") handler4 = searchHandler;
        if (path === "/api/suggest") handler4 = suggestHandler;
        if (path === "/api/health") handler4 = healthHandler;
        if (!handler4) return next();
        let body = {};
        if (nodeReq.method === "POST") {
          body = await new Promise((resolve) => {
            let raw = "";
            nodeReq.on("data", (c) => {
              raw += c;
            });
            nodeReq.on("end", () => {
              try {
                resolve(JSON.parse(raw));
              } catch {
                resolve({});
              }
            });
          });
        }
        const req = shimReq(nodeReq, body);
        const res = shimRes(nodeRes);
        try {
          await handler4(req, res);
        } catch (err) {
          console.error("[api]", path, err.message);
          if (!res.headersSent) {
            nodeRes.writeHead(500, { "Content-Type": "application/json" });
            nodeRes.end(JSON.stringify({ error: err.message }));
          }
        }
      });
    }
  };
}
var vite_config_default = defineConfig({
  plugins: [react(), apiPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: { react: ["react", "react-dom"] }
      }
    }
  }
});
export {
  vite_config_default as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiYXBpL19saWIvZWxhc3RpYy5qcyIsICJhcGkvX2xpYi9lbWJlZC5qcyIsICJhcGkvX2xpYi9xdWVyeS1pbnRlbGxpZ2VuY2UuanMiLCAiYXBpL19saWIvY2xhc3NpZnkuanMiLCAiYXBpL19saWIvcmVyYW5rLmpzIiwgImFwaS9fbGliL3JhdGVsaW1pdC5qcyIsICJhcGkvX2xpYi9sb2dnZXIuanMiLCAiYXBpL19saWIvY29ubmVjdG9ycy5qcyIsICJhcGkvX2xpYi9ub3JtYWxpemUuanMiLCAiYXBpL19saWIvcmVzLWNvbXBhdC5qcyIsICJhcGkvX2xpYi9iaW9tZWRpY2FsLXBpcGVsaW5lLmpzIiwgImFwaS9zZWFyY2guanMiLCAiYXBpL3N1Z2dlc3QuanMiLCAiYXBpL2hlYWx0aC5qcyIsICJ2aXRlLmNvbmZpZy5qcyJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWJcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWIvZWxhc3RpYy5qc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vaG9tZS9wcm9qZWN0L2FwaS9fbGliL2VsYXN0aWMuanNcIjtpbXBvcnQgeyBDbGllbnQgfSBmcm9tICdAZWxhc3RpYy9lbGFzdGljc2VhcmNoJztcblxubGV0IF9jbGllbnQgPSBudWxsO1xuXG5leHBvcnQgZnVuY3Rpb24gZ2V0Q2xpZW50KCkge1xuICBpZiAoX2NsaWVudCkgcmV0dXJuIF9jbGllbnQ7XG5cbiAgY29uc3QgdXJsICAgID0gcHJvY2Vzcy5lbnYuRUxBU1RJQ19VUkw7XG4gIGNvbnN0IGFwaUtleSA9IHByb2Nlc3MuZW52LkVMQVNUSUNfQVBJX0tFWTtcblxuICBpZiAoIXVybCB8fCAhYXBpS2V5KSB7XG4gICAgdGhyb3cgbmV3IEVycm9yKCdFTEFTVElDX1VSTCBhbmQgRUxBU1RJQ19BUElfS0VZIG11c3QgYmUgc2V0Jyk7XG4gIH1cblxuICBfY2xpZW50ID0gbmV3IENsaWVudCh7XG4gICAgbm9kZTogdXJsLFxuICAgIGF1dGg6IHsgYXBpS2V5IH0sXG4gICAgcmVxdWVzdFRpbWVvdXQ6IDEwXzAwMCxcbiAgICBzbmlmZk9uU3RhcnQ6IGZhbHNlLFxuICB9KTtcblxuICByZXR1cm4gX2NsaWVudDtcbn1cblxuZXhwb3J0IGNvbnN0IElOREVYID0gJ3BhcGVyc192MSc7XG4iLCAiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWJcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWIvZW1iZWQuanNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL2hvbWUvcHJvamVjdC9hcGkvX2xpYi9lbWJlZC5qc1wiOy8vIFx1MjUwMFx1MjUwMCBFbWJlZGRpbmcgY2xpZW50IFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gVXNlcyBPcGVuQUkgdGV4dC1lbWJlZGRpbmctMy1zbWFsbCAoMTUzNiBkaW1zKSB0cnVuY2F0ZWQgdG8gMzg0LFxuLy8gb3IgZmFsbHMgYmFjayB0byBhIHplcm8gdmVjdG9yIGlmIG5vIEFQSSBrZXkgaXMgY29uZmlndXJlZC5cbi8vIFRoZSBFbGFzdGljc2VhcmNoIGluZGV4IHVzZXMgZGltczogMzg0LlxuXG5jb25zdCBFTUJFRF9ESU0gPSAzODQ7XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBlbWJlZFRleHQodGV4dCkge1xuICBjb25zdCBhcGlLZXkgPSBwcm9jZXNzLmVudi5PUEVOQUlfQVBJX0tFWTtcbiAgaWYgKCFhcGlLZXkpIHtcbiAgICAvLyBObyBlbWJlZGRpbmcgcHJvdmlkZXIgXHUyMDE0IHJldHVybiB6ZXJvIHZlY3RvciAobGV4aWNhbC1vbmx5IG1vZGUpXG4gICAgcmV0dXJuIG5ldyBBcnJheShFTUJFRF9ESU0pLmZpbGwoMCk7XG4gIH1cblxuICBjb25zdCBpbnB1dCA9IHRleHQuc2xpY2UoMCwgODE5Mik7IC8vIG1vZGVsIHRva2VuIGxpbWl0XG5cbiAgY29uc3QgcmVzID0gYXdhaXQgZmV0Y2goJ2h0dHBzOi8vYXBpLm9wZW5haS5jb20vdjEvZW1iZWRkaW5ncycsIHtcbiAgICBtZXRob2Q6ICdQT1NUJyxcbiAgICBoZWFkZXJzOiB7XG4gICAgICAnQ29udGVudC1UeXBlJzogJ2FwcGxpY2F0aW9uL2pzb24nLFxuICAgICAgQXV0aG9yaXphdGlvbjogYEJlYXJlciAke2FwaUtleX1gLFxuICAgIH0sXG4gICAgYm9keTogSlNPTi5zdHJpbmdpZnkoe1xuICAgICAgbW9kZWw6ICd0ZXh0LWVtYmVkZGluZy0zLXNtYWxsJyxcbiAgICAgIGlucHV0LFxuICAgICAgZGltZW5zaW9uczogRU1CRURfRElNLFxuICAgICAgZW5jb2RpbmdfZm9ybWF0OiAnZmxvYXQnLFxuICAgIH0pLFxuICB9KTtcblxuICBpZiAoIXJlcy5vaykge1xuICAgIGNvbnN0IGVyciA9IGF3YWl0IHJlcy50ZXh0KCk7XG4gICAgdGhyb3cgbmV3IEVycm9yKGBPcGVuQUkgZW1iZWQgZXJyb3IgJHtyZXMuc3RhdHVzfTogJHtlcnJ9YCk7XG4gIH1cblxuICBjb25zdCBkYXRhID0gYXdhaXQgcmVzLmpzb24oKTtcbiAgcmV0dXJuIGRhdGEuZGF0YVswXS5lbWJlZGRpbmc7XG59XG5cbi8vIEJhdGNoIGVtYmVkIFx1MjAxNCByZXNwZWN0cyBPcGVuQUkgcmF0ZSBsaW1pdHMgd2l0aCBzaW1wbGUgZGVsYXlcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBlbWJlZEJhdGNoKHRleHRzLCBkZWxheU1zID0gNjApIHtcbiAgY29uc3QgcmVzdWx0cyA9IFtdO1xuICBmb3IgKGNvbnN0IHRleHQgb2YgdGV4dHMpIHtcbiAgICByZXN1bHRzLnB1c2goYXdhaXQgZW1iZWRUZXh0KHRleHQpKTtcbiAgICBpZiAoZGVsYXlNcyA+IDApIGF3YWl0IG5ldyBQcm9taXNlKHIgPT4gc2V0VGltZW91dChyLCBkZWxheU1zKSk7XG4gIH1cbiAgcmV0dXJuIHJlc3VsdHM7XG59XG4iLCAiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWJcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWIvcXVlcnktaW50ZWxsaWdlbmNlLmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL3Byb2plY3QvYXBpL19saWIvcXVlcnktaW50ZWxsaWdlbmNlLmpzXCI7Ly8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4vLyBRVUVSWSBOT1JNQUxJWkFUSU9OIExBWUVSIChTdGVwIDEgb2YgcGlwZWxpbmUpXG4vL1xuLy8gRm9yIHF1ZXJpZXMgPiAxMiB3b3JkcyAoc2VudGVuY2VzIC8gcGFyYWdyYXBocyk6XG4vLyAgIFx1MjE5MiBTdHJpcCBuYXJyYXRpdmUgcGhyYXNpbmcgYW5kIGZpbGxlciBsYW5ndWFnZVxuLy8gICBcdTIxOTIgRXh0cmFjdCBjb3JlIHNjaWVudGlmaWMgLyBtZWNoYW5pc3RpYyAvIHBoYXJtYWNvbG9naWNhbCBjb25jZXB0cyBvbmx5XG4vLyAgIFx1MjE5MiBOZXZlciBzZWFyY2ggdGhlIHJhdyBzZW50ZW5jZVxuLy9cbi8vIEZvciBzaG9ydCBxdWVyaWVzIChcdTIyNjQgMTIgd29yZHMpOlxuLy8gICBcdTIxOTIgUGFzcyB0aHJvdWdoIHRvIHN5bm9ueW0gKyBjb25jZXB0IGV4cGFuc2lvbiBhcyBiZWZvcmVcbi8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuXG4vLyBOYXJyYXRpdmUgLyBmaWxsZXIgcGhyYXNlcyB0byBzdHJpcCBiZWZvcmUgY29uY2VwdCBleHRyYWN0aW9uXG5jb25zdCBOQVJSQVRJVkVfUEFUVEVSTlMgPSBbXG4gIC9cXGIoaSBhbSAobG9va2luZ3xzZWFyY2hpbmd8dHJ5aW5nKSAoZm9yfHRvIGZpbmQpPylcXGIvZ2ksXG4gIC9cXGIoY2FuIHlvdSAoZmluZHxzZWFyY2h8bG9vayB1cHxyZXRyaWV2ZXxnaXZlIG1lfHNob3cgbWV8aGVscCBtZSkpXFxiL2dpLFxuICAvXFxiKHBsZWFzZSAoZmluZHxzZWFyY2h8c2hvd3xnaXZlfHByb3ZpZGV8bGlzdHxyZXRyaWV2ZSkpXFxiL2dpLFxuICAvXFxiKHdoYXQgKGlzfGFyZXxkb2VzfGRvKSB0aGUgKGV2aWRlbmNlfHJlc2VhcmNofGxpdGVyYXR1cmV8c3R1ZGllc3xwYXBlcnN8ZGF0YSkpXFxiL2dpLFxuICAvXFxiKHRlbGwgbWUgKGFib3V0fHJlZ2FyZGluZykpXFxiL2dpLFxuICAvXFxiKHJlc2VhcmNoIChvbnxhYm91dHxyZWdhcmRpbmd8aW50bykpXFxiL2dpLFxuICAvXFxiKHBhcGVycz8gKG9ufGFib3V0fHJlZ2FyZGluZ3xyZWxhdGVkIHRvfGRpc2N1c3NpbmcpKVxcYi9naSxcbiAgL1xcYihzdHVkaWVzPyAob258YWJvdXR8cmVnYXJkaW5nfG9mfGV4YW1pbmluZ3xpbnZlc3RpZ2F0aW5nfGV4cGxvcmluZykpXFxiL2dpLFxuICAvXFxiKGxpdGVyYXR1cmUgKG9ufGFib3V0fHJlZ2FyZGluZykpXFxiL2dpLFxuICAvXFxiKGV2aWRlbmNlIChmb3J8dGhhdHxvZnxhYm91dHxyZWdhcmRpbmd8c3VwcG9ydGluZykpXFxiL2dpLFxuICAvXFxiKHRoZSAocm9sZXxlZmZlY3R8aW1wYWN0fGluZmx1ZW5jZXxmdW5jdGlvbikgb2YpXFxiL2dpLFxuICAvXFxiKGhvdyAoZG9lc3xkb3xjYW58aXN8YXJlKSlcXGIvZ2ksXG4gIC9cXGIod2hpY2ggKGNvbXBvdW5kcz98cGxhbnRzP3xoZXJicz98bW9sZWN1bGVzP3xkcnVncz8pKVxcYi9naSxcbiAgL1xcYih0aGF0IChjYW58Y291bGR8bWF5fG1pZ2h0fHdpbGx8d291bGR8aGFzfGhhdmUpKVxcYi9naSxcbiAgL1xcYihpbiAodGhlIGNvbnRleHQgb2Z8cmVsYXRpb24gdG98dGVybXMgb2Z8Y2FzZXMgb2Z8cGF0aWVudHMgd2l0aCkpXFxiL2dpLFxuICAvXFxiKHdpdGggKHJlZ2FyZCB0b3xyZXNwZWN0IHRvfHJlZmVyZW5jZSB0bykpXFxiL2dpLFxuICAvXFxiKHRocm91Z2ggKGF8dGhlfHRoZWlyfGl0cykpXFxiL2dpLFxuICAvXFxiKHZpYSAoYXx0aGV8dGhlaXJ8aXRzKSlcXGIvZ2ksXG4gIC9cXGIoYXMgKGF8YW58dGhlKSAocmVzdWx0fGNvbnNlcXVlbmNlfG1lY2hhbmlzbXxwYXRod2F5fGFwcHJvYWNofHN0cmF0ZWd5fHRvb2x8bWV0aG9kKSlcXGIvZ2ksXG4gIC9cXGIobXVsdGkudGFyZ2V0KGVkKT98bmV0d29yayBlcXVpbGlicml1bXxzeXN0ZW1zPyBhcHByb2FjaHxob2xpc3RpYyBhcHByb2FjaClcXGIvZ2ksXG4gIC9cXGIoZW1lcmdpbmcgKGV2aWRlbmNlfHJlc2VhcmNofGRhdGF8bGl0ZXJhdHVyZXxmaWVsZCkpXFxiL2dpLFxuICAvXFxiKGN1cnJlbnQobHkpPyAoa25vd258dW5kZXJzdG9vZHxlc3RhYmxpc2hlZHxyZWNvZ25pemVkKSlcXGIvZ2ksXG4gIC9cXGIodGhlcmUgKGlzfGFyZXxleGlzdHM/fGhhdmUgYmVlbikpXFxiL2dpLFxuICAvXFxiKGl0IChpc3xoYXMgYmVlbnx3YXMpIChrbm93bnxzaG93bnxkZW1vbnN0cmF0ZWR8cmVwb3J0ZWR8ZXN0YWJsaXNoZWR8Zm91bmQpKVxcYi9naSxcbl07XG5cbi8vIFNjaWVudGlmaWMgY29uY2VwdCB0ZXJtcyBcdTIwMTQgcHJlc2VydmVkIGR1cmluZyBleHRyYWN0aW9uXG5jb25zdCBTQ0lFTlRJRklDX0NPTkNFUFRfVEVSTVMgPSBuZXcgU2V0KFtcbiAgLy8gUGh5dG9jaGVtaXN0cnkgLyBib3RhbmljYWxzXG4gICdhbGthbG9pZCcsJ2ZsYXZvbm9pZCcsJ3RlcnBlbm9pZCcsJ3NhcG9uaW4nLCdwaGVub2xpYycsJ3BvbHlwaGVub2wnLCd0YW5uaW4nLFxuICAnYW50aG9jeWFuaW4nLCdjYXJvdGVub2lkJywnaXNvZmxhdm9uZScsJ2xpZ25hbicsJ3N0aWxiZW5lJywnY291bWFyaW4nLCdxdWlub25lJyxcbiAgJ2N1cmN1bWluJywncXVlcmNldGluJywncmVzdmVyYXRyb2wnLCdiZXJiZXJpbmUnLCdhcnRlbWlzaW5pbicsJ2VwaWdhbGxvY2F0ZWNoaW4nLFxuICAnc2lseW1hcmluJywnZ2luc2Vub3NpZGUnLCd3aXRoYW5vbGlkZScsJ3RoeW1vcXVpbm9uZScsJ3BpcGVyaW5lJywnZXVnZW5vbCcsXG4gICdjYW1wdG90aGVjaW4nLCd0YXhvbCcsJ3BhY2xpdGF4ZWwnLCd2aW5jcmlzdGluZScsJ2NvbGNoaWNpbmUnLCdtb3JwaGluZScsXG4gICdwaHl0b2NoZW1pY2FsJywnYm90YW5pY2FsJywncGxhbnQtZGVyaXZlZCcsJ25hdHVyYWwgcHJvZHVjdCcsJ2hlcmJhbCBleHRyYWN0JyxcbiAgJ2Vzc2VudGlhbCBvaWwnLCdwbGFudCBleHRyYWN0JywnbWVkaWNpbmFsIHBsYW50JywndHJhZGl0aW9uYWwgbWVkaWNpbmUnLFxuICAnZXRobm9waGFybWFjb2xvZ3knLCdwaGFybWFjb2dub3N5JywncGh5dG90aGVyYXB5JywnbnV0cmFjZXV0aWNhbCcsXG4gIC8vIE1lY2hhbmlzbSAvIHBoYXJtYWNvbG9neVxuICAncGhhcm1hY29raW5ldGljJywnYmlvYXZhaWxhYmlsaXR5JywncGhhcm1hY29keW5hbWljJywncGhhcm1hY29sb2d5JyxcbiAgJ2FudGktaW5mbGFtbWF0b3J5JywnYW50aW94aWRhbnQnLCdhbnRpY2FuY2VyJywnYW50aW1pY3JvYmlhbCcsJ2FudGl2aXJhbCcsXG4gICduZXVyb3Byb3RlY3RpdmUnLCdoZXBhdG9wcm90ZWN0aXZlJywnY2FyZGlvcHJvdGVjdGl2ZScsJ2ltbXVub21vZHVsYXRvcnknLFxuICAnYXBvcHRvc2lzJywnYXV0b3BoYWd5JywnYW5naW9nZW5lc2lzJywnbWV0YXN0YXNpcycsJ2N5dG90b3hpYycsXG4gICduZi1rYicsJ25mLVx1MDNCQWInLCdjb3gnLCd0bmYnLCdpbC02JywnaWwtMVx1MDNCMicsJ21hcGsnLCdwaTNrJywnYWt0JywnbXRvcicsXG4gICdyZWFjdGl2ZSBveHlnZW4gc3BlY2llcycsJ3JvcycsJ294aWRhdGl2ZSBzdHJlc3MnLCdmcmVlIHJhZGljYWwnLFxuICAnbWl0b2Nob25kcmlhbCcsJ2VuZG9wbGFzbWljIHJldGljdWx1bScsJ3Byb3RlYXNvbWUnLFxuICAncmVjZXB0b3InLCdhZ29uaXN0JywnYW50YWdvbmlzdCcsJ2luaGliaXRvcicsJ2luZHVjZXInLCd0cmFuc3BvcnRlcicsXG4gICdjeXA0NTAnLCdjeXAzYTQnLCdjeXAyYzknLCdwLWdseWNvcHJvdGVpbicsJ2VuenltZScsXG4gICdiaW9tYXJrZXInLCdjeXRva2luZScsJ2NoZW1va2luZScsJ2ludGVybGV1a2luJywnaW50ZXJmZXJvbicsXG4gIC8vIFN5c3RlbXMgYmlvbG9neSAvIG5ldHdvcmsgcGhhcm1hY29sb2d5XG4gICduZXR3b3JrIHBoYXJtYWNvbG9neScsJ3BvbHlwaGFybWFjb2xvZ3knLCdtdWx0aS10YXJnZXQnLCdzeXN0ZW1zIGJpb2xvZ3knLFxuICAnbW9sZWN1bGFyIGRvY2tpbmcnLCdtb2xlY3VsYXIgZHluYW1pY3MnLCdpbiBzaWxpY28nLCdjb21wdXRhdGlvbmFsJyxcbiAgJ3Byb3RlaW4tcHJvdGVpbiBpbnRlcmFjdGlvbicsJ2dlbmUgb250b2xvZ3knLCdrZWdnIHBhdGh3YXknLCdyZWFjdG9tZScsXG4gICdnZW5lIGV4cHJlc3Npb24nLCd0cmFuc2NyaXB0b21pY3MnLCdwcm90ZW9taWNzJywnbWV0YWJvbG9taWNzJywnbGlwaWRvbWljcycsXG4gIC8vIERpc2Vhc2UgYXJlYXNcbiAgJ2NhbmNlcicsJ3R1bW9yJywnY2FyY2lub21hJywnbmVvcGxhc20nLCdvbmNvbG9neScsJ2NoZW1vdGhlcmFweScsXG4gICdkaWFiZXRlcycsJ2luc3VsaW4nLCdnbHVjb3NlJywnaHlwZXJnbHljZW1pYScsJ21ldGFib2xpYyBzeW5kcm9tZScsXG4gICdpbmZsYW1tYXRpb24nLCdhcnRocml0aXMnLCdzZXBzaXMnLCduZXVyb2luZmxhbW1hdGlvbicsXG4gICdhbHpoZWltZXInLCdwYXJraW5zb24nLCdkZW1lbnRpYScsJ25ldXJvZGVnZW5lcmF0aW9uJyxcbiAgJ2NhcmRpb3Zhc2N1bGFyJywnaHlwZXJ0ZW5zaW9uJywnYXRoZXJvc2NsZXJvc2lzJywnaXNjaGVtaWEnLFxuICAnaW5mZWN0aW9uJywnYW50aW1pY3JvYmlhbCcsJ2FudGliaW90aWMnLCdhbnRpZnVuZ2FsJyxcbiAgJ2xpdmVyJywnaGVwYXRpYycsJ2hlcGF0b3Byb3RlY3RpdmUnLCdjaXJyaG9zaXMnLCdmaWJyb3NpcycsXG4gIC8vIEZvcm11bGF0aW9uIC8gZGVsaXZlcnlcbiAgJ25hbm9wYXJ0aWNsZScsJ2xpcG9zb21lJywnbmFub2VtdWxzaW9uJywnbWljZWxsZScsJ2h5ZHJvZ2VsJywnbmFub2Zvcm11bGF0aW9uJyxcbiAgJ2RydWcgZGVsaXZlcnknLCdjb250cm9sbGVkIHJlbGVhc2UnLCdlbmNhcHN1bGF0aW9uJywnYmlvZmlsbScsXG4gIC8vIEdlbmUgc3ltYm9scyAvIG9uY29nZW5lcyAobG93ZXJjYXNlIFx1MjAxNCBtYXRjaGluZyBpcyBjYXNlLWluc2Vuc2l0aXZlKVxuICAna3JhcycsJ2VnZnInLCdoZXIyJywnZXJiYjInLCdicmFmJywnYWxrJywnbWV0Jywncm9zMScsJ3JldCcsJ250cmsnLFxuICAndHA1MycsJ2JyY2ExJywnYnJjYTInLCdwdGVuJywncmIxJywnYXBjJywndmhsJywnY2RoMScsJ3NtYWQ0Jywnc3RrMTEnLFxuICAnbXljJywnbnJhcycsJ2hyYXMnLCdrcmFzJywnamFrMicsJ3N0YXQzJywnY3RubmIxJywnbm90Y2gxJywnZmJ4dzcnLFxuICAnYWJsMScsJ2Jjci1hYmwnLCdwbWwtcmFyYScsJ25wbTEnLCdmbHQzJywnZG5tdDNhJywndGV0MicsJ2lkaDEnLCdpZGgyJyxcbiAgLy8gTWV0YWJvbGljIGVuenltZXMgLyBDWVAgZmFtaWx5XG4gICdjeXAzYTQnLCdjeXAyZDYnLCdjeXAyYzknLCdjeXAyYzE5JywnY3lwMWEyJywnY3lwMmI2JywnY3lwMmUxJywnY3lwMmE2JyxcbiAgJ2N5cDQ1MCcsJ3VndDFhMScsJ3VndDJiNycsJ3N1bHQxYTEnLCduYXQyJywndHBtdCcsJ2RweWQnLCdjb210JyxcbiAgJ21hby1hJywnbWFvLWInLCdhbGRoJywnYWRoJywnZ3N0Jywnbm9zJywnY294LTInLCdjb3gtMScsXG4gIC8vIFRyYW5zcG9ydGVycyAvIG1lbWJyYW5lIHByb3RlaW5zXG4gICdhYmNiMScsJ2FiY2cyJywnYWJjYzEnLCdhYmNjMicsJ3NsY28xYjEnLCdzbGNvMWIzJywnc2xjMjJhMScsJ3NsYzIyYTInLFxuICAncC1nbHljb3Byb3RlaW4nLCdtZHIxJywnbXJwMScsJ21ycDInLCdiY3JwJywnb2F0cDFiMScsJ29hdHAxYjMnLFxuICAnb2N0MScsJ29jdDInLCdtYXRlMScsJ21hdGUyJywnb2F0MScsJ29hdDMnLCdlbnQxJywnY250MycsXG5dKTtcblxuLy8gRmlsbGVyIHdvcmRzIHRoYXQgYXJlIG5vdCBzY2llbnRpZmljIGNvbmNlcHRzXG5jb25zdCBDT05DRVBUX1NUT1BXT1JEUyA9IG5ldyBTZXQoW1xuICAnYScsJ2FuJywndGhlJywnaW4nLCdvbicsJ2F0Jywnb2YnLCdmb3InLCd0bycsJ2J5Jywnd2l0aCcsJ2FuZCcsJ29yJywnbm90JyxcbiAgJ2lzJywnYXJlJywnd2FzJywnd2VyZScsJ2JlJywnaGFzJywnaGF2ZScsJ2RvJywnZG9lcycsJ2RpZCcsJ3RoYXQnLCd0aGlzJyxcbiAgJ3Rob3NlJywndGhlc2UnLCdpdCcsJ2l0cycsJ2Fib3V0JywnZnJvbScsJ2JldHdlZW4nLCdhbW9uZycsXG4gICduZXcnLCdub3ZlbCcsJ3JlY2VudCcsJ2N1cnJlbnQnLCdwb3RlbnRpYWwnLCdwb3NzaWJsZScsJ3ZhcmlvdXMnLCdzZXZlcmFsJyxcbiAgJ2ltcG9ydGFudCcsJ3NpZ25pZmljYW50JywnbWFqb3InLCdrZXknLCdtYWluJywncHJpbWFyeScsJ3NlY29uZGFyeScsXG4gICdpbmNsdWRpbmcnLCdzdWNoJywnbWFueScsJ21vc3QnLCdzb21lJywnZmV3JywnbW9yZScsJ2xlc3MnLCd2ZXJ5JywncXVpdGUnLFxuICAnYWxzbycsJ3dlbGwnLCdldmVuJywnc3RpbGwnLCd5ZXQnLCdidXQnLCdob3dldmVyJywndGhlcmVmb3JlJywndGh1cycsXG4gICd3aGljaCcsJ3dobycsJ3doYXQnLCd3aGVyZScsJ3doZW4nLCdob3cnLCd3aHknLCdib3RoJywnZWl0aGVyJywnbmVpdGhlcicsXG4gICd0aGVpcicsJ3RoZW0nLCd0aGV5Jywnd2UnLCdvdXInLCd1cycsJ3lvdScsJ3lvdXInLCdoZScsJ3NoZScsJ2hpbScsJ2hlcicsXG4gICdzaG93Jywnc2hvd3MnLCdzaG93bicsJ2RlbW9uc3RyYXRlJywnZGVtb25zdHJhdGVzJywnZGVtb25zdHJhdGVkJyxcbiAgJ3N1Z2dlc3QnLCdzdWdnZXN0cycsJ3N1Z2dlc3RlZCcsJ2luZGljYXRlJywnaW5kaWNhdGVzJywnaW5kaWNhdGVkJyxcbiAgJ3Jlc3VsdCcsJ3Jlc3VsdHMnLCdyZXN1bHRlZCcsJ2ZpbmQnLCdmaW5kcycsJ2ZvdW5kJywncmVwb3J0JywncmVwb3J0cycsJ3JlcG9ydGVkJyxcbiAgJ2tub3duJywndW5rbm93bicsJ2NsZWFyJywndW5jbGVhcicsJ3JlbWFpbicsJ3JlbWFpbnMnLCdyZW1haW5lZCcsXG4gICdkaWZmZXJlbnQnLCdzaW1pbGFyJywnc2FtZScsJ290aGVyJywnYW5vdGhlcicsJ2FkZGl0aW9uYWwnLCdmdXJ0aGVyJyxcbiAgJ2NvbXBvdW5kJywnY29tcG91bmRzJywnbW9sZWN1bGUnLCdtb2xlY3VsZXMnLCdzdWJzdGFuY2UnLCdzdWJzdGFuY2VzJyxcbiAgJ2FjdGl2aXR5JywnYWN0aXZpdGllcycsJ2FjdGlvbicsJ2FjdGlvbnMnLCdhYmlsaXR5JywnYWJpbGl0aWVzJyxcbiAgJ2xldmVsJywnbGV2ZWxzJywnYW1vdW50JywnYW1vdW50cycsJ2NvbmNlbnRyYXRpb24nLCdjb25jZW50cmF0aW9ucycsXG4gICdtb2RlbCcsJ21vZGVscycsJ3N5c3RlbScsJ3N5c3RlbXMnLCdwcm9jZXNzJywncHJvY2Vzc2VzJywncGF0aHdheScsJ3BhdGh3YXlzJyxcbiAgJ3R5cGUnLCd0eXBlcycsJ2Zvcm0nLCdmb3JtcycsJ2dyb3VwJywnZ3JvdXBzJywnY2xhc3MnLCdjbGFzc2VzJyxcbl0pO1xuXG4vLyBHZW5lIHN5bWJvbCBwYXR0ZXJuIFx1MjAxNCBtYXRjaGVzIHN0YW5kYXJkIEhHTkMgc3ltYm9sczpcbi8vICAgMi02IHVwcGVyY2FzZSBsZXR0ZXJzIG9wdGlvbmFsbHkgZm9sbG93ZWQgYnkgZGlnaXRzL2xldHRlcnMgKGUuZy4gS1JBUywgRUdGUiwgQ1lQM0E0LCBBQkNCMSlcbi8vICAgQWxzbyBtYXRjaGVzIGxvd2VyY2FzZSBlcXVpdmFsZW50cyB1c2VkIGluIHRleHRcbmNvbnN0IEdFTkVfU1lNQk9MX1BBVFRFUk4gPSAvXFxiKFtBLVpdezIsNn1cXGQqW0EtWjAtOV0qKVxcYi9nO1xuXG4vLyBFeHRyYWN0IGNvcmUgc2NpZW50aWZpYyBjb25jZXB0cyBmcm9tIGEgbG9uZy9zZW50ZW5jZSBxdWVyeVxuZXhwb3J0IGZ1bmN0aW9uIGV4dHJhY3RDb3JlQ29uY2VwdHMocmF3KSB7XG4gIGxldCB0ZXh0ID0gcmF3LnRyaW0oKTtcblxuICAvLyBTdHJpcCBuYXJyYXRpdmUgcGhyYXNlc1xuICBmb3IgKGNvbnN0IHBhdHRlcm4gb2YgTkFSUkFUSVZFX1BBVFRFUk5TKSB7XG4gICAgdGV4dCA9IHRleHQucmVwbGFjZShwYXR0ZXJuLCAnICcpO1xuICB9XG5cbiAgLy8gVG9rZW5pemUgXHUyMDE0IHByZXNlcnZlIGh5cGhlbmF0ZWQgYW5kIHNsYXNoLXNlcGFyYXRlZCB0ZXJtc1xuICBjb25zdCB0b2tlbnMgPSB0ZXh0XG4gICAgLnRvTG93ZXJDYXNlKClcbiAgICAucmVwbGFjZSgvW15cXHdcXHNcXC1cXC9dL2csICcgJylcbiAgICAuc3BsaXQoL1xccysvKVxuICAgIC5tYXAodCA9PiB0LnJlcGxhY2UoL15bLVxcL10rfFstXFwvXSskL2csICcnKSlcbiAgICAuZmlsdGVyKHQgPT4gdC5sZW5ndGggPj0gMyk7XG5cbiAgY29uc3QgY29uY2VwdHMgPSBbXTtcbiAgY29uc3Qgc2VlbiA9IG5ldyBTZXQoKTtcblxuICAvLyBQYXNzIDA6IHByZXNlcnZlIGdlbmUgc3ltYm9scyB2ZXJiYXRpbSBmcm9tIG9yaWdpbmFsIHRleHQgKGJlZm9yZSBsb3dlcmNhc2luZylcbiAgLy8gR2VuZSBzeW1ib2xzIGFyZSB0eXBpY2FsbHkgc2hvcnQgdXBwZXJjYXNlIGFuZCB3b3VsZCBiZSBtaXNzZWQgYnkgbGVuZ3RoIGZpbHRlcnNcbiAgY29uc3QgZ2VuZU1hdGNoZXMgPSBbLi4udGV4dC5tYXRjaEFsbChHRU5FX1NZTUJPTF9QQVRURVJOKV1cbiAgICAubWFwKG0gPT4gbVsxXS50b0xvd2VyQ2FzZSgpKTtcbiAgZm9yIChjb25zdCBzeW0gb2YgZ2VuZU1hdGNoZXMpIHtcbiAgICBpZiAoU0NJRU5USUZJQ19DT05DRVBUX1RFUk1TLmhhcyhzeW0pICYmICFzZWVuLmhhcyhzeW0pKSB7XG4gICAgICBjb25jZXB0cy5wdXNoKHN5bSk7XG4gICAgICBzZWVuLmFkZChzeW0pO1xuICAgIH1cbiAgfVxuXG4gIC8vIFBhc3MgMTogZXhhY3QgbWF0Y2hlcyB0byBrbm93biBzY2llbnRpZmljIHRlcm1zXG4gIGZvciAoY29uc3QgdG9rZW4gb2YgdG9rZW5zKSB7XG4gICAgaWYgKFNDSUVOVElGSUNfQ09OQ0VQVF9URVJNUy5oYXModG9rZW4pICYmICFzZWVuLmhhcyh0b2tlbikpIHtcbiAgICAgIGNvbmNlcHRzLnB1c2godG9rZW4pO1xuICAgICAgc2Vlbi5hZGQodG9rZW4pO1xuICAgIH1cbiAgfVxuXG4gIC8vIFBhc3MgMjogdG9rZW5zIG5vdCBpbiBzdG9wd29yZHMsIGxlbmd0aCBcdTIyNjUgNVxuICBmb3IgKGNvbnN0IHRva2VuIG9mIHRva2Vucykge1xuICAgIGlmICghc2Vlbi5oYXModG9rZW4pICYmICFDT05DRVBUX1NUT1BXT1JEUy5oYXModG9rZW4pICYmIHRva2VuLmxlbmd0aCA+PSA1KSB7XG4gICAgICBpZiAoIS9eKGFib3V0fGFmdGVyfGFsb25nfGFtb25nfGFwYXJ0fGJhc2VkfGJlaW5nfGJleW9uZHxicmluZ3xjYXJyeXxjYXVzZXxjb21lc3xkb2luZ3xnaXZlbnxnb2luZ3xoZW5jZXxsYXJnZXxsYXRlcnxsZWFkc3xsaWdodHxtYWtlc3xtZWFuc3xtaWdodHxuZWVkc3xvZnRlbnxvdGhlcnxwbGFjZXxwbGF5c3xxdWl0ZXxyYW5nZXxzaW5jZXxzbWFsbHx0YWtlbnx1bmRlcnx1bnRpbHx1c2FnZXx1c2luZ3x3aGVyZXx3aGljaHx3aGlsZXx3aG9zZXx3aWRlcnx3aXRoaW58d291bGQpJC8udGVzdCh0b2tlbikpIHtcbiAgICAgICAgY29uY2VwdHMucHVzaCh0b2tlbik7XG4gICAgICAgIHNlZW4uYWRkKHRva2VuKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICByZXR1cm4gY29uY2VwdHMuc2xpY2UoMCwgMTUpOyAvLyBjYXAgYXQgMTUgY29uY2VwdHNcbn1cblxuLy8gXHUyNTAwXHUyNTAwIFN5bm9ueW0gLyBleHBhbnNpb24gZGljdGlvbmFyeSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmNvbnN0IFNZTk9OWU1TID0gbmV3IE1hcChbXG4gIC8vIENvbW1vbiBuYW1lcyBcdTIxOTIgc2NpZW50aWZpYyArIHJlbGF0ZWQgdGVybXNcbiAgW1wic3Qgam9obidzIHdvcnRcIiwgICAnSHlwZXJpY3VtIHBlcmZvcmF0dW0gaHlwZXJpY2luIGh5cGVyZm9yaW4nXSxcbiAgW1wic3QuIGpvaG4ncyB3b3J0XCIsICAnSHlwZXJpY3VtIHBlcmZvcmF0dW0gaHlwZXJpY2luIGh5cGVyZm9yaW4nXSxcbiAgWydoeXBlcmljdW0nLCAgICAgICAgJ0h5cGVyaWN1bSBwZXJmb3JhdHVtIGh5cGVyaWNpbiBoeXBlcmZvcmluJ10sXG4gIFsnZ2FybGljJywgICAgICAgICAgICdBbGxpdW0gc2F0aXZ1bSBhbGxpY2luIGFsbHlsIHN1bGZpZGUgb3JnYW5vc3VsZnVyJ10sXG4gIFsndHVybWVyaWMnLCAgICAgICAgICdDdXJjdW1hIGxvbmdhIGN1cmN1bWluIGN1cmN1bWlub2lkcyBkaWZlcnVsb3lsbWV0aGFuZSddLFxuICBbJ2dpbmdlcicsICAgICAgICAgICAnWmluZ2liZXIgb2ZmaWNpbmFsZSBnaW5nZXJvbCBzaG9nYW9sIHppbmdlcm9uZSddLFxuICBbJ2dyZWVuIHRlYScsICAgICAgICAnQ2FtZWxsaWEgc2luZW5zaXMgZXBpZ2FsbG9jYXRlY2hpbiBFR0NHIGNhdGVjaGluIHBvbHlwaGVub2wnXSxcbiAgWydibGFjayBzZWVkJywgICAgICAgJ05pZ2VsbGEgc2F0aXZhIHRoeW1vcXVpbm9uZSB0aHltb2h5ZHJvcXVpbm9uZSBjYXJ2YWNyb2wnXSxcbiAgWydibGFjayBjdW1pbicsICAgICAgJ05pZ2VsbGEgc2F0aXZhIHRoeW1vcXVpbm9uZSB0aHltb2h5ZHJvcXVpbm9uZSddLFxuICBbJ2dpbmtnbycsICAgICAgICAgICAnR2lua2dvIGJpbG9iYSBmbGF2b25vaWRzIHRlcnBlbm9pZHMgYmlsb2JhbGlkZSBnaW5rZ29saWRlcyddLFxuICBbJ2dpbnNlbmcnLCAgICAgICAgICAnUGFuYXggZ2luc2VuZyBnaW5zZW5vc2lkZXMgcGFuYXhhZGlvbCBzYXBvbmlucyddLFxuICBbJ2VjaGluYWNlYScsICAgICAgICAnRWNoaW5hY2VhIHB1cnB1cmVhIGFsa3lsYW1pZGVzIHBvbHlzYWNjaGFyaWRlcyBjaWNob3JpYyBhY2lkJ10sXG4gIFsnbWlsayB0aGlzdGxlJywgICAgICdTaWx5YnVtIG1hcmlhbnVtIHNpbHltYXJpbiBzaWx5YmluIGZsYXZvbm9saWduYW4nXSxcbiAgWyd2YWxlcmlhbicsICAgICAgICAgJ1ZhbGVyaWFuYSBvZmZpY2luYWxpcyB2YWxlcmVuaWMgYWNpZCBpc292YWxlcmljIHZhbGVyb3BldHJpYXRlcyddLFxuICBbJ2FzaHdhZ2FuZGhhJywgICAgICAnV2l0aGFuaWEgc29tbmlmZXJhIHdpdGhhbm9saWRlcyBhZGFwdG9nZW5zJ10sXG4gIFsnbW9yaW5nYScsICAgICAgICAgICdNb3JpbmdhIG9sZWlmZXJhIGlzb3RoaW9jeWFuYXRlcyBnbHVjb3Npbm9sYXRlcyBtb3JpbmdpbiddLFxuICBbJ3BvbWVncmFuYXRlJywgICAgICAnUHVuaWNhIGdyYW5hdHVtIHB1bmljYWxhZ2lucyBlbGxhZ2ljIGFjaWQgdXJvbGl0aGluJ10sXG4gIFsncmVzdmVyYXRyb2wnLCAgICAgICdyZXN2ZXJhdHJvbCBzdGlsYmVuZSBWaXRpcyB2aW5pZmVyYSBwb2x5cGhlbm9sIHNpcnR1aW4nXSxcbiAgWydxdWVyY2V0aW4nLCAgICAgICAgJ3F1ZXJjZXRpbiBmbGF2b25vbCBiaW9hdmFpbGFiaWxpdHkgcG9seXBoZW5vbCBhbnRpLWluZmxhbW1hdG9yeSddLFxuICBbJ2N1cmN1bWluJywgICAgICAgICAnY3VyY3VtaW4gQ3VyY3VtYSBsb25nYSBhbnRpLWluZmxhbW1hdG9yeSBORi1rQiB0dXJtZXJpYyddLFxuICBbJ2FydGVtaXNpbmluJywgICAgICAnYXJ0ZW1pc2luaW4gQXJ0ZW1pc2lhIGFubnVhIGFudGltYWxhcmlhbCBhcnRlc3VuYXRlIGFydGVtZXRoZXInXSxcbiAgWydjaW5uYW1vbicsICAgICAgICAgJ0Npbm5hbW9tdW0gdmVydW0gY2lubmFtYWxkZWh5ZGUgY2lubmFtaWMgYWNpZCBjYXNzaWEnXSxcbiAgWydsaWNvcmljZScsICAgICAgICAgJ0dseWN5cnJoaXphIGdsYWJyYSBnbHljeXJyaGl6aW4gZ2x5Y3lycmhpemluaWMgYWNpZCddLFxuICBbJ2VsZGVyYmVycnknLCAgICAgICAnU2FtYnVjdXMgbmlncmEgYW50aG9jeWFuaW5zIGZsYXZvbm9pZHMgaW1tdW5vc3RpbXVsYW50J10sXG4gIFsnYmVyYmVyaW5lJywgICAgICAgICdiZXJiZXJpbmUgQmVyYmVyaXMgYWxrYWxvaWQgaXNvcXVpbm9saW5lIGFudGktZGlhYmV0aWMnXSxcbiAgWydjb2xjaGljaW5lJywgICAgICAgJ2NvbGNoaWNpbmUgQ29sY2hpY3VtIGF1dHVtbmFsZSBhbGthbG9pZCBnb3V0J10sXG4gIFsndGF4b2wnLCAgICAgICAgICAgICdwYWNsaXRheGVsIFRheHVzIGJyZXZpZm9saWEgdGF4YW5lIGFudGljYW5jZXInXSxcbiAgWyd2aW5jcmlzdGluZScsICAgICAgJ3ZpbmNyaXN0aW5lIENhdGhhcmFudGh1cyByb3NldXMgdmluY2EgYWxrYWxvaWQgY2hlbW90aGVyYXB5J10sXG4gIC8vIERydWcgaW50ZXJhY3Rpb24gdGVybXNcbiAgWydpbnRlcmFjdGlvbicsICAgICAgJ2RydWcgaW50ZXJhY3Rpb24gcGhhcm1hY29raW5ldGljIGhlcmItZHJ1ZyBDWVAgZW56eW1lJ10sXG4gIFsnaGVyYiBkcnVnJywgICAgICAgICdoZXJiLWRydWcgaW50ZXJhY3Rpb24gcGhhcm1hY29raW5ldGljIGluaGliaXRvciBpbmR1Y2VyJ10sXG4gIFsnd2FyZmFyaW4nLCAgICAgICAgICd3YXJmYXJpbiBhbnRpY29hZ3VsYW50IGJsZWVkaW5nIElOUiBjb3VtYXJpbiBhbnRpcGxhdGVsZXQnXSxcbiAgLy8gU3R1ZHkgZGVzaWduIGFiYnJldmlhdGlvbnNcbiAgWydyY3QnLCAgICAgICAgICAgICAgJ3JhbmRvbWl6ZWQgY29udHJvbGxlZCB0cmlhbCBwbGFjZWJvLWNvbnRyb2xsZWQgZG91YmxlLWJsaW5kJ10sXG4gIFsnc3InLCAgICAgICAgICAgICAgICdzeXN0ZW1hdGljIHJldmlldyBtZXRhLWFuYWx5c2lzIGV2aWRlbmNlIHN5bnRoZXNpcyddLFxuICBbJ2NvcGQnLCAgICAgICAgICAgICAnY2hyb25pYyBvYnN0cnVjdGl2ZSBwdWxtb25hcnkgZGlzZWFzZSBicm9uY2hpdGlzIGVtcGh5c2VtYSddLFxuICBbJ3QyZG0nLCAgICAgICAgICAgICAndHlwZSAyIGRpYWJldGVzIG1lbGxpdHVzIGluc3VsaW4gcmVzaXN0YW5jZSBoeXBlcmdseWNlbWlhJ10sXG4gIFsnY3ZkJywgICAgICAgICAgICAgICdjYXJkaW92YXNjdWxhciBkaXNlYXNlIGhlYXJ0IGZhaWx1cmUgY29yb25hcnkgYXJ0ZXJ5IGRpc2Vhc2UnXSxcbiAgWydodG4nLCAgICAgICAgICAgICAgJ2h5cGVydGVuc2lvbiBoaWdoIGJsb29kIHByZXNzdXJlIGFudGloeXBlcnRlbnNpdmUnXSxcbiAgWydpYmQnLCAgICAgICAgICAgICAgJ2luZmxhbW1hdG9yeSBib3dlbCBkaXNlYXNlIENyb2huIGNvbGl0aXMnXSxcbiAgLy8gTWVjaGFuaXNtIHRlcm1zXG4gIFsnYW50aS1pbmZsYW1tYXRvcnknLCdhbnRpLWluZmxhbW1hdG9yeSBhbnRpLWluZmxhbW1hdGlvbiBDT1ggcHJvc3RhZ2xhbmRpbiBORi1rQiBjeXRva2luZSddLFxuICBbJ2FudGlveGlkYW50JywgICAgICAnYW50aW94aWRhbnQgcmVhY3RpdmUgb3h5Z2VuIHNwZWNpZXMgUk9TIGZyZWUgcmFkaWNhbCBzdXBlcm94aWRlJ10sXG4gIFsnYW50aWNhbmNlcicsICAgICAgICdhbnRpY2FuY2VyIGFudGl0dW1vciBjeXRvdG94aWMgYXBvcHRvc2lzIGNhbmNlciB0dW1vciddLFxuICBbJ2FudGltaWNyb2JpYWwnLCAgICAnYW50aW1pY3JvYmlhbCBhbnRpYmFjdGVyaWFsIGFudGlmdW5nYWwgTUlDIGJhY3RlcmljaWRhbCddLFxuICBbJ2FudGl2aXJhbCcsICAgICAgICAnYW50aXZpcmFsIGFudGl2aXJ1cyB2aXJhbCBpbmhpYml0aW9uIHJlcGxpY2F0aW9uJ10sXG5dKTtcblxuLy8gXHUyNTAwXHUyNTAwIFN0b3B3b3JkcyB0byByZW1vdmUgZnJvbSBrZXktdGVybSBleHRyYWN0aW9uIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuY29uc3QgU1RPUFdPUkRTID0gbmV3IFNldChbXG4gICdhJywnYW4nLCd0aGUnLCdpbicsJ29uJywnYXQnLCdvZicsJ2ZvcicsJ3RvJywnYnknLCd3aXRoJyxcbiAgJ2FuZCcsJ29yJywnbm90JywnaXMnLCdhcmUnLCd3YXMnLCd3ZXJlJywnYmUnLCdoYXMnLCdoYXZlJyxcbiAgJ2RvJywnZG9lcycsJ2RpZCcsJ3RoYXQnLCd0aGlzJywndGhvc2UnLCd0aGVzZScsJ2l0JywnaXRzJyxcbiAgJ2Fib3V0JywnZnJvbScsJ2JldHdlZW4nLCdhbW9uZycsJ3N0dWR5Jywnc3R1ZGllcycsJ3JldmlldycsXG4gICdlZmZlY3QnLCdlZmZlY3RzJywncm9sZScsJ3VzZScsJ3VzaW5nJywnYmFzZWQnLCdyZWxhdGVkJyxcbiAgJ25ldycsJ25vdmVsJywncmVjZW50JywnY3VycmVudCcsJ3BvdGVudGlhbCcsJ3Bvc3NpYmxlJyxcbiAgJ2h1bWFuJywncGF0aWVudCcsJ3BhdGllbnRzJywnY2xpbmljYWwnLCdjbGluaWNhbCB0cmlhbCcsXG4gICd0cmVhdG1lbnQnLCd0aGVyYXB5JywndGhlcmFwZXV0aWMnLCd2ZXJzdXMnLCdjb21wYXJlZCcsXG5dKTtcblxuLy8gXHUyNTAwXHUyNTAwIENvbmNlcHQgZXhwYW5zaW9uIG1hcCBcdTIwMTQgZXhwYW5kcyBzaW5nbGUgY29uY2VwdCB0byByZWxhdGVkIGNsdXN0ZXIgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5jb25zdCBDT05DRVBUX0VYUEFOU0lPTlMgPSBuZXcgTWFwKFtcbiAgWydjYW5jZXInLCAgICAgICAnY2FuY2VyIHR1bW9yIG5lb3BsYXNtIGNhcmNpbm9tYSBtYWxpZ25hbnQgb25jb2xvZ3knXSxcbiAgWydkaWFiZXRlcycsICAgICAnZGlhYmV0ZXMgbWVsbGl0dXMgaW5zdWxpbiBnbHVjb3NlIGdseWNlbWljIGh5cGVyZ2x5Y2VtaWEnXSxcbiAgWydpbmZsYW1tYXRpb24nLCAnaW5mbGFtbWF0aW9uIGluZmxhbW1hdG9yeSBjeXRva2luZXMgVE5GIGludGVybGV1a2luIE5GLWtCJ10sXG4gIFsnaW5mZWN0aW9uJywgICAgJ2luZmVjdGlvbiBiYWN0ZXJpYWwgdmlyYWwgZnVuZ2FsIGFudGltaWNyb2JpYWwgYW50aWJpb3RpYyddLFxuICBbJ3BhaW4nLCAgICAgICAgICdwYWluIGFuYWxnZXNpYyBub2NpY2VwdGlvbiBhbnRpLW5vY2ljZXB0aXZlJ10sXG4gIFsnYW54aWV0eScsICAgICAgJ2FueGlldHkgYW54aW9seXRpYyBHQUJBIGJlbnpvZGlhemVwaW5lIHN0cmVzcyddLFxuICBbJ2RlcHJlc3Npb24nLCAgICdkZXByZXNzaW9uIGFudGlkZXByZXNzYW50IHNlcm90b25pbiBkb3BhbWluZSBTU1JJJ10sXG4gIFsnbGl2ZXInLCAgICAgICAgJ2xpdmVyIGhlcGF0aWMgaGVwYXRvcHJvdGVjdGl2ZSBoZXBhdG90b3hpY2l0eSBBTFQgQVNUJ10sXG4gIFsna2lkbmV5JywgICAgICAgJ2tpZG5leSByZW5hbCBuZXBocm90b3hpY2l0eSBjcmVhdGluaW5lIEdGUiddLFxuICBbJ2hlYXJ0JywgICAgICAgICdoZWFydCBjYXJkaWFjIGNhcmRpb3Byb3RlY3RpdmUgbXlvY2FyZGlhbCBpc2NoZW1pYSddLFxuICBbJ2FsemhlaW1lcicsICAgICdBbHpoZWltZXIgZGVtZW50aWEgbmV1cm9kZWdlbmVyYXRpb24gYW15bG9pZCB0YXUgY29nbml0aXZlJ10sXG4gIFsncGFya2luc29uJywgICAgJ1BhcmtpbnNvbiBkb3BhbWluZXJnaWMgbmV1cm9kZWdlbmVyYXRpb24gYWxwaGEtc3ludWNsZWluJ10sXG4gIFsnb2Jlc2l0eScsICAgICAgJ29iZXNpdHkgYWRpcG9zZSBhZGlwb2dlbmVzaXMgbGVwdGluIGFkaXBva2luZSBCTUkgbWV0YWJvbGljJ10sXG5dKTtcblxuLy8gXHUyNTAwXHUyNTAwIEludGVudCBkZXRlY3Rpb24gXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gZGV0ZWN0SW50ZW50KHF1ZXJ5KSB7XG4gIGNvbnN0IHEgPSBxdWVyeS50b0xvd2VyQ2FzZSgpO1xuICBpZiAoL2ludGVyYWN0aW9ufGhlcmIuZHJ1Z3xkcnVnLmRydWd8Y29tYmluZWR8Y29tYmluYXRpb24vaS50ZXN0KHEpKSByZXR1cm4gJ2ludGVyYWN0aW9uJztcbiAgaWYgKC9tZWNoYW5pc218cGF0aHdheXxzaWduYWxpbmd8bW9sZWN1bGFyfGhvdyBkb2VzfG1vZGUgb2YgYWN0aW9uL2kudGVzdChxKSkgcmV0dXJuICdtZWNoYW5pc20nO1xuICBpZiAoL2NsaW5pY2FsfHRyaWFsfHJjdHxwYXRpZW50fGh1bWFufGVmZmljYWN5fHNhZmV0eXxkb3NlL2kudGVzdChxKSkgcmV0dXJuICdjbGluaWNhbCc7XG4gIGlmICgvaW4gdml0cm98Y2VsbHxjeXRvdG94aWN8aWM1MHxpYyA1MC9pLnRlc3QocSkpIHJldHVybiAnaW5fdml0cm8nO1xuICBpZiAoL3Jldmlld3xvdmVydmlld3xzeXN0ZW1hdGljfG1ldGEvaS50ZXN0KHEpKSByZXR1cm4gJ3Jldmlldyc7XG4gIHJldHVybiAnZ2VuZXJhbCc7XG59XG5cbi8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuLy8gR0VORSBRVUVSWSBDTEFTU0lGSUVSIFx1MjAxNCBTVEVQUyAwXHUyMDEzNFxuLy9cbi8vIFNURVAgMDogU3RyaXAgZmlsbGVyIHdvcmRzLCBsb3dlcmNhc2UgZXZlcnl0aGluZyBleGNlcHQgZ2VuZSBzeW1ib2xzXG4vLyBTVEVQIDE6IEV4dHJhY3QgZ2VuZSBzeW1ib2xzIHZpYSBbQS1aMC05XXszLH0gcmVnZXhcbi8vIFNURVAgMjogQ2xhc3NpZnkgaW50byBvbmNvZ2VuZXMgLyBlbnp5bWVzIC8gdHJhbnNwb3J0ZXJzOyByZXF1aXJlIFx1MjI2NTIgZ3JvdXBzXG4vLyBTVEVQIDM6IEF1dG8tYWRkIGNvbnRleHQgdGVybXMgcGVyIGdyb3VwXG4vLyBTVEVQIDQ6IEJ1aWxkIGZpbmFsIHN0cnVjdHVyZWQgcXVlcnkgc3RyaW5nXG4vL1xuLy8gUmV0dXJucyBudWxsIGlmIG5vdCBhIGdlbmUgcXVlcnkgb3IgaW52YWxpZCAoPDIgZ3JvdXBzKS5cbi8vIFJldHVybnMgR2VuZVF1ZXJ5UmVzdWx0IGlmIHZhbGlkLlxuLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG5cbi8vIEZpbGxlciB3b3JkcyB0byBzdHJpcCBiZWZvcmUgZ2VuZSBleHRyYWN0aW9uIChTVEVQIDApXG5jb25zdCBHRU5FX0ZJTExFUl9XT1JEUyA9IG5ldyBTZXQoW1xuICAnZXZpZGVuY2UnLCdzdWdnZXN0cycsJ21heScsJ3JvbGUnLCdpbmRpY2F0ZXMnLCdzdHVkeScsJ2FuYWx5c2lzJywndGhhdCcsJ3doaWNoJyxcbiAgJ3RoZScsJ2EnLCdhbicsJ2luJywnb24nLCdvZicsJ2ZvcicsJ3RvJywnYnknLCd3aXRoJywnYW5kJywnb3InLCdub3QnLCdpcycsJ2FyZScsXG4gICd3YXMnLCd3ZXJlJywnaGFzJywnaGF2ZScsJ2JlJywnZG8nLCdkb2VzJywnZGlkJywnaXRzJywnaXQnLCd0aGlzJywndGhlc2UnLCd0aG9zZScsXG4gICdjb3VsZCcsJ3dvdWxkJywnc2hvdWxkJywnY2FuJywnd2lsbCcsJ2JlZW4nLCdiZWluZycsJ2VhY2gnLCdmcm9tJywnYWJvdXQnLFxuICAnc2hvdycsJ3Nob3dzJywnc2hvd24nLCdlZmZlY3QnLCdlZmZlY3RzJywnYXNzb2NpYXRlZCcsJ2ludm9sdmVkJywncmVsYXRlZCcsXG5dKTtcblxuLy8gS25vd24gZ2VuZS9lbnp5bWUvdHJhbnNwb3J0ZXIgc3ltYm9sIHJlZ2lzdHJ5IFx1MjAxNCBtYXBzIHN5bWJvbCBcdTIxOTIgZ3JvdXBcbi8vIE1pcnJvcnMgR0VORV9HUk9VUFMgaW4gYmlvbWVkaWNhbC1waXBlbGluZS5qcyBidXQga2V5ZWQgZm9yIE8oMSkgbG9va3VwXG5jb25zdCBHRU5FX1NZTUJPTF9SRUdJU1RSWSA9IG5ldyBNYXAoW1xuICAvLyBPbmNvZ2VuZXNcbiAgLi4uWydLUkFTJywnRUdGUicsJ0hFUjInLCdFUkJCMicsJ0JSQUYnLCdBTEsnLCdNRVQnLCdST1MxJywnUkVUJywnTlRSSycsXG4gICAgICAnVFA1MycsJ0JSQ0ExJywnQlJDQTInLCdQVEVOJywnUkIxJywnQVBDJywnVkhMJywnQ0RIMScsJ1NNQUQ0JywnU1RLMTEnLFxuICAgICAgJ01ZQycsJ05SQVMnLCdIUkFTJywnSkFLMicsJ1NUQVQzJywnQ1ROTkIxJywnTk9UQ0gxJywnRkJYVzcnLFxuICAgICAgJ0FCTDEnLCdOUE0xJywnRkxUMycsJ0ROTVQzQScsJ1RFVDInLCdJREgxJywnSURIMicsXG4gICAgICAnRVJCQjMnLCdFUkJCNCcsJ0ZHRlIxJywnRkdGUjInLCdGR0ZSMycsJ1BER0ZSQScsJ1BER0ZSQicsJ0tJVCcsXG4gICAgICAnQ0RLNCcsJ0NES04yQScsJ01ETTInLCdWRUdGQScsJ1NSQycsJ1JBQzEnLCdSSE9BJywnR0xJMScsXG4gIF0ubWFwKHMgPT4gW3MsICdvbmNvZ2VuZSddKSxcbiAgLy8gTWV0YWJvbGljIGVuenltZXNcbiAgLi4uWydDWVAzQTQnLCdDWVAyRDYnLCdDWVAyQzknLCdDWVAyQzE5JywnQ1lQMUEyJywnQ1lQMkI2JywnQ1lQMkUxJywnQ1lQMkE2JyxcbiAgICAgICdDWVA0NTAnLCdVR1QxQTEnLCdVR1QyQjcnLCdVR1QxQTknLCdTVUxUMUExJywnTkFUMicsJ1RQTVQnLCdEUFlEJywnQ09NVCcsXG4gICAgICAnTUFPQScsJ01BT0InLCdBTERIJywnQURIJywnR1NUJywnTk9TJywnQ09YMicsJ0NPWDEnLFxuICAgICAgJ0NZUDNBNScsJ0NZUDRGMicsJ0NZUDJKMicsJ1VHVDFBMycsJ1VHVDFBNCcsJ1VHVDJCMTUnLCdGTU8zJyxcbiAgICAgICdQT04xJywnQkNIRScsJ0NFUzEnLCdDRVMyJywnRVBIWDEnLCdOUU8xJywnSE1HQ1InLFxuICAgICAgJ0FNUEsnLCdQQVJQJywnSERBQycsJ0ROTVQnLCdFWkgyJyxcbiAgXS5tYXAocyA9PiBbcywgJ2VuenltZSddKSxcbiAgLy8gVHJhbnNwb3J0ZXJzXG4gIC4uLlsnQUJDQjEnLCdBQkNHMicsJ0FCQ0MxJywnQUJDQzInLCdBQkNDNCcsJ0FCQ0ExJywnQUJDQjQnLCdBQkNCMTEnLFxuICAgICAgJ1NMQ08xQjEnLCdTTENPMUIzJywnU0xDMjJBMScsJ1NMQzIyQTInLCdTTEMyMkE2JywnU0xDMjJBOCcsXG4gICAgICAnT0FUMScsJ09BVDMnLCdPQ1QxJywnT0NUMicsJ01BVEUxJywnTUFURTInLCdFTlQxJywnQ05UMycsXG4gICAgICAnUEVQVDEnLCdQRVBUMicsJ01DVDEnLCdNQ1Q0JywnTEFUMScsJ0FTQ1QyJywnR0xVVDEnLCdHTFVUNCcsXG4gICAgICAnTURSMScsJ01SUDEnLCdNUlAyJywnTVJQNCcsJ0JDUlAnLFxuICBdLm1hcChzID0+IFtzLCAndHJhbnNwb3J0ZXInXSksXG5dKTtcblxuLy8gQ29udGV4dCB0ZXJtcyBhZGRlZCBhdXRvbWF0aWNhbGx5IHBlciBncm91cCAoU1RFUCAzKVxuY29uc3QgR1JPVVBfQ09OVEVYVCA9IHtcbiAgb25jb2dlbmU6ICAgICdvbmNvZ2VuZSBtdXRhdGlvbiBjYW5jZXInLFxuICBlbnp5bWU6ICAgICAgJ2RydWcgbWV0YWJvbGlzbSBDWVAgZW56eW1lJyxcbiAgdHJhbnNwb3J0ZXI6ICdkcnVnIHRyYW5zcG9ydCBlZmZsdXggbWVtYnJhbmUnLFxufTtcbmNvbnN0IE1VTFRJX0dST1VQX0NPTlRFWFQgPSAncGhhcm1hY29nZW5vbWljcyc7XG5cbmV4cG9ydCBmdW5jdGlvbiBjbGFzc2lmeUdlbmVRdWVyeShyYXcpIHtcbiAgLy8gU1RFUCAwIFx1MjAxNCBwcmVzZXJ2ZSBnZW5lIHN5bWJvbHMgYmVmb3JlIGxvd2VyY2FzaW5nXG4gIC8vIEV4dHJhY3QgW0EtWjAtOV17Myx9IHRva2VucyBmcm9tIG9yaWdpbmFsIGNhc2VkIHRleHQgZmlyc3RcbiAgY29uc3QgcmF3VG9rZW5zID0gcmF3LnNwbGl0KC9cXHMrLyk7XG4gIGNvbnN0IHN5bWJvbENhbmRpZGF0ZXMgPSByYXdUb2tlbnNcbiAgICAubWFwKHQgPT4gdC5yZXBsYWNlKC9bXkEtWjAtOV0vZywgJycpKVxuICAgIC5maWx0ZXIodCA9PiAvXltBLVpdW0EtWjAtOV17Mix9JC8udGVzdCh0KSk7IC8vIG11c3Qgc3RhcnQgd2l0aCBsZXR0ZXIsIFx1MjI2NTMgY2hhcnNcblxuICAvLyBTVEVQIDEgXHUyMDE0IGNsYXNzaWZ5IGVhY2ggY2FuZGlkYXRlIGFnYWluc3QgcmVnaXN0cnlcbiAgY29uc3QgZ3JvdXBzID0geyBvbmNvZ2VuZTogW10sIGVuenltZTogW10sIHRyYW5zcG9ydGVyOiBbXSB9O1xuICBmb3IgKGNvbnN0IHN5bSBvZiBzeW1ib2xDYW5kaWRhdGVzKSB7XG4gICAgY29uc3QgZ3JvdXAgPSBHRU5FX1NZTUJPTF9SRUdJU1RSWS5nZXQoc3ltKTtcbiAgICBpZiAoZ3JvdXAgJiYgIWdyb3Vwc1tncm91cF0uaW5jbHVkZXMoc3ltKSkge1xuICAgICAgZ3JvdXBzW2dyb3VwXS5wdXNoKHN5bSk7XG4gICAgfVxuICB9XG5cbiAgY29uc3QgYWN0aXZlR3JvdXBzID0gT2JqZWN0LmVudHJpZXMoZ3JvdXBzKVxuICAgIC5maWx0ZXIoKFssIHN5bXNdKSA9PiBzeW1zLmxlbmd0aCA+IDApXG4gICAgLm1hcCgoW2ddKSA9PiBnKTtcblxuICAvLyBOb3QgYSBnZW5lIHF1ZXJ5IGlmIG5vIHN5bWJvbHMgZm91bmRcbiAgaWYgKGFjdGl2ZUdyb3Vwcy5sZW5ndGggPT09IDApIHJldHVybiBudWxsO1xuXG4gIC8vIFNURVAgMiBcdTIwMTQgcmVxdWlyZSBcdTIyNjUyIGRpc3RpbmN0IGdyb3VwcyBmb3IgdmFsaWQgZ2VuZSBxdWVyeVxuICBjb25zdCBpc1ZhbGlkID0gYWN0aXZlR3JvdXBzLmxlbmd0aCA+PSAyO1xuXG4gIC8vIFNURVAgMyBcdTIwMTQgYnVpbGQgY29udGV4dCB0ZXJtc1xuICBjb25zdCBjb250ZXh0VGVybXMgPSBbXTtcbiAgZm9yIChjb25zdCBnIG9mIGFjdGl2ZUdyb3Vwcykge1xuICAgIGNvbnRleHRUZXJtcy5wdXNoKC4uLkdST1VQX0NPTlRFWFRbZ10uc3BsaXQoJyAnKSk7XG4gIH1cbiAgaWYgKGFjdGl2ZUdyb3Vwcy5sZW5ndGggPj0gMikge1xuICAgIGNvbnRleHRUZXJtcy5wdXNoKE1VTFRJX0dST1VQX0NPTlRFWFQpO1xuICB9XG5cbiAgLy8gU1RFUCA0IFx1MjAxNCBidWlsZCBmaW5hbCBxdWVyeVxuICBjb25zdCBhbGxTeW1ib2xzID0gYWN0aXZlR3JvdXBzLmZsYXRNYXAoZyA9PiBncm91cHNbZ10pO1xuICBjb25zdCBmaW5hbFF1ZXJ5ID0gWy4uLmFsbFN5bWJvbHMsIC4uLm5ldyBTZXQoY29udGV4dFRlcm1zKV0uam9pbignICcpO1xuXG4gIHJldHVybiB7XG4gICAgaXNHZW5lUXVlcnk6ICAgdHJ1ZSxcbiAgICBpc1ZhbGlkLFxuICAgIGdyb3VwcyxcbiAgICBhY3RpdmVHcm91cHMsXG4gICAgYWxsU3ltYm9scyxcbiAgICBjb250ZXh0VGVybXM6ICBbLi4ubmV3IFNldChjb250ZXh0VGVybXMpXSxcbiAgICBmaW5hbFF1ZXJ5LFxuICAgIC8vIGludmFsaWQgbWVzc2FnZSB3aGVuIDwyIGdyb3Vwc1xuICAgIGludmFsaWRSZWFzb246IGlzVmFsaWQgPyBudWxsIDogYE9ubHkgMSBnZW5lIGdyb3VwIGRldGVjdGVkICgke2FjdGl2ZUdyb3Vwc1swXX0pLiBSZXF1aXJlIFx1MjI2NTIgb2Y6IG9uY29nZW5lLCBlbnp5bWUsIHRyYW5zcG9ydGVyLmAsXG4gIH07XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBRdWVyeSBub3JtYWxpemF0aW9uIHBpcGVsaW5lIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZXhwb3J0IGZ1bmN0aW9uIG5vcm1hbGl6ZVF1ZXJ5KHJhdykge1xuICBjb25zdCB3b3JkQ291bnQgPSByYXcudHJpbSgpLnNwbGl0KC9cXHMrLykubGVuZ3RoO1xuICBjb25zdCBpc1NlbnRlbmNlID0gd29yZENvdW50ID4gMTI7XG5cbiAgLy8gXHUyNTAwXHUyNTAwIEdFTkUgUVVFUlkgUEFUSCAoU1RFUFMgMFx1MjAxMzQpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuICAvLyBDaGVjayBmaXJzdCBcdTIwMTQgZ2VuZSBzeW1ib2wgcXVlcmllcyBieXBhc3Mgc2VudGVuY2Ugbm9ybWFsaXphdGlvbiBlbnRpcmVseS5cbiAgLy8gVGhlIGdlbmUgY2xhc3NpZmllciBwcm9kdWNlcyBhIGNsZWFuLCBzdHJ1Y3R1cmVkIGZpbmFsIHF1ZXJ5LlxuICBjb25zdCBnZW5lQ2xhc3NpZmljYXRpb24gPSBjbGFzc2lmeUdlbmVRdWVyeShyYXcpO1xuICBpZiAoZ2VuZUNsYXNzaWZpY2F0aW9uPy5pc0dlbmVRdWVyeSAmJiBnZW5lQ2xhc3NpZmljYXRpb24uaXNWYWxpZCkge1xuICAgIGNvbnN0IGdxID0gZ2VuZUNsYXNzaWZpY2F0aW9uO1xuICAgIGNvbnN0IG5vcm1hbGl6ZWQgPSBncS5maW5hbFF1ZXJ5LnRvTG93ZXJDYXNlKCk7XG4gICAgY29uc3Qga2V5VGVybXMgPSBbLi4uZ3EuYWxsU3ltYm9scy5tYXAocyA9PiBzLnRvTG93ZXJDYXNlKCkpLCAuLi5ncS5jb250ZXh0VGVybXMubWFwKHMgPT4gcy50b0xvd2VyQ2FzZSgpKV07XG4gICAgY29uc3QgYWxsVGVybXMgPSBbLi4ubmV3IFNldChrZXlUZXJtcyldO1xuICAgIHJldHVybiB7XG4gICAgICBvcmlnaW5hbDogICAgICAgICAgIHJhdy50cmltKCksXG4gICAgICBub3JtYWxpemVkLFxuICAgICAga2V5VGVybXMsXG4gICAgICBhbGxUZXJtcyxcbiAgICAgIGludGVudDogICAgICAgICAgICAgJ21lY2hhbmlzbScsXG4gICAgICBleHBhbmRlZDogICAgICAgICAgIHRydWUsXG4gICAgICBjb25jZXB0RXh0cmFjdGVkOiAgIHRydWUsXG4gICAgICBleHRyYWN0ZWRRdWVyeTogICAgIGdxLmZpbmFsUXVlcnksXG4gICAgICBnZW5lQ2xhc3NpZmljYXRpb246IGdxLFxuICAgIH07XG4gIH1cblxuICAvLyBcdTI1MDBcdTI1MDAgU1RFUCAxOiBDb25jZXB0IGV4dHJhY3Rpb24gZm9yIGxvbmcgcXVlcmllcyBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbiAgLy8gRm9yY2UgY29uY2VwdCBleHRyYWN0aW9uIFx1MjAxNCBuZXZlciBzZWFyY2ggcmF3IHNlbnRlbmNlc1xuICBsZXQgd29ya2luZ1F1ZXJ5ID0gcmF3LnRyaW0oKTtcbiAgbGV0IGNvbmNlcHRFeHRyYWN0ZWQgPSBmYWxzZTtcblxuICBpZiAoaXNTZW50ZW5jZSkge1xuICAgIGNvbnN0IGNvbmNlcHRzID0gZXh0cmFjdENvcmVDb25jZXB0cyhyYXcpO1xuICAgIGlmIChjb25jZXB0cy5sZW5ndGggPj0gMikge1xuICAgICAgd29ya2luZ1F1ZXJ5ID0gY29uY2VwdHMuam9pbignICcpO1xuICAgICAgY29uY2VwdEV4dHJhY3RlZCA9IHRydWU7XG4gICAgfVxuICAgIC8vIElmIGV4dHJhY3Rpb24geWllbGRzIDwgMiBjb25jZXB0cywgZmFsbCB0aHJvdWdoIHRvIHN0YW5kYXJkIG5vcm1hbGl6YXRpb25cbiAgICAvLyAocXVlcnkgaXMgbG9uZyBidXQgbWF5IGJlIGEgbGlzdCBvZiB0ZXJtcywgbm90IGEgc2VudGVuY2UpXG4gIH1cblxuICBsZXQgcSA9IHdvcmtpbmdRdWVyeS50b0xvd2VyQ2FzZSgpO1xuXG4gIC8vIEFsd2F5cyBwcmVzZXJ2ZSB0aGUgb3JpZ2luYWwgd29ya2luZyB3b3JkcyBiZWZvcmUgc3lub255bSByZXBsYWNlbWVudFxuICBjb25zdCByYXdUb2tlbnMgPSB3b3JraW5nUXVlcnkudG9Mb3dlckNhc2UoKVxuICAgIC5zcGxpdCgvXFxzKy8pXG4gICAgLmZpbHRlcih3ID0+IHcubGVuZ3RoID4gMSlcbiAgICAubWFwKHcgPT4gdy5yZXBsYWNlKC9bXlxcdy1dL2csICcnKSk7XG5cbiAgLy8gQXBwbHkgc3lub255bSBleHBhbnNpb25zXG4gIGNvbnN0IGV4cGFuc2lvbnMgPSBbXTtcbiAgZm9yIChjb25zdCBba2V5LCBleHBhbnNpb25dIG9mIFNZTk9OWU1TKSB7XG4gICAgaWYgKHEuaW5jbHVkZXMoa2V5KSkge1xuICAgICAgcSA9IHEucmVwbGFjZShrZXksIGV4cGFuc2lvbik7XG4gICAgICBleHBhbnNpb25zLnB1c2goLi4uZXhwYW5zaW9uLnNwbGl0KCcgJykpO1xuICAgIH1cbiAgfVxuXG4gIC8vIEFwcGx5IGNvbmNlcHQgZXhwYW5zaW9uc1xuICBmb3IgKGNvbnN0IFtjb25jZXB0LCBjbHVzdGVyXSBvZiBDT05DRVBUX0VYUEFOU0lPTlMpIHtcbiAgICBpZiAocS5pbmNsdWRlcyhjb25jZXB0KSkge1xuICAgICAgZXhwYW5zaW9ucy5wdXNoKC4uLmNsdXN0ZXIuc3BsaXQoJyAnKSk7XG4gICAgfVxuICB9XG5cbiAgLy8gUmVtb3ZlIHN0b3B3b3JkcyBmcm9tIGluZGl2aWR1YWwgdG9rZW5zXG4gIGNvbnN0IHRva2VucyA9IHEuc3BsaXQoL1xccysvKS5maWx0ZXIodyA9PiB3Lmxlbmd0aCA+IDEgJiYgIVNUT1BXT1JEUy5oYXModykpO1xuICBjb25zdCBjbGVhbmVkID0gdG9rZW5zLmpvaW4oJyAnKTtcblxuICBjb25zdCBrZXlUZXJtcyA9IFsuLi5uZXcgU2V0KFtcbiAgICAuLi5yYXdUb2tlbnMuZmlsdGVyKHcgPT4gdy5sZW5ndGggPj0gMiAmJiAhU1RPUFdPUkRTLmhhcyh3KSksXG4gICAgLi4udG9rZW5zLmZpbHRlcih3ID0+IHcubGVuZ3RoID4gMyksXG4gIF0pXTtcblxuICBjb25zdCBhbGxUZXJtcyA9IFsuLi5uZXcgU2V0KFtcbiAgICAuLi5rZXlUZXJtcyxcbiAgICAuLi5leHBhbnNpb25zLmZpbHRlcih3ID0+IHcubGVuZ3RoID4gMiAmJiAhU1RPUFdPUkRTLmhhcyh3KSksXG4gIF0pXTtcblxuICByZXR1cm4ge1xuICAgIG9yaWdpbmFsOiAgICAgICAgICByYXcudHJpbSgpLFxuICAgIG5vcm1hbGl6ZWQ6ICAgICAgICBjbGVhbmVkLFxuICAgIGtleVRlcm1zLFxuICAgIGFsbFRlcm1zLFxuICAgIGludGVudDogICAgICAgICAgICBkZXRlY3RJbnRlbnQod29ya2luZ1F1ZXJ5KSxcbiAgICBleHBhbmRlZDogICAgICAgICAgZXhwYW5zaW9ucy5sZW5ndGggPiAwLFxuICAgIGNvbmNlcHRFeHRyYWN0ZWQsXG4gICAgZXh0cmFjdGVkUXVlcnk6ICAgIGNvbmNlcHRFeHRyYWN0ZWQgPyB3b3JraW5nUXVlcnkgOiBudWxsLFxuICB9O1xufVxuXG4vLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbi8vIFFVRVJZIERFQ09NUE9TSVRJT04gRU5HSU5FXG4vL1xuLy8gSWYgcXVlcnkgY29udGFpbnMgbXVsdGlwbGUgbWVjaGFuaXNtcyBcdTIxOTIgc3BsaXQgaW50byBpbmRlcGVuZGVudCBzdWJxdWVyaWVzLlxuLy8gSWYgcXVlcnkgaXMgYSBzZW50ZW5jZSBcdTIxOTIgY29udmVydCB0byBtdWx0aS1xdWVyeSBleHBhbnNpb24uXG4vL1xuLy8gR2VuZXJhdGVzOlxuLy8gICAxLiBDb3JlIHF1ZXJ5ICAgICAgICAgIChlbnRpdHkgdGVybXMgb25seSlcbi8vICAgMi4gTWVjaGFuaXNtIHN1YnF1ZXJpZXMgKGVudGl0eSArIGVhY2ggbWVjaGFuaXNtIGNsdXN0ZXIpXG4vLyAgIDMuIEVudGl0eS1tZWNoYW5pc20gY29tYmluYXRpb25zXG4vL1xuLy8gUmV0dXJucyBhcnJheSBvZiBxaS1zaGFwZWQgb2JqZWN0cy4gQ2FsbGVyIHJ1bnMgcmV0cmlldmFsIG9uIGVhY2ggaW5cbi8vIHBhcmFsbGVsLCBtZXJnZXMgcG9vbHMsIHRoZW4gZmVlZHMgaW50byBzaW5nbGUgcGlwZWxpbmUuXG4vLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcblxuLy8gTWVjaGFuaXNtIGNsdXN0ZXJzIFx1MjAxNCBzZW1hbnRpY2FsbHkgZ3JvdXBlZCBmb3Igc3VicXVlcnkgZ2VuZXJhdGlvbi5cbi8vIEVhY2ggY2x1c3RlcjogeyBsYWJlbCwgdGVybXNbXSB9IFx1MjAxNCB0ZXJtcyB1c2VkIHRvIGRldGVjdCBwcmVzZW5jZSBpbiBxdWVyeVxuLy8gYW5kIHRvIGJ1aWxkIGZvY3VzZWQgc3VicXVlcnkgc3RyaW5ncy5cbmNvbnN0IE1FQ0hBTklTTV9DTFVTVEVSUyA9IFtcbiAge1xuICAgIGxhYmVsOiAnYW50aS1pbmZsYW1tYXRvcnknLFxuICAgIHRlcm1zOiBbJ2FudGktaW5mbGFtbWF0b3J5JywnbmYta2InLCduZi1cdTAzQkFiJywnY294LTInLCdjb3gyJywncHJvc3RhZ2xhbmRpbicsXG4gICAgICAgICAgICAgJ3RuZicsJ2lsLTYnLCdpbC0xJywnY3l0b2tpbmUnLCdpbnRlcmxldWtpbicsJ25scnAzJywnaW5mbGFtbWFzb21lJyxcbiAgICAgICAgICAgICAnbmV1cm9pbmZsYW1tYXRpb24nLCdtaWNyb2dsaWEnLCdtYWNyb3BoYWdlJywnaW5mbGFtbWF0aW9uJ10sXG4gIH0sXG4gIHtcbiAgICBsYWJlbDogJ2FudGlveGlkYW50JyxcbiAgICB0ZXJtczogWydhbnRpb3hpZGFudCcsJ294aWRhdGl2ZSBzdHJlc3MnLCdyZWFjdGl2ZSBveHlnZW4gc3BlY2llcycsJ3JvcycsXG4gICAgICAgICAgICAgJ2ZyZWUgcmFkaWNhbCcsJ3N1cGVyb3hpZGUnLCdtYWxvbmRpYWxkZWh5ZGUnLCdtZGEnLCducmYyJyxcbiAgICAgICAgICAgICAnZ2x1dGF0aGlvbmUnLCdjYXRhbGFzZScsJ3N1cGVyb3hpZGUgZGlzbXV0YXNlJywnc29kJywnbGlwaWQgcGVyb3hpZGF0aW9uJ10sXG4gIH0sXG4gIHtcbiAgICBsYWJlbDogJ2Fwb3B0b3NpcycsXG4gICAgdGVybXM6IFsnYXBvcHRvc2lzJywnY2FzcGFzZScsJ2JjbC0yJywnYmF4JywnY3l0b2Nocm9tZSBjJywncDUzJywnY2VsbCBkZWF0aCcsXG4gICAgICAgICAgICAgJ3Byb2dyYW1tZWQgZGVhdGgnLCdtaXRvY2hvbmRyaWFsIHBhdGh3YXknLCdpbnRyaW5zaWMgcGF0aHdheScsXG4gICAgICAgICAgICAgJ2V4dHJpbnNpYyBwYXRod2F5JywnZGVhdGggcmVjZXB0b3InLCd0cmFpbCcsJ2ZhcyddLFxuICB9LFxuICB7XG4gICAgbGFiZWw6ICdhdXRvcGhhZ3knLFxuICAgIHRlcm1zOiBbJ2F1dG9waGFneScsJ2F1dG9waGFnaWMnLCdiZWNsaW4nLCdsYzMnLCdtdG9yJywnYXRnJywnbHlzb3NvbWUnLFxuICAgICAgICAgICAgICdtaXRvcGhhZ3knLCdzZWxlY3RpdmUgYXV0b3BoYWd5JywnYXV0b3BoYWdpYyBmbHV4J10sXG4gIH0sXG4gIHtcbiAgICBsYWJlbDogJ3Nlcm90b25lcmdpYycsXG4gICAgdGVybXM6IFsnc2Vyb3RvbmluJywnc2Vyb3RvbmVyZ2ljJywnNS1odCcsJzVodCcsJ3NzcmknLCdzZXJvdG9uaW4gdHJhbnNwb3J0ZXInLFxuICAgICAgICAgICAgICdzZXJ0Jywnc2Vyb3RvbmluIHJlY2VwdG9yJywndHJ5cHRvcGhhbicsJzUtaHlkcm94eXRyeXB0YW1pbmUnXSxcbiAgfSxcbiAge1xuICAgIGxhYmVsOiAnZG9wYW1pbmVyZ2ljJyxcbiAgICB0ZXJtczogWydkb3BhbWluZScsJ2RvcGFtaW5lcmdpYycsJ2QxJywnZDInLCdkb3BhbWluZSByZWNlcHRvcicsJ2RvcGFtaW5lIHRyYW5zcG9ydGVyJyxcbiAgICAgICAgICAgICAnZGF0JywndHlyb3NpbmUgaHlkcm94eWxhc2UnLCdsZXZvZG9wYScsJ2NhdGVjaG9sYW1pbmUnXSxcbiAgfSxcbiAge1xuICAgIGxhYmVsOiAnZ2FiYWVyZ2ljJyxcbiAgICB0ZXJtczogWydnYWJhJywnZ2FiYWVyZ2ljJywnZ2FiYSByZWNlcHRvcicsJ2dhYmFhJywnZ2FiYWInLCdiZW56b2RpYXplcGluZScsXG4gICAgICAgICAgICAgJ2dhYmEgdHJhbnNhbWluYXNlJywnZ2x1dGFtaWMgYWNpZCBkZWNhcmJveHlsYXNlJywnZ2FkJ10sXG4gIH0sXG4gIHtcbiAgICBsYWJlbDogJ25ldXJvdHJvcGhpYycsXG4gICAgdGVybXM6IFsnYmRuZicsJ25nZicsJ2dkbmYnLCduZXVyb3Ryb3BoaWMnLCduZXVyb3Ryb3BoaW4nLCd0cmsnLCdwNzVudHInLFxuICAgICAgICAgICAgICduZXVyb3BsYXN0aWNpdHknLCdzeW5hcHRpYyBwbGFzdGljaXR5JywnbG9uZy10ZXJtIHBvdGVudGlhdGlvbicsJ2x0cCcsXG4gICAgICAgICAgICAgJ2NyZWInLCduZXVyb3Byb3RlY3RpdmUnLCduZXVyb2dlbmVzaXMnXSxcbiAgfSxcbiAge1xuICAgIGxhYmVsOiAnbWl0b2Nob25kcmlhbCcsXG4gICAgdGVybXM6IFsnbWl0b2Nob25kcmlhbCBkeXNmdW5jdGlvbicsJ21pdG9jaG9uZHJpYScsJ2VsZWN0cm9uIHRyYW5zcG9ydCBjaGFpbicsXG4gICAgICAgICAgICAgJ2F0cCBzeW50aGVzaXMnLCdtZW1icmFuZSBwb3RlbnRpYWwnLCdtaXRvY2hvbmRyaWFsIG1lbWJyYW5lJyxcbiAgICAgICAgICAgICAnY29tcGxleCBpJywnY29tcGxleCBpaScsJ2NvbXBsZXggaWlpJywnY29tcGxleCBpdicsJ3Jlc3BpcmF0b3J5IGNoYWluJ10sXG4gIH0sXG4gIHtcbiAgICBsYWJlbDogJ3BpM2stYWt0LW10b3InLFxuICAgIHRlcm1zOiBbJ3BpM2snLCdha3QnLCdtdG9yJywncGhvc3Bob2lub3NpdGlkZScsJ3B0ZW4nLCdzNmsnLCc0ZWJwMScsXG4gICAgICAgICAgICAgJ3JhcGFteWNpbicsJ2luc3VsaW4gc2lnbmFsaW5nJywnaWdmJywnZ3Jvd3RoIGZhY3RvciByZWNlcHRvciddLFxuICB9LFxuICB7XG4gICAgbGFiZWw6ICdtYXBrJyxcbiAgICB0ZXJtczogWydtYXBrJywnZXJrJywnam5rJywncDM4JywncmFzJywncmFmJywnbWVrJywna2luYXNlIGNhc2NhZGUnLFxuICAgICAgICAgICAgICdzdHJlc3Mga2luYXNlJywnbWl0b2dlbi1hY3RpdmF0ZWQnXSxcbiAgfSxcbiAge1xuICAgIGxhYmVsOiAnYW50aWNhbmNlcicsXG4gICAgdGVybXM6IFsnYW50aWNhbmNlcicsJ2FudGl0dW1vcicsJ2N5dG90b3hpYycsJ2Fwb3B0b3NpcycsJ2NlbGwgY3ljbGUgYXJyZXN0JyxcbiAgICAgICAgICAgICAnYW5naW9nZW5lc2lzJywnbWV0YXN0YXNpcycsJ2ludmFzaW9uJywnbWlncmF0aW9uJywncHJvbGlmZXJhdGlvbicsXG4gICAgICAgICAgICAgJ3R1bW9yIHN1cHByZXNzb3InLCdvbmNvZ2VuZScsJ2NoZW1vdGhlcmFweScsJ2NhbmNlciddLFxuICB9LFxuICB7XG4gICAgbGFiZWw6ICdhbnRpbWljcm9iaWFsJyxcbiAgICB0ZXJtczogWydhbnRpbWljcm9iaWFsJywnYW50aWJhY3RlcmlhbCcsJ2FudGlmdW5nYWwnLCdhbnRpdmlyYWwnLCdtaWMnLFxuICAgICAgICAgICAgICdiYWN0ZXJpY2lkYWwnLCdiYWN0ZXJpb3N0YXRpYycsJ3BhdGhvZ2VuJywnYmlvZmlsbScsJ3Jlc2lzdGFuY2UnXSxcbiAgfSxcbiAge1xuICAgIGxhYmVsOiAncGhhcm1hY29raW5ldGljJyxcbiAgICB0ZXJtczogWydiaW9hdmFpbGFiaWxpdHknLCdwaGFybWFjb2tpbmV0aWMnLCdhYnNvcnB0aW9uJywnZGlzdHJpYnV0aW9uJyxcbiAgICAgICAgICAgICAnbWV0YWJvbGlzbScsJ2N5cDQ1MCcsJ2N5cDNhNCcsJ3AtZ2x5Y29wcm90ZWluJywnZmlyc3QgcGFzcycsXG4gICAgICAgICAgICAgJ2hhbGYtbGlmZScsJ2NsZWFyYW5jZScsJ2FkbWUnXSxcbiAgfSxcbiAge1xuICAgIGxhYmVsOiAnbWV0YWJvbGljJyxcbiAgICB0ZXJtczogWydpbnN1bGluIHJlc2lzdGFuY2UnLCdnbHVjb3NlJywnZ2x5Y29seXNpcycsJ2dsdWNvbmVvZ2VuZXNpcycsJ2FtcGsnLFxuICAgICAgICAgICAgICdnbHV0NCcsJ3BwYXInLCdmYXR0eSBhY2lkJywnbGlwb2dlbmVzaXMnLCdsaXBvbHlzaXMnLCdhZGlwb2dlbmVzaXMnLFxuICAgICAgICAgICAgICdkaWFiZXRlcycsJ29iZXNpdHknLCdtZXRhYm9saWMgc3luZHJvbWUnXSxcbiAgfSxcbl07XG5cbi8vIERldGVjdCB3aGljaCBtZWNoYW5pc20gY2x1c3RlcnMgYXJlIHByZXNlbnQgaW4gYSBub3JtYWxpemVkIHF1ZXJ5IHN0cmluZy5cbi8vIFVzZXMgd29yZC1ib3VuZGFyeSBtYXRjaGluZyB0byBhdm9pZCBzdWJzdHJpbmcgZmFsc2UgcG9zaXRpdmVzXG4vLyAoZS5nLiBcInJvc1wiIGluc2lkZSBcInByb3N0YWdsYW5kaW5cIiwgXCJpbFwiIGluc2lkZSBcImFsa2Fsb2lkXCIpLlxuZnVuY3Rpb24gZGV0ZWN0TWVjaGFuaXNtQ2x1c3RlcnMobm9ybWFsaXplZFRleHQpIHtcbiAgY29uc3QgdGV4dCA9ICcgJyArIG5vcm1hbGl6ZWRUZXh0LnRvTG93ZXJDYXNlKCkgKyAnICc7XG4gIHJldHVybiBNRUNIQU5JU01fQ0xVU1RFUlMuZmlsdGVyKGNsdXN0ZXIgPT5cbiAgICBjbHVzdGVyLnRlcm1zLnNvbWUodCA9PiB7XG4gICAgICAvLyBXcmFwIHRlcm0gaW4gbm9uLXdvcmQgYm91bmRhcmllcyAoc3BhY2VzIG9yIHN0YXJ0L2VuZClcbiAgICAgIGNvbnN0IGVzY2FwZWQgPSB0LnJlcGxhY2UoL1stL10vZywgJ1xcXFwkJicpO1xuICAgICAgcmV0dXJuIG5ldyBSZWdFeHAoYCg/PCFbXFxcXHctXSkke2VzY2FwZWR9KD8hW1xcXFx3LV0pYCwgJ2knKS50ZXN0KHRleHQpO1xuICAgIH0pXG4gICk7XG59XG5cbi8vIEJ1aWxkIGEgbWluaW1hbCBxaS1zaGFwZWQgb2JqZWN0IGZvciBhIHN1YnF1ZXJ5IHN0cmluZ1xuZnVuY3Rpb24gbWFrZVN1YlFpKHN1YlF1ZXJ5U3RyLCBwYXJlbnRRaSwgbGFiZWwpIHtcbiAgY29uc3Qgc3ViID0gbm9ybWFsaXplUXVlcnkoc3ViUXVlcnlTdHIpO1xuICByZXR1cm4ge1xuICAgIC4uLnN1YixcbiAgICAvLyBQcmVzZXJ2ZSBwYXJlbnQncyBvcmlnaW5hbCBmb3IgbG9nZ2luZy9jYWNoZSBwdXJwb3Nlc1xuICAgIF9wYXJlbnRPcmlnaW5hbDogcGFyZW50UWkub3JpZ2luYWwsXG4gICAgX3N1YnF1ZXJ5TGFiZWw6ICBsYWJlbCxcbiAgICAvLyBNZXJnZSBhbGxUZXJtcyBzbyBwb3N0LXJldHJpZXZhbCBwaXBlbGluZSBoYXMgdGhlIGZ1bGwgcGljdHVyZVxuICAgIGFsbFRlcm1zOiBbLi4ubmV3IFNldChbLi4uc3ViLmFsbFRlcm1zLCAuLi5wYXJlbnRRaS5hbGxUZXJtc10pXSxcbiAgfTtcbn1cblxuLy8gRXh0cmFjdCBlbnRpdHkgdG9rZW5zIGZyb20gYSBxaSAodGVybXMgTk9UIG1hdGNoaW5nIGFueSBtZWNoYW5pc20gY2x1c3RlciB0ZXJtKVxuZnVuY3Rpb24gZXh0cmFjdEVudGl0eVRva2VucyhxaSkge1xuICBjb25zdCBhbGxNZWNoYW5pc21UZXJtcyA9IG5ldyBTZXQoXG4gICAgTUVDSEFOSVNNX0NMVVNURVJTLmZsYXRNYXAoYyA9PiBjLnRlcm1zKVxuICApO1xuICByZXR1cm4gcWkua2V5VGVybXMuZmlsdGVyKHQgPT5cbiAgICAhYWxsTWVjaGFuaXNtVGVybXMuaGFzKHQudG9Mb3dlckNhc2UoKSkgJiYgdC5sZW5ndGggPj0gM1xuICApO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgTWFpbiBkZWNvbXBvc2l0aW9uIGZ1bmN0aW9uIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gUmV0dXJucyBhbiBhcnJheSBvZiBxaS1zaGFwZWQgb2JqZWN0cyAoc3VicXVlcmllcykgdG8gcnVuIHJldHJpZXZhbCBvbi5cbi8vIFJldHVybnMgW3FpXSB1bmNoYW5nZWQgKHNpbmdsZS1lbGVtZW50KSB3aGVuIGRlY29tcG9zaXRpb24gaXMgbm90IG5lZWRlZC5cbmV4cG9ydCBmdW5jdGlvbiBkZWNvbXBvc2VRdWVyeShxaSkge1xuICAvLyBEZXRlY3QgbWVjaGFuaXNtcyBmcm9tIGtleVRlcm1zIG9ubHkgKHByZS1leHBhbnNpb24pIHRvIGF2b2lkIGZhbHNlIG11bHRpLW1lY2hhbmlzbVxuICAvLyBzaWduYWxzIGludHJvZHVjZWQgYnkgc3lub255bSBleHBhbnNpb24gKGUuZy4gXCJhbnRpb3hpZGFudFwiIGFkZGVkIGZvciBcImFudGktaW5mbGFtbWF0b3J5XCIpXG4gIGNvbnN0IGtleVRleHQgICA9IHFpLmtleVRlcm1zLmpvaW4oJyAnKTtcbiAgY29uc3QgY2x1c3RlcnMgID0gZGV0ZWN0TWVjaGFuaXNtQ2x1c3RlcnMoa2V5VGV4dCk7XG4gIGNvbnN0IGVudGl0aWVzICA9IGV4dHJhY3RFbnRpdHlUb2tlbnMocWkpO1xuICBjb25zdCBpc1NlbnRlbmNlID0gcWkuY29uY2VwdEV4dHJhY3RlZDtcblxuICAvLyBEZWNvbXBvc2Ugd2hlbjogXHUyMjY1MiBtZWNoYW5pc20gY2x1c3RlcnMgZGV0ZWN0ZWQsIE9SIHNlbnRlbmNlIGlucHV0XG4gIGNvbnN0IHNob3VsZERlY29tcG9zZSA9IGNsdXN0ZXJzLmxlbmd0aCA+PSAyIHx8IGlzU2VudGVuY2U7XG4gIGlmICghc2hvdWxkRGVjb21wb3NlIHx8IGNsdXN0ZXJzLmxlbmd0aCA9PT0gMCkgcmV0dXJuIFtxaV07XG5cbiAgY29uc3Qgc3VicXVlcmllcyA9IFtdO1xuICBjb25zdCBzZWVuICAgICAgID0gbmV3IFNldCgpO1xuXG4gIGZ1bmN0aW9uIGFkZFN1YihzdHIsIGxhYmVsKSB7XG4gICAgY29uc3Qga2V5ID0gc3RyLnRyaW0oKS50b0xvd2VyQ2FzZSgpO1xuICAgIGlmIChzZWVuLmhhcyhrZXkpIHx8ICFrZXkpIHJldHVybjtcbiAgICBzZWVuLmFkZChrZXkpO1xuICAgIHN1YnF1ZXJpZXMucHVzaChtYWtlU3ViUWkoc3RyLnRyaW0oKSwgcWksIGxhYmVsKSk7XG4gIH1cblxuICAvLyAxLiBDb3JlIHF1ZXJ5IFx1MjAxNCBlbnRpdHkgdGVybXMgb25seSAobm8gbWVjaGFuaXNtcylcbiAgaWYgKGVudGl0aWVzLmxlbmd0aCA+IDApIHtcbiAgICBhZGRTdWIoZW50aXRpZXMuam9pbignICcpLCAnY29yZTplbnRpdGllcycpO1xuICB9XG5cbiAgLy8gMi4gRnVsbCBjb21iaW5lZCBxdWVyeSBcdTIwMTQgYWx3YXlzIGluY2x1ZGVkXG4gIGFkZFN1YihxaS5ub3JtYWxpemVkLCAnY29yZTpmdWxsJyk7XG5cbiAgLy8gMy4gT25lIHN1YnF1ZXJ5IHBlciBkZXRlY3RlZCBtZWNoYW5pc20gY2x1c3RlciAoZW50aXR5ICsgY2x1c3RlciBsYWJlbClcbiAgLy8gICAgQ2FwIGF0IDMgbWVjaGFuaXNtIHN1YnF1ZXJpZXMgdG8gY29udHJvbCBBUEkgYnVkZ2V0XG4gIGNvbnN0IG1lY2hTdWJzZXQgPSBjbHVzdGVycy5zbGljZSgwLCAzKTtcbiAgZm9yIChjb25zdCBjbHVzdGVyIG9mIG1lY2hTdWJzZXQpIHtcbiAgICBjb25zdCBlbnRpdHlQYXJ0ID0gZW50aXRpZXMuc2xpY2UoMCwgNCkuam9pbignICcpO1xuICAgIGNvbnN0IG1lY2hQYXJ0ICAgPSBjbHVzdGVyLmxhYmVsO1xuICAgIGNvbnN0IHN1YlN0ciAgICAgPSBlbnRpdHlQYXJ0XG4gICAgICA/IGAke2VudGl0eVBhcnR9ICR7bWVjaFBhcnR9YFxuICAgICAgOiBtZWNoUGFydDtcbiAgICBhZGRTdWIoc3ViU3RyLCBgbWVjaGFuaXNtOiR7Y2x1c3Rlci5sYWJlbH1gKTtcbiAgfVxuXG4gIC8vIDQuIEVudGl0eS1tZWNoYW5pc20gY29tYmluYXRpb25zIGZvciB0b3AgMiBjbHVzdGVyc1xuICBpZiAoZW50aXRpZXMubGVuZ3RoID4gMCAmJiBjbHVzdGVycy5sZW5ndGggPj0gMikge1xuICAgIGNvbnN0IHRvcDIgPSBjbHVzdGVycy5zbGljZSgwLCAyKTtcbiAgICBjb25zdCBlbnRpdHlTdHIgPSBlbnRpdGllcy5zbGljZSgwLCAzKS5qb2luKCcgJyk7XG4gICAgYWRkU3ViKFxuICAgICAgYCR7ZW50aXR5U3RyfSAke3RvcDJbMF0ubGFiZWx9ICR7dG9wMlsxXS5sYWJlbH1gLFxuICAgICAgYGNvbWJvOiR7dG9wMlswXS5sYWJlbH0rJHt0b3AyWzFdLmxhYmVsfWBcbiAgICApO1xuICB9XG5cbiAgLy8gQ2FwIHRvdGFsIHN1YnF1ZXJpZXMgYXQgNSB0byBzdGF5IHdpdGhpbiBBUEkgYnVkZ2V0XG4gIHJldHVybiBzdWJxdWVyaWVzLnNsaWNlKDAsIDUpO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgRG9tYWluIGJvb3N0IHdlaWdodHMgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgY29uc3QgRE9NQUlOX0JPT1NUID0ge1xuICAnUGhhcm1hY29nbm9zeSc6ICAgMS4yMCxcbiAgJ05hdHVyYWwgUHJvZHVjdHMnOiAxLjE1LFxuICAnUGh5dG9jaGVtaXN0cnknOiAgMS4xMCxcbiAgJ1BoYXJtYWNvbG9neSc6ICAgIDEuMDUsXG4gICdQaGFybWFjZXV0aWNzJzogICAxLjAsXG4gICdCaW9sb2d5JzogICAgICAgICAwLjk1LFxufTtcblxuLy8gXHUyNTAwXHUyNTAwIENvbnRlbnQtdHlwZSBwcmlvcml0eSB3ZWlnaHRzIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZXhwb3J0IGNvbnN0IENPTlRFTlRfVFlQRV9XRUlHSFQgPSB7XG4gICdHdWlkZWxpbmUnOiAgICAxLjMwLFxuICAnQ2xpbmljYWwgVHJpYWwnOiAxLjIwLFxuICAnTWV0YS1hbmFseXNpcyc6IDEuMjAsXG4gICdTeXN0ZW1hdGljIFJldmlldyc6IDEuMTUsXG4gICdSQ1QnOiAgICAgICAgICAxLjE1LFxuICAnQXJ0aWNsZSc6ICAgICAgMS4wLFxuICAnQm9vayBDaGFwdGVyJzogMC45MCxcbiAgJ1BhdGVudCc6ICAgICAgIDAuNzAsXG4gICdPdGhlcic6ICAgICAgICAwLjg1LFxufTtcbiIsICJjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZGlybmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvX2xpYlwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvX2xpYi9jbGFzc2lmeS5qc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vaG9tZS9wcm9qZWN0L2FwaS9fbGliL2NsYXNzaWZ5LmpzXCI7Ly8gXHUyNTAwXHUyNTAwIFN0dWR5IHR5cGUgY2xhc3NpZmljYXRpb24gXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5jb25zdCBTVFVEWV9UWVBFUyA9IFtcbiAgeyBwYXR0ZXJuOiAvbWV0YS4/YW5hbHkvaSwgICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiAnTWV0YS1hbmFseXNpcycsICAgICAgICAgICAgICAgbGV2ZWw6ICdBJyB9LFxuICB7IHBhdHRlcm46IC9zeXN0ZW1hdGljLj9yZXZpZXcvaSwgICAgICAgICAgICAgICAgIHR5cGU6ICdTeXN0ZW1hdGljIFJldmlldycsICAgICAgICAgICBsZXZlbDogJ0EnIH0sXG4gIHsgcGF0dGVybjogL1xcYnJjdFxcYnxyYW5kb21pemVkLnswLDEwfXRyaWFsfHJhbmRvbWlzZWQuezAsMTB9dHJpYWx8cmFuZG9taXplZCBjb250cm9sbGVkL2ksIHR5cGU6ICdSQ1QnLCBsZXZlbDogJ0EnIH0sXG4gIHsgcGF0dGVybjogL1xcYmNvaG9ydFxcYi9pLCAgICAgICAgICAgICAgICAgICAgICAgICB0eXBlOiAnQ29ob3J0IFN0dWR5JywgICAgICAgICAgICAgICAgbGV2ZWw6ICdCJyB9LFxuICB7IHBhdHRlcm46IC9jYXNlLmNvbnRyb2wvaSwgICAgICAgICAgICAgICAgICAgICAgIHR5cGU6ICdDYXNlLUNvbnRyb2wnLCAgICAgICAgICAgICAgICBsZXZlbDogJ0InIH0sXG4gIHsgcGF0dGVybjogL2Nhc2UgcmVwb3J0fGNhc2Ugc2VyaWVzL2ksICAgICAgICAgICAgdHlwZTogJ0Nhc2UgUmVwb3J0JywgICAgICAgICAgICAgICAgIGxldmVsOiAnQycgfSxcbiAgeyBwYXR0ZXJuOiAvaW4uP3ZpdHJvfGNlbGwgbGluZXxjZWxsIGN1bHR1cmV8Y2VsbC1iYXNlZC9pLCB0eXBlOiAnSW4gVml0cm8nLCAgICAgICAgICBsZXZlbDogJ0QnIH0sXG4gIHsgcGF0dGVybjogL1xcYmluIHZpdm9cXGJ8YW5pbWFsIG1vZGVsfHJhdCBtb2RlbHxtb3VzZSBtb2RlbHxtaWNlfG11cmluZXxyb2RlbnQvaSwgdHlwZTogJ0FuaW1hbCBTdHVkeScsIGxldmVsOiAnRCcgfSxcbiAgeyBwYXR0ZXJuOiAvcGhhcm1hY29raW5ldGljfGJpb2F2YWlsYWJpbGl0eXxBRE1FfGFic29ycHRpb258ZGlzdHJpYnV0aW9ufG1ldGFib2xpc20vaSwgdHlwZTogJ1BoYXJtYWNva2luZXRpYyBTdHVkeScsIGxldmVsOiAnRCcgfSxcbiAgeyBwYXR0ZXJuOiAvZm9ybXVsYXR8bmFub3BhcnRpY2xlfGxpcG9zb21lfG5hbm9jYXBzdWx8ZW5jYXBzdWxhdHxuYW5vZW11bC9pLCB0eXBlOiAnRm9ybXVsYXRpb24gU3R1ZHknLCBsZXZlbDogJ0QnIH0sXG4gIHsgcGF0dGVybjogL21lY2hhbmlzbXxtb2xlY3VsYXIgcGF0aHdheXxzaWduYWxpbmcgcGF0aHdheXxtb2xlY3VsYXIgZG9ja2luZy9pLCB0eXBlOiAnTWVjaGFuaXN0aWMgU3R1ZHknLCBsZXZlbDogJ0QnIH0sXG5dO1xuXG5jb25zdCBET01BSU5TID0gW1xuICB7IHBhdHRlcm46IC9waGFybWFjb2tpbmV0fGJpb2F2YWlsYWJpbGl0eXxBRE1FfGRydWcgbWV0YWJvbGlzbXxjeXRvY2hyb21lfENZUDQ1MC9pLCAgICBkb21haW46ICdQaGFybWFjb2xvZ3knIH0sXG4gIHsgcGF0dGVybjogL2Zvcm11bGF0fG5hbm9wYXJ0aWNsZXxsaXBvc29tZXx0YWJsZXR8Y2Fwc3VsZXxkcnVnIGRlbGl2ZXJ5fGNvbnRyb2xsZWQgcmVsZWFzZS9pLCBkb21haW46ICdQaGFybWFjZXV0aWNzJyB9LFxuICB7IHBhdHRlcm46IC9waHl0b2NoZW18YWxrYWxvaWR8Zmxhdm9ub2lkfHRlcnBlbm9pZHxwaGVub2xpY3xzYXBvbmlufHNlY29uZGFyeSBtZXRhYm9sL2ksIGRvbWFpbjogJ1BoeXRvY2hlbWlzdHJ5JyB9LFxuICB7IHBhdHRlcm46IC9ldGhub3BoYXJtYWNvbHxoZXJiYWwgbWVkaWNpbmV8bWVkaWNpbmFsIHBsYW50fHRyYWRpdGlvbmFsIG1lZGljaW5lfGZvbGsgbWVkaWNpbmUvaSwgZG9tYWluOiAnUGhhcm1hY29nbm9zeScgfSxcbiAgeyBwYXR0ZXJuOiAvbmF0dXJhbCBwcm9kdWN0fHBsYW50IGV4dHJhY3R8Ym90YW5pY2FsfHBsYW50LWRlcml2ZWR8cGh5dG9jb21wb3VuZC9pLCAgICAgZG9tYWluOiAnTmF0dXJhbCBQcm9kdWN0cycgfSxcbiAgeyBwYXR0ZXJuOiAvcGhhcm1hY29sfGFudGkuP2luZmxhbW18YW50aW94fGN5dG90b3hpY3xhbnRpLj9jYW5jZXJ8YW50aS4/bWljcm9iaWFsfGFudGkuP3ZpcmFsfHJlY2VwdG9yfGFnb25pc3R8YW50YWdvbmlzdC9pLCBkb21haW46ICdQaGFybWFjb2xvZ3knIH0sXG4gIHsgcGF0dGVybjogL21vbGVjdWxhciBiaW9sb2d5fGdlbmUgZXhwcmVzc2lvbnxwcm90ZWlufGVuenltZXxwYXRod2F5fHNpZ25hbGluZ3xnZW5vbWljfHByb3Rlb20vaSwgZG9tYWluOiAnQmlvbG9neScgfSxcbl07XG5cbi8vIEpvdXJuYWwgcXVhbGl0eSBsaXN0c1xuY29uc3QgSElHSF9JTVBBQ1RfSk9VUk5BTFMgPSBuZXcgU2V0KFtcbiAgJ25hdHVyZScsJ2xhbmNldCcsJ2phbWEnLCduZXcgZW5nbGFuZCBqb3VybmFsIG9mIG1lZGljaW5lJywnbmVqbScsJ3NjaWVuY2UnLCdjZWxsJyxcbiAgJ2JtaicsJ2FubmFscyBvZiBpbnRlcm5hbCBtZWRpY2luZScsJ2NpcmN1bGF0aW9uJywnam91cm5hbCBvZiBjbGluaWNhbCBvbmNvbG9neScsXG4gICdndXQnLCdoZXBhdG9sb2d5JywnZGlhYmV0ZXMgY2FyZScsJ2dhc3Ryb2VudGVyb2xvZ3knLCdibG9vZCcsJ2JyYWluJyxcbiAgJ2FubmFscyBvZiBvbmNvbG9neScsJ2V1cm9wZWFuIGhlYXJ0IGpvdXJuYWwnLCdqb3VybmFsIG9mIGhlcGF0b2xvZ3knLFxuICAnY2xpbmljYWwgaW5mZWN0aW91cyBkaXNlYXNlcycsJ2FtZXJpY2FuIGpvdXJuYWwgb2YgcmVzcGlyYXRvcnkgYW5kIGNyaXRpY2FsIGNhcmUgbWVkaWNpbmUnLFxuICAnY2hlc3QnLCdraWRuZXkgaW50ZXJuYXRpb25hbCcsJ2pvdXJuYWwgb2YgdGhlIGFtZXJpY2FuIGNvbGxlZ2Ugb2YgY2FyZGlvbG9neScsXG4gICdwbG9zIG1lZGljaW5lJywnY2xpbmljYWwgcGhhcm1hY29sb2d5IGFuZCB0aGVyYXBldXRpY3MnLFxuICAnYnJpdGlzaCBqb3VybmFsIG9mIHBoYXJtYWNvbG9neScsJ2pvdXJuYWwgb2YgbWVkaWNpbmFsIGNoZW1pc3RyeScsXG4gICdiaW9tYXRlcmlhbHMnLCdhZHZhbmNlZCBtYXRlcmlhbHMnLCdhY3RhIHBoYXJtYWNldXRpY2Egc2luaWNhIGInLFxuICAncGh5dG9tZWRpY2luZScsJ2pvdXJuYWwgb2YgZXRobm9waGFybWFjb2xvZ3knLCdmb29kIGFuZCBjaGVtaWNhbCB0b3hpY29sb2d5JyxcbiAgJ21vbGVjdWxhciBwaGFybWFjb2xvZ3knLCdqb3VybmFsIG9mIHBoYXJtYWNvbG9neSBhbmQgZXhwZXJpbWVudGFsIHRoZXJhcGV1dGljcycsXG4gICdpbnRlcm5hdGlvbmFsIGpvdXJuYWwgb2YgcGhhcm1hY2V1dGljcycsJ2pvdXJuYWwgb2YgY29udHJvbGxlZCByZWxlYXNlJyxcbl0pO1xuXG5jb25zdCBNRURJVU1fSU1QQUNUX0pPVVJOQUxTID0gbmV3IFNldChbXG4gICdwbG9zIG9uZScsJ3NjaWVudGlmaWMgcmVwb3J0cycsJ2Zyb250aWVycyBpbiBwaGFybWFjb2xvZ3knLCdmcm9udGllcnMgaW4gY2hlbWlzdHJ5JyxcbiAgJ21vbGVjdWxlcycsJ251dHJpZW50cycsJ2ludGVybmF0aW9uYWwgam91cm5hbCBvZiBtb2xlY3VsYXIgc2NpZW5jZXMnLFxuICAnZXZpZGVuY2UtYmFzZWQgY29tcGxlbWVudGFyeSBhbmQgYWx0ZXJuYXRpdmUgbWVkaWNpbmUnLFxuICAnam91cm5hbCBvZiBuYXR1cmFsIHByb2R1Y3RzJywncGh5dG90aGVyYXB5IHJlc2VhcmNoJywnZml0b3RlcmFwaWEnLFxuICAnbmF0dXJhbCBwcm9kdWN0IHJlc2VhcmNoJywncGhhcm1hY29nbm9zeSBtYWdhemluZScsJ3BoYXJtYWNvZ25vc3kgcmV2aWV3cycsXG4gICdkcnVnIGRlc2lnbiBkZXZlbG9wbWVudCBhbmQgdGhlcmFweScsJ3BoYXJtYWNldXRpY2FsIGJpb2xvZ3knLFxuICAnYmlvY2hlbWlzdHJ5IGFuZCBiaW9waHlzaWNzIHJlcG9ydHMnLCd0b3hpY29sb2d5IGxldHRlcnMnLCd0b3hpY29sb2d5IGluIHZpdHJvJyxcbiAgJ294aWRhdGl2ZSBtZWRpY2luZSBhbmQgY2VsbHVsYXIgbG9uZ2V2aXR5JywnaW5mbGFtbWF0aW9uIHJlc2VhcmNoJyxcbiAgJ2Jpb21lZGljaW5lIHBoYXJtYWNvdGhlcmFweScsJ2Jpb21lZCBwaGFybWFjb3RoZXInLCdiaW9tZWRpY2FsIHJlcG9ydHMnLFxuICAnam91cm5hbCBvZiBmb29kIHNjaWVuY2UnLCdmb29kIGNoZW1pc3RyeScsJ2FudGlveGlkYW50cycsJ2NhbmNlcnMnLFxuICAnbWV0YWJvbGl0ZXMnLCdwbGFudHMnLCdtYXJpbmUgZHJ1Z3MnLCdhbnRpYmlvdGljcycsJ3BoYXJtYWNldXRpY3MnLFxuICAnZHJ1ZyBhbmQgY2hlbWljYWwgdG94aWNvbG9neScsJ2NlbGx1bGFyIGFuZCBtb2xlY3VsYXIgYmlvbG9neScsXG4gICdqb3VybmFsIG9mIGhlcmJzIHNwaWNlcyBhbmQgbWVkaWNpbmFsIHBsYW50cycsXG5dKTtcblxuZXhwb3J0IGZ1bmN0aW9uIGNsYXNzaWZ5U3R1ZHkodGV4dCkge1xuICBjb25zdCB0ID0gKHRleHQgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG4gIGZvciAoY29uc3QgcyBvZiBTVFVEWV9UWVBFUykge1xuICAgIGlmIChzLnBhdHRlcm4udGVzdCh0KSkgcmV0dXJuIHsgc3R1ZHlUeXBlOiBzLnR5cGUsIGxldmVsOiBzLmxldmVsIH07XG4gIH1cbiAgcmV0dXJuIHsgc3R1ZHlUeXBlOiAnT3RoZXInLCBsZXZlbDogJ0QnIH07XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBjbGFzc2lmeURvbWFpbih0ZXh0KSB7XG4gIGNvbnN0IHQgPSAodGV4dCB8fCAnJykudG9Mb3dlckNhc2UoKTtcbiAgZm9yIChjb25zdCBkIG9mIERPTUFJTlMpIHtcbiAgICBpZiAoZC5wYXR0ZXJuLnRlc3QodCkpIHJldHVybiBkLmRvbWFpbjtcbiAgfVxuICByZXR1cm4gJ1BoYXJtYWNvbG9neSc7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBjbGFzc2lmeUpvdXJuYWxRdWFsaXR5KGpvdXJuYWwpIHtcbiAgY29uc3QgaiA9IChqb3VybmFsIHx8ICcnKS50b0xvd2VyQ2FzZSgpLnRyaW0oKTtcbiAgZm9yIChjb25zdCBrIG9mIEhJR0hfSU1QQUNUX0pPVVJOQUxTKSB7XG4gICAgaWYgKGouaW5jbHVkZXMoaykpIHJldHVybiAnSGlnaCc7XG4gIH1cbiAgZm9yIChjb25zdCBrIG9mIE1FRElVTV9JTVBBQ1RfSk9VUk5BTFMpIHtcbiAgICBpZiAoai5pbmNsdWRlcyhrKSkgcmV0dXJuICdNZWRpdW0nO1xuICB9XG4gIHJldHVybiAnTG93Jztcbn1cblxuLy8gXHUyNTAwXHUyNTAwIEV2aWRlbmNlIGxldmVsIG9yZGVyaW5nIChBPWhpZ2hlc3QsIEQ9bG93ZXN0KSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBjb25zdCBFVklERU5DRV9TQ09SRSA9IHsgQTogMS4wLCBCOiAwLjc1LCBDOiAwLjUsIEQ6IDAuMjUgfTtcbmV4cG9ydCBjb25zdCBRVUFMSVRZX1NDT1JFICA9IHsgSGlnaDogMS4wLCBNZWRpdW06IDAuNiwgTG93OiAwLjIgfTtcbiIsICJjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZGlybmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvX2xpYlwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvX2xpYi9yZXJhbmsuanNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL2hvbWUvcHJvamVjdC9hcGkvX2xpYi9yZXJhbmsuanNcIjtpbXBvcnQgeyBFVklERU5DRV9TQ09SRSwgUVVBTElUWV9TQ09SRSB9IGZyb20gJy4vY2xhc3NpZnkuanMnO1xuaW1wb3J0IHsgRE9NQUlOX0JPT1NUIH0gZnJvbSAnLi9xdWVyeS1pbnRlbGxpZ2VuY2UuanMnO1xuXG5jb25zdCBDVVJSRU5UX1lFQVIgPSBuZXcgRGF0ZSgpLmdldEZ1bGxZZWFyKCk7XG5cbi8vIFx1MjUwMFx1MjUwMCBUeXBlIHdlaWdodHMgKFx1MDBBNzkpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuY29uc3QgVFlQRV9CT05VUyA9IHtcbiAgJ0d1aWRlbGluZSc6ICAgICAgICAgMzAsXG4gICdDbGluaWNhbCBUcmlhbCc6ICAgIDI1LFxuICAnTWV0YS1hbmFseXNpcyc6ICAgICAyMCxcbiAgJ1N5c3RlbWF0aWMgUmV2aWV3JzogMjAsXG4gICdSQ1QnOiAgICAgICAgICAgICAgIDIwLFxuICAnQXJ0aWNsZSc6ICAgICAgICAgICAxNSxcbiAgJ0Jvb2sgQ2hhcHRlcic6ICAgICAgMTAsXG4gICdQYXRlbnQnOiAgICAgICAgICAgICA1LFxuICAnT3RoZXInOiAgICAgICAgICAgICAxMCxcbn07XG5cbi8vIFx1MjUwMFx1MjUwMCBDaXRhdGlvbiBleHBhbnNpb24gYm9udXMgKFx1MDBBNzkpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuY29uc3QgRVhQQU5TSU9OX0JPTlVTID0ge1xuICByZWZlcmVuY2U6IDE1LFxuICBjaXRhdGlvbjogIDEwLFxufTtcblxuZnVuY3Rpb24gcmVjZW5jeVNjb3JlKHllYXIpIHtcbiAgaWYgKCF5ZWFyIHx8IHllYXIgPD0gMCkgcmV0dXJuIDA7XG4gIGNvbnN0IGFnZSA9IENVUlJFTlRfWUVBUiAtIHllYXI7XG4gIGlmIChhZ2UgPD0gMSkgIHJldHVybiAxLjA7XG4gIGlmIChhZ2UgPD0gMykgIHJldHVybiAwLjg7XG4gIGlmIChhZ2UgPD0gNSkgIHJldHVybiAwLjY7XG4gIGlmIChhZ2UgPD0gMTApIHJldHVybiAwLjM1O1xuICBpZiAoYWdlIDw9IDIwKSByZXR1cm4gMC4xNTtcbiAgcmV0dXJuIDAuMDU7XG59XG5cbmZ1bmN0aW9uIGNpdGF0aW9uU2NvcmUoY291bnQpIHtcbiAgaWYgKCFjb3VudCB8fCBjb3VudCA8PSAwKSByZXR1cm4gMDtcbiAgcmV0dXJuIE1hdGgubWluKDEuMCwgTWF0aC5sb2cxcChjb3VudCkgLyBNYXRoLmxvZzFwKDEwMDApKTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIEZpbmFsIHNjb3JlICgwXHUyMDEzMTAwKSArIGxvY2F0aW9uIHdlaWdodCArIHR5cGUgYm9udXMgKyBleHBhbnNpb24gYm9udXMgXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gY29tcHV0ZUZpbmFsU2NvcmUoe1xuICByZXRyaWV2YWxTY29yZSxcbiAgc3R1ZHlUeXBlLFxuICBsZXZlbCxcbiAgY2l0YXRpb25zLFxuICBqb3VybmFsUXVhbGl0eSxcbiAgeWVhcixcbiAgZG9tYWluLFxuICBjb250ZW50VHlwZSxcbiAgaXNSZWZlcmVuY2UgICA9IGZhbHNlLFxuICBpc0NpdGF0aW9uICAgID0gZmFsc2UsXG4gIGxvY2F0aW9uQm9udXMgPSAwLCAgIC8vICs0MCBmb3IgdGl0bGUvYWJzdHJhY3QsICsyMCBmb3IgdGV4dC9yZWZzLCArMCBmb3IgZXh0ZW5kZWRcbn0pIHtcbiAgY29uc3QgcmVsZXZhbmNlID0gTWF0aC5taW4oMS4wLCBNYXRoLm1heCgwLCByZXRyaWV2YWxTY29yZSB8fCAwKSk7XG4gIGNvbnN0IGV2aWRlbmNlICA9IEVWSURFTkNFX1NDT1JFW2xldmVsXSAgICAgICAgICB8fCAwLjE7XG4gIGNvbnN0IHF1YWxpdHkgICA9IFFVQUxJVFlfU0NPUkVbam91cm5hbFF1YWxpdHldICB8fCAwLjE7XG4gIGNvbnN0IHJlY2VuY3kgICA9IHJlY2VuY3lTY29yZSh5ZWFyKTtcbiAgY29uc3QgY2l0ZSAgICAgID0gY2l0YXRpb25TY29yZShjaXRhdGlvbnMpO1xuICBjb25zdCBkb21Cb29zdCAgPSBET01BSU5fQk9PU1RbZG9tYWluXSAgICAgICAgICAgfHwgMS4wO1xuXG4gIGNvbnN0IGJhc2VSYXcgPVxuICAgIHJlbGV2YW5jZSAqIDAuNDAgK1xuICAgIGV2aWRlbmNlICAqIDAuMjAgK1xuICAgIGNpdGUgICAgICAqIDAuMTUgK1xuICAgIHF1YWxpdHkgICAqIDAuMTAgK1xuICAgIHJlY2VuY3kgICAqIDAuMTAgK1xuICAgIChkb21Cb29zdCAtIDEuMCkgKiAwLjA1O1xuXG4gIGxldCBzY29yZSA9IE1hdGgucm91bmQoTWF0aC5taW4oOTUsIE1hdGgubWF4KDAsIGJhc2VSYXcgKiAxMDApKSk7XG5cbiAgLy8gTG9jYXRpb24gd2VpZ2h0IFx1MjAxNCBrZXl3b3JkIGluIHRpdGxlL2Fic3RyYWN0IG91dHJhbmtzIGV2ZXJ5dGhpbmcgZWxzZVxuICBzY29yZSArPSBsb2NhdGlvbkJvbnVzO1xuXG4gIC8vIFR5cGUgYm9udXMgKFx1MDBBNzkpXG4gIGNvbnN0IGVmZmVjdGl2ZVR5cGUgPSBjb250ZW50VHlwZSB8fCBzdHVkeVR5cGUgfHwgJ090aGVyJztcbiAgc2NvcmUgKz0gVFlQRV9CT05VU1tlZmZlY3RpdmVUeXBlXSB8fCBUWVBFX0JPTlVTWydPdGhlciddO1xuXG4gIC8vIEV4cGFuc2lvbiBib251cyAoXHUwMEE3OSlcbiAgaWYgKGlzUmVmZXJlbmNlKSBzY29yZSArPSBFWFBBTlNJT05fQk9OVVMucmVmZXJlbmNlO1xuICBpZiAoaXNDaXRhdGlvbikgIHNjb3JlICs9IEVYUEFOU0lPTl9CT05VUy5jaXRhdGlvbjtcblxuICByZXR1cm4gTWF0aC5taW4oMjAwLCBzY29yZSk7IC8vIGFsbG93ID4gMTAwIHNvIHRpZXJzIGRvbid0IGNvbXByZXNzXG59XG5cbi8vIFx1MjUwMFx1MjUwMCBSZWNpcHJvY2FsIFJhbmsgRnVzaW9uIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZXhwb3J0IGZ1bmN0aW9uIHJlY2lwcm9jYWxSYW5rRnVzaW9uKGxleGljYWxIaXRzLCBzZW1hbnRpY0hpdHMsIGsgPSA2MCkge1xuICBjb25zdCBzY29yZXMgPSBuZXcgTWFwKCk7XG5cbiAgZnVuY3Rpb24gYWRkTGlzdChoaXRzLCB3ZWlnaHQpIHtcbiAgICBoaXRzLmZvckVhY2goKGhpdCwgcmFuaykgPT4ge1xuICAgICAgY29uc3QgaWQgPSBoaXQuX2lkIHx8IGhpdC5pZDtcbiAgICAgIGNvbnN0IGV4aXN0aW5nID0gc2NvcmVzLmdldChpZCkgfHwgeyBzY29yZTogMCwgaGl0IH07XG4gICAgICBleGlzdGluZy5zY29yZSArPSB3ZWlnaHQgKiAoMSAvIChrICsgcmFuayArIDEpKTtcbiAgICAgIGV4aXN0aW5nLmhpdCA9IGhpdDtcbiAgICAgIHNjb3Jlcy5zZXQoaWQsIGV4aXN0aW5nKTtcbiAgICB9KTtcbiAgfVxuXG4gIGFkZExpc3QobGV4aWNhbEhpdHMsICAwLjUpO1xuICBhZGRMaXN0KHNlbWFudGljSGl0cywgMC4zKTtcblxuICByZXR1cm4gWy4uLnNjb3Jlcy52YWx1ZXMoKV1cbiAgICAuc29ydCgoYSwgYikgPT4gYi5zY29yZSAtIGEuc2NvcmUpXG4gICAgLm1hcCgoeyBoaXQsIHNjb3JlIH0pID0+ICh7IC4uLmhpdCwgX3JyZlNjb3JlOiBzY29yZSB9KSk7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBNYXRjaCB0eXBlIGRldGVjdGlvbiAoXHUwMEE3MTApIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZXhwb3J0IGZ1bmN0aW9uIGRldGVjdE1hdGNoVHlwZShoaXQsIHF1ZXJ5S2V5d29yZHMpIHtcbiAgaWYgKCFxdWVyeUtleXdvcmRzPy5sZW5ndGgpIHJldHVybiAnc2VtYW50aWMnO1xuICBjb25zdCBzcmMgICAgICA9IGhpdC5fc291cmNlIHx8IGhpdDtcbiAgY29uc3QgdGl0bGUgICAgPSAoc3JjLnRpdGxlICAgIHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCBhYnN0cmFjdCA9IChzcmMuYWJzdHJhY3QgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG5cbiAgY29uc3QgdGl0bGVNYXRjaGVzID0gcXVlcnlLZXl3b3Jkcy5maWx0ZXIodyA9PiB0aXRsZS5pbmNsdWRlcyh3KSkubGVuZ3RoO1xuICBpZiAodGl0bGVNYXRjaGVzID49IE1hdGguY2VpbChxdWVyeUtleXdvcmRzLmxlbmd0aCAqIDAuNSkpIHJldHVybiAnZXhhY3QnO1xuICBpZiAocXVlcnlLZXl3b3Jkcy5zb21lKHcgPT4gYWJzdHJhY3QuaW5jbHVkZXModykpKSAgICAgICAgICByZXR1cm4gJ3BhcnRpYWwnO1xuICByZXR1cm4gJ3NlbWFudGljJztcbn1cblxuLy8gXHUyNTAwXHUyNTAwIExvY2F0aW9uIHRpZXIgZGV0ZWN0aW9uIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gVGllciAxIChwcmltYXJ5KSAgOiBrZXl3b3JkIGluIHRpdGxlIE9SIGFic3RyYWN0XG4vLyBUaWVyIDIgKHNlY29uZGFyeSk6IGtleXdvcmQgaW4gbWVzaF90ZXJtcywga2V5d29yZHMsIGlzX3JlZmVyZW5jZSwgaXNfY2l0YXRpb25cbi8vIFRpZXIgMyAoZXh0ZW5kZWQpIDogQm9va3MsIFBhdGVudHMsIENsaW5pY2FsIFRyaWFscywgR3VpZGVsaW5lc1xuLy8gUmV0dXJucyAxLCAyLCBvciAzXG5leHBvcnQgZnVuY3Rpb24gZGV0ZWN0TG9jYXRpb25UaWVyKHBhcGVyLCBxdWVyeUtleXdvcmRzKSB7XG4gIGlmICghcXVlcnlLZXl3b3Jkcz8ubGVuZ3RoKSByZXR1cm4gMjtcblxuICBjb25zdCBrd3MgPSBxdWVyeUtleXdvcmRzLm1hcCh3ID0+IHcudG9Mb3dlckNhc2UoKSk7XG5cbiAgLy8gVGllciAzIFx1MjAxNCBub24tYXJ0aWNsZSBjb250ZW50IHR5cGVzIHJlZ2FyZGxlc3Mgb2Yga2V5d29yZCBsb2NhdGlvblxuICBjb25zdCBjdCA9IChwYXBlci5jb250ZW50X3R5cGUgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG4gIGNvbnN0IGlzRXh0ZW5kZWQgPSBjdCA9PT0gJ2Jvb2sgY2hhcHRlcicgfHwgY3QgPT09ICdwYXRlbnQnIHx8XG4gICAgICAgICAgICAgICAgICAgICBjdCA9PT0gJ2NsaW5pY2FsIHRyaWFsJyB8fCBjdCA9PT0gJ2d1aWRlbGluZSc7XG5cbiAgY29uc3QgdGl0bGUgICAgPSAocGFwZXIudGl0bGUgICAgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG4gIGNvbnN0IGFic3RyYWN0ID0gKHBhcGVyLmFic3RyYWN0IHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCBpblRpdGxlT3JBYnN0cmFjdCA9IGt3cy5zb21lKHcgPT4gdGl0bGUuaW5jbHVkZXModykgfHwgYWJzdHJhY3QuaW5jbHVkZXModykpO1xuXG4gIGlmIChpc0V4dGVuZGVkKSB7XG4gICAgLy8gRXh0ZW5kZWQgc291cmNlcyBzdGlsbCBnZXQgVGllciAxIGlmIHN0cm9uZ2x5IG1hdGNoZWQgaW4gdGl0bGUvYWJzdHJhY3RcbiAgICByZXR1cm4gaW5UaXRsZU9yQWJzdHJhY3QgPyAxIDogMztcbiAgfVxuXG4gIGlmIChpblRpdGxlT3JBYnN0cmFjdCkgcmV0dXJuIDE7XG5cbiAgLy8gVGllciAyIFx1MjAxNCBrZXl3b3JkIGluIG1lc2hfdGVybXMsIGtleXdvcmRzIGZpZWxkcywgb3IgZnJvbSBleHBhbnNpb25cbiAgY29uc3Qgc2Vjb25kYXJ5VGV4dCA9IFtcbiAgICAuLi4ocGFwZXIubWVzaF90ZXJtcyB8fCBbXSksXG4gICAgLi4uKHBhcGVyLmtleXdvcmRzICAgfHwgW10pLFxuICBdLmpvaW4oJyAnKS50b0xvd2VyQ2FzZSgpO1xuXG4gIGlmIChcbiAgICBrd3Muc29tZSh3ID0+IHNlY29uZGFyeVRleHQuaW5jbHVkZXModykpIHx8XG4gICAgcGFwZXIuX2lzX3JlZmVyZW5jZSB8fFxuICAgIHBhcGVyLl9pc19jaXRhdGlvblxuICApIHJldHVybiAyO1xuXG4gIHJldHVybiAyOyAvLyBkZWZhdWx0IHRvIHNlY29uZGFyeSByYXRoZXIgdGhhbiBkcm9wcGluZ1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgTG9jYXRpb24gd2VpZ2h0IHBlciB0aWVyIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZXhwb3J0IGNvbnN0IExPQ0FUSU9OX1dFSUdIVCA9IHsgMTogNDAsIDI6IDIwLCAzOiAwIH07XG5cbi8vIFx1MjUwMFx1MjUwMCBUaWVyZWQgZGV0ZXJtaW5pc3RpYyBzb3J0IFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gR3VhcmFudGVlczogVGllciAxIGFsd2F5cyBiZWZvcmUgVGllciAyLCBUaWVyIDIgYWx3YXlzIGJlZm9yZSBUaWVyIDMuXG4vLyBXaXRoaW4gZWFjaCB0aWVyOiBzY29yZSBkZXNjIFx1MjE5MiBjaXRhdGlvbnMgZGVzYyBcdTIxOTIgeWVhciBkZXNjIFx1MjE5MiB0aXRsZSBhc2NcbmV4cG9ydCBmdW5jdGlvbiB0aWVyZWRTb3J0KHBhcGVycykge1xuICByZXR1cm4gWy4uLnBhcGVyc10uc29ydCgoYSwgYikgPT4ge1xuICAgIGNvbnN0IHRhID0gYS5fdGllciB8fCAyO1xuICAgIGNvbnN0IHRiID0gYi5fdGllciB8fCAyO1xuICAgIGlmICh0YSAhPT0gdGIpIHJldHVybiB0YSAtIHRiOyAgICAgICAgICAgICAgICAgICAgICAgICAgLy8gbG93ZXIgdGllciAjID0gaGlnaGVyIHByaW9yaXR5XG4gICAgaWYgKGIuc2NvcmUgICAgICAgIT09IGEuc2NvcmUpICAgICAgIHJldHVybiBiLnNjb3JlICAgICAgIC0gYS5zY29yZTtcbiAgICBpZiAoYi5jaXRhdGlvbnMgICAhPT0gYS5jaXRhdGlvbnMpICAgcmV0dXJuIGIuY2l0YXRpb25zICAgLSBhLmNpdGF0aW9ucztcbiAgICBpZiAoKGIueWVhciB8fCAwKSAhPT0gKGEueWVhciB8fCAwKSkgcmV0dXJuIChiLnllYXIgfHwgMCkgLSAoYS55ZWFyIHx8IDApO1xuICAgIHJldHVybiAoYS50aXRsZSB8fCAnJykubG9jYWxlQ29tcGFyZShiLnRpdGxlIHx8ICcnKTtcbiAgfSk7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBLZXl3b3JkIG92ZXJsYXAgc2NvcmUgKDBcdTIwMTMxKSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBrZXl3b3JkT3ZlcmxhcFNjb3JlKHBhcGVyLCBhbGxUZXJtcykge1xuICBpZiAoIWFsbFRlcm1zPy5sZW5ndGgpIHJldHVybiAwO1xuICBjb25zdCB0ZXh0ID0gW1xuICAgIHBhcGVyLnRpdGxlICAgIHx8ICcnLFxuICAgIHBhcGVyLmFic3RyYWN0IHx8ICcnLFxuICAgIC4uLihwYXBlci5tZXNoX3Rlcm1zIHx8IFtdKSxcbiAgICAuLi4ocGFwZXIua2V5d29yZHMgICB8fCBbXSksXG4gIF0uam9pbignICcpLnRvTG93ZXJDYXNlKCk7XG5cbiAgY29uc3QgbWF0Y2hlZCA9IGFsbFRlcm1zLmZpbHRlcih0ID0+IHRleHQuaW5jbHVkZXModC50b0xvd2VyQ2FzZSgpKSkubGVuZ3RoO1xuICByZXR1cm4gbWF0Y2hlZCAvIGFsbFRlcm1zLmxlbmd0aDtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIFNvZnQgcmVsZXZhbmNlIGZpbHRlciAoXHUwMEE3MywgXHUwMEE3NikgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyBQYXNzIGlmOiBhbnkga2V5IHRlcm0gaW4gdGl0bGUgIE9SICBrZXl3b3JkIG92ZXJsYXAgXHUyMjY1IHRocmVzaG9sZFxuLy8gXHUwMEE3MTg6IG5vIGhhcmQgZGVwZW5kZW5jeSBvbiBhYnN0cmFjdCBcdTIwMTQgYWJzdHJhY3QtbGVzcyBwYXBlcnMgbWF5IHN0aWxsIHBhc3NcbmV4cG9ydCBmdW5jdGlvbiBwYXNzZXNSZWxldmFuY2VGaWx0ZXIocGFwZXIsIGtleVRlcm1zLCB0aHJlc2hvbGQgPSAwLjA4KSB7XG4gIGlmICgha2V5VGVybXM/Lmxlbmd0aCkgcmV0dXJuIHRydWU7XG4gIGNvbnN0IHRpdGxlID0gKHBhcGVyLnRpdGxlIHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBpZiAoa2V5VGVybXMuc29tZSh0ID0+IHRpdGxlLmluY2x1ZGVzKHQudG9Mb3dlckNhc2UoKSkpKSByZXR1cm4gdHJ1ZTtcbiAgcmV0dXJuIGtleXdvcmRPdmVybGFwU2NvcmUocGFwZXIsIGtleVRlcm1zKSA+PSB0aHJlc2hvbGQ7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBTdGFibGUgZGV0ZXJtaW5pc3RpYyBzb3J0IChcdTAwQTcyMykgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyAxKSBzY29yZSBkZXNjICAyKSBjaXRhdGlvbnMgZGVzYyAgMykgeWVhciBkZXNjICA0KSB0aXRsZSBhc2NcbmV4cG9ydCBmdW5jdGlvbiBzdGFibGVTb3J0KHBhcGVycykge1xuICByZXR1cm4gWy4uLnBhcGVyc10uc29ydCgoYSwgYikgPT4ge1xuICAgIGlmIChiLnNjb3JlICAgICAgICE9PSBhLnNjb3JlKSAgICAgICByZXR1cm4gYi5zY29yZSAgICAgICAtIGEuc2NvcmU7XG4gICAgaWYgKGIuY2l0YXRpb25zICAgIT09IGEuY2l0YXRpb25zKSAgIHJldHVybiBiLmNpdGF0aW9ucyAgIC0gYS5jaXRhdGlvbnM7XG4gICAgaWYgKChiLnllYXIgfHwgMCkgIT09IChhLnllYXIgfHwgMCkpIHJldHVybiAoYi55ZWFyIHx8IDApIC0gKGEueWVhciB8fCAwKTtcbiAgICByZXR1cm4gKGEudGl0bGUgfHwgJycpLmxvY2FsZUNvbXBhcmUoYi50aXRsZSB8fCAnJyk7XG4gIH0pO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgU2VlZCBkaXZlcnNpdHkgKFx1MDBBNzIxKTogbWF4IDUwJSBmcm9tIHNhbWUgc3R1ZHlfdHlwZSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBlbmZvcmNlU2VlZERpdmVyc2l0eShzZWVkcywgY2FuZGlkYXRlcykge1xuICBpZiAoIXNlZWRzLmxlbmd0aCkgcmV0dXJuIHNlZWRzO1xuICBjb25zdCBNQVhfUkFUSU8gPSAwLjU7XG4gIGNvbnN0IG1heEFsbG93ZWQgPSBNYXRoLmNlaWwoc2VlZHMubGVuZ3RoICogTUFYX1JBVElPKTtcblxuICBjb25zdCB0eXBlQ291bnRzID0ge307XG4gIGNvbnN0IHJlc3VsdCAgICAgPSBbXTtcbiAgY29uc3Qgb3ZlcmZsb3cgICA9IFtdO1xuXG4gIGZvciAoY29uc3QgcyBvZiBzZWVkcykge1xuICAgIGNvbnN0IHQgPSBzLnN0dWR5X3R5cGUgfHwgJ090aGVyJztcbiAgICB0eXBlQ291bnRzW3RdID0gKHR5cGVDb3VudHNbdF0gfHwgMCkgKyAxO1xuICAgIGlmICh0eXBlQ291bnRzW3RdIDw9IG1heEFsbG93ZWQpIHtcbiAgICAgIHJlc3VsdC5wdXNoKHMpO1xuICAgIH0gZWxzZSB7XG4gICAgICBvdmVyZmxvdy5wdXNoKHMpO1xuICAgIH1cbiAgfVxuXG4gIC8vIEZpbGwgdmFjYXRlZCBzbG90cyB3aXRoIG5leHQtYmVzdCBjYW5kaWRhdGVzIG5vdCBhbHJlYWR5IGluIHJlc3VsdFxuICBjb25zdCByZXN1bHRJZHMgPSBuZXcgU2V0KHJlc3VsdC5tYXAocCA9PiBwLmlkKSk7XG4gIGNvbnN0IHBvb2wgPSAoY2FuZGlkYXRlcyB8fCBbXSkuZmlsdGVyKHAgPT4gIXJlc3VsdElkcy5oYXMocC5pZCkgJiYgIW92ZXJmbG93LnNvbWUobyA9PiBvLmlkID09PSBwLmlkKSk7XG5cbiAgZm9yIChjb25zdCBjYW5kaWRhdGUgb2YgcG9vbCkge1xuICAgIGlmIChyZXN1bHQubGVuZ3RoID49IHNlZWRzLmxlbmd0aCkgYnJlYWs7XG4gICAgcmVzdWx0LnB1c2goY2FuZGlkYXRlKTtcbiAgfVxuXG4gIC8vIFJlLXNvcnQgYnkgcHJlc2NvcmUgc28gb3JkZXIgaXMgc3RpbGwgbWVhbmluZ2Z1bFxuICByZXR1cm4gcmVzdWx0LnNvcnQoKGEsIGIpID0+IChiLl9wcmVzY29yZSB8fCAwKSAtIChhLl9wcmVzY29yZSB8fCAwKSk7XG59XG4iLCAiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWJcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWIvcmF0ZWxpbWl0LmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL3Byb2plY3QvYXBpL19saWIvcmF0ZWxpbWl0LmpzXCI7Ly8gXHUyNTAwXHUyNTAwIEluLW1lbW9yeSByYXRlIGxpbWl0ZXIgKHBlci1JUCwgc2xpZGluZyB3aW5kb3cpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gU3VpdGFibGUgZm9yIHNpbmdsZS1mdW5jdGlvbiBpbnN0YW5jZXMgb24gVmVyY2VsLlxuLy8gRm9yIG11bHRpLWluc3RhbmNlIHByb2R1Y3Rpb24sIHVzZSBVcHN0YXNoIFJlZGlzLlxuXG5jb25zdCB3aW5kb3dzID0gbmV3IE1hcCgpOyAvLyBpcCBcdTIxOTIgW3RpbWVzdGFtcCwgLi4uXVxuXG5leHBvcnQgZnVuY3Rpb24gcmF0ZUxpbWl0KGlwLCBsaW1pdCA9IDMwLCB3aW5kb3dNcyA9IDYwXzAwMCkge1xuICBjb25zdCBub3cgICA9IERhdGUubm93KCk7XG4gIGNvbnN0IHRpbWVzID0gKHdpbmRvd3MuZ2V0KGlwKSB8fCBbXSkuZmlsdGVyKHQgPT4gbm93IC0gdCA8IHdpbmRvd01zKTtcbiAgdGltZXMucHVzaChub3cpO1xuICB3aW5kb3dzLnNldChpcCwgdGltZXMpO1xuXG4gIC8vIFBydW5lIG1hcCBwZXJpb2RpY2FsbHkgdG8gYXZvaWQgbWVtb3J5IGxlYWtcbiAgaWYgKHdpbmRvd3Muc2l6ZSA+IDUwMDApIHtcbiAgICBmb3IgKGNvbnN0IFtrZXksIHZhbF0gb2Ygd2luZG93cykge1xuICAgICAgaWYgKHZhbC5ldmVyeSh0ID0+IG5vdyAtIHQgPj0gd2luZG93TXMpKSB3aW5kb3dzLmRlbGV0ZShrZXkpO1xuICAgIH1cbiAgfVxuXG4gIHJldHVybiB7XG4gICAgYWxsb3dlZDogICB0aW1lcy5sZW5ndGggPD0gbGltaXQsXG4gICAgcmVtYWluaW5nOiBNYXRoLm1heCgwLCBsaW1pdCAtIHRpbWVzLmxlbmd0aCksXG4gICAgcmVzZXQ6ICAgICB0aW1lc1swXSArIHdpbmRvd01zLFxuICB9O1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgU2ltcGxlIGluLW1lbW9yeSBjYWNoZSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmNvbnN0IGNhY2hlID0gbmV3IE1hcCgpOyAvLyBrZXkgXHUyMTkyIHsgZGF0YSwgZXhwaXJlc0F0IH1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldENhY2hlZChrZXkpIHtcbiAgY29uc3QgZW50cnkgPSBjYWNoZS5nZXQoa2V5KTtcbiAgaWYgKCFlbnRyeSkgcmV0dXJuIG51bGw7XG4gIGlmIChEYXRlLm5vdygpID4gZW50cnkuZXhwaXJlc0F0KSB7IGNhY2hlLmRlbGV0ZShrZXkpOyByZXR1cm4gbnVsbDsgfVxuICByZXR1cm4gZW50cnkuZGF0YTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHNldENhY2hlZChrZXksIGRhdGEsIHR0bE1zID0gMTIwXzAwMCkge1xuICBjYWNoZS5zZXQoa2V5LCB7IGRhdGEsIGV4cGlyZXNBdDogRGF0ZS5ub3coKSArIHR0bE1zIH0pO1xuICAvLyBQcnVuZSBvbGQgZW50cmllc1xuICBpZiAoY2FjaGUuc2l6ZSA+IDUwMCkge1xuICAgIGNvbnN0IG5vdyA9IERhdGUubm93KCk7XG4gICAgZm9yIChjb25zdCBbaywgdl0gb2YgY2FjaGUpIHtcbiAgICAgIGlmIChub3cgPiB2LmV4cGlyZXNBdCkgY2FjaGUuZGVsZXRlKGspO1xuICAgIH1cbiAgfVxufVxuIiwgImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaS9fbGliXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaS9fbGliL2xvZ2dlci5qc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vaG9tZS9wcm9qZWN0L2FwaS9fbGliL2xvZ2dlci5qc1wiOy8vIFx1MjUwMFx1MjUwMCBTdHJ1Y3R1cmVkIGxvZ2dlciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbi8vIE91dHB1dHMgSlNPTiBsaW5lcyB0byBzdGRvdXQvc3RkZXJyIGZvciBsb2cgYWdncmVnYXRpb24gKFZlcmNlbCwgRGF0YWRvZywgZXRjLilcblxuZnVuY3Rpb24gbG9nKGxldmVsLCBtZXNzYWdlLCBtZXRhID0ge30pIHtcbiAgY29uc3QgZW50cnkgPSB7XG4gICAgdHM6IG5ldyBEYXRlKCkudG9JU09TdHJpbmcoKSxcbiAgICBsZXZlbCxcbiAgICBtc2c6IG1lc3NhZ2UsXG4gICAgLi4ubWV0YSxcbiAgfTtcbiAgaWYgKGxldmVsID09PSAnZXJyb3InKSB7XG4gICAgY29uc29sZS5lcnJvcihKU09OLnN0cmluZ2lmeShlbnRyeSkpO1xuICB9IGVsc2Uge1xuICAgIGNvbnNvbGUubG9nKEpTT04uc3RyaW5naWZ5KGVudHJ5KSk7XG4gIH1cbn1cblxuZXhwb3J0IGNvbnN0IGxvZ2dlciA9IHtcbiAgaW5mbzogIChtc2csIG1ldGEpID0+IGxvZygnaW5mbycsICBtc2csIG1ldGEpLFxuICB3YXJuOiAgKG1zZywgbWV0YSkgPT4gbG9nKCd3YXJuJywgIG1zZywgbWV0YSksXG4gIGVycm9yOiAobXNnLCBtZXRhKSA9PiBsb2coJ2Vycm9yJywgbXNnLCBtZXRhKSxcbiAgZGVidWc6IChtc2csIG1ldGEpID0+IHsgaWYgKHByb2Nlc3MuZW52LkxPR19MRVZFTCA9PT0gJ2RlYnVnJykgbG9nKCdkZWJ1ZycsIG1zZywgbWV0YSk7IH0sXG59O1xuXG4vLyBUcmFjayByZXF1ZXN0IGxhdGVuY3lcbmV4cG9ydCBmdW5jdGlvbiBzdGFydFRpbWVyKCkge1xuICBjb25zdCBzdGFydCA9IERhdGUubm93KCk7XG4gIHJldHVybiAoKSA9PiBEYXRlLm5vdygpIC0gc3RhcnQ7XG59XG4iLCAiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWJcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWIvY29ubmVjdG9ycy5qc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vaG9tZS9wcm9qZWN0L2FwaS9fbGliL2Nvbm5lY3RvcnMuanNcIjsvLyBcdTI1MDBcdTI1MDAgSFRUUCBoZWxwZXJzIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gRGVmYXVsdDogMSByZXRyeSBmb3Igc2VhcmNoIHBhdGhzIChmYXN0IGZhaWwpLCAzIHJldHJpZXMgZm9yIGluZ2VzdC9leHBhbnNpb25cbmFzeW5jIGZ1bmN0aW9uIGZldGNoV2l0aFJldHJ5KHVybCwgb3B0cyA9IHt9LCByZXRyaWVzID0gMSkge1xuICBsZXQgbGFzdEVycjtcbiAgZm9yIChsZXQgaSA9IDA7IGkgPCByZXRyaWVzOyBpKyspIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgY29udHJvbGxlciA9IG5ldyBBYm9ydENvbnRyb2xsZXIoKTtcbiAgICAgIC8vIERlZmF1bHQgcGVyLXJlcXVlc3QgdGltZW91dDogOHMgKHRpZ2h0IGZvciBzZWFyY2gpLCBvdmVycmlkYWJsZSB2aWEgb3B0cy50aW1lb3V0XG4gICAgICBjb25zdCB0aWQgPSBzZXRUaW1lb3V0KCgpID0+IGNvbnRyb2xsZXIuYWJvcnQoKSwgb3B0cy50aW1lb3V0IHx8IDhfMDAwKTtcbiAgICAgIGNvbnN0IHJlcyA9IGF3YWl0IGZldGNoKHVybCwgeyAuLi5vcHRzLCBzaWduYWw6IGNvbnRyb2xsZXIuc2lnbmFsIH0pO1xuICAgICAgY2xlYXJUaW1lb3V0KHRpZCk7XG4gICAgICBpZiAocmVzLnN0YXR1cyA9PT0gNDI5KSB7XG4gICAgICAgIC8vIERvbid0IHdhaXQgZm9yIHJldHJ5LWFmdGVyIGR1cmluZyBzZWFyY2ggXHUyMDE0IGp1c3QgZmFpbCBmYXN0XG4gICAgICAgIHRocm93IG5ldyBFcnJvcihgUmF0ZSBsaW1pdGVkIGJ5ICR7dXJsLnNwbGl0KCcvJykuc2xpY2UoMCwzKS5qb2luKCcvJyl9YCk7XG4gICAgICB9XG4gICAgICBpZiAoIXJlcy5vaykgdGhyb3cgbmV3IEVycm9yKGBIVFRQICR7cmVzLnN0YXR1c31gKTtcbiAgICAgIHJldHVybiByZXM7XG4gICAgfSBjYXRjaCAoZXJyKSB7XG4gICAgICBsYXN0RXJyID0gZXJyO1xuICAgICAgLy8gT25seSByZXRyeSBvbiBuZXR3b3JrIGVycm9ycyAobm90IDR4eC81eHgpLCB3aXRoIHNob3J0IGJhY2tvZmZcbiAgICAgIGlmIChpIDwgcmV0cmllcyAtIDEgJiYgIWVyci5tZXNzYWdlLnN0YXJ0c1dpdGgoJ0hUVFAnKSkgYXdhaXQgZGVsYXkoNTAwICogKGkgKyAxKSk7XG4gICAgfVxuICB9XG4gIHRocm93IGxhc3RFcnI7XG59XG5cbmZ1bmN0aW9uIGRlbGF5KG1zKSB7XG4gIHJldHVybiBuZXcgUHJvbWlzZShyID0+IHNldFRpbWVvdXQociwgbXMpKTtcbn1cblxuZnVuY3Rpb24gc3NIZWFkZXJzKCkge1xuICBjb25zdCBoID0ge307XG4gIGlmIChwcm9jZXNzLmVudi5TRU1BTlRJQ19TQ0hPTEFSX0FQSV9LRVkpIHtcbiAgICBoWyd4LWFwaS1rZXknXSA9IHByb2Nlc3MuZW52LlNFTUFOVElDX1NDSE9MQVJfQVBJX0tFWTtcbiAgfVxuICByZXR1cm4gaDtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIFB1Yk1lZCBjb25uZWN0b3IgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5jb25zdCBQVUJNRURfQkFTRSA9ICdodHRwczovL2V1dGlscy5uY2JpLm5sbS5uaWguZ292L2VudHJlei9ldXRpbHMvJztcbmNvbnN0IFBVQk1FRF9LRVkgID0gcHJvY2Vzcy5lbnYuUFVCTUVEX0FQSV9LRVkgPyBgJmFwaV9rZXk9JHtwcm9jZXNzLmVudi5QVUJNRURfQVBJX0tFWX1gIDogJyc7XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBmZXRjaFB1Yk1lZChxdWVyeSwgbWF4UmVzdWx0cyA9IDEwMCkge1xuICAvLyAxLiBlc2VhcmNoXG4gIGNvbnN0IHNlYXJjaFVybCA9IGAke1BVQk1FRF9CQVNFfWVzZWFyY2guZmNnaT9kYj1wdWJtZWQmdGVybT0ke2VuY29kZVVSSUNvbXBvbmVudChxdWVyeSl9JnJldG1heD0ke21heFJlc3VsdHN9JnJldG1vZGU9anNvbiZzb3J0PXJlbGV2YW5jZSR7UFVCTUVEX0tFWX1gO1xuICBjb25zdCBzZWFyY2hSZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkoc2VhcmNoVXJsLCB7IHRpbWVvdXQ6IDEwXzAwMCB9KTtcbiAgY29uc3Qgc2VhcmNoRGF0YSA9IGF3YWl0IHNlYXJjaFJlcy5qc29uKCk7XG4gIGNvbnN0IGlkcyA9IHNlYXJjaERhdGEuZXNlYXJjaHJlc3VsdD8uaWRsaXN0IHx8IFtdO1xuICBpZiAoIWlkcy5sZW5ndGgpIHJldHVybiBbXTtcblxuICAvLyAyLiBlc3VtbWFyeVxuICBjb25zdCBzdW1tYXJ5VXJsICA9IGAke1BVQk1FRF9CQVNFfWVzdW1tYXJ5LmZjZ2k/ZGI9cHVibWVkJmlkPSR7aWRzLmpvaW4oJywnKX0mcmV0bW9kZT1qc29uJHtQVUJNRURfS0VZfWA7XG4gIGNvbnN0IHN1bW1hcnlSZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkoc3VtbWFyeVVybCwgeyB0aW1lb3V0OiAxMF8wMDAgfSk7XG4gIGNvbnN0IHN1bW1hcnlEYXRhID0gYXdhaXQgc3VtbWFyeVJlcy5qc29uKCk7XG5cbiAgY29uc3QgYWJzdHJhY3RNYXAgID0ge307XG4gIGNvbnN0IGF1dGhvck1hcCAgICA9IHt9O1xuICBjb25zdCB5ZWFyTWFwICAgICAgPSB7fTtcbiAgY29uc3QgbWVzaFRlcm1zTWFwID0ge307XG5cbiAgLy8gMy4gZWZldGNoIChhYnN0cmFjdHMgKyBhdXRob3JzICsgbWVzaCkgXHUyMDE0IG5vbi1mYXRhbDogaWYgdGhpcyBzdGVwIGZhaWxzIHdlXG4gIC8vICAgIHN0aWxsIHJldHVybiByZXN1bHRzIGZyb20gZXN1bW1hcnkgc28gUHViTWVkIGlzIG5ldmVyIHNpbGVudGx5IGVtcHR5LlxuICB0cnkge1xuICAgIGNvbnN0IGVmZXRjaFVybCA9IGAke1BVQk1FRF9CQVNFfWVmZXRjaC5mY2dpP2RiPXB1Ym1lZCZpZD0ke2lkcy5qb2luKCcsJyl9JnJldG1vZGU9eG1sJnJldHR5cGU9YWJzdHJhY3Qke1BVQk1FRF9LRVl9YDtcbiAgICBjb25zdCB4bWxUZXh0ICAgPSBhd2FpdCAoYXdhaXQgZmV0Y2hXaXRoUmV0cnkoZWZldGNoVXJsLCB7IHRpbWVvdXQ6IDEyXzAwMCB9KSkudGV4dCgpO1xuICAgIGNvbnN0IERPTVBhcnNlciA9IGF3YWl0IGltcG9ydERPTVBhcnNlcigpO1xuICAgIGNvbnN0IHhtbERvYyAgICA9IG5ldyBET01QYXJzZXIoKS5wYXJzZUZyb21TdHJpbmcoeG1sVGV4dCwgJ3RleHQveG1sJyk7XG5cbiAgICBjb25zdCBnZXRUYWcgID0gKGVsLCB0YWcpICA9PiBlbC5nZXRFbGVtZW50c0J5VGFnTmFtZSh0YWcpO1xuICAgIGNvbnN0IGdldFRleHQgPSAoZWwsIHRhZykgID0+IGVsLmdldEVsZW1lbnRzQnlUYWdOYW1lKHRhZylbMF0/LnRleHRDb250ZW50Py50cmltKCkgfHwgJyc7XG4gICAgY29uc3QgdG9BcnIgICA9IChodG1sQ29sbCkgPT4gQXJyYXkuZnJvbSh7IGxlbmd0aDogaHRtbENvbGwubGVuZ3RoIH0sIChfLCBpKSA9PiBodG1sQ29sbFtpXSk7XG5cbiAgICBjb25zdCBhcnRpY2xlcyA9IHRvQXJyKHhtbERvYy5nZXRFbGVtZW50c0J5VGFnTmFtZSgnUHVibWVkQXJ0aWNsZScpKTtcbiAgICBmb3IgKGNvbnN0IGFydGljbGUgb2YgYXJ0aWNsZXMpIHtcbiAgICAgIGNvbnN0IHBtaWQgPSBnZXRUZXh0KGFydGljbGUsICdQTUlEJyk7XG4gICAgICBpZiAoIXBtaWQpIGNvbnRpbnVlO1xuXG4gICAgICBjb25zdCBhYnN0cmFjdEVscyA9IHRvQXJyKGdldFRhZyhhcnRpY2xlLCAnQWJzdHJhY3RUZXh0JykpO1xuICAgICAgY29uc3QgcGFydHMgPSBhYnN0cmFjdEVscy5tYXAoZWwgPT4ge1xuICAgICAgICBjb25zdCBsYWJlbCA9IGVsLmdldEF0dHJpYnV0ZSgnTGFiZWwnKTtcbiAgICAgICAgY29uc3QgdGV4dCAgPSBlbC50ZXh0Q29udGVudC50cmltKCk7XG4gICAgICAgIHJldHVybiBsYWJlbCA/IGAke2xhYmVsfTogJHt0ZXh0fWAgOiB0ZXh0O1xuICAgICAgfSkuZmlsdGVyKEJvb2xlYW4pO1xuICAgICAgaWYgKHBhcnRzLmxlbmd0aCkgYWJzdHJhY3RNYXBbcG1pZF0gPSBwYXJ0cy5qb2luKCcgJyk7XG5cbiAgICAgIGF1dGhvck1hcFtwbWlkXSA9IHRvQXJyKGdldFRhZyhhcnRpY2xlLCAnQXV0aG9yJykpLnNsaWNlKDAsIDgpLm1hcChhID0+IHtcbiAgICAgICAgY29uc3QgbGFzdCA9IGdldFRleHQoYSwgJ0xhc3ROYW1lJyk7XG4gICAgICAgIGNvbnN0IGluaXQgPSBnZXRUZXh0KGEsICdJbml0aWFscycpO1xuICAgICAgICByZXR1cm4gaW5pdCA/IGAke2xhc3R9ICR7aW5pdH1gIDogbGFzdDtcbiAgICAgIH0pLmZpbHRlcihCb29sZWFuKTtcblxuICAgICAgY29uc3QgeWVhclRleHQgPSBnZXRUZXh0KGFydGljbGUsICdZZWFyJykgfHwgZ2V0VGV4dChhcnRpY2xlLCAnTWVkbGluZURhdGUnKTtcbiAgICAgIGlmICh5ZWFyVGV4dCkgeWVhck1hcFtwbWlkXSA9IHllYXJUZXh0LnNsaWNlKDAsIDQpO1xuXG4gICAgICBtZXNoVGVybXNNYXBbcG1pZF0gPSB0b0FycihnZXRUYWcoYXJ0aWNsZSwgJ0Rlc2NyaXB0b3JOYW1lJykpXG4gICAgICAgIC5tYXAoZWwgPT4gZWwudGV4dENvbnRlbnQudHJpbSgpKVxuICAgICAgICAuZmlsdGVyKEJvb2xlYW4pXG4gICAgICAgIC5zbGljZSgwLCAyMCk7XG4gICAgfVxuICB9IGNhdGNoIChfKSB7XG4gICAgLy8gZWZldGNoIGZhaWxlZCBcdTIwMTQgY29udGludWUgd2l0aCBlc3VtbWFyeSBkYXRhIG9ubHkgKG5vIGFic3RyYWN0L21lc2gpXG4gIH1cblxuICBjb25zdCByZXN1bHRzID0gW107XG4gIGZvciAoY29uc3QgaWQgb2YgaWRzKSB7XG4gICAgY29uc3QgYXJ0ID0gc3VtbWFyeURhdGEucmVzdWx0Py5baWRdO1xuICAgIGlmICghYXJ0KSBjb250aW51ZTtcblxuICAgIGxldCBkb2kgPSBudWxsO1xuICAgIGZvciAoY29uc3QgYWlkIG9mIChhcnQuYXJ0aWNsZWlkcyB8fCBbXSkpIHtcbiAgICAgIGlmICgoYWlkLmlkdHlwZSB8fCAnJykudG9Mb3dlckNhc2UoKSA9PT0gJ2RvaScpIHtcbiAgICAgICAgY29uc3QgcmF3ID0gKGFpZC52YWx1ZSB8fCAnJykudHJpbSgpO1xuICAgICAgICBpZiAocmF3LnN0YXJ0c1dpdGgoJzEwLicpICYmICFyYXcuaW5jbHVkZXMoJyAnKSAmJiByYXcubGVuZ3RoID4gNikgeyBkb2kgPSByYXc7IGJyZWFrOyB9XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8gRmFsbGJhY2sgYXV0aG9ycyBmcm9tIGVzdW1tYXJ5IHdoZW4gZWZldGNoIGRpZG4ndCByZXR1cm4gdGhlbVxuICAgIGNvbnN0IHN1bW1hcnlBdXRob3JzID0gYXV0aG9yTWFwW2lkXSB8fFxuICAgICAgKGFydC5hdXRob3JzIHx8IFtdKS5zbGljZSgwLCA4KS5tYXAoYSA9PiB7XG4gICAgICAgIGNvbnN0IG5hbWUgPSBhLm5hbWUgfHwgJyc7XG4gICAgICAgIHJldHVybiBuYW1lO1xuICAgICAgfSkuZmlsdGVyKEJvb2xlYW4pO1xuXG4gICAgcmVzdWx0cy5wdXNoKHtcbiAgICAgIGFydCxcbiAgICAgIHBtaWQ6IGlkLFxuICAgICAgZG9pLFxuICAgICAgYWJzdHJhY3Q6ICAgYWJzdHJhY3RNYXBbaWRdICB8fCAnJyxcbiAgICAgIGF1dGhvcnM6ICAgIHN1bW1hcnlBdXRob3JzLFxuICAgICAgeWVhcjogICAgICAgeWVhck1hcFtpZF0gICAgICB8fCBhcnQucHViZGF0ZT8uc2xpY2UoMCwgNCkgfHwgJycsXG4gICAgICBtZXNoVGVybXM6ICBtZXNoVGVybXNNYXBbaWRdIHx8IFtdLFxuICAgIH0pO1xuICB9XG5cbiAgcmV0dXJuIHJlc3VsdHM7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBDcm9zc1JlZiBjb25uZWN0b3IgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gZmV0Y2hDcm9zc1JlZihxdWVyeSwgcm93cyA9IDEwMCwgb2Zmc2V0ID0gMCkge1xuICBjb25zdCB1cmwgPSBgaHR0cHM6Ly9hcGkuY3Jvc3NyZWYub3JnL3dvcmtzP3F1ZXJ5PSR7ZW5jb2RlVVJJQ29tcG9uZW50KHF1ZXJ5KX0mcm93cz0ke3Jvd3N9Jm9mZnNldD0ke29mZnNldH0mc2VsZWN0PURPSSx0aXRsZSxjb250YWluZXItdGl0bGUsdHlwZSxwdWJsaXNoZWQsYXV0aG9yLGlzLXJlZmVyZW5jZWQtYnktY291bnQsc3ViamVjdCZmaWx0ZXI9dHlwZTpqb3VybmFsLWFydGljbGUmbWFpbHRvPXJlc2VhcmNoQGRyLWhhZml6LWVuZ2luZS5jb21gO1xuICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkodXJsLCB7IHRpbWVvdXQ6IDIwXzAwMCB9KTtcbiAgY29uc3QgZGF0YSA9IGF3YWl0IHJlcy5qc29uKCk7XG4gIHJldHVybiBkYXRhLm1lc3NhZ2U/Lml0ZW1zIHx8IFtdO1xufVxuXG4vLyBDcm9zc1JlZjogYm9va3MgKyBjaGFwdGVyc1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGZldGNoQ3Jvc3NSZWZCb29rcyhxdWVyeSwgcm93cyA9IDMwKSB7XG4gIGNvbnN0IHVybCA9IGBodHRwczovL2FwaS5jcm9zc3JlZi5vcmcvd29ya3M/cXVlcnk9JHtlbmNvZGVVUklDb21wb25lbnQocXVlcnkpfSZyb3dzPSR7cm93c30mc2VsZWN0PURPSSx0aXRsZSxjb250YWluZXItdGl0bGUsdHlwZSxwdWJsaXNoZWQsYXV0aG9yLGlzLXJlZmVyZW5jZWQtYnktY291bnQsc3ViamVjdCZmaWx0ZXI9dHlwZTpib29rLWNoYXB0ZXIsdHlwZTpib29rJm1haWx0bz1yZXNlYXJjaEBkci1oYWZpei1lbmdpbmUuY29tYDtcbiAgdHJ5IHtcbiAgICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkodXJsLCB7IHRpbWVvdXQ6IDE1XzAwMCB9KTtcbiAgICBjb25zdCBkYXRhID0gYXdhaXQgcmVzLmpzb24oKTtcbiAgICByZXR1cm4gKGRhdGEubWVzc2FnZT8uaXRlbXMgfHwgW10pLm1hcChpdGVtID0+ICh7IC4uLml0ZW0sIF9jb250ZW50X3R5cGU6ICdCb29rIENoYXB0ZXInIH0pKTtcbiAgfSBjYXRjaCAoXykgeyByZXR1cm4gW107IH1cbn1cblxuLy8gXHUyNTAwXHUyNTAwIE9wZW5BbGV4IGNvbm5lY3RvciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmNvbnN0IE9QRU5BTEVYX0JBU0UgPSAnaHR0cHM6Ly9hcGkub3BlbmFsZXgub3JnJztcblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGZldGNoT3BlbkFsZXgocXVlcnksIHBlclBhZ2UgPSAxMDAsIHBhZ2UgPSAxKSB7XG4gIGNvbnN0IGZpbHRlciA9ICd0eXBlOmFydGljbGUsaGFzX2Fic3RyYWN0OnRydWUnO1xuICBjb25zdCBmaWVsZHMgPSAnaWQsdGl0bGUsYWJzdHJhY3RfaW52ZXJ0ZWRfaW5kZXgsYXV0aG9yc2hpcHMscHJpbWFyeV9sb2NhdGlvbixwdWJsaWNhdGlvbl95ZWFyLGNpdGVkX2J5X2NvdW50LGRvaSxpZHMsY29uY2VwdHMnO1xuICBjb25zdCB1cmwgPSBgJHtPUEVOQUxFWF9CQVNFfS93b3Jrcz9zZWFyY2g9JHtlbmNvZGVVUklDb21wb25lbnQocXVlcnkpfSZmaWx0ZXI9JHtlbmNvZGVVUklDb21wb25lbnQoZmlsdGVyKX0mcGVyLXBhZ2U9JHtwZXJQYWdlfSZwYWdlPSR7cGFnZX0mc2VsZWN0PSR7ZmllbGRzfSZtYWlsdG89cmVzZWFyY2hAZHItaGFmaXotZW5naW5lLmNvbWA7XG4gIGNvbnN0IHJlcyAgPSBhd2FpdCBmZXRjaFdpdGhSZXRyeSh1cmwsIHsgdGltZW91dDogMjBfMDAwIH0pO1xuICBjb25zdCBkYXRhID0gYXdhaXQgcmVzLmpzb24oKTtcbiAgcmV0dXJuIGRhdGEucmVzdWx0cyB8fCBbXTtcbn1cblxuLy8gT3BlbkFsZXg6IGJvb2tzIGFuZCBjaGFwdGVyc1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGZldGNoT3BlbkFsZXhCb29rcyhxdWVyeSwgcGVyUGFnZSA9IDMwKSB7XG4gIGNvbnN0IGZpbHRlciA9ICd0eXBlOmJvb2stY2hhcHRlcnx0eXBlOmJvb2snO1xuICBjb25zdCBmaWVsZHMgPSAnaWQsdGl0bGUsYWJzdHJhY3RfaW52ZXJ0ZWRfaW5kZXgsYXV0aG9yc2hpcHMscHJpbWFyeV9sb2NhdGlvbixwdWJsaWNhdGlvbl95ZWFyLGNpdGVkX2J5X2NvdW50LGRvaSxpZHMsY29uY2VwdHMnO1xuICB0cnkge1xuICAgIGNvbnN0IHVybCA9IGAke09QRU5BTEVYX0JBU0V9L3dvcmtzP3NlYXJjaD0ke2VuY29kZVVSSUNvbXBvbmVudChxdWVyeSl9JmZpbHRlcj0ke2VuY29kZVVSSUNvbXBvbmVudChmaWx0ZXIpfSZwZXItcGFnZT0ke3BlclBhZ2V9JnBhZ2U9MSZzZWxlY3Q9JHtmaWVsZHN9Jm1haWx0bz1yZXNlYXJjaEBkci1oYWZpei1lbmdpbmUuY29tYDtcbiAgICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkodXJsLCB7IHRpbWVvdXQ6IDE1XzAwMCB9KTtcbiAgICBjb25zdCBkYXRhID0gYXdhaXQgcmVzLmpzb24oKTtcbiAgICByZXR1cm4gKGRhdGEucmVzdWx0cyB8fCBbXSkubWFwKHcgPT4gKHsgLi4udywgX2NvbnRlbnRfdHlwZTogJ0Jvb2sgQ2hhcHRlcicgfSkpO1xuICB9IGNhdGNoIChfKSB7IHJldHVybiBbXTsgfVxufVxuXG4vLyBcdTI1MDBcdTI1MDAgU2VtYW50aWMgU2Nob2xhciBjb25uZWN0b3IgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gZmV0Y2hTZW1hbnRpY1NjaG9sYXIocXVlcnksIGxpbWl0ID0gMTAwLCBvZmZzZXQgPSAwKSB7XG4gIGNvbnN0IGZpZWxkcyA9ICd0aXRsZSxhYnN0cmFjdCxhdXRob3JzLGpvdXJuYWwseWVhcixjaXRhdGlvbkNvdW50LGV4dGVybmFsSWRzLHVybCx2ZW51ZSxmaWVsZHNPZlN0dWR5LHBhcGVySWQnO1xuICBjb25zdCB1cmwgPSBgaHR0cHM6Ly9hcGkuc2VtYW50aWNzY2hvbGFyLm9yZy9ncmFwaC92MS9wYXBlci9zZWFyY2g/cXVlcnk9JHtlbmNvZGVVUklDb21wb25lbnQocXVlcnkpfSZsaW1pdD0ke2xpbWl0fSZvZmZzZXQ9JHtvZmZzZXR9JmZpZWxkcz0ke2ZpZWxkc31gO1xuICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkodXJsLCB7IGhlYWRlcnM6IHNzSGVhZGVycygpLCB0aW1lb3V0OiAyMF8wMDAgfSk7XG4gIGNvbnN0IGRhdGEgPSBhd2FpdCByZXMuanNvbigpO1xuICByZXR1cm4gZGF0YS5kYXRhIHx8IFtdO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgU2VtYW50aWMgU2Nob2xhcjogcmVzb2x2ZSBwYXBlciBJRCBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbi8vIFRyaWVzIERPSSBmaXJzdCwgdGhlbiB0aXRsZSBzZWFyY2guIFJldHVybnMgcGFwZXJJZCBvciBudWxsLlxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHJlc29sdmVTZW1hbnRpY1NjaG9sYXJJZChkb2ksIHRpdGxlLCB5ZWFyKSB7XG4gIC8vIFRyeSBET0kgbG9va3VwXG4gIGlmIChkb2kpIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgdXJsID0gYGh0dHBzOi8vYXBpLnNlbWFudGljc2Nob2xhci5vcmcvZ3JhcGgvdjEvcGFwZXIvRE9JOiR7ZW5jb2RlVVJJQ29tcG9uZW50KGRvaSl9P2ZpZWxkcz1wYXBlcklkLGV4dGVybmFsSWRzYDtcbiAgICAgIGNvbnN0IHJlcyAgPSBhd2FpdCBmZXRjaFdpdGhSZXRyeSh1cmwsIHsgaGVhZGVyczogc3NIZWFkZXJzKCksIHRpbWVvdXQ6IDhfMDAwIH0pO1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IHJlcy5qc29uKCk7XG4gICAgICBpZiAoZGF0YT8ucGFwZXJJZCkgcmV0dXJuIGRhdGEucGFwZXJJZDtcbiAgICB9IGNhdGNoIChfKSB7fVxuICB9XG5cbiAgLy8gRmFsbGJhY2s6IHRpdGxlIHNlYXJjaFxuICBpZiAodGl0bGUpIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgcSA9IGVuY29kZVVSSUNvbXBvbmVudCh0aXRsZS5zbGljZSgwLCAxMDApKTtcbiAgICAgIGNvbnN0IHVybCA9IGBodHRwczovL2FwaS5zZW1hbnRpY3NjaG9sYXIub3JnL2dyYXBoL3YxL3BhcGVyL3NlYXJjaD9xdWVyeT0ke3F9JmxpbWl0PTUmZmllbGRzPXBhcGVySWQsdGl0bGUseWVhcmA7XG4gICAgICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkodXJsLCB7IGhlYWRlcnM6IHNzSGVhZGVycygpLCB0aW1lb3V0OiA4XzAwMCB9KTtcbiAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCByZXMuanNvbigpO1xuICAgICAgY29uc3QgaGl0ID0gKGRhdGEuZGF0YSB8fCBbXSkuZmluZChwID0+IHtcbiAgICAgICAgY29uc3QgdGl0bGVNYXRjaCA9IHAudGl0bGU/LnRvTG93ZXJDYXNlKCkudHJpbSgpID09PSB0aXRsZS50b0xvd2VyQ2FzZSgpLnRyaW0oKTtcbiAgICAgICAgY29uc3QgeWVhck1hdGNoICA9ICF5ZWFyIHx8ICFwLnllYXIgfHwgTWF0aC5hYnMocC55ZWFyIC0geWVhcikgPD0gMTtcbiAgICAgICAgcmV0dXJuIHRpdGxlTWF0Y2ggJiYgeWVhck1hdGNoO1xuICAgICAgfSk7XG4gICAgICBpZiAoaGl0Py5wYXBlcklkKSByZXR1cm4gaGl0LnBhcGVySWQ7XG4gICAgfSBjYXRjaCAoXykge31cbiAgfVxuXG4gIHJldHVybiBudWxsO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgU2VtYW50aWMgU2Nob2xhcjogZmV0Y2ggcmVmZXJlbmNlcyBmb3IgYSBwYXBlciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBmZXRjaFJlZmVyZW5jZXMocGFwZXJJZCwgbGltaXQgPSA1MCkge1xuICBpZiAoIXBhcGVySWQpIHJldHVybiBbXTtcbiAgdHJ5IHtcbiAgICBjb25zdCBmaWVsZHMgPSAndGl0bGUsYWJzdHJhY3QsYXV0aG9ycyxqb3VybmFsLHllYXIsY2l0YXRpb25Db3VudCxleHRlcm5hbElkcyx1cmwsdmVudWUsZmllbGRzT2ZTdHVkeSxwYXBlcklkJztcbiAgICBjb25zdCB1cmwgPSBgaHR0cHM6Ly9hcGkuc2VtYW50aWNzY2hvbGFyLm9yZy9ncmFwaC92MS9wYXBlci8ke3BhcGVySWR9L3JlZmVyZW5jZXM/bGltaXQ9JHtsaW1pdH0mZmllbGRzPSR7ZmllbGRzfWA7XG4gICAgY29uc3QgcmVzICA9IGF3YWl0IGZldGNoV2l0aFJldHJ5KHVybCwgeyBoZWFkZXJzOiBzc0hlYWRlcnMoKSwgdGltZW91dDogMTVfMDAwIH0pO1xuICAgIGNvbnN0IGRhdGEgPSBhd2FpdCByZXMuanNvbigpO1xuICAgIHJldHVybiAoZGF0YS5kYXRhIHx8IFtdKS5tYXAociA9PiAoe1xuICAgICAgLi4uci5jaXRlZFBhcGVyLFxuICAgICAgX2lzX3JlZmVyZW5jZTogdHJ1ZSxcbiAgICAgIF9zb3VyY2VfcGFwZXI6IHBhcGVySWQsXG4gICAgfSkpLmZpbHRlcihwID0+IHA/LnBhcGVySWQpO1xuICB9IGNhdGNoIChfKSB7IHJldHVybiBbXTsgfVxufVxuXG4vLyBcdTI1MDBcdTI1MDAgU2VtYW50aWMgU2Nob2xhcjogZmV0Y2ggY2l0YXRpb25zIGZvciBhIHBhcGVyIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGZldGNoQ2l0YXRpb25zKHBhcGVySWQsIGxpbWl0ID0gNTApIHtcbiAgaWYgKCFwYXBlcklkKSByZXR1cm4gW107XG4gIHRyeSB7XG4gICAgY29uc3QgZmllbGRzID0gJ3RpdGxlLGFic3RyYWN0LGF1dGhvcnMsam91cm5hbCx5ZWFyLGNpdGF0aW9uQ291bnQsZXh0ZXJuYWxJZHMsdXJsLHZlbnVlLGZpZWxkc09mU3R1ZHkscGFwZXJJZCc7XG4gICAgY29uc3QgdXJsID0gYGh0dHBzOi8vYXBpLnNlbWFudGljc2Nob2xhci5vcmcvZ3JhcGgvdjEvcGFwZXIvJHtwYXBlcklkfS9jaXRhdGlvbnM/bGltaXQ9JHtsaW1pdH0mZmllbGRzPSR7ZmllbGRzfWA7XG4gICAgY29uc3QgcmVzICA9IGF3YWl0IGZldGNoV2l0aFJldHJ5KHVybCwgeyBoZWFkZXJzOiBzc0hlYWRlcnMoKSwgdGltZW91dDogMTVfMDAwIH0pO1xuICAgIGNvbnN0IGRhdGEgPSBhd2FpdCByZXMuanNvbigpO1xuICAgIHJldHVybiAoZGF0YS5kYXRhIHx8IFtdKS5tYXAociA9PiAoe1xuICAgICAgLi4uci5jaXRpbmdQYXBlcixcbiAgICAgIF9pc19jaXRhdGlvbjogdHJ1ZSxcbiAgICAgIF9zb3VyY2VfcGFwZXI6IHBhcGVySWQsXG4gICAgfSkpLmZpbHRlcihwID0+IHA/LnBhcGVySWQpO1xuICB9IGNhdGNoIChfKSB7IHJldHVybiBbXTsgfVxufVxuXG4vLyBGZXRjaCBjaXRhdGlvbiBjb3VudHMgZm9yIGEgbGlzdCBvZiBET0lzIChjaXRhdGlvbnMgcmVmcmVzaClcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBmZXRjaENpdGF0aW9uQ291bnRzKGRvaXMpIHtcbiAgY29uc3QgcmVzdWx0cyA9IHt9O1xuICBjb25zdCBiYXRjaFNpemUgPSA1MDA7XG4gIGZvciAobGV0IGkgPSAwOyBpIDwgZG9pcy5sZW5ndGg7IGkgKz0gYmF0Y2hTaXplKSB7XG4gICAgY29uc3QgYmF0Y2ggPSBkb2lzLnNsaWNlKGksIGkgKyBiYXRjaFNpemUpO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkoJ2h0dHBzOi8vYXBpLnNlbWFudGljc2Nob2xhci5vcmcvZ3JhcGgvdjEvcGFwZXIvYmF0Y2gnLCB7XG4gICAgICAgIG1ldGhvZDogJ1BPU1QnLFxuICAgICAgICBoZWFkZXJzOiB7ICdDb250ZW50LVR5cGUnOiAnYXBwbGljYXRpb24vanNvbicsIC4uLnNzSGVhZGVycygpIH0sXG4gICAgICAgIGJvZHk6IEpTT04uc3RyaW5naWZ5KHsgaWRzOiBiYXRjaC5tYXAoZCA9PiBgRE9JOiR7ZH1gKSwgZmllbGRzOiAnY2l0YXRpb25Db3VudCxleHRlcm5hbElkcycgfSksXG4gICAgICAgIHRpbWVvdXQ6IDMwXzAwMCxcbiAgICAgIH0pO1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IHJlcy5qc29uKCk7XG4gICAgICBmb3IgKGNvbnN0IHBhcGVyIG9mIChBcnJheS5pc0FycmF5KGRhdGEpID8gZGF0YSA6IFtdKSkge1xuICAgICAgICBpZiAoIXBhcGVyKSBjb250aW51ZTtcbiAgICAgICAgY29uc3QgZG9pID0gcGFwZXIuZXh0ZXJuYWxJZHM/LkRPSTtcbiAgICAgICAgaWYgKGRvaSkgcmVzdWx0c1tkb2ldID0gcGFwZXIuY2l0YXRpb25Db3VudCB8fCAwO1xuICAgICAgfVxuICAgIH0gY2F0Y2ggKF8pIHt9XG4gICAgYXdhaXQgZGVsYXkoMzAwKTtcbiAgfVxuICByZXR1cm4gcmVzdWx0cztcbn1cblxuLy8gXHUyNTAwXHUyNTAwIENsaW5pY2FsVHJpYWxzLmdvdiBjb25uZWN0b3IgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gZmV0Y2hDbGluaWNhbFRyaWFscyhxdWVyeSwgbWF4UmVzdWx0cyA9IDIwKSB7XG4gIHRyeSB7XG4gICAgY29uc3QgdXJsID0gYGh0dHBzOi8vY2xpbmljYWx0cmlhbHMuZ292L2FwaS92Mi9zdHVkaWVzP3F1ZXJ5LnRlcm09JHtlbmNvZGVVUklDb21wb25lbnQocXVlcnkpfSZwYWdlU2l6ZT0ke21heFJlc3VsdHN9JmZvcm1hdD1qc29uJmZpZWxkcz1OQ1RJZCxCcmllZlRpdGxlLE9mZmljaWFsVGl0bGUsQnJpZWZTdW1tYXJ5LENvbmRpdGlvbixJbnRlcnZlbnRpb25OYW1lLFBoYXNlLFN0dWR5VHlwZSxTdGFydERhdGUsQ29tcGxldGlvbkRhdGUsT3ZlcmFsbFN0YXR1cyxFbnJvbGxtZW50Q291bnRgO1xuICAgIGNvbnN0IHJlcyAgPSBhd2FpdCBmZXRjaFdpdGhSZXRyeSh1cmwsIHsgdGltZW91dDogMTJfMDAwIH0pO1xuICAgIGNvbnN0IGRhdGEgPSBhd2FpdCByZXMuanNvbigpO1xuICAgIHJldHVybiAoZGF0YS5zdHVkaWVzIHx8IFtdKS5tYXAocyA9PiAoe1xuICAgICAgLi4ucyxcbiAgICAgIF9jb250ZW50X3R5cGU6ICdDbGluaWNhbCBUcmlhbCcsXG4gICAgfSkpO1xuICB9IGNhdGNoIChfKSB7IHJldHVybiBbXTsgfVxufVxuXG4vLyBcdTI1MDBcdTI1MDAgTGVucy5vcmcgcGF0ZW50IGNvbm5lY3RvciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBmZXRjaFBhdGVudHMocXVlcnksIHNpemUgPSAxMCkge1xuICBpZiAoIXByb2Nlc3MuZW52LkxFTlNfQVBJX0tFWSkgcmV0dXJuIFtdO1xuICB0cnkge1xuICAgIGNvbnN0IHVybCAgPSAnaHR0cHM6Ly9hcGkubGVucy5vcmcvcGF0ZW50L3NlYXJjaCc7XG4gICAgY29uc3QgYm9keSA9IHtcbiAgICAgIHF1ZXJ5OiB7IHF1ZXJ5X3N0cmluZzogeyBxdWVyeSwgZmllbGRzOiBbJ3RpdGxlJywgJ2Fic3RyYWN0JywgJ2NsYWltcyddIH0gfSxcbiAgICAgIHNpemUsXG4gICAgICBpbmNsdWRlOiBbJ2xlbnNfaWQnLCd0aXRsZScsJ2Fic3RyYWN0JywnaW52ZW50b3InLCdkYXRlX3B1Ymxpc2hlZCcsJ2p1cmlzZGljdGlvbicsJ2RvY19udW1iZXInXSxcbiAgICB9O1xuICAgIGNvbnN0IHJlcyA9IGF3YWl0IGZldGNoV2l0aFJldHJ5KHVybCwge1xuICAgICAgbWV0aG9kOiAgJ1BPU1QnLFxuICAgICAgaGVhZGVyczogeyAnQXV0aG9yaXphdGlvbic6IGBCZWFyZXIgJHtwcm9jZXNzLmVudi5MRU5TX0FQSV9LRVl9YCwgJ0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJyB9LFxuICAgICAgYm9keTogSlNPTi5zdHJpbmdpZnkoYm9keSksXG4gICAgICB0aW1lb3V0OiAxMl8wMDAsXG4gICAgfSk7XG4gICAgY29uc3QgZGF0YSA9IGF3YWl0IHJlcy5qc29uKCk7XG4gICAgcmV0dXJuIChkYXRhLmRhdGEgfHwgW10pLm1hcChwID0+ICh7IC4uLnAsIF9jb250ZW50X3R5cGU6ICdQYXRlbnQnIH0pKTtcbiAgfSBjYXRjaCAoXykgeyByZXR1cm4gW107IH1cbn1cblxuLy8gXHUyNTAwXHUyNTAwIFdITy9GREEvTklDRSBndWlkZWxpbmUgc2VhcmNoICh2aWEgUHViTWVkIGZpbHRlcikgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gZmV0Y2hHdWlkZWxpbmVzKHF1ZXJ5LCBtYXhSZXN1bHRzID0gMTApIHtcbiAgdHJ5IHtcbiAgICBjb25zdCBndWlkZVF1ZXJ5ID0gYCR7cXVlcnl9IEFORCAoZ3VpZGVsaW5lW3B0XSBPUiBwcmFjdGljZSBndWlkZWxpbmVbcHRdIE9SIFwiY2xpbmljYWwgcHJhY3RpY2UgZ3VpZGVsaW5lXCJbdGldKWA7XG4gICAgY29uc3QgdXJsID0gYCR7UFVCTUVEX0JBU0V9ZXNlYXJjaC5mY2dpP2RiPXB1Ym1lZCZ0ZXJtPSR7ZW5jb2RlVVJJQ29tcG9uZW50KGd1aWRlUXVlcnkpfSZyZXRtYXg9JHttYXhSZXN1bHRzfSZyZXRtb2RlPWpzb24mc29ydD1yZWxldmFuY2Uke1BVQk1FRF9LRVl9YDtcbiAgICBjb25zdCByZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkodXJsLCB7IHRpbWVvdXQ6IDEwXzAwMCB9KTtcbiAgICBjb25zdCBkYXRhID0gYXdhaXQgcmVzLmpzb24oKTtcbiAgICBjb25zdCBpZHMgID0gZGF0YS5lc2VhcmNocmVzdWx0Py5pZGxpc3QgfHwgW107XG4gICAgaWYgKCFpZHMubGVuZ3RoKSByZXR1cm4gW107XG5cbiAgICBjb25zdCBzdW1tVXJsID0gYCR7UFVCTUVEX0JBU0V9ZXN1bW1hcnkuZmNnaT9kYj1wdWJtZWQmaWQ9JHtpZHMuam9pbignLCcpfSZyZXRtb2RlPWpzb24ke1BVQk1FRF9LRVl9YDtcbiAgICBjb25zdCBzdW1SZXMgID0gYXdhaXQgZmV0Y2hXaXRoUmV0cnkoc3VtbVVybCwgeyB0aW1lb3V0OiAxMF8wMDAgfSk7XG4gICAgY29uc3Qgc3VtRGF0YSA9IGF3YWl0IHN1bVJlcy5qc29uKCk7XG5cbiAgICByZXR1cm4gaWRzLm1hcChpZCA9PiB7XG4gICAgICBjb25zdCBhcnQgPSBzdW1EYXRhLnJlc3VsdD8uW2lkXTtcbiAgICAgIGlmICghYXJ0KSByZXR1cm4gbnVsbDtcbiAgICAgIHJldHVybiB7XG4gICAgICAgIHBtaWQ6IGlkLFxuICAgICAgICB0aXRsZTogYXJ0LnRpdGxlIHx8ICcnLFxuICAgICAgICBqb3VybmFsOiBhcnQuZnVsbGpvdXJuYWxuYW1lIHx8IGFydC5zb3VyY2UgfHwgJycsXG4gICAgICAgIHllYXI6IGFydC5wdWJkYXRlID8gcGFyc2VJbnQoYXJ0LnB1YmRhdGUpIDogbnVsbCxcbiAgICAgICAgX2NvbnRlbnRfdHlwZTogJ0d1aWRlbGluZScsXG4gICAgICAgIF9wdWJtZWRfcmF3OiBhcnQsXG4gICAgICB9O1xuICAgIH0pLmZpbHRlcihCb29sZWFuKTtcbiAgfSBjYXRjaCAoXykgeyByZXR1cm4gW107IH1cbn1cblxuLy8gXHUyNTAwXHUyNTAwIERPTVBhcnNlciBmb3IgTm9kZS5qcyAodmlhIHhtbGRvbSwgb3IgYnVpbHQtaW4gaWYgYXZhaWxhYmxlKSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmFzeW5jIGZ1bmN0aW9uIGltcG9ydERPTVBhcnNlcigpIHtcbiAgaWYgKHR5cGVvZiBET01QYXJzZXIgIT09ICd1bmRlZmluZWQnKSByZXR1cm4gRE9NUGFyc2VyO1xuICB0cnkge1xuICAgIGNvbnN0IHsgRE9NUGFyc2VyOiBOb2RlRFAgfSA9IGF3YWl0IGltcG9ydCgnQHhtbGRvbS94bWxkb20nKTtcbiAgICByZXR1cm4gTm9kZURQO1xuICB9IGNhdGNoIChfKSB7XG4gICAgcmV0dXJuIGNsYXNzIHtcbiAgICAgIHBhcnNlRnJvbVN0cmluZygpIHtcbiAgICAgICAgcmV0dXJuIHsgcXVlcnlTZWxlY3RvckFsbDogKCkgPT4gW10gfTtcbiAgICAgIH1cbiAgICB9O1xuICB9XG59XG4iLCAiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWJcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZmlsZW5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpL19saWIvbm9ybWFsaXplLmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL3Byb2plY3QvYXBpL19saWIvbm9ybWFsaXplLmpzXCI7aW1wb3J0IGNyeXB0byBmcm9tICdjcnlwdG8nO1xuaW1wb3J0IHsgY2xhc3NpZnlTdHVkeSwgY2xhc3NpZnlEb21haW4sIGNsYXNzaWZ5Sm91cm5hbFF1YWxpdHkgfSBmcm9tICcuL2NsYXNzaWZ5LmpzJztcblxuLy8gXHUyNTAwXHUyNTAwIERPSSBub3JtYWxpemF0aW9uIChcdTAwQTcxNykgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplRG9pKHJhdykge1xuICBpZiAoIXJhdykgcmV0dXJuIG51bGw7XG4gIGxldCBkID0gKHJhdyArICcnKVxuICAgIC50cmltKClcbiAgICAudG9Mb3dlckNhc2UoKVxuICAgIC5yZXBsYWNlKC9eaHR0cHM/OlxcL1xcLyhkeFxcLik/ZG9pXFwub3JnXFwvL2ksICcnKVxuICAgIC50cmltKCk7XG4gIHJldHVybiBkLnN0YXJ0c1dpdGgoJzEwLicpICYmICFkLmluY2x1ZGVzKCcgJykgJiYgZC5sZW5ndGggPiA2ID8gZCA6IG51bGw7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBUaXRsZSBub3JtYWxpemF0aW9uIChcdTAwQTcxNykgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplVGl0bGUocmF3KSB7XG4gIGlmICghcmF3KSByZXR1cm4gJyc7XG4gIHJldHVybiAocmF3ICsgJycpXG4gICAgLnRvTG93ZXJDYXNlKClcbiAgICAucmVwbGFjZSgvPFtePl0rPi9nLCAnJykgICAvLyBzdHJpcCBIVE1MXG4gICAgLnJlcGxhY2UoL1teXFx3XFxzXS9nLCAnICcpICAvLyByZW1vdmUgcHVuY3R1YXRpb25cbiAgICAucmVwbGFjZSgvXFxzKy9nLCAnICcpXG4gICAgLnRyaW0oKTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIFN0YWJsZSBwYXBlciBJRCBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBtYWtlSWQoZG9pLCB0aXRsZSwgeWVhcikge1xuICBpZiAoZG9pKSByZXR1cm4gYGRvaToke25vcm1hbGl6ZURvaShkb2kpIHx8IGRvaX1gO1xuICBjb25zdCBoYXNoID0gY3J5cHRvXG4gICAgLmNyZWF0ZUhhc2goJ3NoYTI1NicpXG4gICAgLnVwZGF0ZShgJHtub3JtYWxpemVUaXRsZSh0aXRsZSl9fCR7eWVhciB8fCAnJ31gKVxuICAgIC5kaWdlc3QoJ2hleCcpXG4gICAgLnNsaWNlKDAsIDE2KTtcbiAgcmV0dXJuIGBoYXNoOiR7aGFzaH1gO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgRGVkdXAga2V5ICh0aXRsZSt5ZWFyLCBub3JtYWxpemVkKSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBkZWR1cEtleSh0aXRsZSwgeWVhcikge1xuICByZXR1cm4gYCR7bm9ybWFsaXplVGl0bGUodGl0bGUpLnNsaWNlKDAsIDYwKX18JHt5ZWFyIHx8ICcnfWA7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBQdWJNZWQgbm9ybWFsaXplciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBub3JtYWxpemVQdWJNZWQoeyBhcnQsIHBtaWQsIGRvaSwgYWJzdHJhY3QsIGF1dGhvcnMsIHllYXIsIG1lc2hUZXJtcyB9KSB7XG4gIGNvbnN0IHRpdGxlICAgPSAoYXJ0LnRpdGxlIHx8ICdVbnRpdGxlZCcpLnJlcGxhY2UoLzxbXj5dKz4vZywgJycpLnRyaW0oKTtcbiAgY29uc3Qgam91cm5hbCA9IGFydC5mdWxsam91cm5hbG5hbWUgfHwgYXJ0LnNvdXJjZSB8fCAnJztcbiAgY29uc3QgZCAgICAgICA9IG5vcm1hbGl6ZURvaShkb2kpO1xuICBjb25zdCBpZCAgICAgID0gbWFrZUlkKGQsIHRpdGxlLCB5ZWFyKTtcbiAgY29uc3QgY2xhc3NpZiA9IGNsYXNzaWZ5U3R1ZHkodGl0bGUgKyAnICcgKyBhYnN0cmFjdCk7XG4gIGNvbnN0IGRvbWFpbiAgPSBjbGFzc2lmeURvbWFpbih0aXRsZSArICcgJyArIGFic3RyYWN0KTtcbiAgY29uc3QgcXVhbGl0eSA9IGNsYXNzaWZ5Sm91cm5hbFF1YWxpdHkoam91cm5hbCk7XG5cbiAgcmV0dXJuIHtcbiAgICBpZCxcbiAgICBkb2k6IGQsXG4gICAgdGl0bGUsXG4gICAgYWJzdHJhY3Q6IGFic3RyYWN0IHx8ICcnLFxuICAgIGF1dGhvcnM6IGF1dGhvcnMgfHwgW10sXG4gICAgam91cm5hbCxcbiAgICB5ZWFyOiB5ZWFyID8gcGFyc2VJbnQoeWVhcikgOiBudWxsLFxuICAgIHNvdXJjZTogWydwdWJtZWQnXSxcbiAgICBtZXNoX3Rlcm1zOiBtZXNoVGVybXMgfHwgW10sXG4gICAga2V5d29yZHM6IFtdLFxuICAgIGNpdGF0aW9uczogMCxcbiAgICBzdHVkeV90eXBlOiBjbGFzc2lmLnN0dWR5VHlwZSxcbiAgICBkb21haW4sXG4gICAgam91cm5hbF9xdWFsaXR5OiBxdWFsaXR5LFxuICAgIHBtaWQ6IHBtaWQgfHwgbnVsbCxcbiAgICBsaW5rOiBgaHR0cHM6Ly9wdWJtZWQubmNiaS5ubG0ubmloLmdvdi8ke3BtaWR9L2AsXG4gICAgX2xldmVsOiBjbGFzc2lmLmxldmVsLFxuICAgIGNvbnRlbnRfdHlwZTogbnVsbCxcbiAgfTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIENyb3NzUmVmIG5vcm1hbGl6ZXIgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplQ3Jvc3NSZWYoaXRlbSkge1xuICBjb25zdCB0aXRsZSAgID0gKGl0ZW0udGl0bGU/LlswXSB8fCAnVW50aXRsZWQnKS50cmltKCk7XG4gIGNvbnN0IGpvdXJuYWwgPSBpdGVtWydjb250YWluZXItdGl0bGUnXT8uWzBdIHx8ICcnO1xuICBjb25zdCBkICAgICAgID0gbm9ybWFsaXplRG9pKGl0ZW0uRE9JKTtcbiAgY29uc3QgeWVhckFyciA9IGl0ZW0ucHVibGlzaGVkPy5bJ2RhdGUtcGFydHMnXT8uWzBdO1xuICBjb25zdCB5ZWFyICAgID0geWVhckFycj8uWzBdID8gcGFyc2VJbnQoeWVhckFyclswXSkgOiBudWxsO1xuICBjb25zdCBpZCAgICAgID0gbWFrZUlkKGQsIHRpdGxlLCB5ZWFyKTtcbiAgY29uc3QgY2xhc3NpZiA9IGNsYXNzaWZ5U3R1ZHkodGl0bGUpO1xuICBjb25zdCBkb21haW4gID0gY2xhc3NpZnlEb21haW4odGl0bGUgKyAnICcgKyBqb3VybmFsKTtcbiAgY29uc3QgcXVhbGl0eSA9IGNsYXNzaWZ5Sm91cm5hbFF1YWxpdHkoam91cm5hbCk7XG5cbiAgY29uc3QgYXV0aG9ycyA9IChpdGVtLmF1dGhvciB8fCBbXSkuc2xpY2UoMCwgOCkubWFwKGEgPT4ge1xuICAgIGNvbnN0IGxhc3QgPSBhLmZhbWlseSB8fCAnJztcbiAgICBjb25zdCBpbml0ID0gYS5naXZlbiA/IGEuZ2l2ZW4uY2hhckF0KDApICsgJy4nIDogJyc7XG4gICAgcmV0dXJuIGluaXQgPyBgJHtsYXN0fSAke2luaXR9YCA6IGxhc3Q7XG4gIH0pLmZpbHRlcihCb29sZWFuKTtcblxuICBjb25zdCBjb250ZW50VHlwZSA9IGl0ZW0uX2NvbnRlbnRfdHlwZSB8fFxuICAgIChbJ2Jvb2stY2hhcHRlcicsICdib29rJ10uaW5jbHVkZXMoaXRlbS50eXBlKSA/ICdCb29rIENoYXB0ZXInIDogbnVsbCk7XG5cbiAgcmV0dXJuIHtcbiAgICBpZCxcbiAgICBkb2k6IGQsXG4gICAgdGl0bGUsXG4gICAgYWJzdHJhY3Q6ICcnLFxuICAgIGF1dGhvcnMsXG4gICAgam91cm5hbCxcbiAgICB5ZWFyLFxuICAgIHNvdXJjZTogWydjcm9zc3JlZiddLFxuICAgIG1lc2hfdGVybXM6IFtdLFxuICAgIGtleXdvcmRzOiAoaXRlbS5zdWJqZWN0IHx8IFtdKS5zbGljZSgwLCAxMCksXG4gICAgY2l0YXRpb25zOiBpdGVtWydpcy1yZWZlcmVuY2VkLWJ5LWNvdW50J10gfHwgMCxcbiAgICBzdHVkeV90eXBlOiBjbGFzc2lmLnN0dWR5VHlwZSxcbiAgICBkb21haW4sXG4gICAgam91cm5hbF9xdWFsaXR5OiBxdWFsaXR5LFxuICAgIHBtaWQ6IG51bGwsXG4gICAgbGluazogZCA/IGBodHRwczovL2RvaS5vcmcvJHtkfWAgOiBudWxsLFxuICAgIF9sZXZlbDogY2xhc3NpZi5sZXZlbCxcbiAgICBjb250ZW50X3R5cGU6IGNvbnRlbnRUeXBlLFxuICB9O1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgT3BlbkFsZXggbm9ybWFsaXplciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBub3JtYWxpemVPcGVuQWxleCh3b3JrKSB7XG4gIGNvbnN0IHRpdGxlICAgPSAod29yay50aXRsZSB8fCAnVW50aXRsZWQnKS50cmltKCk7XG4gIGNvbnN0IGpvdXJuYWwgPSB3b3JrLnByaW1hcnlfbG9jYXRpb24/LnNvdXJjZT8uZGlzcGxheV9uYW1lIHx8ICcnO1xuICBjb25zdCBkICAgICAgID0gbm9ybWFsaXplRG9pKHdvcmsuZG9pKTtcbiAgY29uc3QgeWVhciAgICA9IHdvcmsucHVibGljYXRpb25feWVhciA/IHBhcnNlSW50KHdvcmsucHVibGljYXRpb25feWVhcikgOiBudWxsO1xuICBjb25zdCBpZCAgICAgID0gbWFrZUlkKGQsIHRpdGxlLCB5ZWFyKTtcbiAgY29uc3QgY2xhc3NpZiA9IGNsYXNzaWZ5U3R1ZHkodGl0bGUpO1xuICBjb25zdCBkb21haW4gID0gY2xhc3NpZnlEb21haW4odGl0bGUgKyAnICcgKyBqb3VybmFsKTtcbiAgY29uc3QgcXVhbGl0eSA9IGNsYXNzaWZ5Sm91cm5hbFF1YWxpdHkoam91cm5hbCk7XG5cbiAgY29uc3QgYXV0aG9ycyA9ICh3b3JrLmF1dGhvcnNoaXBzIHx8IFtdKS5zbGljZSgwLCA4KS5tYXAoYSA9PiB7XG4gICAgY29uc3QgbmFtZSAgPSBhLmF1dGhvcj8uZGlzcGxheV9uYW1lIHx8ICcnO1xuICAgIGNvbnN0IHBhcnRzID0gbmFtZS5zcGxpdCgnICcpO1xuICAgIHJldHVybiBwYXJ0cy5sZW5ndGggPj0gMlxuICAgICAgPyBgJHtwYXJ0c1twYXJ0cy5sZW5ndGggLSAxXX0gJHtwYXJ0c1swXS5jaGFyQXQoMCl9LmBcbiAgICAgIDogbmFtZTtcbiAgfSkuZmlsdGVyKEJvb2xlYW4pO1xuXG4gIGxldCBhYnN0cmFjdCA9ICcnO1xuICBpZiAod29yay5hYnN0cmFjdF9pbnZlcnRlZF9pbmRleCkge1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBtYXhQb3MgPSBNYXRoLm1heCguLi5PYmplY3QudmFsdWVzKHdvcmsuYWJzdHJhY3RfaW52ZXJ0ZWRfaW5kZXgpLmZsYXQoKSk7XG4gICAgICBjb25zdCB3b3JkcyAgPSBuZXcgQXJyYXkobWF4UG9zICsgMSkuZmlsbCgnJyk7XG4gICAgICBmb3IgKGNvbnN0IFt3b3JkLCBwb3NpdGlvbnNdIG9mIE9iamVjdC5lbnRyaWVzKHdvcmsuYWJzdHJhY3RfaW52ZXJ0ZWRfaW5kZXgpKSB7XG4gICAgICAgIGZvciAoY29uc3QgcG9zIG9mIHBvc2l0aW9ucykgd29yZHNbcG9zXSA9IHdvcmQ7XG4gICAgICB9XG4gICAgICBhYnN0cmFjdCA9IHdvcmRzLmpvaW4oJyAnKS50cmltKCk7XG4gICAgfSBjYXRjaCAoXykge31cbiAgfVxuXG4gIGNvbnN0IGNvbmNlcHRzID0gKHdvcmsuY29uY2VwdHMgfHwgW10pXG4gICAgLmZpbHRlcihjID0+IGMuc2NvcmUgPiAwLjMpXG4gICAgLm1hcChjID0+IGMuZGlzcGxheV9uYW1lKVxuICAgIC5zbGljZSgwLCAxMCk7XG5cbiAgY29uc3QgY29udGVudFR5cGUgPSB3b3JrLl9jb250ZW50X3R5cGUgfHxcbiAgICAoWydib29rLWNoYXB0ZXInLCAnYm9vayddLmluY2x1ZGVzKHdvcmsudHlwZSkgPyAnQm9vayBDaGFwdGVyJyA6IG51bGwpO1xuXG4gIHJldHVybiB7XG4gICAgaWQsXG4gICAgZG9pOiBkLFxuICAgIHRpdGxlLFxuICAgIGFic3RyYWN0LFxuICAgIGF1dGhvcnMsXG4gICAgam91cm5hbCxcbiAgICB5ZWFyLFxuICAgIHNvdXJjZTogWydvcGVuYWxleCddLFxuICAgIG1lc2hfdGVybXM6IFtdLFxuICAgIGtleXdvcmRzOiBjb25jZXB0cyxcbiAgICBjaXRhdGlvbnM6IHdvcmsuY2l0ZWRfYnlfY291bnQgfHwgMCxcbiAgICBzdHVkeV90eXBlOiBjbGFzc2lmLnN0dWR5VHlwZSxcbiAgICBkb21haW4sXG4gICAgam91cm5hbF9xdWFsaXR5OiBxdWFsaXR5LFxuICAgIHBtaWQ6IHdvcmsuaWRzPy5wbWlkPy5yZXBsYWNlKCdodHRwczovL3B1Ym1lZC5uY2JpLm5sbS5uaWguZ292LycsICcnKSB8fCBudWxsLFxuICAgIGxpbms6IGQgPyBgaHR0cHM6Ly9kb2kub3JnLyR7ZH1gIDogKHdvcmsuaWQgfHwgbnVsbCksXG4gICAgX2xldmVsOiBjbGFzc2lmLmxldmVsLFxuICAgIGNvbnRlbnRfdHlwZTogY29udGVudFR5cGUsXG4gIH07XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBTZW1hbnRpYyBTY2hvbGFyIG5vcm1hbGl6ZXIgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplU2VtYW50aWNTY2hvbGFyKHBhcGVyKSB7XG4gIGNvbnN0IHRpdGxlICAgPSAocGFwZXIudGl0bGUgfHwgJ1VudGl0bGVkJykudHJpbSgpO1xuICBjb25zdCBqb3VybmFsID0gcGFwZXIuam91cm5hbD8ubmFtZSB8fCBwYXBlci52ZW51ZSB8fCAnJztcbiAgY29uc3QgZCAgICAgICA9IG5vcm1hbGl6ZURvaShwYXBlci5leHRlcm5hbElkcz8uRE9JKTtcbiAgY29uc3QgeWVhciAgICA9IHBhcGVyLnllYXIgPyBwYXJzZUludChwYXBlci55ZWFyKSA6IG51bGw7XG4gIGNvbnN0IGlkICAgICAgPSBtYWtlSWQoZCwgdGl0bGUsIHllYXIpO1xuICBjb25zdCBjbGFzc2lmID0gY2xhc3NpZnlTdHVkeSh0aXRsZSArICcgJyArIChwYXBlci5hYnN0cmFjdCB8fCAnJykpO1xuICBjb25zdCBkb21haW4gID0gY2xhc3NpZnlEb21haW4odGl0bGUgKyAnICcgKyBqb3VybmFsKTtcbiAgY29uc3QgcXVhbGl0eSA9IGNsYXNzaWZ5Sm91cm5hbFF1YWxpdHkoam91cm5hbCk7XG4gIGNvbnN0IGF1dGhvcnMgPSAocGFwZXIuYXV0aG9ycyB8fCBbXSkuc2xpY2UoMCwgOCkubWFwKGEgPT4gYS5uYW1lIHx8ICcnKS5maWx0ZXIoQm9vbGVhbik7XG5cbiAgY29uc3QgcG1pZCA9IHBhcGVyLmV4dGVybmFsSWRzPy5QdWJNZWQgfHwgbnVsbDtcbiAgLy8gUHJlZmVyIFB1Yk1lZCBsaW5rIHdoZW4gd2UgaGF2ZSBhIHBtaWQsIHRoZW4gRE9JLCB0aGVuIFNTIHVybFxuICBjb25zdCBsaW5rID0gcG1pZFxuICAgID8gYGh0dHBzOi8vcHVibWVkLm5jYmkubmxtLm5paC5nb3YvJHtwbWlkfS9gXG4gICAgOiAoZCA/IGBodHRwczovL2RvaS5vcmcvJHtkfWAgOiBwYXBlci51cmwgfHwgbnVsbCk7XG5cbiAgcmV0dXJuIHtcbiAgICBpZCxcbiAgICBkb2k6IGQsXG4gICAgdGl0bGUsXG4gICAgYWJzdHJhY3Q6IHBhcGVyLmFic3RyYWN0IHx8ICcnLFxuICAgIGF1dGhvcnMsXG4gICAgam91cm5hbCxcbiAgICB5ZWFyLFxuICAgIHNvdXJjZTogWydzZW1hbnRpY3NjaG9sYXInXSxcbiAgICBtZXNoX3Rlcm1zOiBbXSxcbiAgICBrZXl3b3JkczogKHBhcGVyLmZpZWxkc09mU3R1ZHkgfHwgW10pLnNsaWNlKDAsIDEwKSxcbiAgICBjaXRhdGlvbnM6IHBhcGVyLmNpdGF0aW9uQ291bnQgfHwgMCxcbiAgICBzdHVkeV90eXBlOiBjbGFzc2lmLnN0dWR5VHlwZSxcbiAgICBkb21haW4sXG4gICAgam91cm5hbF9xdWFsaXR5OiBxdWFsaXR5LFxuICAgIHBtaWQsXG4gICAgbGluayxcbiAgICBfbGV2ZWw6IGNsYXNzaWYubGV2ZWwsXG4gICAgY29udGVudF90eXBlOiBudWxsLFxuICAgIC8vIEV4cGFuc2lvbiB0YWdzIChzZXQgZXh0ZXJuYWxseSBhZnRlciBub3JtYWxpemF0aW9uKVxuICAgIF9pc19yZWZlcmVuY2U6ICBwYXBlci5faXNfcmVmZXJlbmNlICB8fCBmYWxzZSxcbiAgICBfaXNfY2l0YXRpb246ICAgcGFwZXIuX2lzX2NpdGF0aW9uICAgfHwgZmFsc2UsXG4gICAgX3NvdXJjZV9wYXBlcjogIHBhcGVyLl9zb3VyY2VfcGFwZXIgIHx8IG51bGwsXG4gIH07XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBDbGluaWNhbFRyaWFscy5nb3Ygbm9ybWFsaXplciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBub3JtYWxpemVDbGluaWNhbFRyaWFsKHN0dWR5KSB7XG4gIGNvbnN0IHByb3QgICAgPSBzdHVkeS5wcm90b2NvbFNlY3Rpb24gfHwgc3R1ZHk7XG4gIGNvbnN0IGlkTW9kICAgPSBwcm90LmlkZW50aWZpY2F0aW9uTW9kdWxlIHx8IHt9O1xuICBjb25zdCBkZXNjTW9kID0gcHJvdC5kZXNjcmlwdGlvbk1vZHVsZSAgICB8fCB7fTtcbiAgY29uc3Qgc3RhdE1vZCA9IHByb3Quc3RhdHVzTW9kdWxlICAgICAgICAgfHwge307XG4gIGNvbnN0IGRlc01vZCAgPSBwcm90LmRlc2lnbk1vZHVsZSAgICAgICAgIHx8IHt9O1xuICBjb25zdCBhcm1zTW9kID0gcHJvdC5hcm1zSW50ZXJ2ZW50aW9uc01vZHVsZSB8fCB7fTtcblxuICBjb25zdCBuY3RJZCAgPSBzdHVkeS5OQ1RJZCB8fCBpZE1vZC5uY3RJZCB8fCAnJztcbiAgY29uc3QgdGl0bGUgID0gc3R1ZHkuT2ZmaWNpYWxUaXRsZSB8fCBzdHVkeS5CcmllZlRpdGxlXG4gICAgfHwgaWRNb2Qub2ZmaWNpYWxUaXRsZSB8fCBpZE1vZC5icmllZlRpdGxlIHx8ICdVbnRpdGxlZCc7XG4gIGNvbnN0IGJyaWVmICA9IHN0dWR5LkJyaWVmU3VtbWFyeSB8fCBkZXNjTW9kLmJyaWVmU3VtbWFyeSB8fCAnJztcbiAgY29uc3QgcGhhc2UgID0gc3R1ZHkuUGhhc2UgfHwgZGVzTW9kLnBoYXNlcz8uam9pbignLCAnKSB8fCAnJztcbiAgY29uc3Qgc3RhdHVzID0gc3R1ZHkuT3ZlcmFsbFN0YXR1cyB8fCBzdGF0TW9kLm92ZXJhbGxTdGF0dXMgfHwgJyc7XG4gIGNvbnN0IGludGVydmVudGlvbnMgPSBzdHVkeS5JbnRlcnZlbnRpb25OYW1lXG4gICAgPyAoQXJyYXkuaXNBcnJheShzdHVkeS5JbnRlcnZlbnRpb25OYW1lKSA/IHN0dWR5LkludGVydmVudGlvbk5hbWUgOiBbc3R1ZHkuSW50ZXJ2ZW50aW9uTmFtZV0pXG4gICAgOiAoYXJtc01vZC5pbnRlcnZlbnRpb25zIHx8IFtdKS5tYXAoaSA9PiBpLm5hbWUpLmZpbHRlcihCb29sZWFuKTtcblxuICBjb25zdCB5ZWFyU3RyID0gc3R1ZHkuU3RhcnREYXRlIHx8IHN0YXRNb2Quc3RhcnREYXRlU3RydWN0Py5kYXRlIHx8ICcnO1xuICBjb25zdCB5ZWFyICAgID0geWVhclN0ciA/IHBhcnNlSW50KHllYXJTdHIpIDogbnVsbDtcbiAgY29uc3QgaWQgICAgICA9IG1ha2VJZChudWxsLCB0aXRsZSwgeWVhcik7XG5cbiAgcmV0dXJuIHtcbiAgICBpZCxcbiAgICBkb2k6IG51bGwsXG4gICAgdGl0bGU6IHRpdGxlLnJlcGxhY2UoLzxbXj5dKz4vZywgJycpLnRyaW0oKSxcbiAgICBhYnN0cmFjdDogYnJpZWYsXG4gICAgYXV0aG9yczogW10sXG4gICAgam91cm5hbDogYENsaW5pY2FsVHJpYWxzLmdvdiAoJHtwaGFzZSB8fCBzdGF0dXN9KWAudHJpbSgpLFxuICAgIHllYXIsXG4gICAgc291cmNlOiBbJ2NsaW5pY2FsdHJpYWxzJ10sXG4gICAgbWVzaF90ZXJtczogW10sXG4gICAga2V5d29yZHM6IGludGVydmVudGlvbnMuc2xpY2UoMCwgMTApLFxuICAgIGNpdGF0aW9uczogMCxcbiAgICBzdHVkeV90eXBlOiAnUkNUJyxcbiAgICBkb21haW46ICdQaGFybWFjb2xvZ3knLFxuICAgIGpvdXJuYWxfcXVhbGl0eTogJ01lZGl1bScsXG4gICAgcG1pZDogbnVsbCxcbiAgICBsaW5rOiBuY3RJZCA/IGBodHRwczovL2NsaW5pY2FsdHJpYWxzLmdvdi9zdHVkeS8ke25jdElkfWAgOiBudWxsLFxuICAgIF9sZXZlbDogJ0EnLFxuICAgIGNvbnRlbnRfdHlwZTogJ0NsaW5pY2FsIFRyaWFsJyxcbiAgfTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIFBhdGVudCBub3JtYWxpemVyIChMZW5zLm9yZykgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplUGF0ZW50KHBhdGVudCkge1xuICBjb25zdCB0aXRsZSAgICAgPSAocGF0ZW50LnRpdGxlPy5bMF0/LnRleHQgfHwgcGF0ZW50LnRpdGxlIHx8ICdVbnRpdGxlZCcpLnRyaW0oKTtcbiAgY29uc3QgeWVhciAgICAgID0gcGF0ZW50LmRhdGVfcHVibGlzaGVkID8gcGFyc2VJbnQocGF0ZW50LmRhdGVfcHVibGlzaGVkKSA6IG51bGw7XG4gIGNvbnN0IGlkICAgICAgICA9IG1ha2VJZChudWxsLCB0aXRsZSwgeWVhcik7XG4gIGNvbnN0IGludmVudG9ycyA9IChwYXRlbnQuaW52ZW50b3IgfHwgW10pLm1hcChpID0+IGkubmFtZSB8fCAnJykuZmlsdGVyKEJvb2xlYW4pLnNsaWNlKDAsIDYpO1xuXG4gIHJldHVybiB7XG4gICAgaWQsXG4gICAgZG9pOiBudWxsLFxuICAgIHRpdGxlLFxuICAgIGFic3RyYWN0OiBwYXRlbnQuYWJzdHJhY3Q/LlswXT8udGV4dCB8fCBwYXRlbnQuYWJzdHJhY3QgfHwgJycsXG4gICAgYXV0aG9yczogaW52ZW50b3JzLFxuICAgIGpvdXJuYWw6IGBQYXRlbnQgKCR7cGF0ZW50Lmp1cmlzZGljdGlvbiB8fCAnJ30pYC50cmltKCksXG4gICAgeWVhcixcbiAgICBzb3VyY2U6IFsnbGVucyddLFxuICAgIG1lc2hfdGVybXM6IFtdLFxuICAgIGtleXdvcmRzOiBbXSxcbiAgICBjaXRhdGlvbnM6IDAsXG4gICAgc3R1ZHlfdHlwZTogJ090aGVyJyxcbiAgICBkb21haW46ICdQaGFybWFjb2xvZ3knLFxuICAgIGpvdXJuYWxfcXVhbGl0eTogJ0xvdycsXG4gICAgcG1pZDogbnVsbCxcbiAgICBsaW5rOiBwYXRlbnQubGVuc19pZCA/IGBodHRwczovL2xlbnMub3JnL2xlbnMvcGF0ZW50LyR7cGF0ZW50LmxlbnNfaWR9YCA6IG51bGwsXG4gICAgX2xldmVsOiAnRCcsXG4gICAgY29udGVudF90eXBlOiAnUGF0ZW50JyxcbiAgfTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIENyb3NzLXNvdXJjZSBtZXJnZSAoa2VlcHMgYmVzdCBvZiBlYWNoIGZpZWxkKSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmV4cG9ydCBmdW5jdGlvbiBtZXJnZVJlY29yZHMoZXhpc3RpbmcsIGluY29taW5nKSB7XG4gIC8vIFByZWZlciBQdWJNZWQgbGluayB3aGVuIGVpdGhlciBzaWRlIGhhcyBhIHBtaWQgXHUyMDE0IGVuc3VyZXMgXCJWaWV3IG9uIFB1Yk1lZFwiXG4gIC8vIHdvcmtzIGV2ZW4gd2hlbiBhIENyb3NzUmVmL09wZW5BbGV4IHJlY29yZCB3YXMgaW5kZXhlZCBmaXJzdC5cbiAgY29uc3QgbWVyZ2VkUG1pZCA9IGV4aXN0aW5nLnBtaWQgfHwgaW5jb21pbmcucG1pZCB8fCBudWxsO1xuICBjb25zdCBtZXJnZWRMaW5rID0gbWVyZ2VkUG1pZFxuICAgID8gYGh0dHBzOi8vcHVibWVkLm5jYmkubmxtLm5paC5nb3YvJHttZXJnZWRQbWlkfS9gXG4gICAgOiAoZXhpc3RpbmcubGluayB8fCBpbmNvbWluZy5saW5rIHx8IG51bGwpO1xuXG4gIHJldHVybiB7XG4gICAgLi4uZXhpc3RpbmcsXG4gICAgdGl0bGU6ICAgIGluY29taW5nLnRpdGxlLmxlbmd0aCA+IGV4aXN0aW5nLnRpdGxlLmxlbmd0aCA/IGluY29taW5nLnRpdGxlIDogZXhpc3RpbmcudGl0bGUsXG4gICAgYWJzdHJhY3Q6IChpbmNvbWluZy5hYnN0cmFjdCB8fCAnJykubGVuZ3RoID4gKGV4aXN0aW5nLmFic3RyYWN0IHx8ICcnKS5sZW5ndGhcbiAgICAgID8gaW5jb21pbmcuYWJzdHJhY3QgOiBleGlzdGluZy5hYnN0cmFjdCxcbiAgICBzb3VyY2U6ICAgICAgWy4uLm5ldyBTZXQoWy4uLmV4aXN0aW5nLnNvdXJjZSwgICAgIC4uLmluY29taW5nLnNvdXJjZV0pXSxcbiAgICBtZXNoX3Rlcm1zOiAgWy4uLm5ldyBTZXQoWy4uLmV4aXN0aW5nLm1lc2hfdGVybXMsIC4uLmluY29taW5nLm1lc2hfdGVybXNdKV0sXG4gICAga2V5d29yZHM6ICAgIFsuLi5uZXcgU2V0KFsuLi5leGlzdGluZy5rZXl3b3JkcywgICAuLi5pbmNvbWluZy5rZXl3b3Jkc10pXSxcbiAgICBjaXRhdGlvbnM6ICAgTWF0aC5tYXgoZXhpc3RpbmcuY2l0YXRpb25zIHx8IDAsIGluY29taW5nLmNpdGF0aW9ucyB8fCAwKSxcbiAgICBhdXRob3JzOiAgICAgaW5jb21pbmcuYXV0aG9ycy5sZW5ndGggPiBleGlzdGluZy5hdXRob3JzLmxlbmd0aFxuICAgICAgPyBpbmNvbWluZy5hdXRob3JzIDogZXhpc3RpbmcuYXV0aG9ycyxcbiAgICBqb3VybmFsX3F1YWxpdHk6IFsnSGlnaCcsICdNZWRpdW0nLCAnTG93J10uaW5kZXhPZihpbmNvbWluZy5qb3VybmFsX3F1YWxpdHkpIDxcbiAgICAgICAgICAgICAgICAgICAgIFsnSGlnaCcsICdNZWRpdW0nLCAnTG93J10uaW5kZXhPZihleGlzdGluZy5qb3VybmFsX3F1YWxpdHkpXG4gICAgICA/IGluY29taW5nLmpvdXJuYWxfcXVhbGl0eSA6IGV4aXN0aW5nLmpvdXJuYWxfcXVhbGl0eSxcbiAgICBwbWlkOiAgICAgICAgICBtZXJnZWRQbWlkLFxuICAgIGxpbms6ICAgICAgICAgIG1lcmdlZExpbmssXG4gICAgLy8gUHJlc2VydmUgZXhwYW5zaW9uIHRhZ3MgZnJvbSBlaXRoZXIgcmVjb3JkXG4gICAgX2lzX3JlZmVyZW5jZTogZXhpc3RpbmcuX2lzX3JlZmVyZW5jZSB8fCBpbmNvbWluZy5faXNfcmVmZXJlbmNlIHx8IGZhbHNlLFxuICAgIF9pc19jaXRhdGlvbjogIGV4aXN0aW5nLl9pc19jaXRhdGlvbiAgfHwgaW5jb21pbmcuX2lzX2NpdGF0aW9uICB8fCBmYWxzZSxcbiAgICBjb250ZW50X3R5cGU6ICBleGlzdGluZy5jb250ZW50X3R5cGUgIHx8IGluY29taW5nLmNvbnRlbnRfdHlwZSAgfHwgbnVsbCxcbiAgfTtcbn1cbiIsICJjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfZGlybmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvX2xpYlwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvX2xpYi9yZXMtY29tcGF0LmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL3Byb2plY3QvYXBpL19saWIvcmVzLWNvbXBhdC5qc1wiOy8vIEFkZHMgRXhwcmVzcy1zdHlsZSAuc3RhdHVzKCkgLyAuc2V0KCkgLyAuanNvbigpIC8gLmVuZCgpIHRvIGEgcmF3XG4vLyBOb2RlIGh0dHAuU2VydmVyUmVzcG9uc2Ugc28gdGhlIHNhbWUgaGFuZGxlciBjb2RlIHdvcmtzIG9uIGJvdGg6XG4vLyAgIC0gQm9sdC9sb2NhbCAoVml0ZSBwbHVnaW4gYWxyZWFkeSBwcm92aWRlcyBhbiBFeHByZXNzLWxpa2Ugc2hpbSlcbi8vICAgLSBWZXJjZWwgc2VydmVybGVzcyAocmVjZWl2ZXMgcmF3IGh0dHAuSW5jb21pbmdNZXNzYWdlIC8gU2VydmVyUmVzcG9uc2UpXG4vL1xuLy8gQ2FsbCB3cmFwUmVzKHJlcykgYXQgdGhlIHRvcCBvZiBldmVyeSBoYW5kbGVyIEJFRk9SRSBhbnkgcmVzLiogY2FsbC5cbi8vIEl0IGlzIGlkZW1wb3RlbnQgXHUyMDE0IGlmIHJlcyBhbHJlYWR5IGhhcyAuanNvbiBpdCBpcyByZXR1cm5lZCBhcy1pcy5cblxuZXhwb3J0IGZ1bmN0aW9uIHdyYXBSZXEocmVxKSB7XG4gIC8vIFZlcmNlbCBwYXNzZXMgcXVlcnkgcGFyYW1zIGluIHJlcS5xdWVyeSAoc2FtZSBhcyBFeHByZXNzKS5cbiAgLy8gSW4gcmF3IE5vZGUgdGhlIFVSTCBtdXN0IGJlIHBhcnNlZCBtYW51YWxseS5cbiAgaWYgKHJlcS5xdWVyeSkgcmV0dXJuIHJlcTsgLy8gYWxyZWFkeSBFeHByZXNzLWNvbXBhdGlibGVcblxuICBjb25zdCB1cmwgICA9IG5ldyBVUkwocmVxLnVybCwgJ2h0dHA6Ly9sb2NhbGhvc3QnKTtcbiAgY29uc3QgcXVlcnkgPSB7fTtcbiAgZm9yIChjb25zdCBbaywgdl0gb2YgdXJsLnNlYXJjaFBhcmFtcykgcXVlcnlba10gPSB2O1xuXG4gIHJldHVybiBuZXcgUHJveHkocmVxLCB7XG4gICAgZ2V0KHRhcmdldCwgcHJvcCkge1xuICAgICAgaWYgKHByb3AgPT09ICdxdWVyeScpIHJldHVybiBxdWVyeTtcbiAgICAgIGNvbnN0IHZhbCA9IHRhcmdldFtwcm9wXTtcbiAgICAgIHJldHVybiB0eXBlb2YgdmFsID09PSAnZnVuY3Rpb24nID8gdmFsLmJpbmQodGFyZ2V0KSA6IHZhbDtcbiAgICB9LFxuICB9KTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHdyYXBSZXMocmVzKSB7XG4gIC8vIEFscmVhZHkgd3JhcHBlZCBvciBFeHByZXNzIHJlcyBcdTIwMTQgc2tpcFxuICBpZiAodHlwZW9mIHJlcy5qc29uID09PSAnZnVuY3Rpb24nICYmIHR5cGVvZiByZXMuc2V0ID09PSAnZnVuY3Rpb24nKSByZXR1cm4gcmVzO1xuXG4gIGxldCBfc3RhdHVzID0gMjAwO1xuICBjb25zdCBfaGVhZGVycyA9IHt9O1xuXG4gIGNvbnN0IHNoaW0gPSB7XG4gICAgaGVhZGVyc1NlbnQ6IGZhbHNlLFxuXG4gICAgc3RhdHVzKGNvZGUpIHtcbiAgICAgIF9zdGF0dXMgPSBjb2RlO1xuICAgICAgcmV0dXJuIHNoaW07XG4gICAgfSxcblxuICAgIHNldChrZXlPck9iaiwgdmFsdWUpIHtcbiAgICAgIGlmIChrZXlPck9iaiAmJiB0eXBlb2Yga2V5T3JPYmogPT09ICdvYmplY3QnKSB7XG4gICAgICAgIGZvciAoY29uc3QgW2ssIHZdIG9mIE9iamVjdC5lbnRyaWVzKGtleU9yT2JqKSkgX2hlYWRlcnNba10gPSB2O1xuICAgICAgfSBlbHNlIGlmICh0eXBlb2Yga2V5T3JPYmogPT09ICdzdHJpbmcnKSB7XG4gICAgICAgIF9oZWFkZXJzW2tleU9yT2JqXSA9IHZhbHVlO1xuICAgICAgfVxuICAgICAgcmV0dXJuIHNoaW07XG4gICAgfSxcblxuICAgIGpzb24oZGF0YSkge1xuICAgICAgaWYgKHNoaW0uaGVhZGVyc1NlbnQpIHJldHVybjtcbiAgICAgIHNoaW0uaGVhZGVyc1NlbnQgPSB0cnVlO1xuICAgICAgX2hlYWRlcnNbJ0NvbnRlbnQtVHlwZSddID0gJ2FwcGxpY2F0aW9uL2pzb24nO1xuICAgICAgcmVzLndyaXRlSGVhZChfc3RhdHVzLCBfaGVhZGVycyk7XG4gICAgICByZXMuZW5kKEpTT04uc3RyaW5naWZ5KGRhdGEpKTtcbiAgICB9LFxuXG4gICAgZW5kKGJvZHkpIHtcbiAgICAgIGlmIChzaGltLmhlYWRlcnNTZW50KSByZXR1cm47XG4gICAgICBzaGltLmhlYWRlcnNTZW50ID0gdHJ1ZTtcbiAgICAgIHJlcy53cml0ZUhlYWQoX3N0YXR1cywgX2hlYWRlcnMpO1xuICAgICAgcmVzLmVuZChib2R5IHx8ICcnKTtcbiAgICB9LFxuICB9O1xuXG4gIHJldHVybiBzaGltO1xufVxuIiwgImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaS9fbGliXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaS9fbGliL2Jpb21lZGljYWwtcGlwZWxpbmUuanNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL2hvbWUvcHJvamVjdC9hcGkvX2xpYi9iaW9tZWRpY2FsLXBpcGVsaW5lLmpzXCI7Ly8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4vLyBCSU9NRURJQ0FMIFBJUEVMSU5FIFx1MjAxNCA0LXN0ZXAgZmlsdGVyICsgc2NvcmluZyBsYXllclxuLy9cbi8vIFN0ZXAgMDogRG9tYWluIGhhcmQgZmlsdGVyIFx1MjAxNCByZWplY3Qgbm9uLWJpb21lZGljYWwgcmVzdWx0c1xuLy8gU3RlcCAxOiBFeGFjdCBtYXRjaCBcdTIwMTQga2V5d29yZCBpbiB0aXRsZSBPUiBhYnN0cmFjdCAoaGlnaGVzdCBwcmlvcml0eSlcbi8vIFN0ZXAgMjogU2Vjb25kYXJ5IG1hdGNoIFx1MjAxNCBhY3RpdmF0ZWQgb25seSB3aGVuIFN0ZXAgMSB5aWVsZHMgbm90aGluZ1xuLy8gU3RlcCAzOiBLZXl3b3JkIGFuY2hvcmluZyBcdTIwMTQgbmV1cm9zY2llbmNlIHF1ZXJpZXMgcmVxdWlyZSBcdTIyNjUyIGFuY2hvciB0ZXJtc1xuLy8gU3RlcCA0OiBSZWxldmFuY2Ugc2NvcmluZyBcdTIwMTQgYWRkaXRpdmUgc2NvcmVzOyBrZWVwIG9ubHkgc2NvcmUgXHUyMjY1IDhcbi8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuXG4vLyBcdTI1MDBcdTI1MDAgU3RlcCAwOiBOb24tYmlvbWVkaWNhbCBjb250ZW50IHBhdHRlcm5zICh0aXRsZS9qb3VybmFsL2tleXdvcmQgbGV2ZWwpIFx1MjUwMFxuLy8gQXBwbGllZCByZWdhcmRsZXNzIG9mIHRoZSBkb21haW4gbGFiZWwgXHUyMDE0IGNsYXNzaWZpZXJzIGNhbiBtaXNsYWJlbFxuY29uc3QgTk9OX0JJT01FRElDQUxfUEFUVEVSTlMgPSBbXG4gIC9cXGIobWFya2V0aW5nIHN0cmF0ZWd8YnJhbmQgYXdhcmVuZXNzfGNvbnN1bWVyIGJlaGF2fGN1c3RvbWVyIHJlbGF0aW9ufGN1c3RvbWVyLmJhc2VkfHNhbGVzIHN0cmF0ZWd8bWFya2V0IHNlZ21lbnRhdGlvbnxtYXJrZXQgc2hhcmUpL2ksXG4gIC9cXGIoaHVtYW4gcmVzb3VyY2VzfEhSIG1hbmFnZW1lbnR8dGFsZW50IGFjcXVpc2l0aW9ufGVtcGxveWVlIHJldGVudGlvbnx3b3JrZm9yY2UgcGxhbm5pbmd8b3JnYW5pemF0aW9uYWwgYmVoYXYpL2ksXG4gIC9cXGIoZmluYW5jaWFsIHN0YXRlbWVudHxiYWxhbmNlIHNoZWV0fHN0b2NrIG1hcmtldHxpbnZlc3RtZW50IHN0cmF0ZWd8cG9ydGZvbGlvIG1hbmFnfGNhcGl0YWwgbWFya2V0fGFzc2V0IHByaWNpbmcpL2ksXG4gIC9cXGIoYnVzaW5lc3MgYWRtaW5pc3RyYXRpb258c3VwcGx5IGNoYWlufGxvZ2lzdGljcyBtYW5hZ2VtZW50fG9wZXJhdGlvbnMgbWFuYWdlbWVudHxidXNpbmVzcyBwZXJmb3JtYW5jZXxmaXJtIHBlcmZvcm1hbmNlKS9pLFxuICAvXFxiKHBlZGFnb2dpY2FsfGN1cnJpY3VsdW0gZGVzaWdufGUtbGVhcm5pbmd8c3R1ZGVudCBsZWFybmluZ3xhY2FkZW1pYyBwZXJmb3JtYW5jZXxjbGFzc3Jvb218aGlnaGVyIGVkdWNhdGlvbi4qbGVhcm5pbmcpL2ksXG4gIC9cXGIoc29jaW9sb2d8ZXRobm9ncmFwaHxxdWFsaXRhdGl2ZSByZXNlYXJjaC4qc29jaWFsfGZvY3VzIGdyb3VwLipzb2NpYWx8c29jaWFsIGNhcGl0YWx8c29jaWFsIG1lZGlhIHN0cmF0ZWcpL2ksXG4gIC9cXGIobGVnYWwgZnJhbWV3b3JrfGp1cmlzcHJ1ZGVuY2V8Y29uc3RpdHV0aW9uYWwgbGF3fGNyaW1pbmFsIGxhd3xjaXZpbCBsYXcpXFxiL2ksXG4gIC9cXGIoYXJjaGl0ZWN0dXJlIGRlc2lnbnx1cmJhbiBwbGFubmluZ3xyZWFsIGVzdGF0ZSBtYXJrZXR8Y29uc3RydWN0aW9uIG1hbmFnZW1lbnQpL2ksXG4gIC9cXGIobWFjaGluZSBsZWFybmluZy4qaW1hZ2UgY2xhc3NpZnxkZWVwIGxlYXJuaW5nLipvYmplY3QgZGV0ZWN0fGNvbXB1dGVyIHZpc2lvbi4qcmVjb2duaXRpb258bmF0dXJhbCBsYW5ndWFnZSBwcm9jZXNzaW5nLip0ZXh0IGNsYXNzaWYpL2ksXG4gIC9cXGIodG91cmlzbSBkZXN0aW5hdGlvbnxob3NwaXRhbGl0eSBpbmR1c3RyeXxob3RlbCBtYW5hZ2VtZW50fHRyYXZlbCBiZWhhdmlvcikvaSxcbiAgL1xcYihjb3Jwb3JhdGUgZ292ZXJuYW5jZXxzdGFrZWhvbGRlciB0aGVvcnl8c2hhcmVob2xkZXIgdmFsdWV8bWVyZ2Vycz8gYW5kIGFjcXVpc2l0aW9ucz8pL2ksXG4gIC9cXGIoc3RyYXRlZ2ljIG1hbmFnZW1lbnR8Y29tcGV0aXRpdmUgYWR2YW50YWdlfGJ1c2luZXNzIHN0cmF0ZWd8b3JnYW5pemF0aW9uYWwgc3RyYXRlZykvaSxcbl07XG5cbi8vIEJpb21lZGljYWwgc2lnbmFsIHRlcm1zIFx1MjAxNCBhIHBhcGVyIG11c3QgY29udGFpbiBhdCBsZWFzdCBvbmUsIE9SIGNvbWUgZnJvbVxuLy8gYSB0cnVzdGVkIGJpb21lZGljYWwgc291cmNlXG5jb25zdCBCSU9NRURJQ0FMX1NJR05BTFMgPSBbXG4gICdwaGFybWFjb2wnLCAnZHJ1ZycsICdtZWRpY2luZScsICdjbGluaWNhbCcsICdwYXRpZW50JywgJ2Rpc2Vhc2UnLCAndGhlcmFweScsXG4gICd0cmVhdG1lbnQnLCAnZGlhZ25vc2lzJywgJ3N5bXB0b20nLCAnc3luZHJvbWUnLCAnbW9sZWN1bGFyJywgJ2NlbGwnLCAnZ2VuZScsXG4gICdwcm90ZWluJywgJ2VuenltZScsICdyZWNlcHRvcicsICdwYXRod2F5JywgJ2Jpb21hcmtlcicsICdwbGFzbWEnLCAnc2VydW0nLFxuICAnY2FuY2VyJywgJ3R1bW9yJywgJ2NhcmNpbm9tYScsICdvbmNvbCcsICdjaGVtb3RoZXJhcHknLCAncmFkaWF0aW9uJyxcbiAgJ2luZmVjdCcsICdiYWN0ZXJpYScsICd2aXJ1cycsICdmdW5nYWwnLCAncGF0aG9nZW4nLCAnYW50aWJpb3RpYycsICdhbnRpdmlyYWwnLFxuICAnaW5mbGFtJywgJ2N5dG9raW5lJywgJ2ltbXVuZScsICdhbnRpYm9keScsICdhbnRpZ2VuJywgJ3ZhY2NpbmUnLFxuICAnbWV0YWJvbCcsICdiaW9jaGVtJywgJ3BoYXJtYScsICd0b3hpY29sJywgJ294aWRhdGl2ZScsICdhbnRpb3hpZGFudCcsXG4gICduZXVyYWwnLCAnbmV1cm8nLCAnYnJhaW4nLCAnY29nbml0aXZlJywgJ3BzeWNoaWF0cmljJywgJ2RvcGFtaW5lJywgJ3Nlcm90b25pbicsXG4gICdjYXJkaW92YXNjdWxhcicsICdjYXJkaWFjJywgJ2h5cGVydGVuc2lvbicsICdkaWFiZXRlcycsICdpbnN1bGluJyxcbiAgJ2hlcGF0JywgJ3JlbmFsJywgJ3B1bG1vbmFyJywgJ3Jlc3BpcmF0b3J5JywgJ2dhc3Ryb2ludGVzdGluYWwnLFxuICAnaGVyYicsICdwbGFudCcsICdwaHl0bycsICdleHRyYWN0JywgJ2Fsa2Fsb2lkJywgJ2ZsYXZvbm9pZCcsICd0ZXJwZW5vaWQnLFxuICAnbmFub3BhcnRpY2xlJywgJ2Zvcm11bGF0aW9uJywgJ2Jpb2F2YWlsYWJpbGl0eScsICdwaGFybWFjb2tpbmV0aWMnLFxuICAnaW4gdml0cm8nLCAnaW4gdml2bycsICdyYW5kb21pemVkJywgJ3BsYWNlYm8nLCAnZG91YmxlLWJsaW5kJyxcbiAgJ3N5c3RlbWF0aWMgcmV2aWV3JywgJ21ldGEtYW5hbHlzaXMnLCAnY2xpbmljYWwgdHJpYWwnLFxuXTtcblxuLy8gQmlvbWVkaWNhbCBqb3VybmFscyBcdTIwMTQgYW55IHJlc3VsdCBmcm9tIHRoZXNlIGlzIGFsd2F5cyBhY2NlcHRlZFxuY29uc3QgQklPTUVESUNBTF9KT1VSTkFMX1NJR05BTFMgPSBbXG4gICdqb3VybmFsJywgJ21lZGljaW5lJywgJ21lZGljYWwnLCAnY2xpbmljYWwnLCAncGhhcm1hY29sJywgJ2Jpb21lZCcsXG4gICdiaW9jaGVtJywgJ2NlbGwnLCAnbW9sZWN1bGFyJywgJ25hdHVyZScsICdsYW5jZXQnLCAncGxvcycsICdmcm9udGllcnMnLFxuICAndG94aWNvbCcsICdvbmNvbCcsICduZXVybycsICdpbW11bicsICdwYXRob2wnLCAncGh5c2lvbCcsICdudXRyaXQnLFxuXTtcblxuY29uc3QgQklPTUVESUNBTF9TT1VSQ0VTID0gbmV3IFNldChbJ3B1Ym1lZCcsICdjbGluaWNhbHRyaWFscycsICdzZW1hbnRpY3NjaG9sYXInXSk7XG5cbmV4cG9ydCBmdW5jdGlvbiBwYXNzZXNEb21haW5GaWx0ZXIocGFwZXIpIHtcbiAgY29uc3Qgc291cmNlcyA9IHBhcGVyLnNvdXJjZSB8fCBbXTtcblxuICAvLyBIYXJkIHJlamVjdCBvbiBub24tYmlvbWVkaWNhbCB0aXRsZSBwYXR0ZXJucyBcdTIwMTQgYXBwbGllZCB0byBBTEwgc291cmNlc1xuICBpZiAoTk9OX0JJT01FRElDQUxfUEFUVEVSTlMuc29tZShwID0+IHAudGVzdChwYXBlci50aXRsZSB8fCAnJykpKSByZXR1cm4gZmFsc2U7XG5cbiAgLy8gUHViTWVkIC8gTUVETElORSBcdTIwMTQgYWx3YXlzIGJpb21lZGljYWwgYWZ0ZXIgcGF0dGVybiBjaGVja1xuICBpZiAoc291cmNlcy5pbmNsdWRlcygncHVibWVkJykgfHwgcGFwZXIucG1pZCkgcmV0dXJuIHRydWU7XG5cbiAgY29uc3Qgam91cm5hbExvd2VyID0gKHBhcGVyLmpvdXJuYWwgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG5cbiAgLy8gQ2xpbmljYWxUcmlhbHMgXHUyMDE0IGFjY2VwdCBvbmx5IGlmIGpvdXJuYWwvdGl0bGUgY29udGFpbnMgYmlvbWVkaWNhbCBzaWduYWxzXG4gIC8vIChDVCBjYW4gcmV0dXJuIG51dHJpdGlvbiwgZWR1Y2F0aW9uLCBhbmQgc29jaWFsIHNjaWVuY2UgdHJpYWxzKVxuICBpZiAoc291cmNlcy5pbmNsdWRlcygnY2xpbmljYWx0cmlhbHMnKSkge1xuICAgIGNvbnN0IGN0VGV4dCA9ICgocGFwZXIudGl0bGUgfHwgJycpICsgJyAnICsgKHBhcGVyLmFic3RyYWN0IHx8ICcnKSArICcgJyArIGpvdXJuYWxMb3dlcikudG9Mb3dlckNhc2UoKTtcbiAgICByZXR1cm4gQklPTUVESUNBTF9TSUdOQUxTLnNvbWUoc2lnID0+IGN0VGV4dC5pbmNsdWRlcyhzaWcpKTtcbiAgfVxuXG4gIC8vIEFjY2VwdCBpZiBqb3VybmFsIG5hbWUgY29udGFpbnMgYmlvbWVkaWNhbCBzaWduYWxcbiAgaWYgKEJJT01FRElDQUxfSk9VUk5BTF9TSUdOQUxTLnNvbWUocyA9PiBqb3VybmFsTG93ZXIuaW5jbHVkZXMocykpKSByZXR1cm4gdHJ1ZTtcblxuICAvLyBGb3IgYWxsIG90aGVyIHNvdXJjZXMgKFNlbWFudGljIFNjaG9sYXIsIENyb3NzUmVmLCBPcGVuQWxleCk6XG4gIC8vIHJlcXVpcmUgYXQgbGVhc3Qgb25lIGJpb21lZGljYWwgc2lnbmFsIGluIHNlYXJjaGFibGUgdGV4dFxuICBjb25zdCBzZWFyY2hhYmxlVGV4dCA9IFtcbiAgICBwYXBlci50aXRsZSAgICB8fCAnJyxcbiAgICBwYXBlci5hYnN0cmFjdCB8fCAnJyxcbiAgICBwYXBlci5qb3VybmFsICB8fCAnJyxcbiAgICAuLi4ocGFwZXIubWVzaF90ZXJtcyB8fCBbXSksXG4gICAgLi4uKHBhcGVyLmtleXdvcmRzICAgfHwgW10pLFxuICBdLmpvaW4oJyAnKS50b0xvd2VyQ2FzZSgpO1xuXG4gIHJldHVybiBCSU9NRURJQ0FMX1NJR05BTFMuc29tZShzaWcgPT4gc2VhcmNoYWJsZVRleHQuaW5jbHVkZXMoc2lnKSk7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBTdGVwIDEvMjogRXhhY3QgdnMgc2Vjb25kYXJ5IG1hdGNoIGNsYXNzaWZpY2F0aW9uIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gUmV0dXJucyAxIChleGFjdDoga2V5d29yZCBpbiB0aXRsZSBvciBhYnN0cmFjdCkgb3IgMiAoc2Vjb25kYXJ5KVxuZXhwb3J0IGZ1bmN0aW9uIGNsYXNzaWZ5TWF0Y2hTdGVwKHBhcGVyLCBrZXlUZXJtcykge1xuICBpZiAoIWtleVRlcm1zPy5sZW5ndGgpIHJldHVybiAyO1xuICBjb25zdCBrd3MgICA9IGtleVRlcm1zLm1hcCh3ID0+IHcudG9Mb3dlckNhc2UoKSk7XG4gIGNvbnN0IHRpdGxlID0gKHBhcGVyLnRpdGxlICAgIHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCBhYnN0ICA9IChwYXBlci5hYnN0cmFjdCB8fCAnJykudG9Mb3dlckNhc2UoKTtcbiAgaWYgKGt3cy5zb21lKHcgPT4gdGl0bGUuaW5jbHVkZXModykgfHwgYWJzdC5pbmNsdWRlcyh3KSkpIHJldHVybiAxO1xuICByZXR1cm4gMjtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIEJvdGFuaWNhbCBjb250ZXh0IGZpbHRlciBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbi8vIFdoZW4gdGhlIHF1ZXJ5IGlzIGJvdGFuaWNhbCBpbiBuYXR1cmUsIGV2ZXJ5IHJlc3VsdCBNVVNUIGNvbnRhaW4gYXQgbGVhc3Rcbi8vIG9uZSBib3RhbmljYWwvcGh5dG9jaGVtaWNhbC9wbGFudC1kZXJpdmVkIHNpZ25hbC4gUmVzdWx0cyB3aXRob3V0IFx1MjE5MiBEUk9QLlxuY29uc3QgQk9UQU5JQ0FMX1FVRVJZX1NJR05BTFMgPSBbXG4gICdib3RhbmljYWwnLCAncGh5dG9jaGVtaWNhbCcsICdwbGFudC1kZXJpdmVkJywgJ3BsYW50IGRlcml2ZWQnLCAnaGVyYmFsJyxcbiAgJ21lZGljaW5hbCBwbGFudCcsICduYXR1cmFsIHByb2R1Y3QnLCAncGh5dG90aGVyYXB5JywgJ2V0aG5vcGhhcm1hY29sb2d5JyxcbiAgJ3BoYXJtYWNvZ25vc3knLCAncGh5dG9tZWRpY2luZScsICdwbGFudCBleHRyYWN0JywgJ2hlcmInLCAnYWxrYWxvaWQnLFxuICAnZmxhdm9ub2lkJywgJ3RlcnBlbm9pZCcsICdwb2x5cGhlbm9sJywgJ3BoZW5vbGljJywgJ3NhcG9uaW4nLCAndGFubmluJyxcbiAgJ2Vzc2VudGlhbCBvaWwnLCAnbnV0cmFjZXV0aWNhbCcsICdwaHl0b2NvbXBvdW5kJywgJ3BsYW50IGNvbXBvdW5kJyxcbiAgJ2N1cmN1bWluJywgJ3F1ZXJjZXRpbicsICdyZXN2ZXJhdHJvbCcsICdiZXJiZXJpbmUnLCAnYXJ0ZW1pc2luaW4nLFxuICAnc2lseW1hcmluJywgJ2dpbnNlbm9zaWRlJywgJ3dpdGhhbm9saWRlJywgJ3RoeW1vcXVpbm9uZScsICdwaXBlcmluZScsXG4gICdjdXJjdW1hJywgJ3ppbmdpYmVyJywgJ2FsbGl1bScsICdwYW5heCcsICduaWdlbGxhJywgJ2h5cGVyaWN1bScsXG4gICdzaWx5YnVtJywgJ3dpdGhhbmlhJywgJ2NhbWVsbGlhIHNpbmVuc2lzJywgJ2dpbmtnbycsICd2YWxlcmlhbicsXG4gICdwb2x5cGhhcm1hY29sb2d5JywgJ25ldHdvcmsgcGhhcm1hY29sb2d5JywgJ211bHRpLXRhcmdldCcsXG5dO1xuXG5jb25zdCBCT1RBTklDQUxfUkVTVUxUX1NJR05BTFMgPSBbXG4gICdwbGFudCcsICdoZXJiJywgJ2JvdGFuaWNhbCcsICdwaHl0b2NoZW0nLCAncGh5dG8nLCAnbmF0dXJhbCBwcm9kdWN0JyxcbiAgJ2Fsa2Fsb2lkJywgJ2ZsYXZvbm9pZCcsICd0ZXJwZW5vaWQnLCAncG9seXBoZW5vbCcsICdwaGVub2xpYycsICdzYXBvbmluJyxcbiAgJ3Rhbm5pbicsICdhbnRob2N5YW5pbicsICdzdGlsYmVuZScsICdjb3VtYXJpbicsICdpc29mbGF2b25lJywgJ2xpZ25hbicsXG4gICdlc3NlbnRpYWwgb2lsJywgJ2V4dHJhY3QnLCAnY3VyY3VtJywgJ3F1ZXJjZXRpbicsICdyZXN2ZXJhdHJvbCcsICdiZXJiZXJpbmUnLFxuICAnYXJ0ZW1pc2luaW4nLCAnc2lseW1hcmluJywgJ2dpbnNlbm9zaWRlJywgJ3dpdGhhbm9saWRlJywgJ3RoeW1vcXVpbm9uZScsXG4gICdwaXBlcmluZScsICdldWdlbm9sJywgJ2NhbXBob3InLCAnbWVudGhvbCcsICdsaW1vbmVuZScsICdsaW5hbG9vbCcsXG4gICdtZWRpY2luYWwnLCAnZXRobm9waGFybWFjb2wnLCAncGhhcm1hY29nbm9zeScsICdudXRyYWNldXRpY2FsJyxcbiAgJ3RyYWRpdGlvbmFsIG1lZGljaW5lJywgJ2F5dXJ2ZWRpYycsICdjaGluZXNlIG1lZGljaW5lJywgJ2ZvbGsgbWVkaWNpbmUnLFxuXTtcblxuZXhwb3J0IGZ1bmN0aW9uIGlzQm90YW5pY2FsUXVlcnkoa2V5VGVybXMsIGFsbFRlcm1zKSB7XG4gIGNvbnN0IGNvbWJpbmVkID0gWy4uLihrZXlUZXJtcyB8fCBbXSksIC4uLihhbGxUZXJtcyB8fCBbXSldXG4gICAgLm1hcCh3ID0+IHcudG9Mb3dlckNhc2UoKSkuam9pbignICcpO1xuICByZXR1cm4gQk9UQU5JQ0FMX1FVRVJZX1NJR05BTFMuc29tZShzaWcgPT4gY29tYmluZWQuaW5jbHVkZXMoc2lnKSk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBwYXNzZXNCb3RhbmljYWxGaWx0ZXIocGFwZXIsIGlzQm90YW5pY2FsKSB7XG4gIGlmICghaXNCb3RhbmljYWwpIHJldHVybiB0cnVlOyAvLyBmaWx0ZXIgb25seSBhY3RpdmUgZm9yIGJvdGFuaWNhbCBxdWVyaWVzXG4gIGNvbnN0IHRleHQgPSBbXG4gICAgcGFwZXIudGl0bGUgICAgfHwgJycsXG4gICAgcGFwZXIuYWJzdHJhY3QgfHwgJycsXG4gICAgcGFwZXIuam91cm5hbCAgfHwgJycsXG4gICAgLi4uKHBhcGVyLm1lc2hfdGVybXMgfHwgW10pLFxuICAgIC4uLihwYXBlci5rZXl3b3JkcyAgIHx8IFtdKSxcbiAgXS5qb2luKCcgJykudG9Mb3dlckNhc2UoKTtcbiAgcmV0dXJuIEJPVEFOSUNBTF9SRVNVTFRfU0lHTkFMUy5zb21lKHNpZyA9PiB0ZXh0LmluY2x1ZGVzKHNpZykpO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgU3RlcCAzOiBOZXVyb3NjaWVuY2Uga2V5d29yZCBhbmNob3JpbmcgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyBPbmx5IGFjdGl2ZSB3aGVuIHRoZSBxdWVyeSBpcyBkZW1vbnN0cmFibHkgbmV1cm9zY2llbmNlLWRvbWFpbi5cbi8vIFJlcXVpcmVzIFx1MjI2NTIgb2YgdGhlIGFuY2hvciB0ZXJtcyB0byBhcHBlYXIgaW4gdGhlIHBhcGVyIHRleHQuXG5jb25zdCBORVVST19RVUVSWV9TSUdOQUxTID0gW1xuICAnc2Vyb3RvbmluJywgJ2RvcGFtaW5lJywgJ25vcmVwaW5lcGhyaW5lJywgJ25vcmFkcmVuYWxpbmUnLFxuICAnbWl0b2Nob25kcmlhbCBkeXNmdW5jdGlvbicsICdtaXRvY2hvbmRyaWEnLCAnb3hpZGF0aXZlIHN0cmVzcycsXG4gICdtaWNyb2dsaWEnLCAnbmV1cm9pbmZsYW1tYXRpb24nLCAnbmV1cm9kZWdlbmVyYXRpdmUnLCAnYWx6aGVpbWVyJyxcbiAgJ3BhcmtpbnNvbicsICdkZXByZXNzaW9uJywgJ2FueGlldHknLCAnc2NoaXpvcGhyZW5pYScsICdhdXRpc20nLFxuICAnbmV1cm9wcm90ZWN0JywgJ25ldXJvZ2VuZXNpcycsICdzeW5hcHQnLCAnZ2x1dGFtYXRlJywgJ2dhYmEnLFxuICAnYmxvb2QtYnJhaW4gYmFycmllcicsICdiYmInLCAnaGlwcG9jYW1wdXMnLCAnYW15Z2RhbGEnLCAnY29ydGV4Jyxcbl07XG5cbmNvbnN0IEFOQ0hPUl9URVJNUyA9IFtcbiAgJ3Nlcm90b25pbicsICdkb3BhbWluZScsICdtaXRvY2hvbmRyaWFsIGR5c2Z1bmN0aW9uJywgJ294aWRhdGl2ZSBzdHJlc3MnLFxuICAnbWljcm9nbGlhJywgJ25ldXJvaW5mbGFtbWF0aW9uJyxcbl07XG5cbmV4cG9ydCBmdW5jdGlvbiBpc05ldXJvc2NpZW5jZVF1ZXJ5KGtleVRlcm1zLCBhbGxUZXJtcykge1xuICBjb25zdCBjb21iaW5lZCA9IFsuLi4oa2V5VGVybXMgfHwgW10pLCAuLi4oYWxsVGVybXMgfHwgW10pXVxuICAgIC5tYXAodyA9PiB3LnRvTG93ZXJDYXNlKCkpLmpvaW4oJyAnKTtcbiAgY29uc3QgbWF0Y2hDb3VudCA9IE5FVVJPX1FVRVJZX1NJR05BTFMuZmlsdGVyKHNpZyA9PiBjb21iaW5lZC5pbmNsdWRlcyhzaWcpKS5sZW5ndGg7XG4gIHJldHVybiBtYXRjaENvdW50ID49IDI7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBwYXNzZXNBbmNob3JGaWx0ZXIocGFwZXIsIGlzTmV1cm8pIHtcbiAgaWYgKCFpc05ldXJvKSByZXR1cm4gdHJ1ZTsgLy8gYW5jaG9yaW5nIG9ubHkgYWN0aXZlIGZvciBuZXVybyBxdWVyaWVzXG4gIGNvbnN0IHRleHQgPSBbXG4gICAgcGFwZXIudGl0bGUgICAgfHwgJycsXG4gICAgcGFwZXIuYWJzdHJhY3QgfHwgJycsXG4gICAgLi4uKHBhcGVyLm1lc2hfdGVybXMgfHwgW10pLFxuICAgIC4uLihwYXBlci5rZXl3b3JkcyAgIHx8IFtdKSxcbiAgXS5qb2luKCcgJykudG9Mb3dlckNhc2UoKTtcbiAgY29uc3QgbWF0Y2hlZCA9IEFOQ0hPUl9URVJNUy5maWx0ZXIoYSA9PiB0ZXh0LmluY2x1ZGVzKGEpKS5sZW5ndGg7XG4gIHJldHVybiBtYXRjaGVkID49IDI7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBDb25jZXB0IENvaGVyZW5jZSBGaWx0ZXIgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyBSdW5zIEFGVEVSIHJldHJpZXZhbCwgQkVGT1JFIHNjb3JpbmcuXG4vLyBFeHRyYWN0cyBjb25jZXB0IGdyb3VwcyBmcm9tIHRoZSBxdWVyeTpcbi8vICAgRW50aXR5ICAgIFx1MjAxNCB3aGF0IGNvbXBvdW5kL2hlcmIvY2xhc3MgaXMgYmVpbmcgcXVlcmllZFxuLy8gICBNZWNoYW5pc20gXHUyMDE0IHdoYXQgcGhhcm1hY29sb2dpY2FsL2Jpb2NoZW1pY2FsIG1lY2hhbmlzbVxuLy8gICBTeXN0ZW0gICAgXHUyMDE0IHdoYXQgcGh5c2lvbG9naWNhbCBzeXN0ZW0gb3IgcGF0aHdheVxuLy9cbi8vIEEgcmVzdWx0IE1VU1QgbWF0Y2ggXHUyMjY1MSBlbnRpdHkgKyBcdTIyNjUxIG1lY2hhbmlzbS5cbi8vIEVudGl0eSBtaXNtYXRjaCBcdTIxOTIgUkVKRUNUIGltbWVkaWF0ZWx5LlxuXG4vLyBFbnRpdHkgZ3JvdXA6IGNvbXBvdW5kIGNsYXNzZXMsIGhlcmJzLCBwaHl0b2NoZW1pY2Fsc1xuY29uc3QgRU5USVRZX1RFUk1TID0gW1xuICAvLyBDb21wb3VuZCBjbGFzc2VzXG4gICdwaHl0b2NoZW1pY2FsJywnYm90YW5pY2FsJywnaGVyYmFsJywnZmxhdm9ub2lkJywnYWxrYWxvaWQnLCd0ZXJwZW5vaWQnLCdwb2x5cGhlbm9sJyxcbiAgJ3BoZW5vbGljJywnc2Fwb25pbicsJ3Rhbm5pbicsJ2FudGhvY3lhbmluJywnc3RpbGJlbmUnLCdjb3VtYXJpbicsJ2xpZ25hbicsJ2lzb2ZsYXZvbmUnLFxuICAnZXNzZW50aWFsIG9pbCcsJ3BsYW50IGV4dHJhY3QnLCduYXR1cmFsIHByb2R1Y3QnLCdudXRyYWNldXRpY2FsJyxcbiAgLy8gTmFtZWQgY29tcG91bmRzXG4gICdjdXJjdW1pbicsJ3F1ZXJjZXRpbicsJ3Jlc3ZlcmF0cm9sJywnYmVyYmVyaW5lJywnYXJ0ZW1pc2luaW4nLCdzaWx5bWFyaW4nLFxuICAnZ2luc2Vub3NpZGUnLCd3aXRoYW5vbGlkZScsJ3RoeW1vcXVpbm9uZScsJ3BpcGVyaW5lJywnZXBpZ2FsbG9jYXRlY2hpbicsJ2VnY2cnLFxuICAnYWxsaWNpbicsJ2dpbmdlcm9sJywnZXVnZW5vbCcsJ2FwaWdlbmluJywnbHV0ZW9saW4nLCdrYWVtcGZlcm9sJywnbmFyaW5nZW5pbicsXG4gICdjYXRlY2hpbicsJ3J1dGluJywnaGVzcGVyaWRpbicsJ2Vtb2RpbicsJ2JhaWNhbGVpbicsJ3dvZ29uaW4nLCdvcm94eWxpbicsXG4gICdoeXBlcmljaW4nLCdoeXBlcmZvcmluJywndmFsZXJlbmljIGFjaWQnLCdhbmRyb2dyYXBob2xpZGUnLCdib3N3ZWxsaWMgYWNpZCcsXG4gIC8vIERydWcgY2xhc3NlcyAocGhhcm1hY2V1dGljYWwgZW50aXRpZXMpXG4gICdhbnRpYmlvdGljJywnYW50aXZpcmFsJywnYW50aWZ1bmdhbCcsJ2FudGljYW5jZXInLCdhbnRpLWluZmxhbW1hdG9yeScsJ2FudGlveGlkYW50JyxcbiAgJ2FudGlkaWFiZXRpYycsJ2FudGloeXBlcnRlbnNpdmUnLCduZXVyb3Byb3RlY3RpdmUnLCdoZXBhdG9wcm90ZWN0aXZlJyxcbiAgJ2ltbXVub21vZHVsYXRvcnknLCdhbnRpY29hZ3VsYW50JywnYW5hbGdlc2ljJywnc2VkYXRpdmUnLCdhbnhpb2x5dGljJyxcbiAgLy8gQ29udmVudGlvbmFsIGRydWdzICh3aGVuIHF1ZXJpZWQgYXMgZW50aXR5KVxuICAnbWV0Zm9ybWluJywnYXNwaXJpbicsJ2lidXByb2ZlbicsJ3BhcmFjZXRhbW9sJywnd2FyZmFyaW4nLCdzdGF0aW5zJyxcbiAgJ2luc3VsaW4nLCdnbHVjb2NvcnRpY29pZCcsJ25zYWlkJywnc3NyaScsJ3NucmknLCdtYW9pJyxcbl07XG5cbi8vIE1lY2hhbmlzbSBncm91cDogcGhhcm1hY29sb2dpY2FsIC8gYmlvY2hlbWljYWwgbWVjaGFuaXNtc1xuY29uc3QgTUVDSEFOSVNNX1RFUk1TID0gW1xuICAvLyBTaWduYWxpbmcgcGF0aHdheXNcbiAgJ25mLWtiJywnbmYtXHUwM0JBYicsJ25ma2InLCdtYXBrJywncGkzaycsJ2FrdCcsJ210b3InLCdqYWstc3RhdCcsJ3dudCcsJ2hlZGdlaG9nJyxcbiAgJ25vdGNoJywncDUzJywnYmNsLTInLCdjYXNwYXNlJywnY3l0b2Nocm9tZSBjJywnZXJrJywnam5rJywncDM4JyxcbiAgLy8gTmV1cm90cmFuc21pdHRlciAvIHJlY2VwdG9yIHN5c3RlbXNcbiAgJ3Nlcm90b25pbicsJ3Nlcm90b25lcmdpYycsJ2RvcGFtaW5lJywnZG9wYW1pbmVyZ2ljJywnZ2FiYScsJ2dhYmFlcmdpYycsXG4gICdnbHV0YW1hdGUnLCdnbHV0YW1hdGVyZ2ljJywnYWNldHlsY2hvbGluZScsJ2Nob2xpbmVyZ2ljJywnbm9yZXBpbmVwaHJpbmUnLFxuICAnYWRyZW5lcmdpYycsJ29waW9pZCcsJ2Nhbm5hYmlub2lkJywnYWRlbm9zaW5lJywnaGlzdGFtaW5lJyxcbiAgLy8gUmVjZXB0b3IgdHlwZXNcbiAgJ3JlY2VwdG9yJywnYWdvbmlzdCcsJ2FudGFnb25pc3QnLCdpbmhpYml0b3InLCdpbmR1Y2VyJywnbW9kdWxhdG9yJywnbGlnYW5kJyxcbiAgJ2JpbmRpbmcnLCdhZmZpbml0eScsJ2ljNTAnLCdraScsJ2VjNTAnLFxuICAvLyBDZWxsdWxhciBtZWNoYW5pc21zXG4gICdhcG9wdG9zaXMnLCdhdXRvcGhhZ3knLCduZWNyb3NpcycsJ2ZlcnJvcHRvc2lzJywncHlyb3B0b3NpcycsJ3NlbmVzY2VuY2UnLFxuICAnb3hpZGF0aXZlIHN0cmVzcycsJ3JvcycsJ3JlYWN0aXZlIG94eWdlbiBzcGVjaWVzJywnZnJlZSByYWRpY2FsJywnbGlwaWQgcGVyb3hpZGF0aW9uJyxcbiAgJ21pdG9jaG9uZHJpYWwgZHlzZnVuY3Rpb24nLCdtaXRvY2hvbmRyaWEnLCdlbGVjdHJvbiB0cmFuc3BvcnQnLCdhdHAgc3ludGhlc2lzJyxcbiAgJ2VuZG9wbGFzbWljIHJldGljdWx1bSBzdHJlc3MnLCd1bmZvbGRlZCBwcm90ZWluIHJlc3BvbnNlJyxcbiAgJ2RuYSBkYW1hZ2UnLCdkbmEgcmVwYWlyJywnY2VsbCBjeWNsZScsJ2cxJywncyBwaGFzZScsJ2cyJywnbWl0b3NpcycsXG4gICdhbmdpb2dlbmVzaXMnLCdtZXRhc3Rhc2lzJywnaW52YXNpb24nLCdtaWdyYXRpb24nLCdwcm9saWZlcmF0aW9uJyxcbiAgLy8gSW5mbGFtbWF0aW9uIG1lY2hhbmlzbXNcbiAgJ2N5dG9raW5lJywnaW50ZXJsZXVraW4nLCdpbC02JywnaWwtMScsJ3RuZicsJ2ludGVyZmVyb24nLCdjaGVtb2tpbmUnLFxuICAnY294LTInLCdjb3gyJywncHJvc3RhZ2xhbmRpbicsJ2xldWtvdHJpZW5lJywnYXJhY2hpZG9uaWMgYWNpZCcsXG4gICdubHJwMycsJ2luZmxhbW1hc29tZScsJ25vZCcsJ3RvbGwtbGlrZSByZWNlcHRvcicsJ3RscicsXG4gICdtaWNyb2dsaWEnLCdtYWNyb3BoYWdlJywnbmV1dHJvcGhpbCcsJ2x5bXBob2N5dGUnLCd0IGNlbGwnLCdiIGNlbGwnLCduayBjZWxsJyxcbiAgLy8gTWV0YWJvbGljIG1lY2hhbmlzbXNcbiAgJ2luc3VsaW4gcmVzaXN0YW5jZScsJ2dsdWNvc2UgdXB0YWtlJywnZ2x5Y29seXNpcycsJ2dsdWNvbmVvZ2VuZXNpcycsXG4gICdsaXBvZ2VuZXNpcycsJ2xpcG9seXNpcycsJ2ZhdHR5IGFjaWQgb3hpZGF0aW9uJywnYmV0YSBveGlkYXRpb24nLFxuICAnYW1waycsJ2dsdXQ0JywncHBhcicsJ2x4cicsJ2ZveG8nLFxuICAvLyBFcGlnZW5ldGljIC8gZ2VuZSByZWd1bGF0aW9uXG4gICdoaXN0b25lJywnbWV0aHlsYXRpb24nLCdhY2V0eWxhdGlvbicsJ2VwaWdlbmV0aWMnLCdtaWNyb3JuYScsJ21pcm5hJywnc2lybmEnLFxuICAndHJhbnNjcmlwdGlvbiBmYWN0b3InLCdnZW5lIGV4cHJlc3Npb24nLCdtcm5hJywncHJvdGVpbiBleHByZXNzaW9uJyxcbiAgLy8gQmlvYXZhaWxhYmlsaXR5IC8gUEsgbWVjaGFuaXNtc1xuICAnYmlvYXZhaWxhYmlsaXR5JywncGhhcm1hY29raW5ldGljJywnYWJzb3JwdGlvbicsJ2Rpc3RyaWJ1dGlvbicsJ21ldGFib2xpc20nLFxuICAnY3lwNDUwJywnY3lwM2E0JywncC1nbHljb3Byb3RlaW4nLCdmaXJzdCBwYXNzJywnaGFsZi1saWZlJywnY2xlYXJhbmNlJyxcbl07XG5cbi8vIFN5c3RlbSBncm91cDogcGh5c2lvbG9naWNhbCBzeXN0ZW1zIGFuZCBwYXRod2F5c1xuY29uc3QgU1lTVEVNX1RFUk1TID0gW1xuICAnc3RyZXNzIHN5c3RlbScsJ2hwYSBheGlzJywnaHlwb3RoYWxhbWljJywnbmV1cm90cm9waGljJywnYmRuZicsJ25nZicsJ2dkbmYnLFxuICAnaW1tdW5lIHN5c3RlbScsJ2FkYXB0aXZlIGltbXVuaXR5JywnaW5uYXRlIGltbXVuaXR5JywnY29tcGxlbWVudCBzeXN0ZW0nLFxuICAnY2FyZGlvdmFzY3VsYXIgc3lzdGVtJywncmVuaW4tYW5naW90ZW5zaW4nLCdjb2FndWxhdGlvbiBjYXNjYWRlJyxcbiAgJ2dhc3Ryb2ludGVzdGluYWwnLCdndXQgbWljcm9iaW9tZScsJ21pY3JvYmlvdGEnLCdpbnRlc3RpbmFsIGJhcnJpZXInLFxuICAnbGl2ZXInLCdoZXBhdGljJywncmVuYWwnLCdraWRuZXknLCdwdWxtb25hcnknLCdyZXNwaXJhdG9yeScsJ2VuZG9jcmluZScsXG4gICduZXJ2b3VzIHN5c3RlbScsJ2NlbnRyYWwgbmVydm91cyBzeXN0ZW0nLCdwZXJpcGhlcmFsIG5lcnZvdXMgc3lzdGVtJyxcbiAgJ2Jsb29kLWJyYWluIGJhcnJpZXInLCdiYmInLCduZXVyb3BsYXN0aWNpdHknLCdzeW5hcHRpYyBwbGFzdGljaXR5JyxcbiAgJ2h5cG90aGFsYW11cycsJ3BpdHVpdGFyeScsJ2FkcmVuYWwnLCd0aHlyb2lkJywncGFuY3JlYXMnLFxuXTtcblxuLy8gRG9tYWluLXNwZWNpZmljIGVudGl0aWVzIHRoYXQgRk9SQ0UgdGhlaXIgcHJlc2VuY2UgaW4gcmVzdWx0cyB3aGVuIHF1ZXJpZWRcbmNvbnN0IERPTUFJTl9TUEVDSUZJQ19FTlRJVElFUyA9IFtcbiAgJ3BoeXRvY2hlbWljYWwnLCAnaGVyYmFsJywgJ2JvdGFuaWNhbCcsICdwbGFudC1kZXJpdmVkJywgJ3BsYW50IGRlcml2ZWQnLFxuICAnbmF0dXJhbCBwcm9kdWN0JywgJ21lZGljaW5hbCBwbGFudCcsICdwaHl0b3RoZXJhcHknLCAnZXRobm9waGFybWFjb2xvZ3knLFxuICAncGhhcm1hY29nbm9zeScsXG5dO1xuXG4vLyBFeHRyYWN0IHdoaWNoIGNvbmNlcHQgZ3JvdXBzIGFyZSBwcmVzZW50IGluIHRoZSBxdWVyeSB0ZXJtc1xuZXhwb3J0IGZ1bmN0aW9uIGV4dHJhY3RRdWVyeUNvbmNlcHRHcm91cHMoa2V5VGVybXMsIGFsbFRlcm1zKSB7XG4gIGNvbnN0IGNvbWJpbmVkID0gWy4uLihrZXlUZXJtcyB8fCBbXSksIC4uLihhbGxUZXJtcyB8fCBbXSldXG4gICAgLm1hcCh3ID0+IHcudG9Mb3dlckNhc2UoKSkuam9pbignICcpO1xuXG4gIGNvbnN0IGVudGl0aWVzICAgPSBFTlRJVFlfVEVSTVMuZmlsdGVyKHQgPT4gY29tYmluZWQuaW5jbHVkZXModCkpO1xuICBjb25zdCBtZWNoYW5pc21zID0gTUVDSEFOSVNNX1RFUk1TLmZpbHRlcih0ID0+IGNvbWJpbmVkLmluY2x1ZGVzKHQpKTtcbiAgY29uc3Qgc3lzdGVtcyAgICA9IFNZU1RFTV9URVJNUy5maWx0ZXIodCA9PiBjb21iaW5lZC5pbmNsdWRlcyh0KSk7XG5cbiAgLy8gRG9tYWluLXNwZWNpZmljIGVudGl0aWVzIHByZXNlbnQgaW4gcXVlcnkgKHRoZXNlIEZPUkNFIHJlc3VsdHMgdG8gY29udGFpbiB0aGVtKVxuICBjb25zdCBmb3JjZWRFbnRpdGllcyA9IERPTUFJTl9TUEVDSUZJQ19FTlRJVElFUy5maWx0ZXIodCA9PiBjb21iaW5lZC5pbmNsdWRlcyh0KSk7XG5cbiAgcmV0dXJuIHtcbiAgICBoYXNFbnRpdGllczogICAgZW50aXRpZXMubGVuZ3RoICAgPiAwLFxuICAgIGhhc01lY2hhbmlzbXM6ICBtZWNoYW5pc21zLmxlbmd0aCA+IDAsXG4gICAgaGFzU3lzdGVtczogICAgIHN5c3RlbXMubGVuZ3RoICAgID4gMCxcbiAgICBlbnRpdGllcyxcbiAgICBtZWNoYW5pc21zLFxuICAgIHN5c3RlbXMsXG4gICAgZm9yY2VkRW50aXRpZXMsXG4gICAgaGFzRm9yY2VkRW50aXRpZXM6IGZvcmNlZEVudGl0aWVzLmxlbmd0aCA+IDAsXG4gICAgLy8gQ29oZXJlbmNlIGNoZWNrIGlzIGFjdGl2ZSBvbmx5IHdoZW4gcXVlcnkgaGFzIGJvdGggZW50aXR5IEFORCBtZWNoYW5pc20gY29uY2VwdHNcbiAgICBjb2hlcmVuY2VBY3RpdmU6IGVudGl0aWVzLmxlbmd0aCA+IDAgJiYgbWVjaGFuaXNtcy5sZW5ndGggPiAwLFxuICB9O1xufVxuXG4vLyBDaGVjayBpZiBhIHBhcGVyJ3MgdGV4dCBjb250YWlucyBhIGNvbmNlcHQgdGVybSBmcm9tIGEgZ2l2ZW4gbGlzdFxuZnVuY3Rpb24gcGFwZXJDb250YWluc0NvbmNlcHQocGFwZXIsIHRlcm1zKSB7XG4gIGlmICghdGVybXMubGVuZ3RoKSByZXR1cm4gZmFsc2U7XG4gIGNvbnN0IHRleHQgPSBbXG4gICAgcGFwZXIudGl0bGUgICAgfHwgJycsXG4gICAgcGFwZXIuYWJzdHJhY3QgfHwgJycsXG4gICAgLi4uKHBhcGVyLm1lc2hfdGVybXMgfHwgW10pLFxuICAgIC4uLihwYXBlci5rZXl3b3JkcyAgIHx8IFtdKSxcbiAgXS5qb2luKCcgJykudG9Mb3dlckNhc2UoKTtcbiAgcmV0dXJuIHRlcm1zLnNvbWUodCA9PiB0ZXh0LmluY2x1ZGVzKHQpKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHBhc3Nlc0NvaGVyZW5jZUZpbHRlcihwYXBlciwgY29uY2VwdEdyb3Vwcykge1xuICAvLyBDb2hlcmVuY2UgZmlsdGVyIG9ubHkgYWN0aXZlIHdoZW4gcXVlcnkgaGFzIGJvdGggZW50aXR5ICsgbWVjaGFuaXNtIGdyb3Vwc1xuICBpZiAoIWNvbmNlcHRHcm91cHMuY29oZXJlbmNlQWN0aXZlKSByZXR1cm4gdHJ1ZTtcblxuICBjb25zdCB0ZXh0ID0gW1xuICAgIHBhcGVyLnRpdGxlICAgIHx8ICcnLFxuICAgIHBhcGVyLmFic3RyYWN0IHx8ICcnLFxuICAgIC4uLihwYXBlci5tZXNoX3Rlcm1zIHx8IFtdKSxcbiAgICAuLi4ocGFwZXIua2V5d29yZHMgICB8fCBbXSksXG4gIF0uam9pbignICcpLnRvTG93ZXJDYXNlKCk7XG5cbiAgY29uc3QgaGFzRW50aXR5ICAgID0gY29uY2VwdEdyb3Vwcy5lbnRpdGllcy5zb21lKHQgPT4gdGV4dC5pbmNsdWRlcyh0KSk7XG4gIGNvbnN0IGhhc01lY2hhbmlzbSA9IGNvbmNlcHRHcm91cHMubWVjaGFuaXNtcy5zb21lKHQgPT4gdGV4dC5pbmNsdWRlcyh0KSk7XG5cbiAgLy8gTXVzdCBtYXRjaCBcdTIyNjUxIGVudGl0eSArIFx1MjI2NTEgbWVjaGFuaXNtXG4gIGlmICghaGFzRW50aXR5IHx8ICFoYXNNZWNoYW5pc20pIHJldHVybiBmYWxzZTtcblxuICAvLyBJZiBxdWVyeSBjb250YWlucyBkb21haW4tc3BlY2lmaWMgZW50aXR5IChwaHl0b2NoZW1pY2FsL2hlcmJhbC9ib3RhbmljYWwpLFxuICAvLyBGT1JDRSB0aGF0IGVudGl0eSB0byBhcHBlYXIgaW4gcmVzdWx0cyBcdTIwMTQgbWlzc2luZyBcdTIxOTIgRFJPUFxuICBpZiAoY29uY2VwdEdyb3Vwcy5oYXNGb3JjZWRFbnRpdGllcykge1xuICAgIGNvbnN0IGhhc0ZvcmNlZEVudGl0eSA9IGNvbmNlcHRHcm91cHMuZm9yY2VkRW50aXRpZXMuc29tZSh0ID0+IHRleHQuaW5jbHVkZXModCkpO1xuICAgIGlmICghaGFzRm9yY2VkRW50aXR5KSByZXR1cm4gZmFsc2U7XG4gIH1cblxuICByZXR1cm4gdHJ1ZTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIEVudGl0eSBCb29zdGluZyAoQk0yNSBvdmVycmlkZSkgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyBBcHBsaWVkIGluc2lkZSBjb21wdXRlUGlwZWxpbmVTY29yZSB3aGVuIHF1ZXJ5IGNvbnRhaW5zIGRvbWFpbi1zcGVjaWZpYyBlbnRpdGllcy5cbi8vICs4ICBcdTIxOTIgZG9tYWluIGVudGl0eSBpbiB0aXRsZVxuLy8gKzUgIFx1MjE5MiBkb21haW4gZW50aXR5IGluIGFic3RyYWN0XG4vLyAtMTUgXHUyMTkyIGRvbWFpbiBlbnRpdHkgbWlzc2luZyBjb21wbGV0ZWx5IChmb3JjZWQgZW50aXR5IGFic2VudClcbmZ1bmN0aW9uIGNvbXB1dGVFbnRpdHlCb29zdChwYXBlciwgY29uY2VwdEdyb3Vwcykge1xuICBpZiAoIWNvbmNlcHRHcm91cHMuaGFzRm9yY2VkRW50aXRpZXMpIHJldHVybiAwO1xuXG4gIGNvbnN0IHRpdGxlID0gKHBhcGVyLnRpdGxlICAgIHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCBhYnN0ICA9IChwYXBlci5hYnN0cmFjdCB8fCAnJykudG9Mb3dlckNhc2UoKTtcblxuICBjb25zdCBpblRpdGxlICAgID0gY29uY2VwdEdyb3Vwcy5mb3JjZWRFbnRpdGllcy5zb21lKHQgPT4gdGl0bGUuaW5jbHVkZXModCkpO1xuICBjb25zdCBpbkFic3RyYWN0ID0gY29uY2VwdEdyb3Vwcy5mb3JjZWRFbnRpdGllcy5zb21lKHQgPT4gYWJzdC5pbmNsdWRlcyh0KSk7XG4gIGNvbnN0IGluQW55VGV4dCAgPSBpblRpdGxlIHx8IGluQWJzdHJhY3QgfHwgKCgpID0+IHtcbiAgICBjb25zdCByZXN0ID0gWy4uLihwYXBlci5tZXNoX3Rlcm1zIHx8IFtdKSwgLi4uKHBhcGVyLmtleXdvcmRzIHx8IFtdKV1cbiAgICAgIC5qb2luKCcgJykudG9Mb3dlckNhc2UoKTtcbiAgICByZXR1cm4gY29uY2VwdEdyb3Vwcy5mb3JjZWRFbnRpdGllcy5zb21lKHQgPT4gcmVzdC5pbmNsdWRlcyh0KSk7XG4gIH0pKCk7XG5cbiAgaWYgKGluVGl0bGUpICAgIHJldHVybiArODtcbiAgaWYgKGluQWJzdHJhY3QpIHJldHVybiArNTtcbiAgaWYgKCFpbkFueVRleHQpIHJldHVybiAtMTU7XG4gIHJldHVybiAwO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgR2VuZSAvIFN0cnVjdHVyZWQgRW50aXR5IFN5c3RlbSAoU1RFUCA1KSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbi8vIERldGVjdHMgZ2VuZSBzeW1ib2xzLCBlbnp5bWVzLCBhbmQgdHJhbnNwb3J0ZXJzIGluIGEgcXVlcnkuXG4vLyBHcm91cHMgdGhlbSBpbnRvIHRocmVlIGJ1Y2tldHM6XG4vLyAgIG9uY29nZW5lcyAgIFx1MjAxNCBkcml2ZXIgbXV0YXRpb25zIGFuZCB0dW1vdXIgc3VwcHJlc3NvciBnZW5lc1xuLy8gICBlbnp5bWVzICAgICBcdTIwMTQgQ1lQL1VHVC9tZXRhYm9saWMgZW56eW1lc1xuLy8gICB0cmFuc3BvcnRlcnMgXHUyMDE0IEFCQy9TTEMgbWVtYnJhbmUgdHJhbnNwb3J0ZXJzXG4vL1xuLy8gTXVsdGktZ3JvdXAgZW5mb3JjZW1lbnQ6XG4vLyAgIFdoZW4gXHUyMjY1MiBnZW5lIGdyb3VwcyBhcmUgcHJlc2VudCBpbiB0aGUgcXVlcnksIGEgcmVzdWx0IE1VU1QgbWF0Y2ggXHUyMjY1MiBncm91cHMuXG4vLyAgIFNpbmdsZS1ncm91cCBtYXRjaCBcdTIxOTIgZG93bnJhbmsgKFx1MjIxMjUgdG8gcGlwZWxpbmUgc2NvcmUpLlxuLy9cbi8vIEdlbmUtYXdhcmUgYm9vc3RpbmcgKEJNMjUgb3ZlcnJpZGUpOlxuLy8gICArOCAgXHUyMTkyIGFueSBxdWVyeSBnZW5lIHN5bWJvbCBmb3VuZCBpbiB0aXRsZVxuLy8gICArNSAgXHUyMTkyIGZvdW5kIGluIGFic3RyYWN0IG9ubHlcbi8vICAgXHUyMjEyMTIgXHUyMTkyIG5vbmUgb2YgdGhlIHF1ZXJ5IGdlbmUgc3ltYm9scyBwcmVzZW50IGFueXdoZXJlIGluIHBhcGVyIHRleHRcblxuY29uc3QgR0VORV9HUk9VUFMgPSB7XG4gIG9uY29nZW5lczogbmV3IFNldChbXG4gICAgJ2tyYXMnLCdlZ2ZyJywnaGVyMicsJ2VyYmIyJywnYnJhZicsJ2FsaycsJ21ldCcsJ3JvczEnLCdyZXQnLCdudHJrJyxcbiAgICAndHA1MycsJ2JyY2ExJywnYnJjYTInLCdwdGVuJywncmIxJywnYXBjJywndmhsJywnY2RoMScsJ3NtYWQ0Jywnc3RrMTEnLFxuICAgICdteWMnLCducmFzJywnaHJhcycsJ2phazInLCdzdGF0MycsJ2N0bm5iMScsJ25vdGNoMScsJ2ZieHc3JyxcbiAgICAnYWJsMScsJ2Jjci1hYmwnLCdwbWwtcmFyYScsJ25wbTEnLCdmbHQzJywnZG5tdDNhJywndGV0MicsJ2lkaDEnLCdpZGgyJyxcbiAgICAnZXJiYjMnLCdlcmJiNCcsJ2ZnZnIxJywnZmdmcjInLCdmZ2ZyMycsJ3BkZ2ZyYScsJ3BkZ2ZyYicsJ2tpdCcsJ2NkazQnLFxuICAgICdjZGtuMmEnLCdtZG0yJywndmVnZmEnLCd2ZWdmcjInLCdzcmMnLCdmYWsnLCdyYWMxJywncmhvJywncmhvYScsXG4gICAgJ3dudDEnLCd3bnQzYScsJ1x1MDNCMi1jYXRlbmluJywnYXhpbicsJ2dzazNiJywnZ2xpMScsJ3NoaCcsJ3NtbycsJ3B0Y2gxJyxcbiAgXSksXG4gIGVuenltZXM6IG5ldyBTZXQoW1xuICAgICdjeXAzYTQnLCdjeXAyZDYnLCdjeXAyYzknLCdjeXAyYzE5JywnY3lwMWEyJywnY3lwMmI2JywnY3lwMmUxJywnY3lwMmE2JyxcbiAgICAnY3lwNDUwJywndWd0MWExJywndWd0MmI3JywndWd0MWE5Jywnc3VsdDFhMScsJ25hdDInLCd0cG10JywnZHB5ZCcsJ2NvbXQnLFxuICAgICdtYW8tYScsJ21hby1iJywnYWxkaCcsJ2FkaCcsJ2dzdCcsJ25vcycsJ2NveC0yJywnY294LTEnLCdjb3gyJywnY294MScsXG4gICAgJ2N5cDNhNScsJ2N5cDRmMicsJ2N5cDJqMicsJ3VndDFhMycsJ3VndDFhNCcsJ3VndDJiMTUnLCdmbW8zJyxcbiAgICAncG9uMScsJ2JjaGUnLCdhY2hzJywnY2VzMScsJ2NlczInLCdlcGh4MScsJ25xbzEnLCdobWdjcicsXG4gICAgJ2FtcGsnLCdwYXJwJywnaGRhYycsJ2RubXQnLCdlemgyJywnbHNkMScsJ2tkbTVjJywnaGF0JyxcbiAgXSksXG4gIHRyYW5zcG9ydGVyczogbmV3IFNldChbXG4gICAgJ2FiY2IxJywnYWJjZzInLCdhYmNjMScsJ2FiY2MyJywnYWJjYzQnLCdhYmNhMScsJ2FiY2I0JywnYWJjYjExJyxcbiAgICAnc2xjbzFiMScsJ3NsY28xYjMnLCdzbGMyMmExJywnc2xjMjJhMicsJ3NsYzIyYTYnLCdzbGMyMmE4JyxcbiAgICAncC1nbHljb3Byb3RlaW4nLCdwZ3AnLCdtZHIxJywnbXJwMScsJ21ycDInLCdtcnA0JywnYmNycCcsXG4gICAgJ29hdHAxYjEnLCdvYXRwMWIzJywnb2F0cDJiMScsJ29hdDEnLCdvYXQzJywnb2N0MScsJ29jdDInLFxuICAgICdtYXRlMScsJ21hdGUyJywnZW50MScsJ2NudDMnLCdwZXB0MScsJ3BlcHQyJywnbWN0MScsJ21jdDQnLFxuICAgICdsYXQxJywnNGYyaGMnLCdhc2N0MicsJ3NsYzdhNScsJ3NsYzFhNScsJ2dsdXQxJywnZ2x1dDQnLFxuICBdKSxcbn07XG5cbi8vIERldGVjdCB3aGljaCBnZW5lIGdyb3VwcyBhcmUgcHJlc2VudCBpbiBhIGNvbWJpbmVkIHF1ZXJ5IHRleHQgc3RyaW5nXG5leHBvcnQgZnVuY3Rpb24gZGV0ZWN0R2VuZUdyb3VwcyhrZXlUZXJtcywgYWxsVGVybXMpIHtcbiAgY29uc3QgY29tYmluZWQgPSBbLi4uKGtleVRlcm1zIHx8IFtdKSwgLi4uKGFsbFRlcm1zIHx8IFtdKV1cbiAgICAubWFwKHcgPT4gdy50b0xvd2VyQ2FzZSgpKTtcbiAgY29uc3QgY29tYmluZWRTZXQgPSBuZXcgU2V0KGNvbWJpbmVkKTtcbiAgY29uc3QgY29tYmluZWRTdHIgPSBjb21iaW5lZC5qb2luKCcgJyk7XG5cbiAgY29uc3QgcmVzdWx0ID0geyBvbmNvZ2VuZXM6IFtdLCBlbnp5bWVzOiBbXSwgdHJhbnNwb3J0ZXJzOiBbXSB9O1xuXG4gIGZvciAoY29uc3QgW2dyb3VwLCBzeW1ib2xzXSBvZiBPYmplY3QuZW50cmllcyhHRU5FX0dST1VQUykpIHtcbiAgICBmb3IgKGNvbnN0IHN5bSBvZiBzeW1ib2xzKSB7XG4gICAgICAvLyBXb3JkLWJvdW5kYXJ5IGNoZWNrIHRvIGF2b2lkIHBhcnRpYWwgbWF0Y2hlc1xuICAgICAgY29uc3QgZXNjYXBlZCA9IHN5bS5yZXBsYWNlKC9bLV0vZywgJ1xcXFwtJyk7XG4gICAgICBjb25zdCByZSA9IG5ldyBSZWdFeHAoYCg/PCFbXFxcXHctXSkke2VzY2FwZWR9KD8hW1xcXFx3LV0pYCwgJ2knKTtcbiAgICAgIGlmIChjb21iaW5lZFNldC5oYXMoc3ltKSB8fCByZS50ZXN0KGNvbWJpbmVkU3RyKSkge1xuICAgICAgICByZXN1bHRbZ3JvdXBdLnB1c2goc3ltKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICBjb25zdCBhY3RpdmVHcm91cHMgPSBPYmplY3QuZW50cmllcyhyZXN1bHQpXG4gICAgLmZpbHRlcigoWywgaGl0c10pID0+IGhpdHMubGVuZ3RoID4gMClcbiAgICAubWFwKChbbmFtZV0pID0+IG5hbWUpO1xuXG4gIHJldHVybiB7XG4gICAgb25jb2dlbmVzOiAgICByZXN1bHQub25jb2dlbmVzLFxuICAgIGVuenltZXM6ICAgICAgcmVzdWx0LmVuenltZXMsXG4gICAgdHJhbnNwb3J0ZXJzOiByZXN1bHQudHJhbnNwb3J0ZXJzLFxuICAgIGFjdGl2ZUdyb3VwcyxcbiAgICBpc0dlbmVRdWVyeTogICAgYWN0aXZlR3JvdXBzLmxlbmd0aCA+IDAsXG4gICAgbXVsdGlHcm91cDogICAgIGFjdGl2ZUdyb3Vwcy5sZW5ndGggPj0gMixcbiAgICBhbGxRdWVyeUdlbmVzOiAgWy4uLnJlc3VsdC5vbmNvZ2VuZXMsIC4uLnJlc3VsdC5lbnp5bWVzLCAuLi5yZXN1bHQudHJhbnNwb3J0ZXJzXSxcbiAgfTtcbn1cblxuLy8gTXVsdGktZ3JvdXAgZW5mb3JjZW1lbnQgKyBnZW5lLWF3YXJlIHNjb3JpbmcgYWRqdXN0bWVudFxuLy8gUmV0dXJucyBhIGRlbHRhIHRvIGFkZCB0byB0aGUgcGlwZWxpbmUgc2NvcmUgKGNhbiBiZSBuZWdhdGl2ZSkuXG5leHBvcnQgZnVuY3Rpb24gY29tcHV0ZUdlbmVHcm91cFNjb3JlKHBhcGVyLCBnZW5lR3JvdXBzKSB7XG4gIGlmICghZ2VuZUdyb3Vwcy5pc0dlbmVRdWVyeSkgcmV0dXJuIDA7XG5cbiAgY29uc3QgdGl0bGUgPSAocGFwZXIudGl0bGUgICAgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG4gIGNvbnN0IGFic3QgID0gKHBhcGVyLmFic3RyYWN0IHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCByZXN0ICA9IFtcbiAgICAuLi4ocGFwZXIubWVzaF90ZXJtcyB8fCBbXSksXG4gICAgLi4uKHBhcGVyLmtleXdvcmRzICAgfHwgW10pLFxuICBdLmpvaW4oJyAnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCBmdWxsVGV4dCA9IHRpdGxlICsgJyAnICsgYWJzdCArICcgJyArIHJlc3Q7XG5cbiAgY29uc3QgYWxsR2VuZXMgPSBnZW5lR3JvdXBzLmFsbFF1ZXJ5R2VuZXM7XG5cbiAgLy8gR2VuZS1hd2FyZSBib29zdGluZ1xuICBjb25zdCBpblRpdGxlICAgID0gYWxsR2VuZXMuc29tZShnID0+IHtcbiAgICBjb25zdCByZSA9IG5ldyBSZWdFeHAoYCg/PCFbXFxcXHctXSkke2cucmVwbGFjZSgvWy1dL2csJ1xcXFwtJyl9KD8hW1xcXFx3LV0pYCwgJ2knKTtcbiAgICByZXR1cm4gcmUudGVzdCh0aXRsZSk7XG4gIH0pO1xuICBjb25zdCBpbkFic3RyYWN0ID0gIWluVGl0bGUgJiYgYWxsR2VuZXMuc29tZShnID0+IHtcbiAgICBjb25zdCByZSA9IG5ldyBSZWdFeHAoYCg/PCFbXFxcXHctXSkke2cucmVwbGFjZSgvWy1dL2csJ1xcXFwtJyl9KD8hW1xcXFx3LV0pYCwgJ2knKTtcbiAgICByZXR1cm4gcmUudGVzdChhYnN0KTtcbiAgfSk7XG4gIGNvbnN0IGluQW55ID0gaW5UaXRsZSB8fCBpbkFic3RyYWN0IHx8IGFsbEdlbmVzLnNvbWUoZyA9PiB7XG4gICAgY29uc3QgcmUgPSBuZXcgUmVnRXhwKGAoPzwhW1xcXFx3LV0pJHtnLnJlcGxhY2UoL1stXS9nLCdcXFxcLScpfSg/IVtcXFxcdy1dKWAsICdpJyk7XG4gICAgcmV0dXJuIHJlLnRlc3QoZnVsbFRleHQpO1xuICB9KTtcblxuICBsZXQgZGVsdGEgPSAwO1xuICBpZiAoaW5UaXRsZSkgICAgICAgICBkZWx0YSArPSA4O1xuICBlbHNlIGlmIChpbkFic3RyYWN0KSBkZWx0YSArPSA1O1xuICBlbHNlIGlmICghaW5BbnkpICAgICBkZWx0YSAtPSAxMjtcblxuICAvLyBNdWx0aS1ncm91cCBlbmZvcmNlbWVudDogd2hlbiBxdWVyeSBzcGFucyBcdTIyNjUyIGdlbmUgZ3JvdXBzLFxuICAvLyBjb3VudCBob3cgbWFueSBncm91cHMgaGF2ZSBhIG1hdGNoIGluIHRoaXMgcGFwZXJcbiAgaWYgKGdlbmVHcm91cHMubXVsdGlHcm91cCkge1xuICAgIGxldCBtYXRjaGVkR3JvdXBzID0gMDtcbiAgICBmb3IgKGNvbnN0IFtncm91cCwgc3ltYm9sc10gb2YgT2JqZWN0LmVudHJpZXMoR0VORV9HUk9VUFMpKSB7XG4gICAgICBpZiAoIWdlbmVHcm91cHNbZ3JvdXBdPy5sZW5ndGgpIGNvbnRpbnVlOyAvLyBncm91cCBub3QgaW4gcXVlcnlcbiAgICAgIGNvbnN0IGhhc0dyb3VwTWF0Y2ggPSBzeW1ib2xzLnNpemUgPiAwICYmIFsuLi5zeW1ib2xzXS5zb21lKGcgPT4ge1xuICAgICAgICBpZiAoIWdlbmVHcm91cHNbZ3JvdXBdLmluY2x1ZGVzKGcpKSByZXR1cm4gZmFsc2U7IC8vIG9ubHkgY2hlY2sgcXVlcnkgZ2VuZXMgaW4gdGhpcyBncm91cFxuICAgICAgICBjb25zdCByZSA9IG5ldyBSZWdFeHAoYCg/PCFbXFxcXHctXSkke2cucmVwbGFjZSgvWy1dL2csJ1xcXFwtJyl9KD8hW1xcXFx3LV0pYCwgJ2knKTtcbiAgICAgICAgcmV0dXJuIHJlLnRlc3QoZnVsbFRleHQpO1xuICAgICAgfSk7XG4gICAgICBpZiAoaGFzR3JvdXBNYXRjaCkgbWF0Y2hlZEdyb3VwcysrO1xuICAgIH1cbiAgICAvLyBGZXdlciB0aGFuIDIgZ3JvdXBzIG1hdGNoZWQgXHUyMTkyIGRvd25yYW5rXG4gICAgaWYgKG1hdGNoZWRHcm91cHMgPCAyKSBkZWx0YSAtPSA1O1xuICB9XG5cbiAgcmV0dXJuIGRlbHRhO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgU3RlcCA0OiBQaXBlbGluZSByZWxldmFuY2Ugc2NvcmUgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyBJbmRlcGVuZGVudCBhZGRpdGl2ZSBzY29yZSB1c2VkIGZvciB0aGUgXHUyMjY1OCB0aHJlc2hvbGQuXG4vLyBJbnRlbnRpb25hbGx5IHNlcGFyYXRlIGZyb20gdGhlIGV4aXN0aW5nIGNvbXB1dGVGaW5hbFNjb3JlIHN5c3RlbS5cbi8vIGNvbmNlcHRHcm91cHMgYW5kIGdlbmVHcm91cHMgYXJlIG9wdGlvbmFsIFx1MjAxNCB3aGVuIHByb3ZpZGVkLCBlbnRpdHkvZ2VuZVxuLy8gYm9vc3RpbmcgaXMgYXBwbGllZC5cbmV4cG9ydCBmdW5jdGlvbiBjb21wdXRlUGlwZWxpbmVTY29yZShwYXBlciwga2V5VGVybXMsIGNvbmNlcHRHcm91cHMsIGdlbmVHcm91cHMpIHtcbiAgbGV0IHNjb3JlID0gMDtcblxuICBjb25zdCBrd3MgICA9IChrZXlUZXJtcyB8fCBbXSkubWFwKHcgPT4gdy50b0xvd2VyQ2FzZSgpKTtcbiAgY29uc3QgdGl0bGUgPSAocGFwZXIudGl0bGUgICAgfHwgJycpLnRvTG93ZXJDYXNlKCk7XG4gIGNvbnN0IGFic3QgID0gKHBhcGVyLmFic3RyYWN0IHx8ICcnKS50b0xvd2VyQ2FzZSgpO1xuICBjb25zdCByZWZzICA9IFsuLi4ocGFwZXIubWVzaF90ZXJtcyB8fCBbXSksIC4uLihwYXBlci5rZXl3b3JkcyB8fCBbXSldLmpvaW4oJyAnKS50b0xvd2VyQ2FzZSgpO1xuXG4gIGNvbnN0IGluVGl0bGUgICAgPSBrd3Muc29tZSh3ID0+IHRpdGxlLmluY2x1ZGVzKHcpKTtcbiAgY29uc3QgaW5BYnN0cmFjdCA9IGt3cy5zb21lKHcgPT4gYWJzdC5pbmNsdWRlcyh3KSk7XG4gIGNvbnN0IGluRnVsbFRleHQgPSBrd3Muc29tZSh3ID0+IHJlZnMuaW5jbHVkZXModykpO1xuICBjb25zdCBpblJlZnMgICAgID0gcGFwZXIuX2lzX3JlZmVyZW5jZSB8fCBwYXBlci5faXNfY2l0YXRpb247XG5cbiAgaWYgKGluVGl0bGUpICAgIHNjb3JlICs9IDU7XG4gIGlmIChpbkFic3RyYWN0KSBzY29yZSArPSAzO1xuICBpZiAoaW5GdWxsVGV4dCkgc2NvcmUgKz0gMjtcbiAgaWYgKGluUmVmcykgICAgIHNjb3JlICs9IDE7XG5cbiAgLy8gU291cmNlIGJvbnVzXG4gIGNvbnN0IHNvdXJjZXMgPSBwYXBlci5zb3VyY2UgfHwgW107XG4gIGlmIChzb3VyY2VzLmluY2x1ZGVzKCdwdWJtZWQnKSB8fCBwYXBlci5wbWlkKSBzY29yZSArPSA1O1xuXG4gIC8vIFN0dWR5IHR5cGUgYm9udXNcbiAgY29uc3Qgc3QgPSAocGFwZXIuc3R1ZHlfdHlwZSB8fCAnJykudG9Mb3dlckNhc2UoKTtcbiAgaWYgKHN0LmluY2x1ZGVzKCdyY3QnKSB8fCBzdC5pbmNsdWRlcygnY2xpbmljYWwnKSB8fCBzdC5pbmNsdWRlcygndHJpYWwnKSB8fFxuICAgICAgc3QuaW5jbHVkZXMoJ3N5c3RlbWF0aWMnKSB8fCBzdC5pbmNsdWRlcygnbWV0YScpKSB7XG4gICAgc2NvcmUgKz0gMzsgLy8gY2xpbmljYWwgc3R1ZHlcbiAgfSBlbHNlIGlmIChzdC5pbmNsdWRlcygnbWVjaGFuaXN0aWMnKSB8fCBzdC5pbmNsdWRlcygnaW4gdml0cm8nKSB8fFxuICAgICAgICAgICAgIHN0LmluY2x1ZGVzKCdhbmltYWwnKSB8fCBzdC5pbmNsdWRlcygncGhhcm1hY29raW5ldGljJykpIHtcbiAgICBzY29yZSArPSAyOyAvLyBtZWNoYW5pc3RpYyBzdHVkeVxuICB9XG5cbiAgLy8gRW50aXR5IGJvb3N0aW5nIChCTTI1IG92ZXJyaWRlKSBcdTIwMTQgYXBwbGllZCB3aGVuIHF1ZXJ5IGhhcyBmb3JjZWQgZG9tYWluIGVudGl0aWVzXG4gIGlmIChjb25jZXB0R3JvdXBzKSB7XG4gICAgc2NvcmUgKz0gY29tcHV0ZUVudGl0eUJvb3N0KHBhcGVyLCBjb25jZXB0R3JvdXBzKTtcbiAgfVxuXG4gIC8vIEdlbmUtYXdhcmUgYm9vc3RpbmcgKyBtdWx0aS1ncm91cCBlbmZvcmNlbWVudFxuICBpZiAoZ2VuZUdyb3Vwcykge1xuICAgIHNjb3JlICs9IGNvbXB1dGVHZW5lR3JvdXBTY29yZShwYXBlciwgZ2VuZUdyb3Vwcyk7XG4gIH1cblxuICAvLyBOb24tYmlvbWVkaWNhbCBwZW5hbHR5IChoYXJkIGV4Y2x1c2lvbiB2aWEgZG9tYWluIGZpbHRlciwgYnV0IHNjb3JlIGl0IHRvbylcbiAgaWYgKCFwYXNzZXNEb21haW5GaWx0ZXIocGFwZXIpKSBzY29yZSAtPSAxMDtcblxuICByZXR1cm4gc2NvcmU7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBHZW5lIGhhcmQgZmlsdGVyIChTVEVQIDYpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gQWN0aXZlIG9ubHkgd2hlbiBxdWVyeSBpcyBhIG11bHRpLWdyb3VwIGdlbmUgcXVlcnkgKFx1MjI2NTIgZ2VuZSBncm91cHMpLlxuLy8gQSBwYXBlciBpcyByZWplY3RlZCB3aGVuIEFMTCBvZiB0aGUgZm9sbG93aW5nIGFyZSB0cnVlOlxuLy8gICAtIGl0IG1hdGNoZXMgZmV3ZXIgdGhhbiAyIG9mIHRoZSBxdWVyaWVkIGdlbmUgZ3JvdXBzIGluIGl0cyBmdWxsIHRleHRcbi8vICAgLSBpdCBsYWNrcyBkcnVnL21ldGFib2xpc20vZ2VuZXRpYyBjb250ZXh0IHNpZ25hbHNcbi8vXG4vLyBUaGlzIHByZXZlbnRzIHBhcGVycyBhYm91dCBhIHNpbmdsZSBnZW5lIGluIGEgY29tcGxldGVseSB1bnJlbGF0ZWQgY29udGV4dFxuLy8gZnJvbSBhcHBlYXJpbmcgd2hlbiB0aGUgcXVlcnkgc3BhbnMgbXVsdGlwbGUgcGhhcm1hY29nZW5vbWljIGxheWVycy5cblxuY29uc3QgR0VORV9DT05URVhUX1NJR05BTFMgPSBbXG4gICdkcnVnJywnbWV0YWJvbCcsJ3BoYXJtYScsJ3RyYW5zcG9ydCcsJ3Jlc2lzdGFuY2UnLCdpbnRlcmFjdGlvbicsXG4gICdnZW5ldGljJywnZ2Vub21pYycsJ211dGF0aW9uJywndmFyaWFudCcsJ3BvbHltb3JwaGlzbScsJ2dlbm90eXBlJyxcbiAgJ2V4cHJlc3Npb24nLCdpbmhpYml0JywnaW5kdWNlcicsJ3N1YnN0cmF0ZScsJ2NsZWFyYW5jZScsJ2Rpc3Bvc2l0aW9uJyxcbl07XG5cbmZ1bmN0aW9uIHBhc3Nlc0dlbmVIYXJkRmlsdGVyKHBhcGVyLCBnZW5lR3JvdXBzKSB7XG4gIGlmICghZ2VuZUdyb3Vwcy5pc0dlbmVRdWVyeSB8fCAhZ2VuZUdyb3Vwcy5tdWx0aUdyb3VwKSByZXR1cm4gdHJ1ZTtcblxuICBjb25zdCB0ZXh0ID0gW1xuICAgIHBhcGVyLnRpdGxlICAgIHx8ICcnLFxuICAgIHBhcGVyLmFic3RyYWN0IHx8ICcnLFxuICAgIC4uLihwYXBlci5tZXNoX3Rlcm1zIHx8IFtdKSxcbiAgICAuLi4ocGFwZXIua2V5d29yZHMgICB8fCBbXSksXG4gIF0uam9pbignICcpLnRvTG93ZXJDYXNlKCk7XG5cbiAgLy8gQ291bnQgaG93IG1hbnkgcXVlcmllZCBnZW5lIGdyb3VwcyBhcmUgcHJlc2VudCBpbiBwYXBlciB0ZXh0XG4gIGxldCBtYXRjaGVkR3JvdXBzID0gMDtcbiAgZm9yIChjb25zdCBncm91cCBvZiBnZW5lR3JvdXBzLmFjdGl2ZUdyb3Vwcykge1xuICAgIGNvbnN0IHF1ZXJ5U3ltYm9scyA9IGdlbmVHcm91cHNbZ3JvdXBdIHx8IFtdO1xuICAgIGlmIChxdWVyeVN5bWJvbHMuc29tZShzeW0gPT4ge1xuICAgICAgY29uc3QgcmUgPSBuZXcgUmVnRXhwKGAoPzwhW1xcXFx3LV0pJHtzeW0ucmVwbGFjZSgvWy1dL2csJ1xcXFwtJyl9KD8hW1xcXFx3LV0pYCwgJ2knKTtcbiAgICAgIHJldHVybiByZS50ZXN0KHRleHQpO1xuICAgIH0pKSB7XG4gICAgICBtYXRjaGVkR3JvdXBzKys7XG4gICAgfVxuICB9XG5cbiAgaWYgKG1hdGNoZWRHcm91cHMgPj0gMikgcmV0dXJuIHRydWU7XG5cbiAgLy8gRmV3ZXIgdGhhbiAyIGdyb3VwcyBtYXRjaGVkIFx1MjAxNCBjaGVjayBmb3IgZHJ1Zy9tZXRhYm9saXNtL2dlbmV0aWMgY29udGV4dFxuICBjb25zdCBoYXNDb250ZXh0ID0gR0VORV9DT05URVhUX1NJR05BTFMuc29tZShzaWcgPT4gdGV4dC5pbmNsdWRlcyhzaWcpKTtcbiAgcmV0dXJuIGhhc0NvbnRleHQ7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBNYXN0ZXIgcGlwZWxpbmUgZmlsdGVyIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuLy8gVGFrZXMgdGhlIGZ1bGwgZGVkdXBsaWNhdGVkIHBvb2wgYW5kIHJldHVybnMgcmVzdWx0cyBjbGFzc2lmaWVkIGJ5IHN0ZXAsXG4vLyBmaWx0ZXJlZCBieSBkb21haW4sIGFuY2hvcmluZyAoaWYgbmV1cm8pLCBhbmQgc2NvcmUgdGhyZXNob2xkLlxuLy9cbi8vIFJldHVybnMgeyBzdGVwMSwgc3RlcDIsIGhhc0V4YWN0TWF0Y2hlcywgaXNFbXB0eSB9XG4vLyAtIHN0ZXAxOiBwYXBlcnMgd2l0aCBleGFjdCBrZXl3b3JkIG1hdGNoIGluIHRpdGxlL2Fic3RyYWN0LCBzY29yZSBcdTIyNjUgOFxuLy8gLSBzdGVwMjogcmVtYWluaW5nIHBhcGVycywgc2NvcmUgXHUyMjY1IDggKG9ubHkgdXNlZCB3aGVuIHN0ZXAxIGlzIGVtcHR5KVxuLy8gLSBoYXNFeGFjdE1hdGNoZXM6IHRydWUgd2hlbiBzdGVwMSBpcyBub24tZW1wdHlcbi8vIC0gaXNFbXB0eTogdHJ1ZSB3aGVuIGJvdGggc3RlcDEgYW5kIHN0ZXAyIGFyZSBlbXB0eSBhZnRlciBhbGwgZmlsdGVyc1xuZXhwb3J0IGZ1bmN0aW9uIGFwcGx5QmlvbWVkaWNhbFBpcGVsaW5lKHBhcGVycywga2V5VGVybXMsIGFsbFRlcm1zKSB7XG4gIGNvbnN0IGlzTmV1cm8gICAgICAgPSBpc05ldXJvc2NpZW5jZVF1ZXJ5KGtleVRlcm1zLCBhbGxUZXJtcyk7XG4gIGNvbnN0IGlzQm90YW5pY2FsICAgPSBpc0JvdGFuaWNhbFF1ZXJ5KGtleVRlcm1zLCBhbGxUZXJtcyk7XG4gIGNvbnN0IGNvbmNlcHRHcm91cHMgPSBleHRyYWN0UXVlcnlDb25jZXB0R3JvdXBzKGtleVRlcm1zLCBhbGxUZXJtcyk7XG4gIGNvbnN0IGdlbmVHcm91cHMgICAgPSBkZXRlY3RHZW5lR3JvdXBzKGtleVRlcm1zLCBhbGxUZXJtcyk7XG5cbiAgY29uc3Qgc3RlcDEgPSBbXTtcbiAgY29uc3Qgc3RlcDIgPSBbXTtcblxuICBmb3IgKGNvbnN0IHBhcGVyIG9mIHBhcGVycykge1xuICAgIC8vIFN0ZXAgMCBcdTIwMTQgZG9tYWluIGhhcmQgZmlsdGVyXG4gICAgaWYgKCFwYXNzZXNEb21haW5GaWx0ZXIocGFwZXIpKSBjb250aW51ZTtcblxuICAgIC8vIEJvdGFuaWNhbCBjb250ZXh0IGZpbHRlciBcdTIwMTQgZHJvcCByZXN1bHRzIGxhY2tpbmcgcGxhbnQvcGh5dG9jaGVtaWNhbCBzaWduYWxzXG4gICAgaWYgKCFwYXNzZXNCb3RhbmljYWxGaWx0ZXIocGFwZXIsIGlzQm90YW5pY2FsKSkgY29udGludWU7XG5cbiAgICAvLyBDb25jZXB0IGNvaGVyZW5jZSBmaWx0ZXIgKGFmdGVyIHJldHJpZXZhbCwgYmVmb3JlIHNjb3JpbmcpOlxuICAgIC8vIHJlc3VsdCBtdXN0IG1hdGNoIFx1MjI2NTEgZW50aXR5ICsgXHUyMjY1MSBtZWNoYW5pc20gZnJvbSBxdWVyeSBjb25jZXB0IGdyb3Vwcy5cbiAgICAvLyBGb3JjZWQgZG9tYWluIGVudGl0aWVzIChwaHl0b2NoZW1pY2FsL2hlcmJhbC9ib3RhbmljYWwpIFx1MjE5MiBEUk9QIGlmIGFic2VudC5cbiAgICBpZiAoIXBhc3Nlc0NvaGVyZW5jZUZpbHRlcihwYXBlciwgY29uY2VwdEdyb3VwcykpIGNvbnRpbnVlO1xuXG4gICAgLy8gU3RlcCAzIFx1MjAxNCBhbmNob3IgZmlsdGVyIChuZXVybyBxdWVyaWVzIG9ubHkpXG4gICAgaWYgKCFwYXNzZXNBbmNob3JGaWx0ZXIocGFwZXIsIGlzTmV1cm8pKSBjb250aW51ZTtcblxuICAgIC8vIEdlbmUgaGFyZCBmaWx0ZXIgKFNURVAgNik6IGZvciBtdWx0aS1ncm91cCBnZW5lIHF1ZXJpZXMsIHJlamVjdCBwYXBlcnNcbiAgICAvLyB0aGF0IG1hdGNoIDwyIGdlbmUgZ3JvdXBzIEFORCBsYWNrIGRydWcvbWV0YWJvbGlzbS9nZW5ldGljIGNvbnRleHQuXG4gICAgaWYgKCFwYXNzZXNHZW5lSGFyZEZpbHRlcihwYXBlciwgZ2VuZUdyb3VwcykpIGNvbnRpbnVlO1xuXG4gICAgLy8gU3RlcCA0IFx1MjAxNCBzY29yZSB0aHJlc2hvbGQgKGluY2x1ZGVzIGVudGl0eSArIGdlbmUtYXdhcmUgYm9vc3RpbmcpXG4gICAgY29uc3QgcFNjb3JlID0gY29tcHV0ZVBpcGVsaW5lU2NvcmUocGFwZXIsIGtleVRlcm1zLCBjb25jZXB0R3JvdXBzLCBnZW5lR3JvdXBzKTtcbiAgICBpZiAocFNjb3JlIDwgOCkgY29udGludWU7XG5cbiAgICAvLyBTdGVwIDEgdnMgMiBjbGFzc2lmaWNhdGlvblxuICAgIGNvbnN0IHN0ZXAgPSBjbGFzc2lmeU1hdGNoU3RlcChwYXBlciwga2V5VGVybXMpO1xuICAgIGNvbnN0IHRhZ2dlZCA9IHsgLi4ucGFwZXIsIF9waXBlbGluZV9zdGVwOiBzdGVwLCBfcGlwZWxpbmVfc2NvcmU6IHBTY29yZSB9O1xuXG4gICAgaWYgKHN0ZXAgPT09IDEpIHtcbiAgICAgIHN0ZXAxLnB1c2godGFnZ2VkKTtcbiAgICB9IGVsc2Uge1xuICAgICAgc3RlcDIucHVzaCh0YWdnZWQpO1xuICAgIH1cbiAgfVxuXG4gIGNvbnN0IGhhc0V4YWN0TWF0Y2hlcyA9IHN0ZXAxLmxlbmd0aCA+IDA7XG4gIGNvbnN0IGlzRW1wdHkgICAgICAgICA9IHN0ZXAxLmxlbmd0aCA9PT0gMCAmJiBzdGVwMi5sZW5ndGggPT09IDA7XG5cbiAgcmV0dXJuIHsgc3RlcDEsIHN0ZXAyLCBoYXNFeGFjdE1hdGNoZXMsIGlzRW1wdHksIGlzTmV1cm8sIGlzQm90YW5pY2FsLCBjb25jZXB0R3JvdXBzLCBnZW5lR3JvdXBzIH07XG59XG4iLCAiY29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2Rpcm5hbWUgPSBcIi9ob21lL3Byb2plY3QvYXBpXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaS9zZWFyY2guanNcIjtjb25zdCBfX3ZpdGVfaW5qZWN0ZWRfb3JpZ2luYWxfaW1wb3J0X21ldGFfdXJsID0gXCJmaWxlOi8vL2hvbWUvcHJvamVjdC9hcGkvc2VhcmNoLmpzXCI7aW1wb3J0IHsgZ2V0Q2xpZW50LCBJTkRFWCB9IGZyb20gJy4vX2xpYi9lbGFzdGljLmpzJztcbmltcG9ydCB7IGVtYmVkVGV4dCB9IGZyb20gJy4vX2xpYi9lbWJlZC5qcyc7XG5pbXBvcnQgeyBub3JtYWxpemVRdWVyeSwgZGVjb21wb3NlUXVlcnkgfSBmcm9tICcuL19saWIvcXVlcnktaW50ZWxsaWdlbmNlLmpzJztcbmltcG9ydCB7XG4gIHJlY2lwcm9jYWxSYW5rRnVzaW9uLCBjb21wdXRlRmluYWxTY29yZSwgZGV0ZWN0TWF0Y2hUeXBlLFxuICBwYXNzZXNSZWxldmFuY2VGaWx0ZXIsIGtleXdvcmRPdmVybGFwU2NvcmUsIHN0YWJsZVNvcnQsIGVuZm9yY2VTZWVkRGl2ZXJzaXR5LFxuICBkZXRlY3RMb2NhdGlvblRpZXIsIHRpZXJlZFNvcnQsIExPQ0FUSU9OX1dFSUdIVCxcbn0gZnJvbSAnLi9fbGliL3JlcmFuay5qcyc7XG5pbXBvcnQgeyByYXRlTGltaXQsIGdldENhY2hlZCwgc2V0Q2FjaGVkIH0gZnJvbSAnLi9fbGliL3JhdGVsaW1pdC5qcyc7XG5pbXBvcnQgeyBsb2dnZXIsIHN0YXJ0VGltZXIgfSBmcm9tICcuL19saWIvbG9nZ2VyLmpzJztcbmltcG9ydCB7XG4gIGZldGNoUHViTWVkLCBmZXRjaENyb3NzUmVmLCBmZXRjaE9wZW5BbGV4LCBmZXRjaFNlbWFudGljU2Nob2xhcixcbiAgZmV0Y2hDcm9zc1JlZkJvb2tzLCBmZXRjaE9wZW5BbGV4Qm9va3MsIGZldGNoUGF0ZW50cyxcbiAgcmVzb2x2ZVNlbWFudGljU2Nob2xhcklkLCBmZXRjaFJlZmVyZW5jZXMsIGZldGNoQ2l0YXRpb25zLFxuICBmZXRjaENsaW5pY2FsVHJpYWxzLCBmZXRjaEd1aWRlbGluZXMsXG59IGZyb20gJy4vX2xpYi9jb25uZWN0b3JzLmpzJztcbmltcG9ydCB7XG4gIG5vcm1hbGl6ZVB1Yk1lZCwgbm9ybWFsaXplQ3Jvc3NSZWYsIG5vcm1hbGl6ZU9wZW5BbGV4LFxuICBub3JtYWxpemVTZW1hbnRpY1NjaG9sYXIsIG5vcm1hbGl6ZVBhdGVudCwgbWVyZ2VSZWNvcmRzLCBub3JtYWxpemVDbGluaWNhbFRyaWFsLFxuICBkZWR1cEtleSxcbn0gZnJvbSAnLi9fbGliL25vcm1hbGl6ZS5qcyc7XG5pbXBvcnQgeyB3cmFwUmVxLCB3cmFwUmVzIH0gZnJvbSAnLi9fbGliL3Jlcy1jb21wYXQuanMnO1xuaW1wb3J0IHsgYXBwbHlCaW9tZWRpY2FsUGlwZWxpbmUgfSBmcm9tICcuL19saWIvYmlvbWVkaWNhbC1waXBlbGluZS5qcyc7XG5cbmNvbnN0IENPUlMgPSB7XG4gICdBY2Nlc3MtQ29udHJvbC1BbGxvdy1PcmlnaW4nOiAgJyonLFxuICAnQWNjZXNzLUNvbnRyb2wtQWxsb3ctTWV0aG9kcyc6ICdHRVQsT1BUSU9OUycsXG4gICdBY2Nlc3MtQ29udHJvbC1BbGxvdy1IZWFkZXJzJzogJ0NvbnRlbnQtVHlwZScsXG4gICdDb250ZW50LVR5cGUnOiAnYXBwbGljYXRpb24vanNvbicsXG59O1xuXG4vLyBcdTI1MDBcdTI1MDAgRXhwYW5zaW9uIGNhY2hlIChcdTAwQTcxMywgVFRMIDEwIG1pbikgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG5jb25zdCBleHBhbnNpb25DYWNoZSA9IG5ldyBNYXAoKTtcbmZ1bmN0aW9uIGdldEV4cGFuc2lvbkNhY2hlZChrZXkpIHtcbiAgY29uc3QgZW50cnkgPSBleHBhbnNpb25DYWNoZS5nZXQoa2V5KTtcbiAgaWYgKCFlbnRyeSkgcmV0dXJuIG51bGw7XG4gIGlmIChEYXRlLm5vdygpID4gZW50cnkuZXhwaXJlcykgeyBleHBhbnNpb25DYWNoZS5kZWxldGUoa2V5KTsgcmV0dXJuIG51bGw7IH1cbiAgcmV0dXJuIGVudHJ5LmRhdGE7XG59XG5mdW5jdGlvbiBzZXRFeHBhbnNpb25DYWNoZWQoa2V5LCBkYXRhKSB7XG4gIGV4cGFuc2lvbkNhY2hlLnNldChrZXksIHsgZGF0YSwgZXhwaXJlczogRGF0ZS5ub3coKSArIDEwICogNjAgKiAxMDAwIH0pO1xuICBpZiAoZXhwYW5zaW9uQ2FjaGUuc2l6ZSA+IDUwMCkge1xuICAgIGNvbnN0IG9sZGVzdCA9IFsuLi5leHBhbnNpb25DYWNoZS5lbnRyaWVzKCldLnNvcnQoKGEsIGIpID0+IGFbMV0uZXhwaXJlcyAtIGJbMV0uZXhwaXJlcylbMF07XG4gICAgaWYgKG9sZGVzdCkgZXhwYW5zaW9uQ2FjaGUuZGVsZXRlKG9sZGVzdFswXSk7XG4gIH1cbn1cblxuZXhwb3J0IGRlZmF1bHQgYXN5bmMgZnVuY3Rpb24gaGFuZGxlcihyYXdSZXEsIHJhd1Jlcykge1xuICBjb25zdCByZXEgPSB3cmFwUmVxKHJhd1JlcSk7XG4gIGNvbnN0IHJlcyA9IHdyYXBSZXMocmF3UmVzKTtcbiAgaWYgKHJlcS5tZXRob2QgPT09ICdPUFRJT05TJykgcmV0dXJuIHJlcy5zdGF0dXMoMjAwKS5zZXQoQ09SUykuZW5kKCk7XG5cbiAgY29uc3QgZWxhcHNlZCA9IHN0YXJ0VGltZXIoKTtcbiAgY29uc3QgaXAgICAgICA9IHJlcS5oZWFkZXJzWyd4LWZvcndhcmRlZC1mb3InXT8uc3BsaXQoJywnKVswXSB8fCAnMC4wLjAuMCc7XG5cbiAgY29uc3QgcmwgPSByYXRlTGltaXQoaXAsIDMwLCA2MF8wMDApO1xuICBpZiAoIXJsLmFsbG93ZWQpIHtcbiAgICByZXR1cm4gcmVzLnN0YXR1cyg0MjkpLnNldChDT1JTKS5qc29uKHtcbiAgICAgIGVycm9yOiAnUmF0ZSBsaW1pdCBleGNlZWRlZC4nLFxuICAgICAgcmV0cnlBZnRlcjogTWF0aC5jZWlsKChybC5yZXNldCAtIERhdGUubm93KCkpIC8gMTAwMCksXG4gICAgfSk7XG4gIH1cblxuICBjb25zdCB7XG4gICAgcSA9ICcnLCBkb21haW4sIHN0dWR5X3R5cGUsIHllYXJfbWluLCB5ZWFyX21heCwgam91cm5hbF9xdWFsaXR5LFxuICAgIHBhZ2UgPSAnMScsIHBlcl9wYWdlID0gJzIwJyxcbiAgfSA9IHJlcS5xdWVyeSB8fCB7fTtcblxuICBjb25zdCBxdWVyeSA9IHEudHJpbSgpO1xuICBpZiAoIXF1ZXJ5IHx8IHF1ZXJ5Lmxlbmd0aCA8IDIpXG4gICAgcmV0dXJuIHJlcy5zdGF0dXMoNDAwKS5zZXQoQ09SUykuanNvbih7IGVycm9yOiAnUXVlcnkgcSByZXF1aXJlZCAobWluIDIgY2hhcnMpJyB9KTtcbiAgaWYgKHF1ZXJ5Lmxlbmd0aCA+IDUwMClcbiAgICByZXR1cm4gcmVzLnN0YXR1cyg0MDApLnNldChDT1JTKS5qc29uKHsgZXJyb3I6ICdRdWVyeSB0b28gbG9uZyAobWF4IDUwMCknIH0pO1xuXG4gIGNvbnN0IHBhZ2VOdW0gPSBNYXRoLm1heCgxLCBwYXJzZUludChwYWdlKSAgICAgfHwgMSk7XG4gIGNvbnN0IHBlclBhZ2UgPSBNYXRoLm1pbig1MCwgTWF0aC5tYXgoNSwgcGFyc2VJbnQocGVyX3BhZ2UpIHx8IDIwKSk7XG4gIGNvbnN0IGZyb21JZHggPSAocGFnZU51bSAtIDEpICogcGVyUGFnZTtcblxuICBjb25zdCBjYWNoZUtleSA9IGBzMzoke3F1ZXJ5fToke2RvbWFpbn06JHtzdHVkeV90eXBlfToke3llYXJfbWlufToke3llYXJfbWF4fToke2pvdXJuYWxfcXVhbGl0eX06JHtwYWdlTnVtfToke3BlclBhZ2V9YDtcbiAgY29uc3QgY2FjaGVkICAgPSBnZXRDYWNoZWQoY2FjaGVLZXkpO1xuICBpZiAoY2FjaGVkKSB7XG4gICAgbG9nZ2VyLmluZm8oJ2NhY2hlX2hpdCcsIHsgcXVlcnksIGxhdGVuY3lNczogZWxhcHNlZCgpIH0pO1xuICAgIHJldHVybiByZXMuc3RhdHVzKDIwMCkuc2V0KENPUlMpLmpzb24oY2FjaGVkKTtcbiAgfVxuXG4gIHRyeSB7XG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgLy8gU1RFUCAxIFx1MjAxNCBRdWVyeSBleHBhbnNpb25cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICBjb25zdCBxaSA9IG5vcm1hbGl6ZVF1ZXJ5KHF1ZXJ5KTtcbiAgICBsb2dnZXIuaW5mbygnc2VhcmNoX3N0YXJ0Jywge1xuICAgICAgb3JpZ2luYWw6ICAgICAgICAgcWkub3JpZ2luYWwsXG4gICAgICBub3JtYWxpemVkOiAgICAgICBxaS5ub3JtYWxpemVkLFxuICAgICAgaW50ZW50OiAgICAgICAgICAgcWkuaW50ZW50LFxuICAgICAgY29uY2VwdEV4dHJhY3RlZDogcWkuY29uY2VwdEV4dHJhY3RlZCB8fCBmYWxzZSxcbiAgICAgIGV4dHJhY3RlZFF1ZXJ5OiAgIHFpLmV4dHJhY3RlZFF1ZXJ5ICAgfHwgbnVsbCxcbiAgICAgIGlwLFxuICAgIH0pO1xuXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgLy8gU1RFUCAyIFx1MjAxNCBRdWVyeSBkZWNvbXBvc2l0aW9uICsgbXVsdGktc291cmNlIHJldHJpZXZhbFxuICAgIC8vXG4gICAgLy8gSWYgcXVlcnkgaGFzIFx1MjI2NTIgbWVjaGFuaXNtIGNsdXN0ZXJzIG9yIGlzIGEgc2VudGVuY2U6XG4gICAgLy8gICBcdTIxOTIgRGVjb21wb3NlIGludG8gaW5kZXBlbmRlbnQgc3VicXVlcmllcyAoY29yZSwgcGVyLW1lY2hhbmlzbSxcbiAgICAvLyAgICAgZW50aXR5LW1lY2hhbmlzbSBjb21ib3MgXHUyMDE0IG1heCA1IHRvdGFsKVxuICAgIC8vICAgXHUyMTkyIFJ1biBmZXRjaExpdmVTb3VyY2VzIG9uIGVhY2ggc3VicXVlcnkgaW4gcGFyYWxsZWxcbiAgICAvLyAgIFx1MjE5MiBNZXJnZSBhbGwgcmF3IHBvb2xzIGJlZm9yZSB0aGUgc2luZ2xlIGRvd25zdHJlYW0gcGlwZWxpbmVcbiAgICAvL1xuICAgIC8vIFNpbmdsZS1xdWVyeSBwYXRoOiB1bmNoYW5nZWQgYmVoYXZpb3VyLlxuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIGNvbnN0IGZpbHRlckFyZ3MgPSB7IGRvbWFpbiwgc3R1ZHlfdHlwZSwgeWVhcl9taW4sIHllYXJfbWF4LCBqb3VybmFsX3F1YWxpdHkgfTtcblxuICAgIGNvbnN0IHN1YnF1ZXJpZXMgPSBkZWNvbXBvc2VRdWVyeShxaSk7XG4gICAgY29uc3QgaXNEZWNvbXBvc2VkID0gc3VicXVlcmllcy5sZW5ndGggPiAxO1xuXG4gICAgaWYgKGlzRGVjb21wb3NlZCkge1xuICAgICAgbG9nZ2VyLmluZm8oJ3F1ZXJ5X2RlY29tcG9zZWQnLCB7XG4gICAgICAgIG9yaWdpbmFsOiAgIHFpLm9yaWdpbmFsLFxuICAgICAgICBzdWJxdWVyaWVzOiBzdWJxdWVyaWVzLm1hcChzID0+ICh7XG4gICAgICAgICAgbGFiZWw6ICAgICAgcy5fc3VicXVlcnlMYWJlbCxcbiAgICAgICAgICBub3JtYWxpemVkOiBzLm5vcm1hbGl6ZWQuc2xpY2UoMCwgODApLFxuICAgICAgICB9KSksXG4gICAgICB9KTtcbiAgICB9XG5cbiAgICAvLyBQZXItc3VicXVlcnkgZmV0Y2ggYnVkZ2V0OiBkaXZpZGUgMjVzIHdhbGwtY2xvY2sgYWNyb3NzIHN1YnF1ZXJpZXMsXG4gICAgLy8gbWluIDEycyBlYWNoLiBFUyBydW5zIG9uY2Ugb24gdGhlIHByaW1hcnkgcWkgb25seSAoRVMgaW5kZXggaXMgc2hhcmVkKS5cbiAgICBjb25zdCBzdWJCdWRnZXRNcyA9IGlzRGVjb21wb3NlZFxuICAgICAgPyBNYXRoLm1heCgxMl8wMDAsIE1hdGguZmxvb3IoMjVfMDAwIC8gc3VicXVlcmllcy5sZW5ndGgpKVxuICAgICAgOiAyNV8wMDA7XG5cbiAgICAvLyBtYXhQZXJTb3VyY2UgcGVyIHN1YnF1ZXJ5OiBmZXdlciByZXN1bHRzIHBlciBzdWIgXHUyMTkyIHNhbWUgdG90YWwgYnVkZ2V0XG4gICAgY29uc3Qgc3ViTWF4UGVyU291cmNlID0gaXNEZWNvbXBvc2VkID8gTWF0aC5jZWlsKDMwIC8gc3VicXVlcmllcy5sZW5ndGgpICsgMTAgOiAzMDtcblxuICAgIGNvbnN0IFtlc1NlZWRzLCAuLi5zdWJMaXZlUmVzdWx0c10gPSBhd2FpdCBQcm9taXNlLmFsbChbXG4gICAgICBmZXRjaEZyb21FbGFzdGljc2VhcmNoKHFpLCBmaWx0ZXJBcmdzKSxcbiAgICAgIC4uLnN1YnF1ZXJpZXMubWFwKHN1YiA9PlxuICAgICAgICBQcm9taXNlLnJhY2UoW1xuICAgICAgICAgIGZldGNoTGl2ZVNvdXJjZXMoc3ViLCBzdWJNYXhQZXJTb3VyY2UpLFxuICAgICAgICAgIG5ldyBQcm9taXNlKHJlc29sdmUgPT4gc2V0VGltZW91dCgoKSA9PiByZXNvbHZlKFtdKSwgc3ViQnVkZ2V0TXMpKSxcbiAgICAgICAgXSlcbiAgICAgICksXG4gICAgXSk7XG5cbiAgICBjb25zdCBsaXZlUmF3ID0gc3ViTGl2ZVJlc3VsdHMuZmxhdCgpO1xuICAgIGNvbnN0IHJhd1Bvb2wgPSBkZWR1cGxpY2F0ZVBhcGVycyhbLi4uZXNTZWVkcywgLi4ubGl2ZVJhd10pO1xuICAgIGxvZ2dlci5pbmZvKCdQSVBFTElORV9ERUJVRyByYXdfY291bnQnLCB7IGNvdW50OiByYXdQb29sLmxlbmd0aCB9KTtcblxuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIC8vIFNURVAgMyBcdTIwMTQgUmVsZXZhbmNlIGZpbHRlciBcdTIwMTQgbWF0Y2ggdGl0bGUsIGFic3RyYWN0LCBtZXNoLCBrZXl3b3Jkc1xuICAgIC8vIFx1MDBBNzE4OiBubyBoYXJkIGFic3RyYWN0IHJlcXVpcmVtZW50XG4gICAgLy8gXHUwMEE3MzogcGFzc2VzUmVsZXZhbmNlRmlsdGVyIHRocmVzaG9sZCAwLjA2IC8gb3ZlcmxhcCAwLjAzXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgbGV0IGZpbHRlcmVkID0gcmF3UG9vbC5maWx0ZXIocCA9PiBicm9hZGx5UmVsZXZhbnQocCwgcWkpKTtcbiAgICBsb2dnZXIuaW5mbygnUElQRUxJTkVfREVCVUcgZmlsdGVyZWRfY291bnQnLCB7IGNvdW50OiBmaWx0ZXJlZC5sZW5ndGggfSk7XG5cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICAvLyBTVEVQIDQgXHUyMDE0IE1pbmltdW0gZ3VhcmFudGVlIGZhbGxiYWNrIChcdTAwQTc0LCBcdTAwQTcxMSlcbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICBpZiAoZmlsdGVyZWQubGVuZ3RoIDwgMTApIHtcbiAgICAgIGxvZ2dlci5pbmZvKCdyZWxheGVkX3NlYXJjaF90cmlnZ2VyZWQnLCB7IGJlZm9yZTogZmlsdGVyZWQubGVuZ3RoIH0pO1xuXG4gICAgICAvLyBSZS1ydW4gbGl2ZSB3aXRoIG9yaWdpbmFsIHF1ZXJ5IChubyBzeW5vbnltIGV4cGFuc2lvbikgXHUyMDE0IDE1cyBidWRnZXRcbiAgICAgIGNvbnN0IHJlbGF4ZWRSYXcgPSBhd2FpdCBQcm9taXNlLnJhY2UoW1xuICAgICAgICBmZXRjaExpdmVTb3VyY2VzKHsgLi4ucWksIG5vcm1hbGl6ZWQ6IHFpLm9yaWdpbmFsIH0sIDUwKSxcbiAgICAgICAgbmV3IFByb21pc2UocmVzb2x2ZSA9PiBzZXRUaW1lb3V0KCgpID0+IHJlc29sdmUoW10pLCAxNV8wMDApKSxcbiAgICAgIF0pO1xuICAgICAgY29uc3QgcmVsYXhlZFBvb2wgPSBkZWR1cGxpY2F0ZVBhcGVycyhbLi4ucmF3UG9vbCwgLi4ucmVsYXhlZFJhd10pO1xuXG4gICAgICBjb25zdCByZWxheGVkRmlsdGVyZWQgPSByZWxheGVkUG9vbC5maWx0ZXIocCA9PiBicm9hZGx5UmVsZXZhbnQocCwgcWkpKTtcblxuICAgICAgaWYgKHJlbGF4ZWRGaWx0ZXJlZC5sZW5ndGggPiBmaWx0ZXJlZC5sZW5ndGgpIGZpbHRlcmVkID0gcmVsYXhlZEZpbHRlcmVkO1xuICAgICAgLy8gTGFzdCByZXNvcnQ6IHVzZSBmdWxsIHJhdyBwb29sXG4gICAgICBpZiAoZmlsdGVyZWQubGVuZ3RoIDwgMTAgJiYgcmVsYXhlZFBvb2wubGVuZ3RoID4gMCkge1xuICAgICAgICBmaWx0ZXJlZCA9IHJlbGF4ZWRQb29sO1xuICAgICAgfVxuICAgICAgbG9nZ2VyLmluZm8oJ3JlbGF4ZWRfc2VhcmNoX3Jlc3VsdCcsIHsgYWZ0ZXI6IGZpbHRlcmVkLmxlbmd0aCB9KTtcbiAgICB9XG5cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICAvLyBTVEVQIDUgXHUyMDE0IFNlZWQgc2VsZWN0aW9uICgxMFx1MjAxMzIwLCB3aXRoIGRpdmVyc2l0eSwgXHUwMEE3NSwgXHUwMEE3MjEpXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgY29uc3QgcHJlc2NvcmVkID0gZmlsdGVyZWQubWFwKHAgPT4ge1xuICAgICAgY29uc3QgdGllciA9IGRldGVjdExvY2F0aW9uVGllcihwLCBxaS5rZXlUZXJtcyk7XG4gICAgICBjb25zdCBsb2NhdGlvbkJvbnVzID0gTE9DQVRJT05fV0VJR0hUW3RpZXJdIHx8IDA7XG4gICAgICByZXR1cm4ge1xuICAgICAgICAuLi5wLFxuICAgICAgICBfdGllcjogdGllcixcbiAgICAgICAgX3ByZXNjb3JlOiBjb21wdXRlRmluYWxTY29yZSh7XG4gICAgICAgICAgcmV0cmlldmFsU2NvcmU6ICBwLl9yZXRyaWV2YWxTY29yZSB8fCBrZXl3b3JkT3ZlcmxhcFNjb3JlKHAsIHFpLmFsbFRlcm1zKSxcbiAgICAgICAgICBzdHVkeVR5cGU6ICAgICAgIHAuc3R1ZHlfdHlwZSxcbiAgICAgICAgICBsZXZlbDogICAgICAgICAgIHAuX2xldmVsLFxuICAgICAgICAgIGNpdGF0aW9uczogICAgICAgcC5jaXRhdGlvbnMsXG4gICAgICAgICAgam91cm5hbFF1YWxpdHk6ICBwLmpvdXJuYWxfcXVhbGl0eSxcbiAgICAgICAgICB5ZWFyOiAgICAgICAgICAgIHAueWVhcixcbiAgICAgICAgICBkb21haW46ICAgICAgICAgIHAuZG9tYWluLFxuICAgICAgICAgIGNvbnRlbnRUeXBlOiAgICAgcC5jb250ZW50X3R5cGUsXG4gICAgICAgICAgaXNSZWZlcmVuY2U6ICAgICBwLl9pc19yZWZlcmVuY2UgfHwgZmFsc2UsXG4gICAgICAgICAgaXNDaXRhdGlvbjogICAgICBwLl9pc19jaXRhdGlvbiAgfHwgZmFsc2UsXG4gICAgICAgICAgbG9jYXRpb25Cb251cyxcbiAgICAgICAgfSksXG4gICAgICB9O1xuICAgIH0pO1xuICAgIHByZXNjb3JlZC5zb3J0KChhLCBiKSA9PiB7XG4gICAgICBpZiAoYS5fdGllciAhPT0gYi5fdGllcikgcmV0dXJuIGEuX3RpZXIgLSBiLl90aWVyO1xuICAgICAgcmV0dXJuIChiLl9wcmVzY29yZSB8fCAwKSAtIChhLl9wcmVzY29yZSB8fCAwKTtcbiAgICB9KTtcblxuICAgIGNvbnN0IHNlZWRUYXJnZXQgPSBNYXRoLm1pbigyMCwgTWF0aC5tYXgoMTAsIHByZXNjb3JlZC5sZW5ndGgpKTtcbiAgICBsZXQgc2VlZHMgPSBwcmVzY29yZWQuc2xpY2UoMCwgc2VlZFRhcmdldCk7XG5cbiAgICAvLyBEaXZlcnNpdHk6IG5vIHN0dWR5X3R5cGUgPiA1MCUgb2Ygc2VlZHMgKFx1MDBBNzIxKVxuICAgIHNlZWRzID0gZW5mb3JjZVNlZWREaXZlcnNpdHkoc2VlZHMsIHByZXNjb3JlZC5zbGljZShzZWVkVGFyZ2V0LCBzZWVkVGFyZ2V0ICsgMzApKTtcbiAgICBsb2dnZXIuaW5mbygnUElQRUxJTkVfREVCVUcgc2VlZHNfY291bnQnLCB7IGNvdW50OiBzZWVkcy5sZW5ndGggfSk7XG5cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICAvLyBTVEVQIDYgXHUyMDE0IFNlbWFudGljIFNjaG9sYXIgSUQgcmVzb2x1dGlvbiArIGNpdGF0aW9uIGV4cGFuc2lvblxuICAgIC8vIFx1MDBBNzg6IHJlc29sdmUgSUQgcGVyIHNlZWQ7IFx1MDBBNzE5OiByYXRlIGNvbnRyb2w7IFx1MDBBNzIwOiBwYXJ0aWFsIG9rXG4gICAgLy8gRXhwYW5zaW9uIGFwcGxpZWQgdG8gQUxMIHNlZWRzIChzb2Z0IGNhcCAxNSwgbWluIDEwKSBcdTIwMTQgXHUwMEE3RFxuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIGxldCBleHBhbmRlZFBhcGVycyA9IFtdO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBleHBhbnNpb25TZWVkcyA9IHNlZWRzLnNsaWNlKDAsIE1hdGgubWF4KDEwLCBNYXRoLm1pbigxNSwgc2VlZHMubGVuZ3RoKSkpO1xuICAgICAgLy8gSGFyZCAxMnMgd2FsbC1jbG9jayBidWRnZXQgXHUyMDE0IGlmIGV4cGFuc2lvbiB0YWtlcyB0b28gbG9uZywgcHJvY2VlZCB3aXRob3V0IGl0IChcdTAwQTcxMilcbiAgICAgIGV4cGFuZGVkUGFwZXJzID0gYXdhaXQgUHJvbWlzZS5yYWNlKFtcbiAgICAgICAgZXhwYW5kV2l0aENpdGF0aW9ucyhleHBhbnNpb25TZWVkcywgcWkuYWxsVGVybXMsIHFpLmtleVRlcm1zKSxcbiAgICAgICAgbmV3IFByb21pc2UocmVzb2x2ZSA9PiBzZXRUaW1lb3V0KCgpID0+IHJlc29sdmUoW10pLCAxMl8wMDApKSxcbiAgICAgIF0pO1xuICAgICAgbG9nZ2VyLmluZm8oJ1BJUEVMSU5FX0RFQlVHIGV4cGFuZGVkX2NvdW50JywgeyBjb3VudDogZXhwYW5kZWRQYXBlcnMubGVuZ3RoIH0pO1xuICAgIH0gY2F0Y2ggKGV4cEVycikge1xuICAgICAgLy8gXHUwMEE3MTQsIFx1MDBBN0k6IHNraXAgZXhwYW5zaW9uIG9uIGZhaWx1cmUsIG5ldmVyIGJyZWFrIHBpcGVsaW5lXG4gICAgICBsb2dnZXIud2FybignZXhwYW5zaW9uX2ZhaWxlZF9za2lwcGVkJywgeyBlcnI6IGV4cEVyci5tZXNzYWdlIH0pO1xuICAgIH1cblxuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIC8vIFNURVAgNyBcdTIwMTQgTWVyZ2UgKyBkZWR1cGxpY2F0ZSAoc2VlZHMgKyBleHBhbnNpb24pXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgY29uc3QgY29tYmluZWQgPSBkZWR1cGxpY2F0ZVBhcGVycyhbLi4ucHJlc2NvcmVkLCAuLi5leHBhbmRlZFBhcGVyc10pO1xuXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgLy8gU1RFUCA4IFx1MjAxNCBBcHBseSB1c2VyIGZpbHRlcnNcbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICBjb25zdCB1c2VyRmlsdGVyZWQgPSBhcHBseVVzZXJGaWx0ZXJzKGNvbWJpbmVkLCBmaWx0ZXJBcmdzKTtcblxuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIC8vIFNURVAgOSBcdTIwMTQgRmluYWwgcmUtcmFua2luZyAoXHUwMEE3OSwgXHUwMEE3MjMpXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgY29uc3QgcmVyYW5rZWQgPSB1c2VyRmlsdGVyZWQubWFwKHAgPT4ge1xuICAgICAgY29uc3QgdGllciAgICAgICAgICA9IHAuX3RpZXIgPz8gZGV0ZWN0TG9jYXRpb25UaWVyKHAsIHFpLmtleVRlcm1zKTtcbiAgICAgIGNvbnN0IGxvY2F0aW9uQm9udXMgPSBMT0NBVElPTl9XRUlHSFRbdGllcl0gfHwgMDtcbiAgICAgIGNvbnN0IG1hdGNoVHlwZSAgICAgPSBkZXRlY3RNYXRjaFR5cGUoeyBfc291cmNlOiBwIH0sIHFpLmtleVRlcm1zKTtcbiAgICAgIGNvbnN0IHNjb3JlICAgICAgICAgPSBjb21wdXRlRmluYWxTY29yZSh7XG4gICAgICAgIHJldHJpZXZhbFNjb3JlOiAgcC5fcmV0cmlldmFsU2NvcmUgfHwga2V5d29yZE92ZXJsYXBTY29yZShwLCBxaS5hbGxUZXJtcyksXG4gICAgICAgIHN0dWR5VHlwZTogICAgICAgcC5zdHVkeV90eXBlLFxuICAgICAgICBsZXZlbDogICAgICAgICAgIHAuX2xldmVsLFxuICAgICAgICBjaXRhdGlvbnM6ICAgICAgIHAuY2l0YXRpb25zLFxuICAgICAgICBqb3VybmFsUXVhbGl0eTogIHAuam91cm5hbF9xdWFsaXR5LFxuICAgICAgICB5ZWFyOiAgICAgICAgICAgIHAueWVhcixcbiAgICAgICAgZG9tYWluOiAgICAgICAgICBwLmRvbWFpbixcbiAgICAgICAgY29udGVudFR5cGU6ICAgICBwLmNvbnRlbnRfdHlwZSxcbiAgICAgICAgaXNSZWZlcmVuY2U6ICAgICBwLl9pc19yZWZlcmVuY2UgfHwgZmFsc2UsXG4gICAgICAgIGlzQ2l0YXRpb246ICAgICAgcC5faXNfY2l0YXRpb24gIHx8IGZhbHNlLFxuICAgICAgICBsb2NhdGlvbkJvbnVzLFxuICAgICAgfSk7XG4gICAgICByZXR1cm4geyAuLi50b091dHB1dChwLCBzY29yZSwgbWF0Y2hUeXBlKSwgX3RpZXI6IHRpZXIgfTtcbiAgICB9KTtcblxuICAgIGlmIChyZXJhbmtlZC5sZW5ndGggPCAxMCkge1xuICAgICAgbG9nZ2VyLndhcm4oJ0xPV19SRVNVTFRfRklYX1RSSUdHRVJFRCcsIHsgcmVyYW5rZWQ6IHJlcmFua2VkLmxlbmd0aCwgcHJlc2NvcmVkOiBwcmVzY29yZWQubGVuZ3RoIH0pO1xuICAgICAgY29uc3QgZXhpc3RpbmdJZHMgPSBuZXcgU2V0KHJlcmFua2VkLm1hcChwID0+IHAuaWQpKTtcbiAgICAgIGNvbnN0IGluamVjdGVkID0gcHJlc2NvcmVkXG4gICAgICAgIC5maWx0ZXIocCA9PiAhZXhpc3RpbmdJZHMuaGFzKHAuaWQpKVxuICAgICAgICAuc2xpY2UoMCwgMzAgLSByZXJhbmtlZC5sZW5ndGgpXG4gICAgICAgIC5tYXAocCA9PiB7XG4gICAgICAgICAgY29uc3QgdGllciA9IHAuX3RpZXIgPz8gZGV0ZWN0TG9jYXRpb25UaWVyKHAsIHFpLmtleVRlcm1zKTtcbiAgICAgICAgICByZXR1cm4geyAuLi50b091dHB1dChwLCBwLl9wcmVzY29yZSB8fCAwLCBkZXRlY3RNYXRjaFR5cGUoeyBfc291cmNlOiBwIH0sIHFpLmtleVRlcm1zKSksIF90aWVyOiB0aWVyIH07XG4gICAgICAgIH0pO1xuICAgICAgcmVyYW5rZWQucHVzaCguLi5pbmplY3RlZCk7XG4gICAgfVxuXG4gICAgLy8gVGllcmVkIHNvcnQ6IFRpZXIgMSAodGl0bGUvYWJzdHJhY3QpIFx1MjE5MiBUaWVyIDIgKHRleHQvcmVmcykgXHUyMTkyIFRpZXIgMyAoYm9va3MvcGF0ZW50cy90cmlhbHMpXG4gICAgY29uc3Qgc29ydGVkID0gdGllcmVkU29ydChyZXJhbmtlZCk7XG5cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICAvLyBTVEVQIDEwIFx1MjAxNCBMaW1pdCB0byAxMDAgKFx1MDBBN0cpXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgbGV0IGxpbWl0ZWQgPSBzb3J0ZWQuc2xpY2UoMCwgMTAwKTtcblxuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIC8vIFNURVAgMTEgXHUyMDE0IE1pbmltdW0gZ3VhcmFudGVlIChcdTAwQTc0LCBcdTAwQTcxMSlcbiAgICAvLyBJZiA8IDEwIGFmdGVyIHVzZXIgZmlsdGVycywgaW5qZWN0IHRvcCBwcmVzY29yZWQgcmVzdWx0c1xuICAgIC8vIFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFx1MjU1MFxuICAgIGlmIChsaW1pdGVkLmxlbmd0aCA8IDEwICYmIHByZXNjb3JlZC5sZW5ndGggPiAwKSB7XG4gICAgICBsb2dnZXIuaW5mbygnbWluaW11bV9ndWFyYW50ZWVfaW5qZWN0JywgeyBjdXJyZW50OiBsaW1pdGVkLmxlbmd0aCB9KTtcbiAgICAgIGNvbnN0IGV4aXN0aW5nSWRzID0gbmV3IFNldChsaW1pdGVkLm1hcChwID0+IHAuaWQpKTtcbiAgICAgIGNvbnN0IGluamVjdGVkICAgID0gcHJlc2NvcmVkXG4gICAgICAgIC5maWx0ZXIocCA9PiAhZXhpc3RpbmdJZHMuaGFzKHAuaWQpKVxuICAgICAgICAuc2xpY2UoMCwgMzAgLSBsaW1pdGVkLmxlbmd0aClcbiAgICAgICAgLm1hcChwID0+IHtcbiAgICAgICAgICBjb25zdCB0aWVyID0gcC5fdGllciA/PyBkZXRlY3RMb2NhdGlvblRpZXIocCwgcWkua2V5VGVybXMpO1xuICAgICAgICAgIHJldHVybiB7IC4uLnRvT3V0cHV0KHAsIHAuX3ByZXNjb3JlIHx8IDAsIGRldGVjdE1hdGNoVHlwZSh7IF9zb3VyY2U6IHAgfSwgcWkua2V5VGVybXMpKSwgX3RpZXI6IHRpZXIgfTtcbiAgICAgICAgfSk7XG4gICAgICBsaW1pdGVkID0gdGllcmVkU29ydChbLi4ubGltaXRlZCwgLi4uaW5qZWN0ZWRdKS5zbGljZSgwLCAzMCk7XG4gICAgfVxuXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgLy8gU1RFUCAxMiBcdTIwMTQgRmluYWwgZGVkdXBsaWNhdGlvbiBzYWZldHkgcGFzcyAoXHUwMEE3MjQpXG4gICAgLy8gXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXHUyNTUwXG4gICAgbGltaXRlZCA9IGZpbmFsRGVkdXAobGltaXRlZCk7XG4gICAgbG9nZ2VyLmluZm8oJ1BJUEVMSU5FX0RFQlVHIGZpbmFsX2NvdW50JywgeyBjb3VudDogbGltaXRlZC5sZW5ndGggfSk7XG5cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICAvLyBTVEVQIDEyQiBcdTIwMTQgQmlvbWVkaWNhbCBwaXBlbGluZSAoU3RlcHMgMFx1MjAxMzQpXG4gICAgLy8gU3RlcCAwOiBkb21haW4gaGFyZCBmaWx0ZXIgKHJlamVjdCBub24tYmlvbWVkaWNhbClcbiAgICAvLyBTdGVwIDE6IGV4YWN0IGtleXdvcmQgbWF0Y2ggaW4gdGl0bGUvYWJzdHJhY3QgXHUyMTkyIGhpZ2hlc3QgcHJpb3JpdHlcbiAgICAvLyBTdGVwIDI6IHNlY29uZGFyeSBtYXRjaCBcdTIxOTIgb25seSB1c2VkIHdoZW4gU3RlcCAxIHJldHVybnMgbm90aGluZ1xuICAgIC8vIFN0ZXAgMzoga2V5d29yZCBhbmNob3JpbmcgZm9yIG5ldXJvc2NpZW5jZSBxdWVyaWVzIChcdTIyNjUyIGFuY2hvciB0ZXJtcylcbiAgICAvLyBTdGVwIDQ6IHJlbGV2YW5jZSBzY29yZSB0aHJlc2hvbGQgXHUyMjY1IDhcbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICBjb25zdCBicCA9IGFwcGx5QmlvbWVkaWNhbFBpcGVsaW5lKGxpbWl0ZWQsIHFpLmtleVRlcm1zLCBxaS5hbGxUZXJtcyk7XG4gICAgbG9nZ2VyLmluZm8oJ1BJUEVMSU5FX0RFQlVHIGJpb21lZGljYWwnLCB7XG4gICAgICBzdGVwMTogICAgICAgICAgIGJwLnN0ZXAxLmxlbmd0aCxcbiAgICAgIHN0ZXAyOiAgICAgICAgICAgYnAuc3RlcDIubGVuZ3RoLFxuICAgICAgaGFzRXhhY3Q6ICAgICAgICBicC5oYXNFeGFjdE1hdGNoZXMsXG4gICAgICBpc05ldXJvOiAgICAgICAgIGJwLmlzTmV1cm8sXG4gICAgICBpc0JvdGFuaWNhbDogICAgIGJwLmlzQm90YW5pY2FsLFxuICAgICAgY29oZXJlbmNlQWN0aXZlOiBicC5jb25jZXB0R3JvdXBzPy5jb2hlcmVuY2VBY3RpdmUgfHwgZmFsc2UsXG4gICAgICBmb3JjZWRFbnRpdGllczogIGJwLmNvbmNlcHRHcm91cHM/LmZvcmNlZEVudGl0aWVzICB8fCBbXSxcbiAgICAgIGlzR2VuZVF1ZXJ5OiAgICAgYnAuZ2VuZUdyb3Vwcz8uaXNHZW5lUXVlcnkgICAgICAgIHx8IGZhbHNlLFxuICAgICAgZ2VuZUdyb3VwczogICAgICBicC5nZW5lR3JvdXBzPy5hY3RpdmVHcm91cHMgICAgICAgfHwgW10sXG4gICAgICBtdWx0aUdyb3VwOiAgICAgIGJwLmdlbmVHcm91cHM/Lm11bHRpR3JvdXAgICAgICAgICB8fCBmYWxzZSxcbiAgICAgIGlzRW1wdHk6ICAgICAgICAgYnAuaXNFbXB0eSxcbiAgICB9KTtcblxuICAgIC8vIFN0ZXAgMSBwcmVzZW50IFx1MjE5MiBvdXRwdXQgT05MWSBTdGVwIDEgKGV4YWN0IG1hdGNoZXMpIFx1MjAxNCBzdGFnZTogRVhBQ1RcbiAgICAvLyBTdGVwIDEgZW1wdHkgICBcdTIxOTIgb3V0cHV0IFN0ZXAgMiAoc2Vjb25kYXJ5IG1hdGNoZXMpICBcdTIwMTQgc3RhZ2U6IFNFTUFOVElDXG4gICAgLy8gQm90aCBlbXB0eSAgICAgXHUyMTkyIHJldHVybiBcIm5vIHJlc3VsdHNcIiByZXNwb25zZVxuICAgIC8vIFN0YWdlcyBhcmUgbmV2ZXIgbWl4ZWQuXG4gICAgbGV0IGJpb0ZpbHRlcmVkO1xuICAgIGxldCBtYXRjaFN0YWdlO1xuICAgIGlmIChicC5oYXNFeGFjdE1hdGNoZXMpIHtcbiAgICAgIGJpb0ZpbHRlcmVkID0gYnAuc3RlcDE7IC8vIGV4YWN0IG1hdGNoZXMgb25seVxuICAgICAgbWF0Y2hTdGFnZSAgPSAnRVhBQ1QnO1xuICAgIH0gZWxzZSBpZiAoIWJwLmlzRW1wdHkpIHtcbiAgICAgIGJpb0ZpbHRlcmVkID0gYnAuc3RlcDI7IC8vIHNlY29uZGFyeSBvbmx5XG4gICAgICBtYXRjaFN0YWdlICA9ICdTRU1BTlRJQyc7XG4gICAgICBsb2dnZXIuaW5mbygnc3RhZ2VfZmFsbGJhY2snLCB7IHF1ZXJ5OiBxaS5vcmlnaW5hbCwgcmVhc29uOiAnTk8gRVhBQ1QgTUFUQ0ggXHUyMDE0IFNXSVRDSElORyBUTyBTRU1BTlRJQycgfSk7XG4gICAgfSBlbHNlIHtcbiAgICAgIC8vIE5vIGhpZ2gtcXVhbGl0eSBiaW9tZWRpY2FsIHJlc3VsdHMgc3Vydml2ZWQgYWxsIGZpbHRlcnNcbiAgICAgIGNvbnN0IGVtcHR5UmVzcG9uc2UgPSB7XG4gICAgICAgIHF1ZXJ5OiAgICAgIHFpLm9yaWdpbmFsLFxuICAgICAgICBpbnRlbnQ6ICAgICBxaS5pbnRlbnQsXG4gICAgICAgIHRvdGFsOiAgICAgIDAsXG4gICAgICAgIHBhZ2U6ICAgICAgIHBhZ2VOdW0sXG4gICAgICAgIHBlcl9wYWdlOiAgIHBlclBhZ2UsXG4gICAgICAgIHJlc3VsdHM6ICAgIFtdLFxuICAgICAgICBmYWNldHM6ICAgICB7fSxcbiAgICAgICAgbGF0ZW5jeV9tczogZWxhcHNlZCgpLFxuICAgICAgICBzb3VyY2VzOiAgICB7fSxcbiAgICAgICAgbm9fcmVzdWx0c19yZWFzb246ICdOTyBISUdILVFVQUxJVFkgQklPTUVESUNBTCBSRVNVTFRTIEZPVU5EJyxcbiAgICAgIH07XG4gICAgICBzZXRDYWNoZWQoY2FjaGVLZXksIGVtcHR5UmVzcG9uc2UsIDEwXzAwMCk7XG4gICAgICBsb2dnZXIuaW5mbygnc2VhcmNoX2RvbmVfZW1wdHknLCB7IHF1ZXJ5LCBsYXRlbmN5TXM6IGVsYXBzZWQoKSB9KTtcbiAgICAgIHJldHVybiByZXMuc3RhdHVzKDIwMCkuc2V0KENPUlMpLmpzb24oZW1wdHlSZXNwb25zZSk7XG4gICAgfVxuXG4gICAgLy8gUmUtYXBwbHkgdGllcmVkIHNvcnQgd2l0aGluIHRoZSBmaWx0ZXJlZCBzZXQgc28gb3JkZXJpbmcgaXMgcHJlc2VydmVkLlxuICAgIC8vIFRhZyBlYWNoIHJlc3VsdCB3aXRoIG1hdGNoX3N0YWdlIHNvIGNvbnN1bWVycyBrbm93IHdoaWNoIHN0YWdlIHByb2R1Y2VkIGl0LlxuICAgIGxpbWl0ZWQgPSB0aWVyZWRTb3J0KGJpb0ZpbHRlcmVkLm1hcChwID0+ICh7IC4uLnAsIG1hdGNoX3N0YWdlOiBtYXRjaFN0YWdlIH0pKSk7XG5cbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICAvLyBTVEVQIDEzIFx1MjAxNCBQYWdpbmF0ZSArIHJlc3BvbmRcbiAgICAvLyBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcdTI1NTBcbiAgICBjb25zdCB0b3RhbCAgICA9IGxpbWl0ZWQubGVuZ3RoO1xuICAgIGNvbnN0IHBhZ2VEYXRhID0gbGltaXRlZC5zbGljZShmcm9tSWR4LCBmcm9tSWR4ICsgcGVyUGFnZSk7XG4gICAgY29uc3QgZmFjZXRzICAgPSBidWlsZEZhY2V0cyhsaW1pdGVkKTtcblxuICAgIGNvbnN0IHJlc3BvbnNlID0ge1xuICAgICAgcXVlcnk6ICAgICAgICBxaS5vcmlnaW5hbCxcbiAgICAgIGNsZWFuZWRfcXVlcnk6IHFpLmdlbmVDbGFzc2lmaWNhdGlvbj8uZmluYWxRdWVyeSB8fCBxaS5leHRyYWN0ZWRRdWVyeSB8fCBxaS5ub3JtYWxpemVkLFxuICAgICAgaW50ZW50OiAgICAgICBxaS5pbnRlbnQsXG4gICAgICBtYXRjaF9zdGFnZTogIG1hdGNoU3RhZ2UsXG4gICAgICB0b3RhbCxcbiAgICAgIHBhZ2U6ICAgICAgICAgcGFnZU51bSxcbiAgICAgIHBlcl9wYWdlOiAgICAgcGVyUGFnZSxcbiAgICAgIHJlc3VsdHM6ICAgICAgcGFnZURhdGEsXG4gICAgICBmYWNldHMsXG4gICAgICBsYXRlbmN5X21zOiAgIGVsYXBzZWQoKSxcbiAgICAgIHNvdXJjZXM6ICAgICAgc3VtbWFyaXplU291cmNlcyhsaW1pdGVkKSxcbiAgICAgIC4uLihpc0RlY29tcG9zZWQgJiYge1xuICAgICAgICBkZWNvbXBvc2VkOiAgdHJ1ZSxcbiAgICAgICAgc3VicXVlcmllczogIHN1YnF1ZXJpZXMubWFwKHMgPT4gcy5fc3VicXVlcnlMYWJlbCksXG4gICAgICB9KSxcbiAgICAgIC4uLihxaS5nZW5lQ2xhc3NpZmljYXRpb24/LmlzVmFsaWQgJiYge1xuICAgICAgICBnZW5lX2dyb3VwczogcWkuZ2VuZUNsYXNzaWZpY2F0aW9uLmFjdGl2ZUdyb3VwcyxcbiAgICAgICAgZ2VuZV9zeW1ib2xzOiBxaS5nZW5lQ2xhc3NpZmljYXRpb24uYWxsU3ltYm9scyxcbiAgICAgIH0pLFxuICAgIH07XG5cbiAgICBzZXRDYWNoZWQoY2FjaGVLZXksIHJlc3BvbnNlLCAxMF8wMDApOyAvLyAxMHMgVFRMIFx1MjAxNCBzaG9ydCBmb3IgZGVidWcgdmlzaWJpbGl0eVxuICAgIGxvZ2dlci5pbmZvKCdzZWFyY2hfZG9uZScsIHsgcXVlcnksIHRvdGFsLCBsYXRlbmN5TXM6IGVsYXBzZWQoKSB9KTtcbiAgICByZXR1cm4gcmVzLnN0YXR1cygyMDApLnNldChDT1JTKS5qc29uKHJlc3BvbnNlKTtcblxuICB9IGNhdGNoIChlcnIpIHtcbiAgICBsb2dnZXIuZXJyb3IoJ3NlYXJjaF9lcnJvcicsIHsgcXVlcnksIGVycjogZXJyLm1lc3NhZ2UsIHN0YWNrOiBlcnIuc3RhY2sgfSk7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IGZhbGxiYWNrID0gYXdhaXQgZGlyZWN0UHViTWVkRmFsbGJhY2socXVlcnkpO1xuICAgICAgcmV0dXJuIHJlcy5zdGF0dXMoMjAwKS5zZXQoQ09SUykuanNvbihmYWxsYmFjayk7XG4gICAgfSBjYXRjaCAoXykge31cbiAgICByZXR1cm4gcmVzLnN0YXR1cyg1MDApLnNldChDT1JTKS5qc29uKHsgZXJyb3I6ICdTZWFyY2ggc2VydmljZSB0ZW1wb3JhcmlseSB1bmF2YWlsYWJsZS4nIH0pO1xuICB9XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBPdXRwdXQgc2hhcGUgKFx1MDBBNzE2KSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmZ1bmN0aW9uIHRvT3V0cHV0KHAsIHNjb3JlLCBtYXRjaFR5cGUpIHtcbiAgcmV0dXJuIHtcbiAgICBpZDogICAgICAgICAgICAgIHAuaWQsXG4gICAgdGl0bGU6ICAgICAgICAgICBwLnRpdGxlICAgICAgICAgICB8fCAnJyxcbiAgICBhYnN0cmFjdDogICAgICAgIHAuYWJzdHJhY3QgICAgICAgIHx8ICcnLFxuICAgIGF1dGhvcnM6ICAgICAgICAgcC5hdXRob3JzICAgICAgICAgfHwgW10sXG4gICAgam91cm5hbDogICAgICAgICBwLmpvdXJuYWwgICAgICAgICB8fCAnJyxcbiAgICB5ZWFyOiAgICAgICAgICAgIHAueWVhciAgICAgICAgICAgIHx8IG51bGwsXG4gICAgZG9pOiAgICAgICAgICAgICBwLmRvaSAgICAgICAgICAgICB8fCBudWxsLFxuICAgIHBtaWQ6ICAgICAgICAgICAgcC5wbWlkICAgICAgICAgICAgfHwgbnVsbCxcbiAgICBjaXRhdGlvbnM6ICAgICAgIHAuY2l0YXRpb25zICAgICAgIHx8IDAsXG4gICAgc3R1ZHlfdHlwZTogICAgICBwLnN0dWR5X3R5cGUgICAgICB8fCAnT3RoZXInLFxuICAgIGRvbWFpbjogICAgICAgICAgcC5kb21haW4gICAgICAgICAgfHwgJ1BoYXJtYWNvbG9neScsXG4gICAgam91cm5hbF9xdWFsaXR5OiBwLmpvdXJuYWxfcXVhbGl0eSB8fCAnTG93JyxcbiAgICBtZXNoX3Rlcm1zOiAgICAgIHAubWVzaF90ZXJtcyAgICAgIHx8IFtdLFxuICAgIGtleXdvcmRzOiAgICAgICAgcC5rZXl3b3JkcyAgICAgICAgfHwgW10sXG4gICAgc291cmNlOiAgICAgICAgICBwLnBtaWQgJiYgIShwLnNvdXJjZSB8fCBbXSkuaW5jbHVkZXMoJ3B1Ym1lZCcpXG4gICAgICAgICAgICAgICAgICAgICAgID8gWy4uLihwLnNvdXJjZSB8fCBbXSksICdwdWJtZWQnXVxuICAgICAgICAgICAgICAgICAgICAgICA6IChwLnNvdXJjZSB8fCBbXSksXG4gICAgbGluazogICAgICAgICAgICBwLnBtaWQgPyBgaHR0cHM6Ly9wdWJtZWQubmNiaS5ubG0ubmloLmdvdi8ke3AucG1pZH0vYCA6IChwLmxpbmsgfHwgKHAuZG9pID8gYGh0dHBzOi8vZG9pLm9yZy8ke3AuZG9pfWAgOiBudWxsKSksXG4gICAgY29udGVudF90eXBlOiAgICBwLmNvbnRlbnRfdHlwZSAgICB8fCBudWxsLFxuICAgIGlzX3JlZmVyZW5jZTogICAgcC5faXNfcmVmZXJlbmNlICAgfHwgZmFsc2UsXG4gICAgaXNfY2l0YXRpb246ICAgICBwLl9pc19jaXRhdGlvbiAgICB8fCBmYWxzZSxcbiAgICBzY29yZSxcbiAgICBtYXRjaF90eXBlOiAgICAgIG1hdGNoVHlwZSxcbiAgICBfbGV2ZWw6ICAgICAgICAgIHAuX2xldmVsICAgICAgICAgIHx8ICdEJyxcbiAgfTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIEJyb2FkIHJlbGV2YW5jZSBjaGVjayBcdTIwMTQgdGl0bGUsIGFic3RyYWN0LCBtZXNoLCBrZXl3b3Jkcywgam91cm5hbCBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbi8vIEEgcGFwZXIgcGFzc2VzIGlmIEFOWSBxdWVyeSB0ZXJtIGFwcGVhcnMgQU5ZV0hFUkUgaW4gaXRzIHNlYXJjaGFibGUgdGV4dC5cbi8vIFRoaXMgaXMgaW50ZW50aW9uYWxseSBwZXJtaXNzaXZlIFx1MjAxNCBmaW5hbCByYW5raW5nIGhhbmRsZXMgcHJlY2lzaW9uLlxuZnVuY3Rpb24gYnJvYWRseVJlbGV2YW50KHAsIHFpKSB7XG4gIGlmICghcWkua2V5VGVybXM/Lmxlbmd0aCkgcmV0dXJuIHRydWU7XG5cbiAgY29uc3Qgc2VhcmNoYWJsZVRleHQgPSBbXG4gICAgcC50aXRsZSAgICAgICB8fCAnJyxcbiAgICBwLmFic3RyYWN0ICAgIHx8ICcnLFxuICAgIHAuam91cm5hbCAgICAgfHwgJycsXG4gICAgLi4uKHAubWVzaF90ZXJtcyB8fCBbXSksXG4gICAgLi4uKHAua2V5d29yZHMgICB8fCBbXSksXG4gIF0uam9pbignICcpLnRvTG93ZXJDYXNlKCk7XG5cbiAgLy8gQWNjZXB0IGlmIGFueSBrZXkgdGVybSBhcHBlYXJzIGFueXdoZXJlIGluIGFueSBmaWVsZFxuICBpZiAocWkua2V5VGVybXMuc29tZSh0ID0+IHNlYXJjaGFibGVUZXh0LmluY2x1ZGVzKHQudG9Mb3dlckNhc2UoKSkpKSByZXR1cm4gdHJ1ZTtcblxuICAvLyBBY2NlcHQgaWYga2V5d29yZCBvdmVybGFwIGlzIGV2ZW4gc2xpZ2h0bHkgYWJvdmUgemVyb1xuICBpZiAoa2V5d29yZE92ZXJsYXBTY29yZShwLCBxaS5hbGxUZXJtcykgPiAwLjAyKSByZXR1cm4gdHJ1ZTtcblxuICByZXR1cm4gZmFsc2U7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBFbGFzdGljc2VhcmNoIHJldHJpZXZhbCAoXHUwMEE3MjI6IEVTIGlzIG9wdGlvbmFsIHNpZ25hbCBpZiBzcGFyc2UpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuYXN5bmMgZnVuY3Rpb24gZmV0Y2hGcm9tRWxhc3RpY3NlYXJjaChxaSwgZmlsdGVyQXJncykge1xuICB0cnkge1xuICAgIGNvbnN0IGVzICAgICAgPSBnZXRDbGllbnQoKTtcbiAgICBjb25zdCBmaWx0ZXJzID0gYnVpbGRGaWx0ZXJzKGZpbHRlckFyZ3MpO1xuXG4gICAgY29uc3QgW2xleGljYWxSZXMsIGVtYmVkZGluZ10gPSBhd2FpdCBQcm9taXNlLmFsbChbXG4gICAgICBlcy5zZWFyY2goe1xuICAgICAgICBpbmRleDogSU5ERVgsXG4gICAgICAgIHNpemU6ICAxMDAsXG4gICAgICAgIHF1ZXJ5OiBidWlsZExleGljYWxRdWVyeShxaS5ub3JtYWxpemVkLCBmaWx0ZXJzKSxcbiAgICAgICAgX3NvdXJjZTogdHJ1ZSxcbiAgICAgIH0pLmNhdGNoKCgpID0+IG51bGwpLFxuICAgICAgZW1iZWRUZXh0KHFpLm5vcm1hbGl6ZWQpLmNhdGNoKCgpID0+IG5ldyBBcnJheSgzODQpLmZpbGwoMCkpLFxuICAgIF0pO1xuXG4gICAgY29uc3QgbGV4aWNhbEhpdHMgID0gbGV4aWNhbFJlcz8uaGl0cz8uaGl0cyB8fCBbXTtcbiAgICBsZXQgICBzZW1hbnRpY0hpdHMgPSBbXTtcblxuICAgIGlmICghZW1iZWRkaW5nLmV2ZXJ5KHYgPT4gdiA9PT0gMCkpIHtcbiAgICAgIHRyeSB7XG4gICAgICAgIGNvbnN0IGtublJlcyA9IGF3YWl0IGVzLnNlYXJjaCh7XG4gICAgICAgICAgaW5kZXg6IElOREVYLFxuICAgICAgICAgIGtubjoge1xuICAgICAgICAgICAgZmllbGQ6ICdlbWJlZGRpbmcnLCBxdWVyeV92ZWN0b3I6IGVtYmVkZGluZyxcbiAgICAgICAgICAgIGs6IDEwMCwgbnVtX2NhbmRpZGF0ZXM6IDUwMCxcbiAgICAgICAgICAgIGZpbHRlcjogZmlsdGVycy5sZW5ndGggPyBmaWx0ZXJzIDogdW5kZWZpbmVkLFxuICAgICAgICAgIH0sXG4gICAgICAgICAgc2l6ZTogMTAwLCBfc291cmNlOiB0cnVlLFxuICAgICAgICB9KTtcbiAgICAgICAgc2VtYW50aWNIaXRzID0ga25uUmVzLmhpdHM/LmhpdHMgfHwgW107XG4gICAgICB9IGNhdGNoIChfKSB7fVxuICAgIH1cblxuICAgIGlmICghbGV4aWNhbEhpdHMubGVuZ3RoICYmICFzZW1hbnRpY0hpdHMubGVuZ3RoKSByZXR1cm4gW107XG5cbiAgICAvLyBcdTAwQTcyMjogaWYgaW5kZXggaXMgc3BhcnNlICg8IDEwayksIHRyZWF0IEVTIGFzIHNpZ25hbCBvbmx5ICh3ZWlnaHQgMC4zKVxuICAgIGNvbnN0IHRvdGFsSGl0cyA9IGxleGljYWxSZXM/LmhpdHM/LnRvdGFsPy52YWx1ZSB8fCBsZXhpY2FsSGl0cy5sZW5ndGg7XG4gICAgY29uc3QgZXNTcGFyc2UgID0gdG90YWxIaXRzIDwgMTBfMDAwO1xuXG4gICAgY29uc3QgZnVzZWQgPSByZWNpcHJvY2FsUmFua0Z1c2lvbihsZXhpY2FsSGl0cywgc2VtYW50aWNIaXRzKTtcbiAgICBjb25zdCBtYXhSUkYgPSBmdXNlZFswXT8uX3JyZlNjb3JlIHx8IDE7XG5cbiAgICByZXR1cm4gZnVzZWQuc2xpY2UoMCwgNjApLm1hcChoaXQgPT4gKHtcbiAgICAgIC4uLihoaXQuX3NvdXJjZSB8fCB7fSksXG4gICAgICBpZDogaGl0Ll9pZCxcbiAgICAgIF9yZXRyaWV2YWxTY29yZTogZXNTcGFyc2VcbiAgICAgICAgPyAoKGhpdC5fcnJmU2NvcmUgfHwgMCkgLyBtYXhSUkYpICogMC4zICAgLy8gZG93bndlaWdodCBzcGFyc2UgRVNcbiAgICAgICAgOiAoaGl0Ll9ycmZTY29yZSB8fCAwKSAvIG1heFJSRixcbiAgICB9KSk7XG4gIH0gY2F0Y2ggKF8pIHtcbiAgICByZXR1cm4gW107XG4gIH1cbn1cblxuLy8gXHUyNTAwXHUyNTAwIExpdmUgbXVsdGktc291cmNlIGZldGNoIChcdTAwQTcyOiBhbGwgNyBzb3VyY2VzKSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmFzeW5jIGZ1bmN0aW9uIGZldGNoTGl2ZVNvdXJjZXMocWksIG1heFBlclNvdXJjZSkge1xuICBjb25zdCBwYXBlcnMgPSBbXTtcbiAgY29uc3QgcSAgICAgID0gcWkub3JpZ2luYWwgfHwgcWkubm9ybWFsaXplZDtcblxuICBjb25zdCBbcG0sIGNyLCBvYSwgc3MsIGN0LCBnbCwgY3JCaywgb2FCaywgcHRdID0gYXdhaXQgUHJvbWlzZS5hbGxTZXR0bGVkKFtcbiAgICBmZXRjaFB1Yk1lZChxaS5ub3JtYWxpemVkLCAgICAgICAgICAgICAgICAgICBNYXRoLm1pbihtYXhQZXJTb3VyY2UsIDMwKSksXG4gICAgZmV0Y2hDcm9zc1JlZihxaS5ub3JtYWxpemVkLCAgICAgICAgICAgICAgICAgTWF0aC5taW4obWF4UGVyU291cmNlLCAzMCkpLFxuICAgIGZldGNoT3BlbkFsZXgocWkubm9ybWFsaXplZCwgICAgICAgICAgICAgICAgIE1hdGgubWluKG1heFBlclNvdXJjZSwgMzApKSxcbiAgICBmZXRjaFNlbWFudGljU2Nob2xhcihxaS5ub3JtYWxpemVkLCAgICAgICAgICBNYXRoLm1pbihtYXhQZXJTb3VyY2UsIDUwKSksXG4gICAgZmV0Y2hDbGluaWNhbFRyaWFscyhxLCAgICAgICAgICAgICAgICAgICAgICAgMTUpLFxuICAgIGZldGNoR3VpZGVsaW5lcyhxLCAgICAgICAgICAgICAgICAgICAgICAgICAgIDEwKSxcbiAgICBmZXRjaENyb3NzUmVmQm9va3MocSwgICAgICAgICAgICAgICAgICAgICAgICAyMCksXG4gICAgZmV0Y2hPcGVuQWxleEJvb2tzKHEsICAgICAgICAgICAgICAgICAgICAgICAgMjApLFxuICAgIGZldGNoUGF0ZW50cyhxLCAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIDEwKSxcbiAgXSk7XG5cbiAgLy8gQXJ0aWNsZXNcbiAgZm9yIChjb25zdCByYXcgb2YgKHBtLnZhbHVlICAgfHwgW10pKSB7IHRyeSB7IHBhcGVycy5wdXNoKG5vcm1hbGl6ZVB1Yk1lZChyYXcpKTsgfSBjYXRjaCAoXykge30gfVxuICBmb3IgKGNvbnN0IHJhdyBvZiAoY3IudmFsdWUgICB8fCBbXSkpIHsgdHJ5IHsgcGFwZXJzLnB1c2gobm9ybWFsaXplQ3Jvc3NSZWYocmF3KSk7IH0gY2F0Y2ggKF8pIHt9IH1cbiAgZm9yIChjb25zdCByYXcgb2YgKG9hLnZhbHVlICAgfHwgW10pKSB7IHRyeSB7IHBhcGVycy5wdXNoKG5vcm1hbGl6ZU9wZW5BbGV4KHJhdykpOyB9IGNhdGNoIChfKSB7fSB9XG4gIGZvciAoY29uc3QgcmF3IG9mIChzcy52YWx1ZSAgIHx8IFtdKSkgeyB0cnkgeyBwYXBlcnMucHVzaChub3JtYWxpemVTZW1hbnRpY1NjaG9sYXIocmF3KSk7IH0gY2F0Y2ggKF8pIHt9IH1cblxuICAvLyBDbGluaWNhbCB0cmlhbHNcbiAgZm9yIChjb25zdCByYXcgb2YgKGN0LnZhbHVlICAgfHwgW10pKSB7IHRyeSB7IHBhcGVycy5wdXNoKG5vcm1hbGl6ZUNsaW5pY2FsVHJpYWwocmF3KSk7IH0gY2F0Y2ggKF8pIHt9IH1cblxuICAvLyBHdWlkZWxpbmVzIChjb21lIGJhY2sgYXMgUHViTWVkIHN1bW1hcmllcyB3aXRoIF9jb250ZW50X3R5cGUgb3ZlcnJpZGUpXG4gIGZvciAoY29uc3QgcmF3IG9mIChnbC52YWx1ZSAgIHx8IFtdKSkge1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBwID0gbm9ybWFsaXplUHViTWVkKHtcbiAgICAgICAgYXJ0OiByYXcuX3B1Ym1lZF9yYXcgfHwgcmF3LCBwbWlkOiByYXcucG1pZCwgZG9pOiBudWxsLFxuICAgICAgICBhYnN0cmFjdDogcmF3LmFic3RyYWN0IHx8ICcnLCBhdXRob3JzOiBbXSwgeWVhcjogcmF3LnllYXIsIG1lc2hUZXJtczogW10sXG4gICAgICB9KTtcbiAgICAgIHBhcGVycy5wdXNoKHsgLi4ucCwgY29udGVudF90eXBlOiAnR3VpZGVsaW5lJywgX2xldmVsOiAnQScgfSk7XG4gICAgfSBjYXRjaCAoXykge31cbiAgfVxuXG4gIC8vIEJvb2tzIChDcm9zc1JlZiArIE9wZW5BbGV4KVxuICBmb3IgKGNvbnN0IHJhdyBvZiAoY3JCay52YWx1ZSB8fCBbXSkpIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgcCA9IG5vcm1hbGl6ZUNyb3NzUmVmKHJhdyk7XG4gICAgICBwYXBlcnMucHVzaCh7IC4uLnAsIGNvbnRlbnRfdHlwZTogJ0Jvb2sgQ2hhcHRlcicgfSk7XG4gICAgfSBjYXRjaCAoXykge31cbiAgfVxuICBmb3IgKGNvbnN0IHJhdyBvZiAob2FCay52YWx1ZSB8fCBbXSkpIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgcCA9IG5vcm1hbGl6ZU9wZW5BbGV4KHJhdyk7XG4gICAgICBwYXBlcnMucHVzaCh7IC4uLnAsIGNvbnRlbnRfdHlwZTogJ0Jvb2sgQ2hhcHRlcicgfSk7XG4gICAgfSBjYXRjaCAoXykge31cbiAgfVxuXG4gIC8vIFBhdGVudHNcbiAgZm9yIChjb25zdCByYXcgb2YgKHB0LnZhbHVlICAgfHwgW10pKSB7IHRyeSB7IHBhcGVycy5wdXNoKG5vcm1hbGl6ZVBhdGVudChyYXcpKTsgfSBjYXRjaCAoXykge30gfVxuXG4gIGxvZ2dlci5pbmZvKCdsaXZlX3NvdXJjZXMnLCB7XG4gICAgcHVibWVkOiAgICAgICBwbS52YWx1ZT8ubGVuZ3RoICAgPz8gMCxcbiAgICBjcm9zc3JlZjogICAgIGNyLnZhbHVlPy5sZW5ndGggICA/PyAwLFxuICAgIG9wZW5hbGV4OiAgICAgb2EudmFsdWU/Lmxlbmd0aCAgID8/IDAsXG4gICAgc2VtYW50aWNzY2hvbGFyOiBzcy52YWx1ZT8ubGVuZ3RoID8/IDAsXG4gICAgY2xpbmljYWx0cmlhbHM6ICBjdC52YWx1ZT8ubGVuZ3RoID8/IDAsXG4gICAgZ3VpZGVsaW5lczogICBnbC52YWx1ZT8ubGVuZ3RoICAgPz8gMCxcbiAgICBib29rc19jcjogICAgIGNyQmsudmFsdWU/Lmxlbmd0aCA/PyAwLFxuICAgIGJvb2tzX29hOiAgICAgb2FCay52YWx1ZT8ubGVuZ3RoID8/IDAsXG4gICAgcGF0ZW50czogICAgICBwdC52YWx1ZT8ubGVuZ3RoICAgPz8gMCxcbiAgfSk7XG5cbiAgcmV0dXJuIHBhcGVycztcbn1cblxuLy8gXHUyNTAwXHUyNTAwIENpdGF0aW9uIGV4cGFuc2lvbiAoXHUwMEE3NiwgXHUwMEE3OCwgXHUwMEE3MTIsIFx1MDBBNzE5LCBcdTAwQTcyMCkgXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXHUyNTAwXG4vLyBSdW5zIHVwIHRvIDUgY29uY3VycmVudCBTUyByZXF1ZXN0czsgZXhwb25lbnRpYWwgYmFja29mZjsgcGFydGlhbC1va1xuYXN5bmMgZnVuY3Rpb24gZXhwYW5kV2l0aENpdGF0aW9ucyhzZWVkcywgYWxsVGVybXMsIGtleVRlcm1zKSB7XG4gIGNvbnN0IE1BWF9FWFBBTkRFRCA9IDEwMDtcbiAgY29uc3QgS0VFUF9QRVJfVFlQRSA9IDIwO1xuICBjb25zdCBDT05DVVJSRU5DWSA9IDU7XG5cbiAgY29uc3QgZXhwYW5kZWQgPSBbXTtcblxuICAvLyBcdTI3MDUgbm9ybWFsaXplIChjb3JyZWN0IHZlcnNpb24gXHUyMDE0IHNpbmdsZSBzb3VyY2Ugb2YgdHJ1dGgpXG4gIGNvbnN0IG5vcm1hbGl6ZSA9IChhcnIsIHNvdXJjZVR5cGUsIHNvdXJjZVBhcGVySWQpID0+IGFyci5tYXAocCA9PiB7XG4gICAgaWYgKCFwPy50aXRsZSkgcmV0dXJuIG51bGw7XG5cbiAgICB0cnkge1xuICAgICAgY29uc3Qgbm9ybSA9IG5vcm1hbGl6ZVNlbWFudGljU2Nob2xhcihwKTtcblxuICAgICAgbm9ybS5faXNfcmVmZXJlbmNlID0gc291cmNlVHlwZSA9PT0gJ3JlZmVyZW5jZSc7XG4gICAgICBub3JtLl9pc19jaXRhdGlvbiAgPSBzb3VyY2VUeXBlID09PSAnY2l0YXRpb24nO1xuICAgICAgbm9ybS5fc291cmNlX3BhcGVyID0gc291cmNlUGFwZXJJZDtcblxuICAgICAgbm9ybS5fb3ZlcmxhcFNjb3JlICAgPSBrZXl3b3JkT3ZlcmxhcFNjb3JlKG5vcm0sIGFsbFRlcm1zKTtcbiAgICAgIG5vcm0uX3JldHJpZXZhbFNjb3JlID0gbm9ybS5fb3ZlcmxhcFNjb3JlO1xuXG4gICAgICByZXR1cm4gbm9ybTtcblxuICAgIH0gY2F0Y2ggKF8pIHtcbiAgICAgIHJldHVybiBudWxsO1xuICAgIH1cbiAgfSkuZmlsdGVyKEJvb2xlYW4pO1xuXG4gIC8vIFx1MjcwNSBiYXRjaCBwcm9jZXNzaW5nIChyYXRlIHNhZmUpXG4gIGZvciAobGV0IGkgPSAwOyBpIDwgc2VlZHMubGVuZ3RoOyBpICs9IENPTkNVUlJFTkNZKSB7XG4gICAgY29uc3QgYmF0Y2ggPSBzZWVkcy5zbGljZShpLCBpICsgQ09OQ1VSUkVOQ1kpO1xuXG4gICAgY29uc3QgcmVzdWx0cyA9IGF3YWl0IFByb21pc2UuYWxsU2V0dGxlZChiYXRjaC5tYXAoYXN5bmMgKHNlZWQpID0+IHtcbiAgICAgIGxldCBwYXBlcklkID0gbnVsbDtcblxuICAgICAgdHJ5IHtcbiAgICAgICAgcGFwZXJJZCA9IGF3YWl0IHJlc29sdmVTZW1hbnRpY1NjaG9sYXJJZChzZWVkLmRvaSwgc2VlZC50aXRsZSwgc2VlZC55ZWFyKTtcbiAgICAgIH0gY2F0Y2ggKF8pIHt9XG5cbiAgICAgIGlmICghcGFwZXJJZCkgcmV0dXJuIFtdO1xuXG4gICAgICAvLyBQZXItc2VlZCA1cyB0aW1lb3V0IHNvIGEgc2xvdyBTUyByZXNwb25zZSBkb2Vzbid0IGJsb2NrIHRoZSBiYXRjaFxuICAgICAgY29uc3Qgd2l0aFRpbWVvdXQgPSAocCkgPT4gUHJvbWlzZS5yYWNlKFtwLCBuZXcgUHJvbWlzZShyID0+IHNldFRpbWVvdXQoKCkgPT4gcihbXSksIDVfMDAwKSldKTtcbiAgICAgIGNvbnN0IFtyZWZzUmVzLCBjaXRlc1Jlc10gPSBhd2FpdCBQcm9taXNlLmFsbFNldHRsZWQoW1xuICAgICAgICB3aXRoVGltZW91dChmZXRjaFJlZmVyZW5jZXMocGFwZXJJZCwgNTApKSxcbiAgICAgICAgd2l0aFRpbWVvdXQoZmV0Y2hDaXRhdGlvbnMocGFwZXJJZCwgNTApKSxcbiAgICAgIF0pO1xuXG4gICAgICBjb25zdCByYXdSZWZzICA9IHJlZnNSZXMudmFsdWUgIHx8IFtdO1xuICAgICAgY29uc3QgcmF3Q2l0ZXMgPSBjaXRlc1Jlcy52YWx1ZSB8fCBbXTtcblxuICAgICAgLy8gXHUyNzA1IGNvcnJlY3Qgbm9ybWFsaXphdGlvblxuICAgICAgY29uc3Qgbm9ybVJlZnMgID0gbm9ybWFsaXplKHJhd1JlZnMsICAncmVmZXJlbmNlJywgcGFwZXJJZCk7XG4gICAgICBjb25zdCBub3JtQ2l0ZXMgPSBub3JtYWxpemUocmF3Q2l0ZXMsICdjaXRhdGlvbicsICBwYXBlcklkKTtcblxuICAgICAgLy8gXHUyNzA1IHJlbGF4ZWQgcmVsZXZhbmNlIGZpbHRlciAoRklYRUQpXG4gICAgICBjb25zdCBmaWx0ZXJGbiA9IChwKSA9PlxuICAgICAgICBwYXNzZXNSZWxldmFuY2VGaWx0ZXIocCwga2V5VGVybXMsIDAuMDgpIHx8XG4gICAgICAgIGtleXdvcmRPdmVybGFwU2NvcmUocCwgYWxsVGVybXMpID4gMC4wNjtcblxuICAgICAgY29uc3QgZmlsdGVyZWRSZWZzICA9IG5vcm1SZWZzLmZpbHRlcihmaWx0ZXJGbik7XG4gICAgICBjb25zdCBmaWx0ZXJlZENpdGVzID0gbm9ybUNpdGVzLmZpbHRlcihmaWx0ZXJGbik7XG5cbiAgICAgIC8vIFx1MjcwNSByYW5raW5nIGluc2lkZSBleHBhbnNpb25cbiAgICAgIGNvbnN0IHJhbmsgPSAoYXJyKSA9PiBhcnJcbiAgICAgICAgLnNvcnQoKGEsIGIpID0+IHtcbiAgICAgICAgICBjb25zdCBzYSA9IChhLmNpdGF0aW9ucyB8fCAwKSAqIDAuNiArIChhLl9vdmVybGFwU2NvcmUgfHwgMCkgKiAwLjQ7XG4gICAgICAgICAgY29uc3Qgc2IgPSAoYi5jaXRhdGlvbnMgfHwgMCkgKiAwLjYgKyAoYi5fb3ZlcmxhcFNjb3JlIHx8IDApICogMC40O1xuICAgICAgICAgIHJldHVybiBzYiAtIHNhO1xuICAgICAgICB9KVxuICAgICAgICAuc2xpY2UoMCwgS0VFUF9QRVJfVFlQRSk7XG5cbiAgICAgIHJldHVybiBbXG4gICAgICAgIC4uLnJhbmsoZmlsdGVyZWRSZWZzKSxcbiAgICAgICAgLi4ucmFuayhmaWx0ZXJlZENpdGVzKSxcbiAgICAgIF07XG4gICAgfSkpO1xuXG4gICAgZm9yIChjb25zdCByIG9mIHJlc3VsdHMpIHtcbiAgICAgIGlmIChyLnN0YXR1cyA9PT0gJ2Z1bGZpbGxlZCcpIHtcbiAgICAgICAgZXhwYW5kZWQucHVzaCguLi5yLnZhbHVlKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICAvLyBcdTI3MDUgZXhwYW5zaW9uIGNhcCAoZ2xvYmFsKVxuICBpZiAoZXhwYW5kZWQubGVuZ3RoID4gTUFYX0VYUEFOREVEKSB7XG4gICAgZXhwYW5kZWQuc29ydCgoYSwgYikgPT4ge1xuICAgICAgY29uc3Qgc2EgPSAoYS5jaXRhdGlvbnMgfHwgMCkgKiAwLjYgKyAoYS5fb3ZlcmxhcFNjb3JlIHx8IDApICogMC40O1xuICAgICAgY29uc3Qgc2IgPSAoYi5jaXRhdGlvbnMgfHwgMCkgKiAwLjYgKyAoYi5fb3ZlcmxhcFNjb3JlIHx8IDApICogMC40O1xuICAgICAgcmV0dXJuIHNiIC0gc2E7XG4gICAgfSk7XG4gICAgZXhwYW5kZWQubGVuZ3RoID0gTUFYX0VYUEFOREVEO1xuICB9XG5cbiAgcmV0dXJuIGV4cGFuZGVkO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgRGVkdXBsaWNhdGlvbiAoXHUwMEE3NywgXHUwMEE3MTcpIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZnVuY3Rpb24gZGVkdXBsaWNhdGVQYXBlcnMocGFwZXJzKSB7XG4gIGNvbnN0IGJ5SWQgICAgPSBuZXcgTWFwKCk7XG4gIGNvbnN0IGJ5VGl0bGUgPSBuZXcgTWFwKCk7XG5cbiAgZm9yIChjb25zdCBwIG9mIHBhcGVycykge1xuICAgIGlmICghcD8udGl0bGUpIGNvbnRpbnVlO1xuXG4gICAgaWYgKGJ5SWQuaGFzKHAuaWQpKSB7XG4gICAgICBieUlkLnNldChwLmlkLCBtZXJnZVJlY29yZHMoYnlJZC5nZXQocC5pZCksIHApKTtcbiAgICAgIGNvbnRpbnVlO1xuICAgIH1cblxuICAgIGNvbnN0IHRrID0gZGVkdXBLZXkocC50aXRsZSwgcC55ZWFyKTtcbiAgICBpZiAoYnlUaXRsZS5oYXModGspKSB7XG4gICAgICBjb25zdCBleGlzdElkID0gYnlUaXRsZS5nZXQodGspO1xuICAgICAgYnlJZC5zZXQoZXhpc3RJZCwgbWVyZ2VSZWNvcmRzKGJ5SWQuZ2V0KGV4aXN0SWQpLCBwKSk7XG4gICAgICBjb250aW51ZTtcbiAgICB9XG5cbiAgICBieUlkLnNldChwLmlkLCBwKTtcbiAgICBieVRpdGxlLnNldCh0aywgcC5pZCk7XG4gIH1cblxuICByZXR1cm4gWy4uLmJ5SWQudmFsdWVzKCldO1xufVxuXG4vLyBcdTI1MDBcdTI1MDAgRmluYWwgZGVkdXAgc2FmZXR5IHBhc3Mgb24gb3V0cHV0IG9iamVjdHMgKFx1MDBBNzI0KSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmZ1bmN0aW9uIGZpbmFsRGVkdXAocGFwZXJzKSB7XG4gIGNvbnN0IHNlZW4gPSBuZXcgU2V0KCk7XG4gIHJldHVybiBwYXBlcnMuZmlsdGVyKHAgPT4ge1xuICAgIGNvbnN0IGtleSA9IHAuZG9pID8gYGRvaToke3AuZG9pfWAgOiBkZWR1cEtleShwLnRpdGxlLCBwLnllYXIpO1xuICAgIGlmIChzZWVuLmhhcyhrZXkpKSByZXR1cm4gZmFsc2U7XG4gICAgc2Vlbi5hZGQoa2V5KTtcbiAgICByZXR1cm4gdHJ1ZTtcbiAgfSk7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBVc2VyIGZpbHRlciBhcHBsaWNhdGlvbiBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmZ1bmN0aW9uIGFwcGx5VXNlckZpbHRlcnMocGFwZXJzLCB7IGRvbWFpbiwgc3R1ZHlfdHlwZSwgeWVhcl9taW4sIHllYXJfbWF4LCBqb3VybmFsX3F1YWxpdHkgfSkge1xuICByZXR1cm4gcGFwZXJzLmZpbHRlcihwID0+IHtcbiAgICBpZiAoZG9tYWluICAgICAgICAgICYmIHAuZG9tYWluICAgICAgICAgICE9PSBkb21haW4pICAgICAgICAgIHJldHVybiBmYWxzZTtcbiAgICBpZiAoc3R1ZHlfdHlwZSAgICAgICYmIHAuc3R1ZHlfdHlwZSAgICAgICE9PSBzdHVkeV90eXBlKSAgICAgIHJldHVybiBmYWxzZTtcbiAgICBpZiAoam91cm5hbF9xdWFsaXR5ICYmIHAuam91cm5hbF9xdWFsaXR5ICE9PSBqb3VybmFsX3F1YWxpdHkpIHJldHVybiBmYWxzZTtcbiAgICBpZiAoeWVhcl9taW4gJiYgcC55ZWFyICYmIHAueWVhciA8IHBhcnNlSW50KHllYXJfbWluKSkgICAgICAgIHJldHVybiBmYWxzZTtcbiAgICBpZiAoeWVhcl9tYXggJiYgcC55ZWFyICYmIHAueWVhciA+IHBhcnNlSW50KHllYXJfbWF4KSkgICAgICAgIHJldHVybiBmYWxzZTtcbiAgICByZXR1cm4gdHJ1ZTtcbiAgfSk7XG59XG5cbi8vIFx1MjUwMFx1MjUwMCBFUyBoZWxwZXJzIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuZnVuY3Rpb24gYnVpbGRGaWx0ZXJzKHsgZG9tYWluLCBzdHVkeV90eXBlLCB5ZWFyX21pbiwgeWVhcl9tYXgsIGpvdXJuYWxfcXVhbGl0eSB9KSB7XG4gIGNvbnN0IGYgPSBbXTtcbiAgaWYgKGRvbWFpbikgICAgICAgICAgZi5wdXNoKHsgdGVybTogeyBkb21haW4gfSB9KTtcbiAgaWYgKHN0dWR5X3R5cGUpICAgICAgZi5wdXNoKHsgdGVybTogeyBzdHVkeV90eXBlIH0gfSk7XG4gIGlmIChqb3VybmFsX3F1YWxpdHkpIGYucHVzaCh7IHRlcm06IHsgam91cm5hbF9xdWFsaXR5IH0gfSk7XG4gIGlmICh5ZWFyX21pbiB8fCB5ZWFyX21heCkge1xuICAgIGYucHVzaCh7IHJhbmdlOiB7IHllYXI6IHtcbiAgICAgIC4uLih5ZWFyX21pbiA/IHsgZ3RlOiBwYXJzZUludCh5ZWFyX21pbikgfSA6IHt9KSxcbiAgICAgIC4uLih5ZWFyX21heCA/IHsgbHRlOiBwYXJzZUludCh5ZWFyX21heCkgfSA6IHt9KSxcbiAgICB9fX0pO1xuICB9XG4gIHJldHVybiBmO1xufVxuXG5mdW5jdGlvbiBidWlsZExleGljYWxRdWVyeShub3JtYWxpemVkLCBmaWx0ZXJzKSB7XG4gIHJldHVybiB7XG4gICAgYm9vbDoge1xuICAgICAgbXVzdDoge1xuICAgICAgICBtdWx0aV9tYXRjaDoge1xuICAgICAgICAgIHF1ZXJ5OiBub3JtYWxpemVkLFxuICAgICAgICAgIGZpZWxkczogWyd0aXRsZV4zJywgJ2Fic3RyYWN0XjInLCAnbWVzaF90ZXJtc14xLjUnLCAna2V5d29yZHNeMS41JywgJ2F1dGhvcnMnXSxcbiAgICAgICAgICB0eXBlOiAnYmVzdF9maWVsZHMnLCBmdXp6aW5lc3M6ICdBVVRPJywgbWluaW11bV9zaG91bGRfbWF0Y2g6ICc1MCUnLFxuICAgICAgICB9LFxuICAgICAgfSxcbiAgICAgIC4uLihmaWx0ZXJzLmxlbmd0aCA/IHsgZmlsdGVyOiBmaWx0ZXJzIH0gOiB7fSksXG4gICAgfSxcbiAgfTtcbn1cblxuLy8gXHUyNTAwXHUyNTAwIEZhY2V0cyBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmZ1bmN0aW9uIGJ1aWxkRmFjZXRzKGhpdHMpIHtcbiAgY29uc3QgZG9tYWlucyA9IHt9LCB0eXBlcyA9IHt9LCB5ZWFycyA9IHt9LCBxdWFsaXR5ID0ge307XG4gIGZvciAoY29uc3QgaCBvZiBoaXRzKSB7XG4gICAgZG9tYWluc1toLmRvbWFpbl0gICAgICAgICAgPSAoZG9tYWluc1toLmRvbWFpbl0gICAgICAgICAgfHwgMCkgKyAxO1xuICAgIHR5cGVzW2guc3R1ZHlfdHlwZV0gICAgICAgID0gKHR5cGVzW2guc3R1ZHlfdHlwZV0gICAgICAgIHx8IDApICsgMTtcbiAgICBxdWFsaXR5W2guam91cm5hbF9xdWFsaXR5XSA9IChxdWFsaXR5W2guam91cm5hbF9xdWFsaXR5XSB8fCAwKSArIDE7XG4gICAgaWYgKGgueWVhcikge1xuICAgICAgY29uc3QgZGVjID0gTWF0aC5mbG9vcihoLnllYXIgLyAxMCkgKiAxMDtcbiAgICAgIHllYXJzW2RlY10gPSAoeWVhcnNbZGVjXSB8fCAwKSArIDE7XG4gICAgfVxuICB9XG4gIGNvbnN0IHNvcnRlZCA9IG9iaiA9PiBPYmplY3QuZW50cmllcyhvYmopXG4gICAgLnNvcnQoKGEsIGIpID0+IGJbMV0gLSBhWzFdKVxuICAgIC5tYXAoKFt2YWx1ZSwgY291bnRdKSA9PiAoeyB2YWx1ZSwgY291bnQgfSkpO1xuICByZXR1cm4geyBkb21haW5zOiBzb3J0ZWQoZG9tYWlucyksIHN0dWR5X3R5cGVzOiBzb3J0ZWQodHlwZXMpLCB5ZWFyczogc29ydGVkKHllYXJzKSwgam91cm5hbF9xdWFsaXR5OiBzb3J0ZWQocXVhbGl0eSkgfTtcbn1cblxuZnVuY3Rpb24gc3VtbWFyaXplU291cmNlcyhoaXRzKSB7XG4gIGNvbnN0IGMgPSB7fTtcbiAgZm9yIChjb25zdCBoIG9mIGhpdHMpIGZvciAoY29uc3QgcyBvZiAoaC5zb3VyY2UgfHwgW10pKSBjW3NdID0gKGNbc10gfHwgMCkgKyAxO1xuICByZXR1cm4gYztcbn1cblxuLy8gXHUyNTAwXHUyNTAwIERpcmVjdCBQdWJNZWQgZmFsbGJhY2sgKFx1MDBBNzE0LCBcdTAwQTdJKSBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcdTI1MDBcbmFzeW5jIGZ1bmN0aW9uIGRpcmVjdFB1Yk1lZEZhbGxiYWNrKHF1ZXJ5KSB7XG4gIGNvbnN0IGJhc2UgPSAnaHR0cHM6Ly9ldXRpbHMubmNiaS5ubG0ubmloLmdvdi9lbnRyZXovZXV0aWxzLyc7XG4gIGNvbnN0IHNSZXMgPSBhd2FpdCBmZXRjaChgJHtiYXNlfWVzZWFyY2guZmNnaT9kYj1wdWJtZWQmdGVybT0ke2VuY29kZVVSSUNvbXBvbmVudChxdWVyeSl9JnJldG1heD0yMCZyZXRtb2RlPWpzb24mc29ydD1yZWxldmFuY2VgLCB7IHNpZ25hbDogQWJvcnRTaWduYWwudGltZW91dCg4MDAwKSB9KTtcbiAgY29uc3Qgc0RhdGEgPSBhd2FpdCBzUmVzLmpzb24oKTtcbiAgY29uc3QgaWRzICAgPSBzRGF0YS5lc2VhcmNocmVzdWx0Py5pZGxpc3QgfHwgW107XG4gIGlmICghaWRzLmxlbmd0aCkgcmV0dXJuIHsgcXVlcnksIHRvdGFsOiAwLCByZXN1bHRzOiBbXSwgZmFjZXRzOiB7fSwgZmFsbGJhY2s6IHRydWUgfTtcblxuICBjb25zdCBzdW1SZXMgID0gYXdhaXQgZmV0Y2goYCR7YmFzZX1lc3VtbWFyeS5mY2dpP2RiPXB1Ym1lZCZpZD0ke2lkcy5qb2luKCcsJyl9JnJldG1vZGU9anNvbmAsIHsgc2lnbmFsOiBBYm9ydFNpZ25hbC50aW1lb3V0KDgwMDApIH0pO1xuICBjb25zdCBzdW1EYXRhID0gYXdhaXQgc3VtUmVzLmpzb24oKTtcblxuICBjb25zdCByZXN1bHRzID0gaWRzLm1hcChpZCA9PiB7XG4gICAgY29uc3QgYXJ0ID0gc3VtRGF0YS5yZXN1bHQ/LltpZF07XG4gICAgaWYgKCFhcnQpIHJldHVybiBudWxsO1xuICAgIHJldHVybiB7XG4gICAgICBpZDogYHB1Ym1lZDoke2lkfWAsIHRpdGxlOiBhcnQudGl0bGUgfHwgJycsIGFic3RyYWN0OiAnJywgYXV0aG9yczogW10sXG4gICAgICBqb3VybmFsOiBhcnQuZnVsbGpvdXJuYWxuYW1lIHx8IGFydC5zb3VyY2UgfHwgJycsXG4gICAgICB5ZWFyOiBhcnQucHViZGF0ZSA/IHBhcnNlSW50KGFydC5wdWJkYXRlKSA6IG51bGwsXG4gICAgICBkb2k6IG51bGwsIHBtaWQ6IGlkLCBjaXRhdGlvbnM6IDAsXG4gICAgICBzdHVkeV90eXBlOiAnT3RoZXInLCBkb21haW46ICdQaGFybWFjb2xvZ3knLCBqb3VybmFsX3F1YWxpdHk6ICdMb3cnLFxuICAgICAgc291cmNlOiBbJ3B1Ym1lZCddLCBsaW5rOiBgaHR0cHM6Ly9wdWJtZWQubmNiaS5ubG0ubmloLmdvdi8ke2lkfS9gLFxuICAgICAgc2NvcmU6IDUwLCBtYXRjaF90eXBlOiAncGFydGlhbCcsIF9sZXZlbDogJ0QnLFxuICAgIH07XG4gIH0pLmZpbHRlcihCb29sZWFuKTtcblxuICByZXR1cm4geyBxdWVyeSwgdG90YWw6IHJlc3VsdHMubGVuZ3RoLCByZXN1bHRzLCBmYWNldHM6IHt9LCBmYWxsYmFjazogdHJ1ZSwgbGF0ZW5jeV9tczogMCB9O1xufVxuIiwgImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaVwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvc3VnZ2VzdC5qc1wiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9pbXBvcnRfbWV0YV91cmwgPSBcImZpbGU6Ly8vaG9tZS9wcm9qZWN0L2FwaS9zdWdnZXN0LmpzXCI7aW1wb3J0IHsgZ2V0Q2xpZW50LCBJTkRFWCB9IGZyb20gJy4vX2xpYi9lbGFzdGljLmpzJztcbmltcG9ydCB7IHJhdGVMaW1pdCwgZ2V0Q2FjaGVkLCBzZXRDYWNoZWQgfSBmcm9tICcuL19saWIvcmF0ZWxpbWl0LmpzJztcbmltcG9ydCB7IGxvZ2dlciB9IGZyb20gJy4vX2xpYi9sb2dnZXIuanMnO1xuaW1wb3J0IHsgd3JhcFJlcSwgd3JhcFJlcyB9IGZyb20gJy4vX2xpYi9yZXMtY29tcGF0LmpzJztcblxuY29uc3QgQ09SUyA9IHtcbiAgJ0FjY2Vzcy1Db250cm9sLUFsbG93LU9yaWdpbic6ICAnKicsXG4gICdBY2Nlc3MtQ29udHJvbC1BbGxvdy1NZXRob2RzJzogJ0dFVCxPUFRJT05TJyxcbiAgJ0FjY2Vzcy1Db250cm9sLUFsbG93LUhlYWRlcnMnOiAnQ29udGVudC1UeXBlJyxcbiAgJ0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJyxcbn07XG5cbmV4cG9ydCBkZWZhdWx0IGFzeW5jIGZ1bmN0aW9uIGhhbmRsZXIocmF3UmVxLCByYXdSZXMpIHtcbiAgY29uc3QgcmVxID0gd3JhcFJlcShyYXdSZXEpO1xuICBjb25zdCByZXMgPSB3cmFwUmVzKHJhd1Jlcyk7XG4gIGlmIChyZXEubWV0aG9kID09PSAnT1BUSU9OUycpIHJldHVybiByZXMuc3RhdHVzKDIwMCkuc2V0KENPUlMpLmVuZCgpO1xuXG4gIGNvbnN0IGlwID0gcmVxLmhlYWRlcnNbJ3gtZm9yd2FyZGVkLWZvciddPy5zcGxpdCgnLCcpWzBdIHx8ICcwLjAuMC4wJztcbiAgY29uc3QgcmwgPSByYXRlTGltaXQoaXAsIDYwLCA2MF8wMDApO1xuICBpZiAoIXJsLmFsbG93ZWQpIHtcbiAgICByZXR1cm4gcmVzLnN0YXR1cyg0MjkpLnNldChDT1JTKS5qc29uKHsgc3VnZ2VzdGlvbnM6IFtdIH0pO1xuICB9XG5cbiAgY29uc3QgcSA9IChyZXEucXVlcnk/LnEgfHwgJycpLnRyaW0oKTtcbiAgaWYgKCFxIHx8IHEubGVuZ3RoIDwgMikge1xuICAgIHJldHVybiByZXMuc3RhdHVzKDIwMCkuc2V0KENPUlMpLmpzb24oeyBzdWdnZXN0aW9uczogW10gfSk7XG4gIH1cblxuICBjb25zdCBjYWNoZUtleSA9IGBzdWdnZXN0OiR7cS50b0xvd2VyQ2FzZSgpfWA7XG4gIGNvbnN0IGNhY2hlZCAgID0gZ2V0Q2FjaGVkKGNhY2hlS2V5KTtcbiAgaWYgKGNhY2hlZCkgcmV0dXJuIHJlcy5zdGF0dXMoMjAwKS5zZXQoQ09SUykuanNvbihjYWNoZWQpO1xuXG4gIHRyeSB7XG4gICAgY29uc3QgZXMgID0gZ2V0Q2xpZW50KCk7XG5cbiAgICAvLyBQcmVmaXggbWF0Y2ggb24gdGl0bGUgKGVkZ2UgbmdyYW0gd291bGQgYmUgaWRlYWwsIGJ1dCB3ZSB1c2UgcHJlZml4IHF1ZXJ5KVxuICAgIC8vIEFsc28gc2VhcmNoIGluIGtleXdvcmRzIGFuZCBtZXNoX3Rlcm1zXG4gICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgZXMuc2VhcmNoKHtcbiAgICAgIGluZGV4OiBJTkRFWCxcbiAgICAgIHNpemU6ICAxMCxcbiAgICAgIF9zb3VyY2U6IFsndGl0bGUnLCAnZG9tYWluJywgJ3llYXInXSxcbiAgICAgIHF1ZXJ5OiB7XG4gICAgICAgIGJvb2w6IHtcbiAgICAgICAgICBzaG91bGQ6IFtcbiAgICAgICAgICAgIHtcbiAgICAgICAgICAgICAgbWF0Y2hfcGhyYXNlX3ByZWZpeDoge1xuICAgICAgICAgICAgICAgIHRpdGxlOiB7IHF1ZXJ5OiBxLCBtYXhfZXhwYW5zaW9uczogMjAsIGJvb3N0OiAyIH0sXG4gICAgICAgICAgICAgIH0sXG4gICAgICAgICAgICB9LFxuICAgICAgICAgICAge1xuICAgICAgICAgICAgICBtdWx0aV9tYXRjaDoge1xuICAgICAgICAgICAgICAgIHF1ZXJ5OiBxLFxuICAgICAgICAgICAgICAgIGZpZWxkczogWydrZXl3b3Jkc14yJywgJ21lc2hfdGVybXNeMS41JywgJ3RpdGxlJ10sXG4gICAgICAgICAgICAgICAgdHlwZTogJ3BocmFzZV9wcmVmaXgnLFxuICAgICAgICAgICAgICB9LFxuICAgICAgICAgICAgfSxcbiAgICAgICAgICBdLFxuICAgICAgICAgIG1pbmltdW1fc2hvdWxkX21hdGNoOiAxLFxuICAgICAgICB9LFxuICAgICAgfSxcbiAgICB9KTtcblxuICAgIGNvbnN0IGhpdHMgPSByZXN1bHQuaGl0cz8uaGl0cyB8fCBbXTtcbiAgICBjb25zdCBzdWdnZXN0aW9ucyA9IGhpdHMubWFwKGggPT4gKHtcbiAgICAgIHRleHQ6ICAgaC5fc291cmNlLnRpdGxlLFxuICAgICAgZG9tYWluOiBoLl9zb3VyY2UuZG9tYWluLFxuICAgICAgeWVhcjogICBoLl9zb3VyY2UueWVhcixcbiAgICB9KSk7XG5cbiAgICAvLyBBZGQgY3VyYXRlZCBzdWdnZXN0aW9ucyBmb3IgY29tbW9uIGJvdGFuaWNhbCB0ZXJtc1xuICAgIGNvbnN0IGN1cmF0ZWQgPSBnZXRDdXJhdGVkU3VnZ2VzdGlvbnMocSk7XG5cbiAgICBjb25zdCBjb21iaW5lZCA9IFsuLi5jdXJhdGVkLCAuLi5zdWdnZXN0aW9uc10uc2xpY2UoMCwgMTApO1xuICAgIGNvbnN0IHJlc3BvbnNlID0geyBzdWdnZXN0aW9uczogY29tYmluZWQgfTtcblxuICAgIHNldENhY2hlZChjYWNoZUtleSwgcmVzcG9uc2UsIDMwMF8wMDApOyAvLyA1IG1pblxuICAgIHJldHVybiByZXMuc3RhdHVzKDIwMCkuc2V0KENPUlMpLmpzb24ocmVzcG9uc2UpO1xuXG4gIH0gY2F0Y2ggKGVycikge1xuICAgIGxvZ2dlci53YXJuKCdzdWdnZXN0X2Vycm9yJywgeyBlcnI6IGVyci5tZXNzYWdlIH0pO1xuICAgIC8vIFJldHVybiBlbXB0eSBncmFjZWZ1bGx5XG4gICAgcmV0dXJuIHJlcy5zdGF0dXMoMjAwKS5zZXQoQ09SUykuanNvbih7IHN1Z2dlc3Rpb25zOiBbXSB9KTtcbiAgfVxufVxuXG4vLyBcdTI1MDBcdTI1MDAgQ3VyYXRlZCBzdWdnZXN0aW9uIHNlZWRzIFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFx1MjUwMFxuY29uc3QgQ1VSQVRFRCA9IFtcbiAgJ2N1cmN1bWluIGFudGktaW5mbGFtbWF0b3J5JywgJ2N1cmN1bWluIGJpb2F2YWlsYWJpbGl0eScsICdjdXJjdW1pbiBjYW5jZXInLFxuICAncXVlcmNldGluIGFudGlveGlkYW50JywgJ3F1ZXJjZXRpbiBmbGF2b25vaWQgYmlvYXZhaWxhYmlsaXR5JyxcbiAgJ3Jlc3ZlcmF0cm9sIGNhcmRpb3Zhc2N1bGFyJywgJ3Jlc3ZlcmF0cm9sIG5ldXJvcHJvdGVjdGl2ZScsXG4gICdhcnRlbWlzaW5pbiBhbnRpbWFsYXJpYWwnLCAnYXJ0ZW1pc2luaW4gZHJ1ZyByZXNpc3RhbmNlJyxcbiAgJ2JlcmJlcmluZSBkaWFiZXRlcycsICdiZXJiZXJpbmUgYW50aS1pbmZsYW1tYXRvcnknLFxuICAnc2lseW1hcmluIGhlcGF0b3Byb3RlY3RpdmUnLCAnc2lseW1hcmluIGxpdmVyIGRpc2Vhc2UnLFxuICAndGh5bW9xdWlub25lIE5pZ2VsbGEgc2F0aXZhJywgJ3RoeW1vcXVpbm9uZSBhbnRpY2FuY2VyJyxcbiAgJ2dpbmtnbyBiaWxvYmEgY29nbml0aXZlJywgJ2dpbmtnbyBiaWxvYmEgZmxhdm9ub2lkcycsXG4gICdnaW5zZW5vc2lkZXMgUGFuYXggZ2luc2VuZycsICdnaW5zZW5vc2lkZXMgbmV1cm9wcm90ZWN0aW9uJyxcbiAgJ2VwaWdhbGxvY2F0ZWNoaW4gZ3JlZW4gdGVhJywgJ0VHQ0cgYW50aWNhbmNlcicsXG4gICdhbGxpY2luIGdhcmxpYyBhbnRpbWljcm9iaWFsJywgJ0FsbGl1bSBzYXRpdnVtIGNhcmRpb3Zhc2N1bGFyJyxcbiAgJ2h5cGVyaWN1bSBwZXJmb3JhdHVtIGRlcHJlc3Npb24nLCAnU3QgSm9obnMgV29ydCBhbnRpZGVwcmVzc2FudCcsXG4gICd3aXRoYWZlcmluIGFzaHdhZ2FuZGhhIGFkYXB0b2dlbicsICdXaXRoYW5pYSBzb21uaWZlcmEgc3RyZXNzJyxcbiAgJ3BpcGVyaW5lIGJpb2F2YWlsYWJpbGl0eSBlbmhhbmNlcicsICdwaXBlcmluZSBwaGFybWFjb2tpbmV0aWNzJyxcbiAgJ25hcmluZ2VuaW4gZmxhdmFub25lIGFudGlveGlkYW50JywgJ2hlc3BlcmlkaW4gY2l0cnVzIGFudGktaW5mbGFtbWF0b3J5JyxcbiAgJ2FuZHJvZ3JhcGhvbGlkZSBBbmRyb2dyYXBoaXMgYW50aS1pbmZsYW1tYXRvcnknLFxuICAnYmFpY2FsaW4gU2N1dGVsbGFyaWEgYW50aXZpcmFsJyxcbiAgJ2Vzc2VudGlhbCBvaWwgYW50aW1pY3JvYmlhbCBhY3Rpdml0eScsXG4gICduYW5vcGFydGljbGUgZHJ1ZyBkZWxpdmVyeSBuYXR1cmFsIHByb2R1Y3QnLFxuICAnc3lzdGVtYXRpYyByZXZpZXcgaGVyYmFsIG1lZGljaW5lIGNsaW5pY2FsIHRyaWFsJyxcbiAgJ21ldGEtYW5hbHlzaXMgcGh5dG90aGVyYXB5JyxcbiAgJ3BoYXJtYWNva2luZXRpY3MgaGVyYmFsIGV4dHJhY3QnLFxuICAnZXRobm9waGFybWFjb2xvZ3kgbWVkaWNpbmFsIHBsYW50cyBBZnJpY2EnLFxuICAndHJhZGl0aW9uYWwgQ2hpbmVzZSBtZWRpY2luZSBwaGFybWFjb2xvZ3knLFxuICAnQXl1cnZlZGljIGhlcmIgY2xpbmljYWwgc3R1ZHknLFxuXTtcblxuZnVuY3Rpb24gZ2V0Q3VyYXRlZFN1Z2dlc3Rpb25zKHEpIHtcbiAgY29uc3QgcWwgPSBxLnRvTG93ZXJDYXNlKCk7XG4gIHJldHVybiBDVVJBVEVEXG4gICAgLmZpbHRlcihzID0+IHMudG9Mb3dlckNhc2UoKS5zdGFydHNXaXRoKHFsKSB8fCBzLnRvTG93ZXJDYXNlKCkuaW5jbHVkZXMocWwpKVxuICAgIC5zbGljZSgwLCA1KVxuICAgIC5tYXAodGV4dCA9PiAoeyB0ZXh0LCBkb21haW46IG51bGwsIHllYXI6IG51bGwsIGN1cmF0ZWQ6IHRydWUgfSkpO1xufVxuIiwgImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9wcm9qZWN0L2FwaVwiO2NvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9maWxlbmFtZSA9IFwiL2hvbWUvcHJvamVjdC9hcGkvaGVhbHRoLmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL3Byb2plY3QvYXBpL2hlYWx0aC5qc1wiO2ltcG9ydCB7IGdldENsaWVudCB9IGZyb20gJy4vX2xpYi9lbGFzdGljLmpzJztcbmltcG9ydCB7IGxvZ2dlciwgc3RhcnRUaW1lciB9IGZyb20gJy4vX2xpYi9sb2dnZXIuanMnO1xuaW1wb3J0IHsgd3JhcFJlcSwgd3JhcFJlcyB9IGZyb20gJy4vX2xpYi9yZXMtY29tcGF0LmpzJztcblxuY29uc3QgQ09SUyA9IHtcbiAgJ0FjY2Vzcy1Db250cm9sLUFsbG93LU9yaWdpbic6ICAnKicsXG4gICdBY2Nlc3MtQ29udHJvbC1BbGxvdy1NZXRob2RzJzogJ0dFVCxPUFRJT05TJyxcbiAgJ0NvbnRlbnQtVHlwZSc6ICdhcHBsaWNhdGlvbi9qc29uJyxcbn07XG5cbmV4cG9ydCBkZWZhdWx0IGFzeW5jIGZ1bmN0aW9uIGhhbmRsZXIocmF3UmVxLCByYXdSZXMpIHtcbiAgY29uc3QgcmVxID0gd3JhcFJlcShyYXdSZXEpO1xuICBjb25zdCByZXMgPSB3cmFwUmVzKHJhd1Jlcyk7XG4gIGlmIChyZXEubWV0aG9kID09PSAnT1BUSU9OUycpIHJldHVybiByZXMuc3RhdHVzKDIwMCkuc2V0KENPUlMpLmVuZCgpO1xuXG4gIGNvbnN0IGVsYXBzZWQgPSBzdGFydFRpbWVyKCk7XG5cbiAgY29uc3QgY2hlY2tzID0ge1xuICAgIHN0YXR1czogJ29rJyxcbiAgICB0aW1lc3RhbXA6IG5ldyBEYXRlKCkudG9JU09TdHJpbmcoKSxcbiAgICB2ZXJzaW9uOiAnMi4wLjAnLFxuICAgIHNlcnZpY2VzOiB7fSxcbiAgfTtcblxuICAvLyBDaGVjayBFbGFzdGljc2VhcmNoXG4gIHRyeSB7XG4gICAgY29uc3QgZXMgICAgICA9IGdldENsaWVudCgpO1xuICAgIGNvbnN0IGluZm8gICAgPSBhd2FpdCBlcy5jbHVzdGVyLmhlYWx0aCh7IHRpbWVvdXQ6ICc1cycgfSk7XG4gICAgY2hlY2tzLnNlcnZpY2VzLmVsYXN0aWNzZWFyY2ggPSB7XG4gICAgICBzdGF0dXM6IGluZm8uc3RhdHVzIHx8ICd1bmtub3duJyxcbiAgICAgIGxhdGVuY3lfbXM6IGVsYXBzZWQoKSxcbiAgICB9O1xuICB9IGNhdGNoIChlcnIpIHtcbiAgICBjaGVja3Muc2VydmljZXMuZWxhc3RpY3NlYXJjaCA9IHsgc3RhdHVzOiAnZG93bicsIGVycm9yOiBlcnIubWVzc2FnZSB9O1xuICAgIGNoZWNrcy5zdGF0dXMgPSAnZGVncmFkZWQnO1xuICB9XG5cbiAgLy8gQ2hlY2sgZW52IHZhcnNcbiAgY2hlY2tzLmNvbmZpZyA9IHtcbiAgICBlbGFzdGljX2NvbmZpZ3VyZWQ6ICAgICAgISEocHJvY2Vzcy5lbnYuRUxBU1RJQ19VUkwgJiYgcHJvY2Vzcy5lbnYuRUxBU1RJQ19BUElfS0VZKSxcbiAgICBlbWJlZGRpbmdfY29uZmlndXJlZDogICAgISFwcm9jZXNzLmVudi5PUEVOQUlfQVBJX0tFWSxcbiAgICBwdWJtZWRfa2V5X2NvbmZpZ3VyZWQ6ICAgISFwcm9jZXNzLmVudi5QVUJNRURfQVBJX0tFWSxcbiAgfTtcblxuICBjb25zdCBodHRwU3RhdHVzID0gY2hlY2tzLnN0YXR1cyA9PT0gJ29rJyA/IDIwMCA6IDIwNztcbiAgbG9nZ2VyLmluZm8oJ2hlYWx0aF9jaGVjaycsIHsgc3RhdHVzOiBjaGVja3Muc3RhdHVzLCBsYXRlbmN5TXM6IGVsYXBzZWQoKSB9KTtcblxuICByZXR1cm4gcmVzLnN0YXR1cyhodHRwU3RhdHVzKS5zZXQoQ09SUykuanNvbihjaGVja3MpO1xufVxuIiwgImNvbnN0IF9fdml0ZV9pbmplY3RlZF9vcmlnaW5hbF9kaXJuYW1lID0gXCIvaG9tZS9wcm9qZWN0XCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ZpbGVuYW1lID0gXCIvaG9tZS9wcm9qZWN0L3ZpdGUuY29uZmlnLmpzXCI7Y29uc3QgX192aXRlX2luamVjdGVkX29yaWdpbmFsX2ltcG9ydF9tZXRhX3VybCA9IFwiZmlsZTovLy9ob21lL3Byb2plY3Qvdml0ZS5jb25maWcuanNcIjtpbXBvcnQgeyBkZWZpbmVDb25maWcgfSBmcm9tICd2aXRlJztcbmltcG9ydCByZWFjdCBmcm9tICdAdml0ZWpzL3BsdWdpbi1yZWFjdCc7XG5pbXBvcnQgeyBjcmVhdGVTZXJ2ZXIgYXMgY3JlYXRlSHR0cFNlcnZlciB9IGZyb20gJ2h0dHAnO1xuXG4vLyBWaXRlIHBsdWdpbiB0aGF0IG1vdW50cyBhbGwgL2FwaS8qIGhhbmRsZXJzIGRpcmVjdGx5IGluc2lkZSB0aGUgVml0ZSBkZXZcbi8vIHNlcnZlciBcdTIwMTQgbm8gc2VwYXJhdGUgbm9kZSBzZXJ2ZXIgcHJvY2VzcyByZXF1aXJlZC5cbmZ1bmN0aW9uIGFwaVBsdWdpbigpIHtcbiAgcmV0dXJuIHtcbiAgICBuYW1lOiAnYXBpLWhhbmRsZXInLFxuICAgIGFzeW5jIGNvbmZpZ3VyZVNlcnZlcihzZXJ2ZXIpIHtcbiAgICAgIC8vIER5bmFtaWNhbGx5IGltcG9ydCBoYW5kbGVycyAoRVNNLCBzZXJ2ZXItc2lkZSBvbmx5KVxuICAgICAgY29uc3QgW1xuICAgICAgICB7IGRlZmF1bHQ6IHNlYXJjaEhhbmRsZXIgfSxcbiAgICAgICAgeyBkZWZhdWx0OiBzdWdnZXN0SGFuZGxlciB9LFxuICAgICAgICB7IGRlZmF1bHQ6IGhlYWx0aEhhbmRsZXIgfSxcbiAgICAgIF0gPSBhd2FpdCBQcm9taXNlLmFsbChbXG4gICAgICAgIGltcG9ydCgnLi9hcGkvc2VhcmNoLmpzJyksXG4gICAgICAgIGltcG9ydCgnLi9hcGkvc3VnZ2VzdC5qcycpLFxuICAgICAgICBpbXBvcnQoJy4vYXBpL2hlYWx0aC5qcycpLFxuICAgICAgXSk7XG5cbiAgICAgIC8vIE1pbmltYWwgRXhwcmVzcy1jb21wYXRpYmxlIHJlcS9yZXMgc2hpbSBzbyBoYW5kbGVycyB3b3JrIGFzLWlzXG4gICAgICBmdW5jdGlvbiBzaGltUmVzKG5vZGVSZXMpIHtcbiAgICAgICAgbGV0IHN0YXR1c0NvZGUgPSAyMDA7XG4gICAgICAgIGNvbnN0IGhlYWRlcnMgPSB7fTtcbiAgICAgICAgY29uc3Qgc2hpbSA9IHtcbiAgICAgICAgICBoZWFkZXJzU2VudDogZmFsc2UsXG4gICAgICAgICAgc3RhdHVzKGNvZGUpIHsgc3RhdHVzQ29kZSA9IGNvZGU7IHJldHVybiBzaGltOyB9LFxuICAgICAgICAgIHNldChvYmopIHtcbiAgICAgICAgICAgIGlmIChvYmogJiYgdHlwZW9mIG9iaiA9PT0gJ29iamVjdCcpIHtcbiAgICAgICAgICAgICAgZm9yIChjb25zdCBbaywgdl0gb2YgT2JqZWN0LmVudHJpZXMob2JqKSkgaGVhZGVyc1trXSA9IHY7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICByZXR1cm4gc2hpbTtcbiAgICAgICAgICB9LFxuICAgICAgICAgIGpzb24oZGF0YSkge1xuICAgICAgICAgICAgc2hpbS5oZWFkZXJzU2VudCA9IHRydWU7XG4gICAgICAgICAgICBjb25zdCBib2R5ID0gSlNPTi5zdHJpbmdpZnkoZGF0YSk7XG4gICAgICAgICAgICBoZWFkZXJzWydDb250ZW50LVR5cGUnXSA9ICdhcHBsaWNhdGlvbi9qc29uJztcbiAgICAgICAgICAgIG5vZGVSZXMud3JpdGVIZWFkKHN0YXR1c0NvZGUsIGhlYWRlcnMpO1xuICAgICAgICAgICAgbm9kZVJlcy5lbmQoYm9keSk7XG4gICAgICAgICAgfSxcbiAgICAgICAgICBlbmQoKSB7XG4gICAgICAgICAgICBzaGltLmhlYWRlcnNTZW50ID0gdHJ1ZTtcbiAgICAgICAgICAgIG5vZGVSZXMud3JpdGVIZWFkKHN0YXR1c0NvZGUsIGhlYWRlcnMpO1xuICAgICAgICAgICAgbm9kZVJlcy5lbmQoKTtcbiAgICAgICAgICB9LFxuICAgICAgICB9O1xuICAgICAgICByZXR1cm4gc2hpbTtcbiAgICAgIH1cblxuICAgICAgZnVuY3Rpb24gc2hpbVJlcShub2RlUmVxLCBib2R5KSB7XG4gICAgICAgIGNvbnN0IHVybCAgPSBuZXcgVVJMKG5vZGVSZXEudXJsLCAnaHR0cDovL2xvY2FsaG9zdCcpO1xuICAgICAgICBjb25zdCBxdWVyeSA9IHt9O1xuICAgICAgICBmb3IgKGNvbnN0IFtrLCB2XSBvZiB1cmwuc2VhcmNoUGFyYW1zKSBxdWVyeVtrXSA9IHY7XG4gICAgICAgIHJldHVybiB7XG4gICAgICAgICAgbWV0aG9kOiAgbm9kZVJlcS5tZXRob2QsXG4gICAgICAgICAgdXJsOiAgICAgbm9kZVJlcS51cmwsXG4gICAgICAgICAgaGVhZGVyczogbm9kZVJlcS5oZWFkZXJzLFxuICAgICAgICAgIHF1ZXJ5LFxuICAgICAgICAgIGJvZHksXG4gICAgICAgIH07XG4gICAgICB9XG5cbiAgICAgIHNlcnZlci5taWRkbGV3YXJlcy51c2UoYXN5bmMgKG5vZGVSZXEsIG5vZGVSZXMsIG5leHQpID0+IHtcbiAgICAgICAgY29uc3QgcGF0aCA9IG5ldyBVUkwobm9kZVJlcS51cmwsICdodHRwOi8vbG9jYWxob3N0JykucGF0aG5hbWU7XG5cbiAgICAgICAgbGV0IGhhbmRsZXIgPSBudWxsO1xuICAgICAgICBpZiAocGF0aCA9PT0gJy9hcGkvc2VhcmNoJykgIGhhbmRsZXIgPSBzZWFyY2hIYW5kbGVyO1xuICAgICAgICBpZiAocGF0aCA9PT0gJy9hcGkvc3VnZ2VzdCcpIGhhbmRsZXIgPSBzdWdnZXN0SGFuZGxlcjtcbiAgICAgICAgaWYgKHBhdGggPT09ICcvYXBpL2hlYWx0aCcpICBoYW5kbGVyID0gaGVhbHRoSGFuZGxlcjtcblxuICAgICAgICBpZiAoIWhhbmRsZXIpIHJldHVybiBuZXh0KCk7XG5cbiAgICAgICAgLy8gQ29sbGVjdCBib2R5IGlmIFBPU1RcbiAgICAgICAgbGV0IGJvZHkgPSB7fTtcbiAgICAgICAgaWYgKG5vZGVSZXEubWV0aG9kID09PSAnUE9TVCcpIHtcbiAgICAgICAgICBib2R5ID0gYXdhaXQgbmV3IFByb21pc2UocmVzb2x2ZSA9PiB7XG4gICAgICAgICAgICBsZXQgcmF3ID0gJyc7XG4gICAgICAgICAgICBub2RlUmVxLm9uKCdkYXRhJywgYyA9PiB7IHJhdyArPSBjOyB9KTtcbiAgICAgICAgICAgIG5vZGVSZXEub24oJ2VuZCcsICgpID0+IHtcbiAgICAgICAgICAgICAgdHJ5IHsgcmVzb2x2ZShKU09OLnBhcnNlKHJhdykpOyB9IGNhdGNoIHsgcmVzb2x2ZSh7fSk7IH1cbiAgICAgICAgICAgIH0pO1xuICAgICAgICAgIH0pO1xuICAgICAgICB9XG5cbiAgICAgICAgY29uc3QgcmVxID0gc2hpbVJlcShub2RlUmVxLCBib2R5KTtcbiAgICAgICAgY29uc3QgcmVzID0gc2hpbVJlcyhub2RlUmVzKTtcbiAgICAgICAgdHJ5IHtcbiAgICAgICAgICBhd2FpdCBoYW5kbGVyKHJlcSwgcmVzKTtcbiAgICAgICAgfSBjYXRjaCAoZXJyKSB7XG4gICAgICAgICAgY29uc29sZS5lcnJvcignW2FwaV0nLCBwYXRoLCBlcnIubWVzc2FnZSk7XG4gICAgICAgICAgaWYgKCFyZXMuaGVhZGVyc1NlbnQpIHtcbiAgICAgICAgICAgIG5vZGVSZXMud3JpdGVIZWFkKDUwMCwgeyAnQ29udGVudC1UeXBlJzogJ2FwcGxpY2F0aW9uL2pzb24nIH0pO1xuICAgICAgICAgICAgbm9kZVJlcy5lbmQoSlNPTi5zdHJpbmdpZnkoeyBlcnJvcjogZXJyLm1lc3NhZ2UgfSkpO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfSk7XG4gICAgfSxcbiAgfTtcbn1cblxuZXhwb3J0IGRlZmF1bHQgZGVmaW5lQ29uZmlnKHtcbiAgcGx1Z2luczogW3JlYWN0KCksIGFwaVBsdWdpbigpXSxcbiAgYnVpbGQ6IHtcbiAgICByb2xsdXBPcHRpb25zOiB7XG4gICAgICBvdXRwdXQ6IHtcbiAgICAgICAgbWFudWFsQ2h1bmtzOiB7IHJlYWN0OiBbJ3JlYWN0JywgJ3JlYWN0LWRvbSddIH0sXG4gICAgICB9LFxuICAgIH0sXG4gIH0sXG59KTtcbiJdLAogICJtYXBwaW5ncyI6ICI7Ozs7Ozs7Ozs7O0FBQTRPLFNBQVMsY0FBYztBQUk1UCxTQUFTLFlBQVk7QUFDMUIsTUFBSSxRQUFTLFFBQU87QUFFcEIsUUFBTSxNQUFTLFFBQVEsSUFBSTtBQUMzQixRQUFNLFNBQVMsUUFBUSxJQUFJO0FBRTNCLE1BQUksQ0FBQyxPQUFPLENBQUMsUUFBUTtBQUNuQixVQUFNLElBQUksTUFBTSw2Q0FBNkM7QUFBQSxFQUMvRDtBQUVBLFlBQVUsSUFBSSxPQUFPO0FBQUEsSUFDbkIsTUFBTTtBQUFBLElBQ04sTUFBTSxFQUFFLE9BQU87QUFBQSxJQUNmLGdCQUFnQjtBQUFBLElBQ2hCLGNBQWM7QUFBQSxFQUNoQixDQUFDO0FBRUQsU0FBTztBQUNUO0FBdEJBLElBRUksU0FzQlM7QUF4QmI7QUFBQTtBQUVBLElBQUksVUFBVTtBQXNCUCxJQUFNLFFBQVE7QUFBQTtBQUFBOzs7QUNqQnJCLGVBQXNCLFVBQVUsTUFBTTtBQUNwQyxRQUFNLFNBQVMsUUFBUSxJQUFJO0FBQzNCLE1BQUksQ0FBQyxRQUFRO0FBRVgsV0FBTyxJQUFJLE1BQU0sU0FBUyxFQUFFLEtBQUssQ0FBQztBQUFBLEVBQ3BDO0FBRUEsUUFBTSxRQUFRLEtBQUssTUFBTSxHQUFHLElBQUk7QUFFaEMsUUFBTSxNQUFNLE1BQU0sTUFBTSx3Q0FBd0M7QUFBQSxJQUM5RCxRQUFRO0FBQUEsSUFDUixTQUFTO0FBQUEsTUFDUCxnQkFBZ0I7QUFBQSxNQUNoQixlQUFlLFVBQVUsTUFBTTtBQUFBLElBQ2pDO0FBQUEsSUFDQSxNQUFNLEtBQUssVUFBVTtBQUFBLE1BQ25CLE9BQU87QUFBQSxNQUNQO0FBQUEsTUFDQSxZQUFZO0FBQUEsTUFDWixpQkFBaUI7QUFBQSxJQUNuQixDQUFDO0FBQUEsRUFDSCxDQUFDO0FBRUQsTUFBSSxDQUFDLElBQUksSUFBSTtBQUNYLFVBQU0sTUFBTSxNQUFNLElBQUksS0FBSztBQUMzQixVQUFNLElBQUksTUFBTSxzQkFBc0IsSUFBSSxNQUFNLEtBQUssR0FBRyxFQUFFO0FBQUEsRUFDNUQ7QUFFQSxRQUFNLE9BQU8sTUFBTSxJQUFJLEtBQUs7QUFDNUIsU0FBTyxLQUFLLEtBQUssQ0FBQyxFQUFFO0FBQ3RCO0FBckNBLElBS007QUFMTjtBQUFBO0FBS0EsSUFBTSxZQUFZO0FBQUE7QUFBQTs7O0FDcUhYLFNBQVMsb0JBQW9CLEtBQUs7QUFDdkMsTUFBSSxPQUFPLElBQUksS0FBSztBQUdwQixhQUFXLFdBQVcsb0JBQW9CO0FBQ3hDLFdBQU8sS0FBSyxRQUFRLFNBQVMsR0FBRztBQUFBLEVBQ2xDO0FBR0EsUUFBTSxTQUFTLEtBQ1osWUFBWSxFQUNaLFFBQVEsZ0JBQWdCLEdBQUcsRUFDM0IsTUFBTSxLQUFLLEVBQ1gsSUFBSSxPQUFLLEVBQUUsUUFBUSxvQkFBb0IsRUFBRSxDQUFDLEVBQzFDLE9BQU8sT0FBSyxFQUFFLFVBQVUsQ0FBQztBQUU1QixRQUFNLFdBQVcsQ0FBQztBQUNsQixRQUFNLE9BQU8sb0JBQUksSUFBSTtBQUlyQixRQUFNLGNBQWMsQ0FBQyxHQUFHLEtBQUssU0FBUyxtQkFBbUIsQ0FBQyxFQUN2RCxJQUFJLE9BQUssRUFBRSxDQUFDLEVBQUUsWUFBWSxDQUFDO0FBQzlCLGFBQVcsT0FBTyxhQUFhO0FBQzdCLFFBQUkseUJBQXlCLElBQUksR0FBRyxLQUFLLENBQUMsS0FBSyxJQUFJLEdBQUcsR0FBRztBQUN2RCxlQUFTLEtBQUssR0FBRztBQUNqQixXQUFLLElBQUksR0FBRztBQUFBLElBQ2Q7QUFBQSxFQUNGO0FBR0EsYUFBVyxTQUFTLFFBQVE7QUFDMUIsUUFBSSx5QkFBeUIsSUFBSSxLQUFLLEtBQUssQ0FBQyxLQUFLLElBQUksS0FBSyxHQUFHO0FBQzNELGVBQVMsS0FBSyxLQUFLO0FBQ25CLFdBQUssSUFBSSxLQUFLO0FBQUEsSUFDaEI7QUFBQSxFQUNGO0FBR0EsYUFBVyxTQUFTLFFBQVE7QUFDMUIsUUFBSSxDQUFDLEtBQUssSUFBSSxLQUFLLEtBQUssQ0FBQyxrQkFBa0IsSUFBSSxLQUFLLEtBQUssTUFBTSxVQUFVLEdBQUc7QUFDMUUsVUFBSSxDQUFDLGdSQUFnUixLQUFLLEtBQUssR0FBRztBQUNoUyxpQkFBUyxLQUFLLEtBQUs7QUFDbkIsYUFBSyxJQUFJLEtBQUs7QUFBQSxNQUNoQjtBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBRUEsU0FBTyxTQUFTLE1BQU0sR0FBRyxFQUFFO0FBQzdCO0FBbUZPLFNBQVMsYUFBYSxPQUFPO0FBQ2xDLFFBQU0sSUFBSSxNQUFNLFlBQVk7QUFDNUIsTUFBSSx3REFBd0QsS0FBSyxDQUFDLEVBQUcsUUFBTztBQUM1RSxNQUFJLGlFQUFpRSxLQUFLLENBQUMsRUFBRyxRQUFPO0FBQ3JGLE1BQUkseURBQXlELEtBQUssQ0FBQyxFQUFHLFFBQU87QUFDN0UsTUFBSSxzQ0FBc0MsS0FBSyxDQUFDLEVBQUcsUUFBTztBQUMxRCxNQUFJLG1DQUFtQyxLQUFLLENBQUMsRUFBRyxRQUFPO0FBQ3ZELFNBQU87QUFDVDtBQTRETyxTQUFTLGtCQUFrQixLQUFLO0FBR3JDLFFBQU0sWUFBWSxJQUFJLE1BQU0sS0FBSztBQUNqQyxRQUFNLG1CQUFtQixVQUN0QixJQUFJLE9BQUssRUFBRSxRQUFRLGNBQWMsRUFBRSxDQUFDLEVBQ3BDLE9BQU8sT0FBSyxzQkFBc0IsS0FBSyxDQUFDLENBQUM7QUFHNUMsUUFBTSxTQUFTLEVBQUUsVUFBVSxDQUFDLEdBQUcsUUFBUSxDQUFDLEdBQUcsYUFBYSxDQUFDLEVBQUU7QUFDM0QsYUFBVyxPQUFPLGtCQUFrQjtBQUNsQyxVQUFNLFFBQVEscUJBQXFCLElBQUksR0FBRztBQUMxQyxRQUFJLFNBQVMsQ0FBQyxPQUFPLEtBQUssRUFBRSxTQUFTLEdBQUcsR0FBRztBQUN6QyxhQUFPLEtBQUssRUFBRSxLQUFLLEdBQUc7QUFBQSxJQUN4QjtBQUFBLEVBQ0Y7QUFFQSxRQUFNLGVBQWUsT0FBTyxRQUFRLE1BQU0sRUFDdkMsT0FBTyxDQUFDLENBQUMsRUFBRSxJQUFJLE1BQU0sS0FBSyxTQUFTLENBQUMsRUFDcEMsSUFBSSxDQUFDLENBQUMsQ0FBQyxNQUFNLENBQUM7QUFHakIsTUFBSSxhQUFhLFdBQVcsRUFBRyxRQUFPO0FBR3RDLFFBQU0sVUFBVSxhQUFhLFVBQVU7QUFHdkMsUUFBTSxlQUFlLENBQUM7QUFDdEIsYUFBVyxLQUFLLGNBQWM7QUFDNUIsaUJBQWEsS0FBSyxHQUFHLGNBQWMsQ0FBQyxFQUFFLE1BQU0sR0FBRyxDQUFDO0FBQUEsRUFDbEQ7QUFDQSxNQUFJLGFBQWEsVUFBVSxHQUFHO0FBQzVCLGlCQUFhLEtBQUssbUJBQW1CO0FBQUEsRUFDdkM7QUFHQSxRQUFNLGFBQWEsYUFBYSxRQUFRLE9BQUssT0FBTyxDQUFDLENBQUM7QUFDdEQsUUFBTSxhQUFhLENBQUMsR0FBRyxZQUFZLEdBQUcsSUFBSSxJQUFJLFlBQVksQ0FBQyxFQUFFLEtBQUssR0FBRztBQUVyRSxTQUFPO0FBQUEsSUFDTCxhQUFlO0FBQUEsSUFDZjtBQUFBLElBQ0E7QUFBQSxJQUNBO0FBQUEsSUFDQTtBQUFBLElBQ0EsY0FBZSxDQUFDLEdBQUcsSUFBSSxJQUFJLFlBQVksQ0FBQztBQUFBLElBQ3hDO0FBQUE7QUFBQSxJQUVBLGVBQWUsVUFBVSxPQUFPLCtCQUErQixhQUFhLENBQUMsQ0FBQztBQUFBLEVBQ2hGO0FBQ0Y7QUFHTyxTQUFTLGVBQWUsS0FBSztBQUNsQyxRQUFNLFlBQVksSUFBSSxLQUFLLEVBQUUsTUFBTSxLQUFLLEVBQUU7QUFDMUMsUUFBTSxhQUFhLFlBQVk7QUFLL0IsUUFBTSxxQkFBcUIsa0JBQWtCLEdBQUc7QUFDaEQsTUFBSSxvQkFBb0IsZUFBZSxtQkFBbUIsU0FBUztBQUNqRSxVQUFNLEtBQUs7QUFDWCxVQUFNLGFBQWEsR0FBRyxXQUFXLFlBQVk7QUFDN0MsVUFBTUEsWUFBVyxDQUFDLEdBQUcsR0FBRyxXQUFXLElBQUksT0FBSyxFQUFFLFlBQVksQ0FBQyxHQUFHLEdBQUcsR0FBRyxhQUFhLElBQUksT0FBSyxFQUFFLFlBQVksQ0FBQyxDQUFDO0FBQzFHLFVBQU1DLFlBQVcsQ0FBQyxHQUFHLElBQUksSUFBSUQsU0FBUSxDQUFDO0FBQ3RDLFdBQU87QUFBQSxNQUNMLFVBQW9CLElBQUksS0FBSztBQUFBLE1BQzdCO0FBQUEsTUFDQSxVQUFBQTtBQUFBLE1BQ0EsVUFBQUM7QUFBQSxNQUNBLFFBQW9CO0FBQUEsTUFDcEIsVUFBb0I7QUFBQSxNQUNwQixrQkFBb0I7QUFBQSxNQUNwQixnQkFBb0IsR0FBRztBQUFBLE1BQ3ZCLG9CQUFvQjtBQUFBLElBQ3RCO0FBQUEsRUFDRjtBQUlBLE1BQUksZUFBZSxJQUFJLEtBQUs7QUFDNUIsTUFBSSxtQkFBbUI7QUFFdkIsTUFBSSxZQUFZO0FBQ2QsVUFBTSxXQUFXLG9CQUFvQixHQUFHO0FBQ3hDLFFBQUksU0FBUyxVQUFVLEdBQUc7QUFDeEIscUJBQWUsU0FBUyxLQUFLLEdBQUc7QUFDaEMseUJBQW1CO0FBQUEsSUFDckI7QUFBQSxFQUdGO0FBRUEsTUFBSSxJQUFJLGFBQWEsWUFBWTtBQUdqQyxRQUFNLFlBQVksYUFBYSxZQUFZLEVBQ3hDLE1BQU0sS0FBSyxFQUNYLE9BQU8sT0FBSyxFQUFFLFNBQVMsQ0FBQyxFQUN4QixJQUFJLE9BQUssRUFBRSxRQUFRLFdBQVcsRUFBRSxDQUFDO0FBR3BDLFFBQU0sYUFBYSxDQUFDO0FBQ3BCLGFBQVcsQ0FBQyxLQUFLLFNBQVMsS0FBSyxVQUFVO0FBQ3ZDLFFBQUksRUFBRSxTQUFTLEdBQUcsR0FBRztBQUNuQixVQUFJLEVBQUUsUUFBUSxLQUFLLFNBQVM7QUFDNUIsaUJBQVcsS0FBSyxHQUFHLFVBQVUsTUFBTSxHQUFHLENBQUM7QUFBQSxJQUN6QztBQUFBLEVBQ0Y7QUFHQSxhQUFXLENBQUMsU0FBUyxPQUFPLEtBQUssb0JBQW9CO0FBQ25ELFFBQUksRUFBRSxTQUFTLE9BQU8sR0FBRztBQUN2QixpQkFBVyxLQUFLLEdBQUcsUUFBUSxNQUFNLEdBQUcsQ0FBQztBQUFBLElBQ3ZDO0FBQUEsRUFDRjtBQUdBLFFBQU0sU0FBUyxFQUFFLE1BQU0sS0FBSyxFQUFFLE9BQU8sT0FBSyxFQUFFLFNBQVMsS0FBSyxDQUFDLFVBQVUsSUFBSSxDQUFDLENBQUM7QUFDM0UsUUFBTSxVQUFVLE9BQU8sS0FBSyxHQUFHO0FBRS9CLFFBQU0sV0FBVyxDQUFDLEdBQUcsb0JBQUksSUFBSTtBQUFBLElBQzNCLEdBQUcsVUFBVSxPQUFPLE9BQUssRUFBRSxVQUFVLEtBQUssQ0FBQyxVQUFVLElBQUksQ0FBQyxDQUFDO0FBQUEsSUFDM0QsR0FBRyxPQUFPLE9BQU8sT0FBSyxFQUFFLFNBQVMsQ0FBQztBQUFBLEVBQ3BDLENBQUMsQ0FBQztBQUVGLFFBQU0sV0FBVyxDQUFDLEdBQUcsb0JBQUksSUFBSTtBQUFBLElBQzNCLEdBQUc7QUFBQSxJQUNILEdBQUcsV0FBVyxPQUFPLE9BQUssRUFBRSxTQUFTLEtBQUssQ0FBQyxVQUFVLElBQUksQ0FBQyxDQUFDO0FBQUEsRUFDN0QsQ0FBQyxDQUFDO0FBRUYsU0FBTztBQUFBLElBQ0wsVUFBbUIsSUFBSSxLQUFLO0FBQUEsSUFDNUIsWUFBbUI7QUFBQSxJQUNuQjtBQUFBLElBQ0E7QUFBQSxJQUNBLFFBQW1CLGFBQWEsWUFBWTtBQUFBLElBQzVDLFVBQW1CLFdBQVcsU0FBUztBQUFBLElBQ3ZDO0FBQUEsSUFDQSxnQkFBbUIsbUJBQW1CLGVBQWU7QUFBQSxFQUN2RDtBQUNGO0FBNkdBLFNBQVMsd0JBQXdCLGdCQUFnQjtBQUMvQyxRQUFNLE9BQU8sTUFBTSxlQUFlLFlBQVksSUFBSTtBQUNsRCxTQUFPLG1CQUFtQjtBQUFBLElBQU8sYUFDL0IsUUFBUSxNQUFNLEtBQUssT0FBSztBQUV0QixZQUFNLFVBQVUsRUFBRSxRQUFRLFNBQVMsTUFBTTtBQUN6QyxhQUFPLElBQUksT0FBTyxjQUFjLE9BQU8sY0FBYyxHQUFHLEVBQUUsS0FBSyxJQUFJO0FBQUEsSUFDckUsQ0FBQztBQUFBLEVBQ0g7QUFDRjtBQUdBLFNBQVMsVUFBVSxhQUFhLFVBQVUsT0FBTztBQUMvQyxRQUFNLE1BQU0sZUFBZSxXQUFXO0FBQ3RDLFNBQU87QUFBQSxJQUNMLEdBQUc7QUFBQTtBQUFBLElBRUgsaUJBQWlCLFNBQVM7QUFBQSxJQUMxQixnQkFBaUI7QUFBQTtBQUFBLElBRWpCLFVBQVUsQ0FBQyxHQUFHLG9CQUFJLElBQUksQ0FBQyxHQUFHLElBQUksVUFBVSxHQUFHLFNBQVMsUUFBUSxDQUFDLENBQUM7QUFBQSxFQUNoRTtBQUNGO0FBR0EsU0FBUyxvQkFBb0IsSUFBSTtBQUMvQixRQUFNLG9CQUFvQixJQUFJO0FBQUEsSUFDNUIsbUJBQW1CLFFBQVEsT0FBSyxFQUFFLEtBQUs7QUFBQSxFQUN6QztBQUNBLFNBQU8sR0FBRyxTQUFTO0FBQUEsSUFBTyxPQUN4QixDQUFDLGtCQUFrQixJQUFJLEVBQUUsWUFBWSxDQUFDLEtBQUssRUFBRSxVQUFVO0FBQUEsRUFDekQ7QUFDRjtBQUtPLFNBQVMsZUFBZSxJQUFJO0FBR2pDLFFBQU0sVUFBWSxHQUFHLFNBQVMsS0FBSyxHQUFHO0FBQ3RDLFFBQU0sV0FBWSx3QkFBd0IsT0FBTztBQUNqRCxRQUFNLFdBQVksb0JBQW9CLEVBQUU7QUFDeEMsUUFBTSxhQUFhLEdBQUc7QUFHdEIsUUFBTSxrQkFBa0IsU0FBUyxVQUFVLEtBQUs7QUFDaEQsTUFBSSxDQUFDLG1CQUFtQixTQUFTLFdBQVcsRUFBRyxRQUFPLENBQUMsRUFBRTtBQUV6RCxRQUFNLGFBQWEsQ0FBQztBQUNwQixRQUFNLE9BQWEsb0JBQUksSUFBSTtBQUUzQixXQUFTLE9BQU8sS0FBSyxPQUFPO0FBQzFCLFVBQU0sTUFBTSxJQUFJLEtBQUssRUFBRSxZQUFZO0FBQ25DLFFBQUksS0FBSyxJQUFJLEdBQUcsS0FBSyxDQUFDLElBQUs7QUFDM0IsU0FBSyxJQUFJLEdBQUc7QUFDWixlQUFXLEtBQUssVUFBVSxJQUFJLEtBQUssR0FBRyxJQUFJLEtBQUssQ0FBQztBQUFBLEVBQ2xEO0FBR0EsTUFBSSxTQUFTLFNBQVMsR0FBRztBQUN2QixXQUFPLFNBQVMsS0FBSyxHQUFHLEdBQUcsZUFBZTtBQUFBLEVBQzVDO0FBR0EsU0FBTyxHQUFHLFlBQVksV0FBVztBQUlqQyxRQUFNLGFBQWEsU0FBUyxNQUFNLEdBQUcsQ0FBQztBQUN0QyxhQUFXLFdBQVcsWUFBWTtBQUNoQyxVQUFNLGFBQWEsU0FBUyxNQUFNLEdBQUcsQ0FBQyxFQUFFLEtBQUssR0FBRztBQUNoRCxVQUFNLFdBQWEsUUFBUTtBQUMzQixVQUFNLFNBQWEsYUFDZixHQUFHLFVBQVUsSUFBSSxRQUFRLEtBQ3pCO0FBQ0osV0FBTyxRQUFRLGFBQWEsUUFBUSxLQUFLLEVBQUU7QUFBQSxFQUM3QztBQUdBLE1BQUksU0FBUyxTQUFTLEtBQUssU0FBUyxVQUFVLEdBQUc7QUFDL0MsVUFBTSxPQUFPLFNBQVMsTUFBTSxHQUFHLENBQUM7QUFDaEMsVUFBTSxZQUFZLFNBQVMsTUFBTSxHQUFHLENBQUMsRUFBRSxLQUFLLEdBQUc7QUFDL0M7QUFBQSxNQUNFLEdBQUcsU0FBUyxJQUFJLEtBQUssQ0FBQyxFQUFFLEtBQUssSUFBSSxLQUFLLENBQUMsRUFBRSxLQUFLO0FBQUEsTUFDOUMsU0FBUyxLQUFLLENBQUMsRUFBRSxLQUFLLElBQUksS0FBSyxDQUFDLEVBQUUsS0FBSztBQUFBLElBQ3pDO0FBQUEsRUFDRjtBQUdBLFNBQU8sV0FBVyxNQUFNLEdBQUcsQ0FBQztBQUM5QjtBQXpwQkEsSUFhTSxvQkE0QkEsMEJBcURBLG1CQXlCQSxxQkF1REEsVUFtREEsV0FZQSxvQkFtREEsc0JBMkJBLGVBS0EscUJBcUtBLG9CQXVMTztBQTVwQmI7QUFBQTtBQWFBLElBQU0scUJBQXFCO0FBQUEsTUFDekI7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLElBQ0Y7QUFHQSxJQUFNLDJCQUEyQixvQkFBSSxJQUFJO0FBQUE7QUFBQSxNQUV2QztBQUFBLE1BQVc7QUFBQSxNQUFZO0FBQUEsTUFBWTtBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsTUFBYTtBQUFBLE1BQ3JFO0FBQUEsTUFBYztBQUFBLE1BQWE7QUFBQSxNQUFhO0FBQUEsTUFBUztBQUFBLE1BQVc7QUFBQSxNQUFXO0FBQUEsTUFDdkU7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQWM7QUFBQSxNQUFZO0FBQUEsTUFBYztBQUFBLE1BQy9EO0FBQUEsTUFBWTtBQUFBLE1BQWM7QUFBQSxNQUFjO0FBQUEsTUFBZTtBQUFBLE1BQVc7QUFBQSxNQUNsRTtBQUFBLE1BQWU7QUFBQSxNQUFRO0FBQUEsTUFBYTtBQUFBLE1BQWM7QUFBQSxNQUFhO0FBQUEsTUFDL0Q7QUFBQSxNQUFnQjtBQUFBLE1BQVk7QUFBQSxNQUFnQjtBQUFBLE1BQWtCO0FBQUEsTUFDOUQ7QUFBQSxNQUFnQjtBQUFBLE1BQWdCO0FBQUEsTUFBa0I7QUFBQSxNQUNsRDtBQUFBLE1BQW9CO0FBQUEsTUFBZ0I7QUFBQSxNQUFlO0FBQUE7QUFBQSxNQUVuRDtBQUFBLE1BQWtCO0FBQUEsTUFBa0I7QUFBQSxNQUFrQjtBQUFBLE1BQ3REO0FBQUEsTUFBb0I7QUFBQSxNQUFjO0FBQUEsTUFBYTtBQUFBLE1BQWdCO0FBQUEsTUFDL0Q7QUFBQSxNQUFrQjtBQUFBLE1BQW1CO0FBQUEsTUFBbUI7QUFBQSxNQUN4RDtBQUFBLE1BQVk7QUFBQSxNQUFZO0FBQUEsTUFBZTtBQUFBLE1BQWE7QUFBQSxNQUNwRDtBQUFBLE1BQVE7QUFBQSxNQUFRO0FBQUEsTUFBTTtBQUFBLE1BQU07QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBTTtBQUFBLE1BQy9EO0FBQUEsTUFBMEI7QUFBQSxNQUFNO0FBQUEsTUFBbUI7QUFBQSxNQUNuRDtBQUFBLE1BQWdCO0FBQUEsTUFBd0I7QUFBQSxNQUN4QztBQUFBLE1BQVc7QUFBQSxNQUFVO0FBQUEsTUFBYTtBQUFBLE1BQVk7QUFBQSxNQUFVO0FBQUEsTUFDeEQ7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFpQjtBQUFBLE1BQzVDO0FBQUEsTUFBWTtBQUFBLE1BQVc7QUFBQSxNQUFZO0FBQUEsTUFBYztBQUFBO0FBQUEsTUFFakQ7QUFBQSxNQUF1QjtBQUFBLE1BQW1CO0FBQUEsTUFBZTtBQUFBLE1BQ3pEO0FBQUEsTUFBb0I7QUFBQSxNQUFxQjtBQUFBLE1BQVk7QUFBQSxNQUNyRDtBQUFBLE1BQThCO0FBQUEsTUFBZ0I7QUFBQSxNQUFlO0FBQUEsTUFDN0Q7QUFBQSxNQUFrQjtBQUFBLE1BQWtCO0FBQUEsTUFBYTtBQUFBLE1BQWU7QUFBQTtBQUFBLE1BRWhFO0FBQUEsTUFBUztBQUFBLE1BQVE7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQVc7QUFBQSxNQUNuRDtBQUFBLE1BQVc7QUFBQSxNQUFVO0FBQUEsTUFBVTtBQUFBLE1BQWdCO0FBQUEsTUFDL0M7QUFBQSxNQUFlO0FBQUEsTUFBWTtBQUFBLE1BQVM7QUFBQSxNQUNwQztBQUFBLE1BQVk7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQ25DO0FBQUEsTUFBaUI7QUFBQSxNQUFlO0FBQUEsTUFBa0I7QUFBQSxNQUNsRDtBQUFBLE1BQVk7QUFBQSxNQUFnQjtBQUFBLE1BQWE7QUFBQSxNQUN6QztBQUFBLE1BQVE7QUFBQSxNQUFVO0FBQUEsTUFBbUI7QUFBQSxNQUFZO0FBQUE7QUFBQSxNQUVqRDtBQUFBLE1BQWU7QUFBQSxNQUFXO0FBQUEsTUFBZTtBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsTUFDOUQ7QUFBQSxNQUFnQjtBQUFBLE1BQXFCO0FBQUEsTUFBZ0I7QUFBQTtBQUFBLE1BRXJEO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFBTTtBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFDN0Q7QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQVE7QUFBQSxNQUFPO0FBQUEsTUFBTTtBQUFBLE1BQU07QUFBQSxNQUFNO0FBQUEsTUFBTztBQUFBLE1BQVE7QUFBQSxNQUMvRDtBQUFBLE1BQU07QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQVM7QUFBQSxNQUFTO0FBQUEsTUFDNUQ7QUFBQSxNQUFPO0FBQUEsTUFBVTtBQUFBLE1BQVc7QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQVM7QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBO0FBQUEsTUFFakU7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFVO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFTO0FBQUEsTUFDaEU7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFVO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFDMUQ7QUFBQSxNQUFRO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFBTTtBQUFBLE1BQU07QUFBQSxNQUFRO0FBQUE7QUFBQSxNQUVqRDtBQUFBLE1BQVE7QUFBQSxNQUFRO0FBQUEsTUFBUTtBQUFBLE1BQVE7QUFBQSxNQUFVO0FBQUEsTUFBVTtBQUFBLE1BQVU7QUFBQSxNQUM5RDtBQUFBLE1BQWlCO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQVU7QUFBQSxNQUN2RDtBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQVE7QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxJQUNyRCxDQUFDO0FBR0QsSUFBTSxvQkFBb0Isb0JBQUksSUFBSTtBQUFBLE1BQ2hDO0FBQUEsTUFBSTtBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFBSztBQUFBLE1BQUs7QUFBQSxNQUFLO0FBQUEsTUFBSztBQUFBLE1BQU07QUFBQSxNQUFLO0FBQUEsTUFBSztBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFBSztBQUFBLE1BQ3JFO0FBQUEsTUFBSztBQUFBLE1BQU07QUFBQSxNQUFNO0FBQUEsTUFBTztBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFBTztBQUFBLE1BQUs7QUFBQSxNQUFPO0FBQUEsTUFBTTtBQUFBLE1BQU87QUFBQSxNQUNuRTtBQUFBLE1BQVE7QUFBQSxNQUFRO0FBQUEsTUFBSztBQUFBLE1BQU07QUFBQSxNQUFRO0FBQUEsTUFBTztBQUFBLE1BQVU7QUFBQSxNQUNwRDtBQUFBLE1BQU07QUFBQSxNQUFRO0FBQUEsTUFBUztBQUFBLE1BQVU7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQVU7QUFBQSxNQUNsRTtBQUFBLE1BQVk7QUFBQSxNQUFjO0FBQUEsTUFBUTtBQUFBLE1BQU07QUFBQSxNQUFPO0FBQUEsTUFBVTtBQUFBLE1BQ3pEO0FBQUEsTUFBWTtBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFDbkU7QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFRO0FBQUEsTUFBTTtBQUFBLE1BQU07QUFBQSxNQUFVO0FBQUEsTUFBWTtBQUFBLE1BQy9EO0FBQUEsTUFBUTtBQUFBLE1BQU07QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFBTTtBQUFBLE1BQU87QUFBQSxNQUFTO0FBQUEsTUFDaEU7QUFBQSxNQUFRO0FBQUEsTUFBTztBQUFBLE1BQU87QUFBQSxNQUFLO0FBQUEsTUFBTTtBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFBTztBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFBTTtBQUFBLE1BQ3BFO0FBQUEsTUFBTztBQUFBLE1BQVE7QUFBQSxNQUFRO0FBQUEsTUFBYztBQUFBLE1BQWU7QUFBQSxNQUNwRDtBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQVc7QUFBQSxNQUFZO0FBQUEsTUFDeEQ7QUFBQSxNQUFTO0FBQUEsTUFBVTtBQUFBLE1BQVc7QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQVE7QUFBQSxNQUFTO0FBQUEsTUFBVTtBQUFBLE1BQ3hFO0FBQUEsTUFBUTtBQUFBLE1BQVU7QUFBQSxNQUFRO0FBQUEsTUFBVTtBQUFBLE1BQVM7QUFBQSxNQUFVO0FBQUEsTUFDdkQ7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQU87QUFBQSxNQUFRO0FBQUEsTUFBVTtBQUFBLE1BQWE7QUFBQSxNQUM1RDtBQUFBLE1BQVc7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQVk7QUFBQSxNQUFZO0FBQUEsTUFDMUQ7QUFBQSxNQUFXO0FBQUEsTUFBYTtBQUFBLE1BQVM7QUFBQSxNQUFVO0FBQUEsTUFBVTtBQUFBLE1BQ3JEO0FBQUEsTUFBUTtBQUFBLE1BQVM7QUFBQSxNQUFTO0FBQUEsTUFBVTtBQUFBLE1BQWdCO0FBQUEsTUFDcEQ7QUFBQSxNQUFRO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFVO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUFVO0FBQUEsTUFDcEU7QUFBQSxNQUFPO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFRO0FBQUEsTUFBUTtBQUFBLE1BQVM7QUFBQSxNQUFRO0FBQUEsSUFDekQsQ0FBQztBQUtELElBQU0sc0JBQXNCO0FBdUQ1QixJQUFNLFdBQVcsb0JBQUksSUFBSTtBQUFBO0FBQUEsTUFFdkIsQ0FBQyxrQkFBb0IsMkNBQTJDO0FBQUEsTUFDaEUsQ0FBQyxtQkFBb0IsMkNBQTJDO0FBQUEsTUFDaEUsQ0FBQyxhQUFvQiwyQ0FBMkM7QUFBQSxNQUNoRSxDQUFDLFVBQW9CLG1EQUFtRDtBQUFBLE1BQ3hFLENBQUMsWUFBb0IsdURBQXVEO0FBQUEsTUFDNUUsQ0FBQyxVQUFvQixnREFBZ0Q7QUFBQSxNQUNyRSxDQUFDLGFBQW9CLDZEQUE2RDtBQUFBLE1BQ2xGLENBQUMsY0FBb0IseURBQXlEO0FBQUEsTUFDOUUsQ0FBQyxlQUFvQiwrQ0FBK0M7QUFBQSxNQUNwRSxDQUFDLFVBQW9CLDREQUE0RDtBQUFBLE1BQ2pGLENBQUMsV0FBb0IsZ0RBQWdEO0FBQUEsTUFDckUsQ0FBQyxhQUFvQiw4REFBOEQ7QUFBQSxNQUNuRixDQUFDLGdCQUFvQixrREFBa0Q7QUFBQSxNQUN2RSxDQUFDLFlBQW9CLGlFQUFpRTtBQUFBLE1BQ3RGLENBQUMsZUFBb0IsNENBQTRDO0FBQUEsTUFDakUsQ0FBQyxXQUFvQiwwREFBMEQ7QUFBQSxNQUMvRSxDQUFDLGVBQW9CLHFEQUFxRDtBQUFBLE1BQzFFLENBQUMsZUFBb0Isd0RBQXdEO0FBQUEsTUFDN0UsQ0FBQyxhQUFvQixpRUFBaUU7QUFBQSxNQUN0RixDQUFDLFlBQW9CLHlEQUF5RDtBQUFBLE1BQzlFLENBQUMsZUFBb0IsZ0VBQWdFO0FBQUEsTUFDckYsQ0FBQyxZQUFvQixzREFBc0Q7QUFBQSxNQUMzRSxDQUFDLFlBQW9CLHFEQUFxRDtBQUFBLE1BQzFFLENBQUMsY0FBb0Isd0RBQXdEO0FBQUEsTUFDN0UsQ0FBQyxhQUFvQix3REFBd0Q7QUFBQSxNQUM3RSxDQUFDLGNBQW9CLDhDQUE4QztBQUFBLE1BQ25FLENBQUMsU0FBb0IsK0NBQStDO0FBQUEsTUFDcEUsQ0FBQyxlQUFvQiw2REFBNkQ7QUFBQTtBQUFBLE1BRWxGLENBQUMsZUFBb0IsdURBQXVEO0FBQUEsTUFDNUUsQ0FBQyxhQUFvQix5REFBeUQ7QUFBQSxNQUM5RSxDQUFDLFlBQW9CLDJEQUEyRDtBQUFBO0FBQUEsTUFFaEYsQ0FBQyxPQUFvQiw2REFBNkQ7QUFBQSxNQUNsRixDQUFDLE1BQW9CLG9EQUFvRDtBQUFBLE1BQ3pFLENBQUMsUUFBb0IsNERBQTREO0FBQUEsTUFDakYsQ0FBQyxRQUFvQiwyREFBMkQ7QUFBQSxNQUNoRixDQUFDLE9BQW9CLDhEQUE4RDtBQUFBLE1BQ25GLENBQUMsT0FBb0IsbURBQW1EO0FBQUEsTUFDeEUsQ0FBQyxPQUFvQiwwQ0FBMEM7QUFBQTtBQUFBLE1BRS9ELENBQUMscUJBQW9CLHNFQUFzRTtBQUFBLE1BQzNGLENBQUMsZUFBb0IsaUVBQWlFO0FBQUEsTUFDdEYsQ0FBQyxjQUFvQix1REFBdUQ7QUFBQSxNQUM1RSxDQUFDLGlCQUFvQix5REFBeUQ7QUFBQSxNQUM5RSxDQUFDLGFBQW9CLGtEQUFrRDtBQUFBLElBQ3pFLENBQUM7QUFHRCxJQUFNLFlBQVksb0JBQUksSUFBSTtBQUFBLE1BQ3hCO0FBQUEsTUFBSTtBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFBSztBQUFBLE1BQUs7QUFBQSxNQUFLO0FBQUEsTUFBSztBQUFBLE1BQU07QUFBQSxNQUFLO0FBQUEsTUFBSztBQUFBLE1BQ25EO0FBQUEsTUFBTTtBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFBSztBQUFBLE1BQU07QUFBQSxNQUFNO0FBQUEsTUFBTztBQUFBLE1BQUs7QUFBQSxNQUFNO0FBQUEsTUFDcEQ7QUFBQSxNQUFLO0FBQUEsTUFBTztBQUFBLE1BQU07QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQVE7QUFBQSxNQUFRO0FBQUEsTUFBSztBQUFBLE1BQ3JEO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFVO0FBQUEsTUFBUTtBQUFBLE1BQVE7QUFBQSxNQUFVO0FBQUEsTUFDbkQ7QUFBQSxNQUFTO0FBQUEsTUFBVTtBQUFBLE1BQU87QUFBQSxNQUFNO0FBQUEsTUFBUTtBQUFBLE1BQVE7QUFBQSxNQUNoRDtBQUFBLE1BQU07QUFBQSxNQUFRO0FBQUEsTUFBUztBQUFBLE1BQVU7QUFBQSxNQUFZO0FBQUEsTUFDN0M7QUFBQSxNQUFRO0FBQUEsTUFBVTtBQUFBLE1BQVc7QUFBQSxNQUFXO0FBQUEsTUFDeEM7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQWM7QUFBQSxNQUFTO0FBQUEsSUFDL0MsQ0FBQztBQUdELElBQU0scUJBQXFCLG9CQUFJLElBQUk7QUFBQSxNQUNqQyxDQUFDLFVBQWdCLG9EQUFvRDtBQUFBLE1BQ3JFLENBQUMsWUFBZ0IsMERBQTBEO0FBQUEsTUFDM0UsQ0FBQyxnQkFBZ0IsMkRBQTJEO0FBQUEsTUFDNUUsQ0FBQyxhQUFnQiwyREFBMkQ7QUFBQSxNQUM1RSxDQUFDLFFBQWdCLDZDQUE2QztBQUFBLE1BQzlELENBQUMsV0FBZ0IsK0NBQStDO0FBQUEsTUFDaEUsQ0FBQyxjQUFnQixtREFBbUQ7QUFBQSxNQUNwRSxDQUFDLFNBQWdCLHVEQUF1RDtBQUFBLE1BQ3hFLENBQUMsVUFBZ0IsNENBQTRDO0FBQUEsTUFDN0QsQ0FBQyxTQUFnQixvREFBb0Q7QUFBQSxNQUNyRSxDQUFDLGFBQWdCLDREQUE0RDtBQUFBLE1BQzdFLENBQUMsYUFBZ0IsMERBQTBEO0FBQUEsTUFDM0UsQ0FBQyxXQUFnQiw2REFBNkQ7QUFBQSxJQUNoRixDQUFDO0FBcUNELElBQU0sdUJBQXVCLElBQUksSUFBSTtBQUFBO0FBQUEsTUFFbkMsR0FBRztBQUFBLFFBQUM7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFRO0FBQUEsUUFBTztBQUFBLFFBQU07QUFBQSxRQUFNO0FBQUEsUUFBTztBQUFBLFFBQU07QUFBQSxRQUM3RDtBQUFBLFFBQU87QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQU87QUFBQSxRQUFNO0FBQUEsUUFBTTtBQUFBLFFBQU07QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQy9EO0FBQUEsUUFBTTtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQVE7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQ3JEO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBUztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFDNUM7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFDMUQ7QUFBQSxRQUFPO0FBQUEsUUFBUztBQUFBLFFBQU87QUFBQSxRQUFRO0FBQUEsUUFBTTtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsTUFDdkQsRUFBRSxJQUFJLE9BQUssQ0FBQyxHQUFHLFVBQVUsQ0FBQztBQUFBO0FBQUEsTUFFMUIsR0FBRztBQUFBLFFBQUM7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFVO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFDaEU7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFBVTtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQ25FO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTTtBQUFBLFFBQU07QUFBQSxRQUFNO0FBQUEsUUFBTztBQUFBLFFBQzlDO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFVO0FBQUEsUUFDdkQ7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQU87QUFBQSxRQUMzQztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxNQUNoQyxFQUFFLElBQUksT0FBSyxDQUFDLEdBQUcsUUFBUSxDQUFDO0FBQUE7QUFBQSxNQUV4QixHQUFHO0FBQUEsUUFBQztBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUN4RDtBQUFBLFFBQVU7QUFBQSxRQUFVO0FBQUEsUUFBVTtBQUFBLFFBQVU7QUFBQSxRQUFVO0FBQUEsUUFDbEQ7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFPO0FBQUEsUUFDbkQ7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFDckQ7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsTUFDaEMsRUFBRSxJQUFJLE9BQUssQ0FBQyxHQUFHLGFBQWEsQ0FBQztBQUFBLElBQy9CLENBQUM7QUFHRCxJQUFNLGdCQUFnQjtBQUFBLE1BQ3BCLFVBQWE7QUFBQSxNQUNiLFFBQWE7QUFBQSxNQUNiLGFBQWE7QUFBQSxJQUNmO0FBQ0EsSUFBTSxzQkFBc0I7QUFxSzVCLElBQU0scUJBQXFCO0FBQUEsTUFDekI7QUFBQSxRQUNFLE9BQU87QUFBQSxRQUNQLE9BQU87QUFBQSxVQUFDO0FBQUEsVUFBb0I7QUFBQSxVQUFRO0FBQUEsVUFBUTtBQUFBLFVBQVE7QUFBQSxVQUFPO0FBQUEsVUFDbEQ7QUFBQSxVQUFNO0FBQUEsVUFBTztBQUFBLFVBQU87QUFBQSxVQUFXO0FBQUEsVUFBYztBQUFBLFVBQVE7QUFBQSxVQUNyRDtBQUFBLFVBQW9CO0FBQUEsVUFBWTtBQUFBLFVBQWE7QUFBQSxRQUFjO0FBQUEsTUFDdEU7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQWM7QUFBQSxVQUFtQjtBQUFBLFVBQTBCO0FBQUEsVUFDMUQ7QUFBQSxVQUFlO0FBQUEsVUFBYTtBQUFBLFVBQWtCO0FBQUEsVUFBTTtBQUFBLFVBQ3BEO0FBQUEsVUFBYztBQUFBLFVBQVc7QUFBQSxVQUF1QjtBQUFBLFVBQU07QUFBQSxRQUFvQjtBQUFBLE1BQ3JGO0FBQUEsTUFDQTtBQUFBLFFBQ0UsT0FBTztBQUFBLFFBQ1AsT0FBTztBQUFBLFVBQUM7QUFBQSxVQUFZO0FBQUEsVUFBVTtBQUFBLFVBQVE7QUFBQSxVQUFNO0FBQUEsVUFBZTtBQUFBLFVBQU07QUFBQSxVQUN4RDtBQUFBLFVBQW1CO0FBQUEsVUFBd0I7QUFBQSxVQUMzQztBQUFBLFVBQW9CO0FBQUEsVUFBaUI7QUFBQSxVQUFRO0FBQUEsUUFBSztBQUFBLE1BQzdEO0FBQUEsTUFDQTtBQUFBLFFBQ0UsT0FBTztBQUFBLFFBQ1AsT0FBTztBQUFBLFVBQUM7QUFBQSxVQUFZO0FBQUEsVUFBYTtBQUFBLFVBQVM7QUFBQSxVQUFNO0FBQUEsVUFBTztBQUFBLFVBQU07QUFBQSxVQUNwRDtBQUFBLFVBQVk7QUFBQSxVQUFzQjtBQUFBLFFBQWlCO0FBQUEsTUFDOUQ7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQVk7QUFBQSxVQUFlO0FBQUEsVUFBTztBQUFBLFVBQU07QUFBQSxVQUFPO0FBQUEsVUFDOUM7QUFBQSxVQUFPO0FBQUEsVUFBcUI7QUFBQSxVQUFhO0FBQUEsUUFBcUI7QUFBQSxNQUN6RTtBQUFBLE1BQ0E7QUFBQSxRQUNFLE9BQU87QUFBQSxRQUNQLE9BQU87QUFBQSxVQUFDO0FBQUEsVUFBVztBQUFBLFVBQWU7QUFBQSxVQUFLO0FBQUEsVUFBSztBQUFBLFVBQW9CO0FBQUEsVUFDdkQ7QUFBQSxVQUFNO0FBQUEsVUFBdUI7QUFBQSxVQUFXO0FBQUEsUUFBZTtBQUFBLE1BQ2xFO0FBQUEsTUFDQTtBQUFBLFFBQ0UsT0FBTztBQUFBLFFBQ1AsT0FBTztBQUFBLFVBQUM7QUFBQSxVQUFPO0FBQUEsVUFBWTtBQUFBLFVBQWdCO0FBQUEsVUFBUTtBQUFBLFVBQVE7QUFBQSxVQUNsRDtBQUFBLFVBQW9CO0FBQUEsVUFBOEI7QUFBQSxRQUFLO0FBQUEsTUFDbEU7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQU87QUFBQSxVQUFNO0FBQUEsVUFBTztBQUFBLFVBQWU7QUFBQSxVQUFlO0FBQUEsVUFBTTtBQUFBLFVBQ3ZEO0FBQUEsVUFBa0I7QUFBQSxVQUFzQjtBQUFBLFVBQXlCO0FBQUEsVUFDakU7QUFBQSxVQUFPO0FBQUEsVUFBa0I7QUFBQSxRQUFjO0FBQUEsTUFDbEQ7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQTRCO0FBQUEsVUFBZTtBQUFBLFVBQzFDO0FBQUEsVUFBZ0I7QUFBQSxVQUFxQjtBQUFBLFVBQ3JDO0FBQUEsVUFBWTtBQUFBLFVBQWE7QUFBQSxVQUFjO0FBQUEsVUFBYTtBQUFBLFFBQW1CO0FBQUEsTUFDbEY7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQU87QUFBQSxVQUFNO0FBQUEsVUFBTztBQUFBLFVBQW1CO0FBQUEsVUFBTztBQUFBLFVBQU07QUFBQSxVQUNuRDtBQUFBLFVBQVk7QUFBQSxVQUFvQjtBQUFBLFVBQU07QUFBQSxRQUF3QjtBQUFBLE1BQ3pFO0FBQUEsTUFDQTtBQUFBLFFBQ0UsT0FBTztBQUFBLFFBQ1AsT0FBTztBQUFBLFVBQUM7QUFBQSxVQUFPO0FBQUEsVUFBTTtBQUFBLFVBQU07QUFBQSxVQUFNO0FBQUEsVUFBTTtBQUFBLFVBQU07QUFBQSxVQUFNO0FBQUEsVUFDMUM7QUFBQSxVQUFnQjtBQUFBLFFBQW1CO0FBQUEsTUFDOUM7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQWE7QUFBQSxVQUFZO0FBQUEsVUFBWTtBQUFBLFVBQVk7QUFBQSxVQUNoRDtBQUFBLFVBQWU7QUFBQSxVQUFhO0FBQUEsVUFBVztBQUFBLFVBQVk7QUFBQSxVQUNuRDtBQUFBLFVBQW1CO0FBQUEsVUFBVztBQUFBLFVBQWU7QUFBQSxRQUFRO0FBQUEsTUFDaEU7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQWdCO0FBQUEsVUFBZ0I7QUFBQSxVQUFhO0FBQUEsVUFBWTtBQUFBLFVBQ3hEO0FBQUEsVUFBZTtBQUFBLFVBQWlCO0FBQUEsVUFBVztBQUFBLFVBQVU7QUFBQSxRQUFZO0FBQUEsTUFDNUU7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQWtCO0FBQUEsVUFBa0I7QUFBQSxVQUFhO0FBQUEsVUFDaEQ7QUFBQSxVQUFhO0FBQUEsVUFBUztBQUFBLFVBQVM7QUFBQSxVQUFpQjtBQUFBLFVBQ2hEO0FBQUEsVUFBWTtBQUFBLFVBQVk7QUFBQSxRQUFNO0FBQUEsTUFDekM7QUFBQSxNQUNBO0FBQUEsUUFDRSxPQUFPO0FBQUEsUUFDUCxPQUFPO0FBQUEsVUFBQztBQUFBLFVBQXFCO0FBQUEsVUFBVTtBQUFBLFVBQWE7QUFBQSxVQUFrQjtBQUFBLFVBQzdEO0FBQUEsVUFBUTtBQUFBLFVBQU87QUFBQSxVQUFhO0FBQUEsVUFBYztBQUFBLFVBQVk7QUFBQSxVQUN0RDtBQUFBLFVBQVc7QUFBQSxVQUFVO0FBQUEsUUFBb0I7QUFBQSxNQUNwRDtBQUFBLElBQ0Y7QUFtR08sSUFBTSxlQUFlO0FBQUEsTUFDMUIsaUJBQW1CO0FBQUEsTUFDbkIsb0JBQW9CO0FBQUEsTUFDcEIsa0JBQW1CO0FBQUEsTUFDbkIsZ0JBQW1CO0FBQUEsTUFDbkIsaUJBQW1CO0FBQUEsTUFDbkIsV0FBbUI7QUFBQSxJQUNyQjtBQUFBO0FBQUE7OztBQzFtQk8sU0FBUyxjQUFjLE1BQU07QUFDbEMsUUFBTSxLQUFLLFFBQVEsSUFBSSxZQUFZO0FBQ25DLGFBQVcsS0FBSyxhQUFhO0FBQzNCLFFBQUksRUFBRSxRQUFRLEtBQUssQ0FBQyxFQUFHLFFBQU8sRUFBRSxXQUFXLEVBQUUsTUFBTSxPQUFPLEVBQUUsTUFBTTtBQUFBLEVBQ3BFO0FBQ0EsU0FBTyxFQUFFLFdBQVcsU0FBUyxPQUFPLElBQUk7QUFDMUM7QUFFTyxTQUFTLGVBQWUsTUFBTTtBQUNuQyxRQUFNLEtBQUssUUFBUSxJQUFJLFlBQVk7QUFDbkMsYUFBVyxLQUFLLFNBQVM7QUFDdkIsUUFBSSxFQUFFLFFBQVEsS0FBSyxDQUFDLEVBQUcsUUFBTyxFQUFFO0FBQUEsRUFDbEM7QUFDQSxTQUFPO0FBQ1Q7QUFFTyxTQUFTLHVCQUF1QixTQUFTO0FBQzlDLFFBQU0sS0FBSyxXQUFXLElBQUksWUFBWSxFQUFFLEtBQUs7QUFDN0MsYUFBVyxLQUFLLHNCQUFzQjtBQUNwQyxRQUFJLEVBQUUsU0FBUyxDQUFDLEVBQUcsUUFBTztBQUFBLEVBQzVCO0FBQ0EsYUFBVyxLQUFLLHdCQUF3QjtBQUN0QyxRQUFJLEVBQUUsU0FBUyxDQUFDLEVBQUcsUUFBTztBQUFBLEVBQzVCO0FBQ0EsU0FBTztBQUNUO0FBbEZBLElBQ00sYUFjQSxTQVdBLHNCQWVBLHdCQTRDTyxnQkFDQTtBQXRGYjtBQUFBO0FBQ0EsSUFBTSxjQUFjO0FBQUEsTUFDbEIsRUFBRSxTQUFTLGdCQUF1QyxNQUFNLGlCQUErQixPQUFPLElBQUk7QUFBQSxNQUNsRyxFQUFFLFNBQVMsdUJBQXVDLE1BQU0scUJBQStCLE9BQU8sSUFBSTtBQUFBLE1BQ2xHLEVBQUUsU0FBUyxnRkFBZ0YsTUFBTSxPQUFPLE9BQU8sSUFBSTtBQUFBLE1BQ25ILEVBQUUsU0FBUyxlQUF1QyxNQUFNLGdCQUErQixPQUFPLElBQUk7QUFBQSxNQUNsRyxFQUFFLFNBQVMsaUJBQXVDLE1BQU0sZ0JBQStCLE9BQU8sSUFBSTtBQUFBLE1BQ2xHLEVBQUUsU0FBUyw0QkFBdUMsTUFBTSxlQUErQixPQUFPLElBQUk7QUFBQSxNQUNsRyxFQUFFLFNBQVMsZ0RBQWdELE1BQU0sWUFBcUIsT0FBTyxJQUFJO0FBQUEsTUFDakcsRUFBRSxTQUFTLHNFQUFzRSxNQUFNLGdCQUFnQixPQUFPLElBQUk7QUFBQSxNQUNsSCxFQUFFLFNBQVMsNEVBQTRFLE1BQU0seUJBQXlCLE9BQU8sSUFBSTtBQUFBLE1BQ2pJLEVBQUUsU0FBUyxrRUFBa0UsTUFBTSxxQkFBcUIsT0FBTyxJQUFJO0FBQUEsTUFDbkgsRUFBRSxTQUFTLG9FQUFvRSxNQUFNLHFCQUFxQixPQUFPLElBQUk7QUFBQSxJQUN2SDtBQUVBLElBQU0sVUFBVTtBQUFBLE1BQ2QsRUFBRSxTQUFTLHlFQUE0RSxRQUFRLGVBQWU7QUFBQSxNQUM5RyxFQUFFLFNBQVMsbUZBQW1GLFFBQVEsZ0JBQWdCO0FBQUEsTUFDdEgsRUFBRSxTQUFTLDhFQUE4RSxRQUFRLGlCQUFpQjtBQUFBLE1BQ2xILEVBQUUsU0FBUyxzRkFBc0YsUUFBUSxnQkFBZ0I7QUFBQSxNQUN6SCxFQUFFLFNBQVMsd0VBQTRFLFFBQVEsbUJBQW1CO0FBQUEsTUFDbEgsRUFBRSxTQUFTLGtIQUFrSCxRQUFRLGVBQWU7QUFBQSxNQUNwSixFQUFFLFNBQVMsdUZBQXVGLFFBQVEsVUFBVTtBQUFBLElBQ3RIO0FBR0EsSUFBTSx1QkFBdUIsb0JBQUksSUFBSTtBQUFBLE1BQ25DO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFPO0FBQUEsTUFBa0M7QUFBQSxNQUFPO0FBQUEsTUFBVTtBQUFBLE1BQzVFO0FBQUEsTUFBTTtBQUFBLE1BQThCO0FBQUEsTUFBYztBQUFBLE1BQ2xEO0FBQUEsTUFBTTtBQUFBLE1BQWE7QUFBQSxNQUFnQjtBQUFBLE1BQW1CO0FBQUEsTUFBUTtBQUFBLE1BQzlEO0FBQUEsTUFBcUI7QUFBQSxNQUF5QjtBQUFBLE1BQzlDO0FBQUEsTUFBK0I7QUFBQSxNQUMvQjtBQUFBLE1BQVE7QUFBQSxNQUF1QjtBQUFBLE1BQy9CO0FBQUEsTUFBZ0I7QUFBQSxNQUNoQjtBQUFBLE1BQWtDO0FBQUEsTUFDbEM7QUFBQSxNQUFlO0FBQUEsTUFBcUI7QUFBQSxNQUNwQztBQUFBLE1BQWdCO0FBQUEsTUFBK0I7QUFBQSxNQUMvQztBQUFBLE1BQXlCO0FBQUEsTUFDekI7QUFBQSxNQUF5QztBQUFBLElBQzNDLENBQUM7QUFFRCxJQUFNLHlCQUF5QixvQkFBSSxJQUFJO0FBQUEsTUFDckM7QUFBQSxNQUFXO0FBQUEsTUFBcUI7QUFBQSxNQUE0QjtBQUFBLE1BQzVEO0FBQUEsTUFBWTtBQUFBLE1BQVk7QUFBQSxNQUN4QjtBQUFBLE1BQ0E7QUFBQSxNQUE4QjtBQUFBLE1BQXdCO0FBQUEsTUFDdEQ7QUFBQSxNQUEyQjtBQUFBLE1BQXlCO0FBQUEsTUFDcEQ7QUFBQSxNQUFzQztBQUFBLE1BQ3RDO0FBQUEsTUFBc0M7QUFBQSxNQUFxQjtBQUFBLE1BQzNEO0FBQUEsTUFBNEM7QUFBQSxNQUM1QztBQUFBLE1BQThCO0FBQUEsTUFBc0I7QUFBQSxNQUNwRDtBQUFBLE1BQTBCO0FBQUEsTUFBaUI7QUFBQSxNQUFlO0FBQUEsTUFDMUQ7QUFBQSxNQUFjO0FBQUEsTUFBUztBQUFBLE1BQWU7QUFBQSxNQUFjO0FBQUEsTUFDcEQ7QUFBQSxNQUErQjtBQUFBLE1BQy9CO0FBQUEsSUFDRixDQUFDO0FBOEJNLElBQU0saUJBQWlCLEVBQUUsR0FBRyxHQUFLLEdBQUcsTUFBTSxHQUFHLEtBQUssR0FBRyxLQUFLO0FBQzFELElBQU0sZ0JBQWlCLEVBQUUsTUFBTSxHQUFLLFFBQVEsS0FBSyxLQUFLLElBQUk7QUFBQTtBQUFBOzs7QUM5RGpFLFNBQVMsYUFBYSxNQUFNO0FBQzFCLE1BQUksQ0FBQyxRQUFRLFFBQVEsRUFBRyxRQUFPO0FBQy9CLFFBQU0sTUFBTSxlQUFlO0FBQzNCLE1BQUksT0FBTyxFQUFJLFFBQU87QUFDdEIsTUFBSSxPQUFPLEVBQUksUUFBTztBQUN0QixNQUFJLE9BQU8sRUFBSSxRQUFPO0FBQ3RCLE1BQUksT0FBTyxHQUFJLFFBQU87QUFDdEIsTUFBSSxPQUFPLEdBQUksUUFBTztBQUN0QixTQUFPO0FBQ1Q7QUFFQSxTQUFTLGNBQWMsT0FBTztBQUM1QixNQUFJLENBQUMsU0FBUyxTQUFTLEVBQUcsUUFBTztBQUNqQyxTQUFPLEtBQUssSUFBSSxHQUFLLEtBQUssTUFBTSxLQUFLLElBQUksS0FBSyxNQUFNLEdBQUksQ0FBQztBQUMzRDtBQUdPLFNBQVMsa0JBQWtCO0FBQUEsRUFDaEM7QUFBQSxFQUNBO0FBQUEsRUFDQTtBQUFBLEVBQ0E7QUFBQSxFQUNBO0FBQUEsRUFDQTtBQUFBLEVBQ0E7QUFBQSxFQUNBO0FBQUEsRUFDQSxjQUFnQjtBQUFBLEVBQ2hCLGFBQWdCO0FBQUEsRUFDaEIsZ0JBQWdCO0FBQUE7QUFDbEIsR0FBRztBQUNELFFBQU0sWUFBWSxLQUFLLElBQUksR0FBSyxLQUFLLElBQUksR0FBRyxrQkFBa0IsQ0FBQyxDQUFDO0FBQ2hFLFFBQU0sV0FBWSxlQUFlLEtBQUssS0FBYztBQUNwRCxRQUFNLFVBQVksY0FBYyxjQUFjLEtBQU07QUFDcEQsUUFBTSxVQUFZLGFBQWEsSUFBSTtBQUNuQyxRQUFNLE9BQVksY0FBYyxTQUFTO0FBQ3pDLFFBQU0sV0FBWSxhQUFhLE1BQU0sS0FBZTtBQUVwRCxRQUFNLFVBQ0osWUFBWSxNQUNaLFdBQVksTUFDWixPQUFZLE9BQ1osVUFBWSxNQUNaLFVBQVksT0FDWCxXQUFXLEtBQU87QUFFckIsTUFBSSxRQUFRLEtBQUssTUFBTSxLQUFLLElBQUksSUFBSSxLQUFLLElBQUksR0FBRyxVQUFVLEdBQUcsQ0FBQyxDQUFDO0FBRy9ELFdBQVM7QUFHVCxRQUFNLGdCQUFnQixlQUFlLGFBQWE7QUFDbEQsV0FBUyxXQUFXLGFBQWEsS0FBSyxXQUFXLE9BQU87QUFHeEQsTUFBSSxZQUFhLFVBQVMsZ0JBQWdCO0FBQzFDLE1BQUksV0FBYSxVQUFTLGdCQUFnQjtBQUUxQyxTQUFPLEtBQUssSUFBSSxLQUFLLEtBQUs7QUFDNUI7QUFHTyxTQUFTLHFCQUFxQixhQUFhLGNBQWMsSUFBSSxJQUFJO0FBQ3RFLFFBQU0sU0FBUyxvQkFBSSxJQUFJO0FBRXZCLFdBQVMsUUFBUSxNQUFNLFFBQVE7QUFDN0IsU0FBSyxRQUFRLENBQUMsS0FBSyxTQUFTO0FBQzFCLFlBQU0sS0FBSyxJQUFJLE9BQU8sSUFBSTtBQUMxQixZQUFNLFdBQVcsT0FBTyxJQUFJLEVBQUUsS0FBSyxFQUFFLE9BQU8sR0FBRyxJQUFJO0FBQ25ELGVBQVMsU0FBUyxVQUFVLEtBQUssSUFBSSxPQUFPO0FBQzVDLGVBQVMsTUFBTTtBQUNmLGFBQU8sSUFBSSxJQUFJLFFBQVE7QUFBQSxJQUN6QixDQUFDO0FBQUEsRUFDSDtBQUVBLFVBQVEsYUFBYyxHQUFHO0FBQ3pCLFVBQVEsY0FBYyxHQUFHO0FBRXpCLFNBQU8sQ0FBQyxHQUFHLE9BQU8sT0FBTyxDQUFDLEVBQ3ZCLEtBQUssQ0FBQyxHQUFHLE1BQU0sRUFBRSxRQUFRLEVBQUUsS0FBSyxFQUNoQyxJQUFJLENBQUMsRUFBRSxLQUFLLE1BQU0sT0FBTyxFQUFFLEdBQUcsS0FBSyxXQUFXLE1BQU0sRUFBRTtBQUMzRDtBQUdPLFNBQVMsZ0JBQWdCLEtBQUssZUFBZTtBQUNsRCxNQUFJLENBQUMsZUFBZSxPQUFRLFFBQU87QUFDbkMsUUFBTSxNQUFXLElBQUksV0FBVztBQUNoQyxRQUFNLFNBQVksSUFBSSxTQUFZLElBQUksWUFBWTtBQUNsRCxRQUFNLFlBQVksSUFBSSxZQUFZLElBQUksWUFBWTtBQUVsRCxRQUFNLGVBQWUsY0FBYyxPQUFPLE9BQUssTUFBTSxTQUFTLENBQUMsQ0FBQyxFQUFFO0FBQ2xFLE1BQUksZ0JBQWdCLEtBQUssS0FBSyxjQUFjLFNBQVMsR0FBRyxFQUFHLFFBQU87QUFDbEUsTUFBSSxjQUFjLEtBQUssT0FBSyxTQUFTLFNBQVMsQ0FBQyxDQUFDLEVBQVksUUFBTztBQUNuRSxTQUFPO0FBQ1Q7QUFPTyxTQUFTLG1CQUFtQixPQUFPLGVBQWU7QUFDdkQsTUFBSSxDQUFDLGVBQWUsT0FBUSxRQUFPO0FBRW5DLFFBQU0sTUFBTSxjQUFjLElBQUksT0FBSyxFQUFFLFlBQVksQ0FBQztBQUdsRCxRQUFNLE1BQU0sTUFBTSxnQkFBZ0IsSUFBSSxZQUFZO0FBQ2xELFFBQU0sYUFBYSxPQUFPLGtCQUFrQixPQUFPLFlBQ2hDLE9BQU8sb0JBQW9CLE9BQU87QUFFckQsUUFBTSxTQUFZLE1BQU0sU0FBWSxJQUFJLFlBQVk7QUFDcEQsUUFBTSxZQUFZLE1BQU0sWUFBWSxJQUFJLFlBQVk7QUFDcEQsUUFBTSxvQkFBb0IsSUFBSSxLQUFLLE9BQUssTUFBTSxTQUFTLENBQUMsS0FBSyxTQUFTLFNBQVMsQ0FBQyxDQUFDO0FBRWpGLE1BQUksWUFBWTtBQUVkLFdBQU8sb0JBQW9CLElBQUk7QUFBQSxFQUNqQztBQUVBLE1BQUksa0JBQW1CLFFBQU87QUFHOUIsUUFBTSxnQkFBZ0I7QUFBQSxJQUNwQixHQUFJLE1BQU0sY0FBYyxDQUFDO0FBQUEsSUFDekIsR0FBSSxNQUFNLFlBQWMsQ0FBQztBQUFBLEVBQzNCLEVBQUUsS0FBSyxHQUFHLEVBQUUsWUFBWTtBQUV4QixNQUNFLElBQUksS0FBSyxPQUFLLGNBQWMsU0FBUyxDQUFDLENBQUMsS0FDdkMsTUFBTSxpQkFDTixNQUFNLGFBQ04sUUFBTztBQUVULFNBQU87QUFDVDtBQVFPLFNBQVMsV0FBVyxRQUFRO0FBQ2pDLFNBQU8sQ0FBQyxHQUFHLE1BQU0sRUFBRSxLQUFLLENBQUMsR0FBRyxNQUFNO0FBQ2hDLFVBQU0sS0FBSyxFQUFFLFNBQVM7QUFDdEIsVUFBTSxLQUFLLEVBQUUsU0FBUztBQUN0QixRQUFJLE9BQU8sR0FBSSxRQUFPLEtBQUs7QUFDM0IsUUFBSSxFQUFFLFVBQWdCLEVBQUUsTUFBYSxRQUFPLEVBQUUsUUFBYyxFQUFFO0FBQzlELFFBQUksRUFBRSxjQUFnQixFQUFFLFVBQWEsUUFBTyxFQUFFLFlBQWMsRUFBRTtBQUM5RCxTQUFLLEVBQUUsUUFBUSxRQUFRLEVBQUUsUUFBUSxHQUFJLFNBQVEsRUFBRSxRQUFRLE1BQU0sRUFBRSxRQUFRO0FBQ3ZFLFlBQVEsRUFBRSxTQUFTLElBQUksY0FBYyxFQUFFLFNBQVMsRUFBRTtBQUFBLEVBQ3BELENBQUM7QUFDSDtBQUdPLFNBQVMsb0JBQW9CLE9BQU8sVUFBVTtBQUNuRCxNQUFJLENBQUMsVUFBVSxPQUFRLFFBQU87QUFDOUIsUUFBTSxPQUFPO0FBQUEsSUFDWCxNQUFNLFNBQVk7QUFBQSxJQUNsQixNQUFNLFlBQVk7QUFBQSxJQUNsQixHQUFJLE1BQU0sY0FBYyxDQUFDO0FBQUEsSUFDekIsR0FBSSxNQUFNLFlBQWMsQ0FBQztBQUFBLEVBQzNCLEVBQUUsS0FBSyxHQUFHLEVBQUUsWUFBWTtBQUV4QixRQUFNLFVBQVUsU0FBUyxPQUFPLE9BQUssS0FBSyxTQUFTLEVBQUUsWUFBWSxDQUFDLENBQUMsRUFBRTtBQUNyRSxTQUFPLFVBQVUsU0FBUztBQUM1QjtBQUtPLFNBQVMsc0JBQXNCLE9BQU8sVUFBVSxZQUFZLE1BQU07QUFDdkUsTUFBSSxDQUFDLFVBQVUsT0FBUSxRQUFPO0FBQzlCLFFBQU0sU0FBUyxNQUFNLFNBQVMsSUFBSSxZQUFZO0FBQzlDLE1BQUksU0FBUyxLQUFLLE9BQUssTUFBTSxTQUFTLEVBQUUsWUFBWSxDQUFDLENBQUMsRUFBRyxRQUFPO0FBQ2hFLFNBQU8sb0JBQW9CLE9BQU8sUUFBUSxLQUFLO0FBQ2pEO0FBY08sU0FBUyxxQkFBcUIsT0FBTyxZQUFZO0FBQ3RELE1BQUksQ0FBQyxNQUFNLE9BQVEsUUFBTztBQUMxQixRQUFNLFlBQVk7QUFDbEIsUUFBTSxhQUFhLEtBQUssS0FBSyxNQUFNLFNBQVMsU0FBUztBQUVyRCxRQUFNLGFBQWEsQ0FBQztBQUNwQixRQUFNLFNBQWEsQ0FBQztBQUNwQixRQUFNLFdBQWEsQ0FBQztBQUVwQixhQUFXLEtBQUssT0FBTztBQUNyQixVQUFNLElBQUksRUFBRSxjQUFjO0FBQzFCLGVBQVcsQ0FBQyxLQUFLLFdBQVcsQ0FBQyxLQUFLLEtBQUs7QUFDdkMsUUFBSSxXQUFXLENBQUMsS0FBSyxZQUFZO0FBQy9CLGFBQU8sS0FBSyxDQUFDO0FBQUEsSUFDZixPQUFPO0FBQ0wsZUFBUyxLQUFLLENBQUM7QUFBQSxJQUNqQjtBQUFBLEVBQ0Y7QUFHQSxRQUFNLFlBQVksSUFBSSxJQUFJLE9BQU8sSUFBSSxPQUFLLEVBQUUsRUFBRSxDQUFDO0FBQy9DLFFBQU0sUUFBUSxjQUFjLENBQUMsR0FBRyxPQUFPLE9BQUssQ0FBQyxVQUFVLElBQUksRUFBRSxFQUFFLEtBQUssQ0FBQyxTQUFTLEtBQUssT0FBSyxFQUFFLE9BQU8sRUFBRSxFQUFFLENBQUM7QUFFdEcsYUFBVyxhQUFhLE1BQU07QUFDNUIsUUFBSSxPQUFPLFVBQVUsTUFBTSxPQUFRO0FBQ25DLFdBQU8sS0FBSyxTQUFTO0FBQUEsRUFDdkI7QUFHQSxTQUFPLE9BQU8sS0FBSyxDQUFDLEdBQUcsT0FBTyxFQUFFLGFBQWEsTUFBTSxFQUFFLGFBQWEsRUFBRTtBQUN0RTtBQXJQQSxJQUdNLGNBR0EsWUFhQSxpQkErSU87QUFsS2I7QUFBQTtBQUEwTztBQUMxTztBQUVBLElBQU0sZ0JBQWUsb0JBQUksS0FBSyxHQUFFLFlBQVk7QUFHNUMsSUFBTSxhQUFhO0FBQUEsTUFDakIsYUFBcUI7QUFBQSxNQUNyQixrQkFBcUI7QUFBQSxNQUNyQixpQkFBcUI7QUFBQSxNQUNyQixxQkFBcUI7QUFBQSxNQUNyQixPQUFxQjtBQUFBLE1BQ3JCLFdBQXFCO0FBQUEsTUFDckIsZ0JBQXFCO0FBQUEsTUFDckIsVUFBc0I7QUFBQSxNQUN0QixTQUFxQjtBQUFBLElBQ3ZCO0FBR0EsSUFBTSxrQkFBa0I7QUFBQSxNQUN0QixXQUFXO0FBQUEsTUFDWCxVQUFXO0FBQUEsSUFDYjtBQTRJTyxJQUFNLGtCQUFrQixFQUFFLEdBQUcsSUFBSSxHQUFHLElBQUksR0FBRyxFQUFFO0FBQUE7QUFBQTs7O0FDNUo3QyxTQUFTLFVBQVUsSUFBSSxRQUFRLElBQUksV0FBVyxLQUFRO0FBQzNELFFBQU0sTUFBUSxLQUFLLElBQUk7QUFDdkIsUUFBTSxTQUFTLFFBQVEsSUFBSSxFQUFFLEtBQUssQ0FBQyxHQUFHLE9BQU8sT0FBSyxNQUFNLElBQUksUUFBUTtBQUNwRSxRQUFNLEtBQUssR0FBRztBQUNkLFVBQVEsSUFBSSxJQUFJLEtBQUs7QUFHckIsTUFBSSxRQUFRLE9BQU8sS0FBTTtBQUN2QixlQUFXLENBQUMsS0FBSyxHQUFHLEtBQUssU0FBUztBQUNoQyxVQUFJLElBQUksTUFBTSxPQUFLLE1BQU0sS0FBSyxRQUFRLEVBQUcsU0FBUSxPQUFPLEdBQUc7QUFBQSxJQUM3RDtBQUFBLEVBQ0Y7QUFFQSxTQUFPO0FBQUEsSUFDTCxTQUFXLE1BQU0sVUFBVTtBQUFBLElBQzNCLFdBQVcsS0FBSyxJQUFJLEdBQUcsUUFBUSxNQUFNLE1BQU07QUFBQSxJQUMzQyxPQUFXLE1BQU0sQ0FBQyxJQUFJO0FBQUEsRUFDeEI7QUFDRjtBQUtPLFNBQVMsVUFBVSxLQUFLO0FBQzdCLFFBQU0sUUFBUSxNQUFNLElBQUksR0FBRztBQUMzQixNQUFJLENBQUMsTUFBTyxRQUFPO0FBQ25CLE1BQUksS0FBSyxJQUFJLElBQUksTUFBTSxXQUFXO0FBQUUsVUFBTSxPQUFPLEdBQUc7QUFBRyxXQUFPO0FBQUEsRUFBTTtBQUNwRSxTQUFPLE1BQU07QUFDZjtBQUVPLFNBQVMsVUFBVSxLQUFLLE1BQU0sUUFBUSxNQUFTO0FBQ3BELFFBQU0sSUFBSSxLQUFLLEVBQUUsTUFBTSxXQUFXLEtBQUssSUFBSSxJQUFJLE1BQU0sQ0FBQztBQUV0RCxNQUFJLE1BQU0sT0FBTyxLQUFLO0FBQ3BCLFVBQU0sTUFBTSxLQUFLLElBQUk7QUFDckIsZUFBVyxDQUFDLEdBQUcsQ0FBQyxLQUFLLE9BQU87QUFDMUIsVUFBSSxNQUFNLEVBQUUsVUFBVyxPQUFNLE9BQU8sQ0FBQztBQUFBLElBQ3ZDO0FBQUEsRUFDRjtBQUNGO0FBN0NBLElBSU0sU0F1QkE7QUEzQk47QUFBQTtBQUlBLElBQU0sVUFBVSxvQkFBSSxJQUFJO0FBdUJ4QixJQUFNLFFBQVEsb0JBQUksSUFBSTtBQUFBO0FBQUE7OztBQ3hCdEIsU0FBUyxJQUFJLE9BQU8sU0FBUyxPQUFPLENBQUMsR0FBRztBQUN0QyxRQUFNLFFBQVE7QUFBQSxJQUNaLEtBQUksb0JBQUksS0FBSyxHQUFFLFlBQVk7QUFBQSxJQUMzQjtBQUFBLElBQ0EsS0FBSztBQUFBLElBQ0wsR0FBRztBQUFBLEVBQ0w7QUFDQSxNQUFJLFVBQVUsU0FBUztBQUNyQixZQUFRLE1BQU0sS0FBSyxVQUFVLEtBQUssQ0FBQztBQUFBLEVBQ3JDLE9BQU87QUFDTCxZQUFRLElBQUksS0FBSyxVQUFVLEtBQUssQ0FBQztBQUFBLEVBQ25DO0FBQ0Y7QUFVTyxTQUFTLGFBQWE7QUFDM0IsUUFBTSxRQUFRLEtBQUssSUFBSTtBQUN2QixTQUFPLE1BQU0sS0FBSyxJQUFJLElBQUk7QUFDNUI7QUE1QkEsSUFpQmE7QUFqQmI7QUFBQTtBQWlCTyxJQUFNLFNBQVM7QUFBQSxNQUNwQixNQUFPLENBQUMsS0FBSyxTQUFTLElBQUksUUFBUyxLQUFLLElBQUk7QUFBQSxNQUM1QyxNQUFPLENBQUMsS0FBSyxTQUFTLElBQUksUUFBUyxLQUFLLElBQUk7QUFBQSxNQUM1QyxPQUFPLENBQUMsS0FBSyxTQUFTLElBQUksU0FBUyxLQUFLLElBQUk7QUFBQSxNQUM1QyxPQUFPLENBQUMsS0FBSyxTQUFTO0FBQUUsWUFBSSxRQUFRLElBQUksY0FBYyxRQUFTLEtBQUksU0FBUyxLQUFLLElBQUk7QUFBQSxNQUFHO0FBQUEsSUFDMUY7QUFBQTtBQUFBOzs7QUNwQkEsZUFBZSxlQUFlLEtBQUssT0FBTyxDQUFDLEdBQUcsVUFBVSxHQUFHO0FBQ3pELE1BQUk7QUFDSixXQUFTLElBQUksR0FBRyxJQUFJLFNBQVMsS0FBSztBQUNoQyxRQUFJO0FBQ0YsWUFBTSxhQUFhLElBQUksZ0JBQWdCO0FBRXZDLFlBQU0sTUFBTSxXQUFXLE1BQU0sV0FBVyxNQUFNLEdBQUcsS0FBSyxXQUFXLEdBQUs7QUFDdEUsWUFBTSxNQUFNLE1BQU0sTUFBTSxLQUFLLEVBQUUsR0FBRyxNQUFNLFFBQVEsV0FBVyxPQUFPLENBQUM7QUFDbkUsbUJBQWEsR0FBRztBQUNoQixVQUFJLElBQUksV0FBVyxLQUFLO0FBRXRCLGNBQU0sSUFBSSxNQUFNLG1CQUFtQixJQUFJLE1BQU0sR0FBRyxFQUFFLE1BQU0sR0FBRSxDQUFDLEVBQUUsS0FBSyxHQUFHLENBQUMsRUFBRTtBQUFBLE1BQzFFO0FBQ0EsVUFBSSxDQUFDLElBQUksR0FBSSxPQUFNLElBQUksTUFBTSxRQUFRLElBQUksTUFBTSxFQUFFO0FBQ2pELGFBQU87QUFBQSxJQUNULFNBQVMsS0FBSztBQUNaLGdCQUFVO0FBRVYsVUFBSSxJQUFJLFVBQVUsS0FBSyxDQUFDLElBQUksUUFBUSxXQUFXLE1BQU0sRUFBRyxPQUFNLE1BQU0sT0FBTyxJQUFJLEVBQUU7QUFBQSxJQUNuRjtBQUFBLEVBQ0Y7QUFDQSxRQUFNO0FBQ1I7QUFFQSxTQUFTLE1BQU0sSUFBSTtBQUNqQixTQUFPLElBQUksUUFBUSxPQUFLLFdBQVcsR0FBRyxFQUFFLENBQUM7QUFDM0M7QUFFQSxTQUFTLFlBQVk7QUFDbkIsUUFBTSxJQUFJLENBQUM7QUFDWCxNQUFJLFFBQVEsSUFBSSwwQkFBMEI7QUFDeEMsTUFBRSxXQUFXLElBQUksUUFBUSxJQUFJO0FBQUEsRUFDL0I7QUFDQSxTQUFPO0FBQ1Q7QUFNQSxlQUFzQixZQUFZLE9BQU8sYUFBYSxLQUFLO0FBRXpELFFBQU0sWUFBWSxHQUFHLFdBQVcsK0JBQStCLG1CQUFtQixLQUFLLENBQUMsV0FBVyxVQUFVLCtCQUErQixVQUFVO0FBQ3RKLFFBQU0sWUFBYSxNQUFNLGVBQWUsV0FBVyxFQUFFLFNBQVMsSUFBTyxDQUFDO0FBQ3RFLFFBQU0sYUFBYSxNQUFNLFVBQVUsS0FBSztBQUN4QyxRQUFNLE1BQU0sV0FBVyxlQUFlLFVBQVUsQ0FBQztBQUNqRCxNQUFJLENBQUMsSUFBSSxPQUFRLFFBQU8sQ0FBQztBQUd6QixRQUFNLGFBQWMsR0FBRyxXQUFXLDhCQUE4QixJQUFJLEtBQUssR0FBRyxDQUFDLGdCQUFnQixVQUFVO0FBQ3ZHLFFBQU0sYUFBYyxNQUFNLGVBQWUsWUFBWSxFQUFFLFNBQVMsSUFBTyxDQUFDO0FBQ3hFLFFBQU0sY0FBYyxNQUFNLFdBQVcsS0FBSztBQUUxQyxRQUFNLGNBQWUsQ0FBQztBQUN0QixRQUFNLFlBQWUsQ0FBQztBQUN0QixRQUFNLFVBQWUsQ0FBQztBQUN0QixRQUFNLGVBQWUsQ0FBQztBQUl0QixNQUFJO0FBQ0YsVUFBTSxZQUFZLEdBQUcsV0FBVyw0QkFBNEIsSUFBSSxLQUFLLEdBQUcsQ0FBQyxnQ0FBZ0MsVUFBVTtBQUNuSCxVQUFNLFVBQVksT0FBTyxNQUFNLGVBQWUsV0FBVyxFQUFFLFNBQVMsS0FBTyxDQUFDLEdBQUcsS0FBSztBQUNwRixVQUFNQyxhQUFZLE1BQU0sZ0JBQWdCO0FBQ3hDLFVBQU0sU0FBWSxJQUFJQSxXQUFVLEVBQUUsZ0JBQWdCLFNBQVMsVUFBVTtBQUVyRSxVQUFNLFNBQVUsQ0FBQyxJQUFJLFFBQVMsR0FBRyxxQkFBcUIsR0FBRztBQUN6RCxVQUFNLFVBQVUsQ0FBQyxJQUFJLFFBQVMsR0FBRyxxQkFBcUIsR0FBRyxFQUFFLENBQUMsR0FBRyxhQUFhLEtBQUssS0FBSztBQUN0RixVQUFNLFFBQVUsQ0FBQyxhQUFhLE1BQU0sS0FBSyxFQUFFLFFBQVEsU0FBUyxPQUFPLEdBQUcsQ0FBQyxHQUFHLE1BQU0sU0FBUyxDQUFDLENBQUM7QUFFM0YsVUFBTSxXQUFXLE1BQU0sT0FBTyxxQkFBcUIsZUFBZSxDQUFDO0FBQ25FLGVBQVcsV0FBVyxVQUFVO0FBQzlCLFlBQU0sT0FBTyxRQUFRLFNBQVMsTUFBTTtBQUNwQyxVQUFJLENBQUMsS0FBTTtBQUVYLFlBQU0sY0FBYyxNQUFNLE9BQU8sU0FBUyxjQUFjLENBQUM7QUFDekQsWUFBTSxRQUFRLFlBQVksSUFBSSxRQUFNO0FBQ2xDLGNBQU0sUUFBUSxHQUFHLGFBQWEsT0FBTztBQUNyQyxjQUFNLE9BQVEsR0FBRyxZQUFZLEtBQUs7QUFDbEMsZUFBTyxRQUFRLEdBQUcsS0FBSyxLQUFLLElBQUksS0FBSztBQUFBLE1BQ3ZDLENBQUMsRUFBRSxPQUFPLE9BQU87QUFDakIsVUFBSSxNQUFNLE9BQVEsYUFBWSxJQUFJLElBQUksTUFBTSxLQUFLLEdBQUc7QUFFcEQsZ0JBQVUsSUFBSSxJQUFJLE1BQU0sT0FBTyxTQUFTLFFBQVEsQ0FBQyxFQUFFLE1BQU0sR0FBRyxDQUFDLEVBQUUsSUFBSSxPQUFLO0FBQ3RFLGNBQU0sT0FBTyxRQUFRLEdBQUcsVUFBVTtBQUNsQyxjQUFNLE9BQU8sUUFBUSxHQUFHLFVBQVU7QUFDbEMsZUFBTyxPQUFPLEdBQUcsSUFBSSxJQUFJLElBQUksS0FBSztBQUFBLE1BQ3BDLENBQUMsRUFBRSxPQUFPLE9BQU87QUFFakIsWUFBTSxXQUFXLFFBQVEsU0FBUyxNQUFNLEtBQUssUUFBUSxTQUFTLGFBQWE7QUFDM0UsVUFBSSxTQUFVLFNBQVEsSUFBSSxJQUFJLFNBQVMsTUFBTSxHQUFHLENBQUM7QUFFakQsbUJBQWEsSUFBSSxJQUFJLE1BQU0sT0FBTyxTQUFTLGdCQUFnQixDQUFDLEVBQ3pELElBQUksUUFBTSxHQUFHLFlBQVksS0FBSyxDQUFDLEVBQy9CLE9BQU8sT0FBTyxFQUNkLE1BQU0sR0FBRyxFQUFFO0FBQUEsSUFDaEI7QUFBQSxFQUNGLFNBQVMsR0FBRztBQUFBLEVBRVo7QUFFQSxRQUFNLFVBQVUsQ0FBQztBQUNqQixhQUFXLE1BQU0sS0FBSztBQUNwQixVQUFNLE1BQU0sWUFBWSxTQUFTLEVBQUU7QUFDbkMsUUFBSSxDQUFDLElBQUs7QUFFVixRQUFJLE1BQU07QUFDVixlQUFXLE9BQVEsSUFBSSxjQUFjLENBQUMsR0FBSTtBQUN4QyxXQUFLLElBQUksVUFBVSxJQUFJLFlBQVksTUFBTSxPQUFPO0FBQzlDLGNBQU0sT0FBTyxJQUFJLFNBQVMsSUFBSSxLQUFLO0FBQ25DLFlBQUksSUFBSSxXQUFXLEtBQUssS0FBSyxDQUFDLElBQUksU0FBUyxHQUFHLEtBQUssSUFBSSxTQUFTLEdBQUc7QUFBRSxnQkFBTTtBQUFLO0FBQUEsUUFBTztBQUFBLE1BQ3pGO0FBQUEsSUFDRjtBQUdBLFVBQU0saUJBQWlCLFVBQVUsRUFBRSxNQUNoQyxJQUFJLFdBQVcsQ0FBQyxHQUFHLE1BQU0sR0FBRyxDQUFDLEVBQUUsSUFBSSxPQUFLO0FBQ3ZDLFlBQU0sT0FBTyxFQUFFLFFBQVE7QUFDdkIsYUFBTztBQUFBLElBQ1QsQ0FBQyxFQUFFLE9BQU8sT0FBTztBQUVuQixZQUFRLEtBQUs7QUFBQSxNQUNYO0FBQUEsTUFDQSxNQUFNO0FBQUEsTUFDTjtBQUFBLE1BQ0EsVUFBWSxZQUFZLEVBQUUsS0FBTTtBQUFBLE1BQ2hDLFNBQVk7QUFBQSxNQUNaLE1BQVksUUFBUSxFQUFFLEtBQVUsSUFBSSxTQUFTLE1BQU0sR0FBRyxDQUFDLEtBQUs7QUFBQSxNQUM1RCxXQUFZLGFBQWEsRUFBRSxLQUFLLENBQUM7QUFBQSxJQUNuQyxDQUFDO0FBQUEsRUFDSDtBQUVBLFNBQU87QUFDVDtBQUdBLGVBQXNCLGNBQWMsT0FBTyxPQUFPLEtBQUssU0FBUyxHQUFHO0FBQ2pFLFFBQU0sTUFBTSx3Q0FBd0MsbUJBQW1CLEtBQUssQ0FBQyxTQUFTLElBQUksV0FBVyxNQUFNO0FBQzNHLFFBQU0sTUFBTyxNQUFNLGVBQWUsS0FBSyxFQUFFLFNBQVMsSUFBTyxDQUFDO0FBQzFELFFBQU0sT0FBTyxNQUFNLElBQUksS0FBSztBQUM1QixTQUFPLEtBQUssU0FBUyxTQUFTLENBQUM7QUFDakM7QUFHQSxlQUFzQixtQkFBbUIsT0FBTyxPQUFPLElBQUk7QUFDekQsUUFBTSxNQUFNLHdDQUF3QyxtQkFBbUIsS0FBSyxDQUFDLFNBQVMsSUFBSTtBQUMxRixNQUFJO0FBQ0YsVUFBTSxNQUFPLE1BQU0sZUFBZSxLQUFLLEVBQUUsU0FBUyxLQUFPLENBQUM7QUFDMUQsVUFBTSxPQUFPLE1BQU0sSUFBSSxLQUFLO0FBQzVCLFlBQVEsS0FBSyxTQUFTLFNBQVMsQ0FBQyxHQUFHLElBQUksV0FBUyxFQUFFLEdBQUcsTUFBTSxlQUFlLGVBQWUsRUFBRTtBQUFBLEVBQzdGLFNBQVMsR0FBRztBQUFFLFdBQU8sQ0FBQztBQUFBLEVBQUc7QUFDM0I7QUFLQSxlQUFzQixjQUFjLE9BQU8sVUFBVSxLQUFLLE9BQU8sR0FBRztBQUNsRSxRQUFNLFNBQVM7QUFDZixRQUFNLFNBQVM7QUFDZixRQUFNLE1BQU0sR0FBRyxhQUFhLGlCQUFpQixtQkFBbUIsS0FBSyxDQUFDLFdBQVcsbUJBQW1CLE1BQU0sQ0FBQyxhQUFhLE9BQU8sU0FBUyxJQUFJLFdBQVcsTUFBTTtBQUM3SixRQUFNLE1BQU8sTUFBTSxlQUFlLEtBQUssRUFBRSxTQUFTLElBQU8sQ0FBQztBQUMxRCxRQUFNLE9BQU8sTUFBTSxJQUFJLEtBQUs7QUFDNUIsU0FBTyxLQUFLLFdBQVcsQ0FBQztBQUMxQjtBQUdBLGVBQXNCLG1CQUFtQixPQUFPLFVBQVUsSUFBSTtBQUM1RCxRQUFNLFNBQVM7QUFDZixRQUFNLFNBQVM7QUFDZixNQUFJO0FBQ0YsVUFBTSxNQUFNLEdBQUcsYUFBYSxpQkFBaUIsbUJBQW1CLEtBQUssQ0FBQyxXQUFXLG1CQUFtQixNQUFNLENBQUMsYUFBYSxPQUFPLGtCQUFrQixNQUFNO0FBQ3ZKLFVBQU0sTUFBTyxNQUFNLGVBQWUsS0FBSyxFQUFFLFNBQVMsS0FBTyxDQUFDO0FBQzFELFVBQU0sT0FBTyxNQUFNLElBQUksS0FBSztBQUM1QixZQUFRLEtBQUssV0FBVyxDQUFDLEdBQUcsSUFBSSxRQUFNLEVBQUUsR0FBRyxHQUFHLGVBQWUsZUFBZSxFQUFFO0FBQUEsRUFDaEYsU0FBUyxHQUFHO0FBQUUsV0FBTyxDQUFDO0FBQUEsRUFBRztBQUMzQjtBQUdBLGVBQXNCLHFCQUFxQixPQUFPLFFBQVEsS0FBSyxTQUFTLEdBQUc7QUFDekUsUUFBTSxTQUFTO0FBQ2YsUUFBTSxNQUFNLCtEQUErRCxtQkFBbUIsS0FBSyxDQUFDLFVBQVUsS0FBSyxXQUFXLE1BQU0sV0FBVyxNQUFNO0FBQ3JKLFFBQU0sTUFBTyxNQUFNLGVBQWUsS0FBSyxFQUFFLFNBQVMsVUFBVSxHQUFHLFNBQVMsSUFBTyxDQUFDO0FBQ2hGLFFBQU0sT0FBTyxNQUFNLElBQUksS0FBSztBQUM1QixTQUFPLEtBQUssUUFBUSxDQUFDO0FBQ3ZCO0FBSUEsZUFBc0IseUJBQXlCLEtBQUssT0FBTyxNQUFNO0FBRS9ELE1BQUksS0FBSztBQUNQLFFBQUk7QUFDRixZQUFNLE1BQU0sc0RBQXNELG1CQUFtQixHQUFHLENBQUM7QUFDekYsWUFBTSxNQUFPLE1BQU0sZUFBZSxLQUFLLEVBQUUsU0FBUyxVQUFVLEdBQUcsU0FBUyxJQUFNLENBQUM7QUFDL0UsWUFBTSxPQUFPLE1BQU0sSUFBSSxLQUFLO0FBQzVCLFVBQUksTUFBTSxRQUFTLFFBQU8sS0FBSztBQUFBLElBQ2pDLFNBQVMsR0FBRztBQUFBLElBQUM7QUFBQSxFQUNmO0FBR0EsTUFBSSxPQUFPO0FBQ1QsUUFBSTtBQUNGLFlBQU0sSUFBSSxtQkFBbUIsTUFBTSxNQUFNLEdBQUcsR0FBRyxDQUFDO0FBQ2hELFlBQU0sTUFBTSwrREFBK0QsQ0FBQztBQUM1RSxZQUFNLE1BQU8sTUFBTSxlQUFlLEtBQUssRUFBRSxTQUFTLFVBQVUsR0FBRyxTQUFTLElBQU0sQ0FBQztBQUMvRSxZQUFNLE9BQU8sTUFBTSxJQUFJLEtBQUs7QUFDNUIsWUFBTSxPQUFPLEtBQUssUUFBUSxDQUFDLEdBQUcsS0FBSyxPQUFLO0FBQ3RDLGNBQU0sYUFBYSxFQUFFLE9BQU8sWUFBWSxFQUFFLEtBQUssTUFBTSxNQUFNLFlBQVksRUFBRSxLQUFLO0FBQzlFLGNBQU0sWUFBYSxDQUFDLFFBQVEsQ0FBQyxFQUFFLFFBQVEsS0FBSyxJQUFJLEVBQUUsT0FBTyxJQUFJLEtBQUs7QUFDbEUsZUFBTyxjQUFjO0FBQUEsTUFDdkIsQ0FBQztBQUNELFVBQUksS0FBSyxRQUFTLFFBQU8sSUFBSTtBQUFBLElBQy9CLFNBQVMsR0FBRztBQUFBLElBQUM7QUFBQSxFQUNmO0FBRUEsU0FBTztBQUNUO0FBR0EsZUFBc0IsZ0JBQWdCLFNBQVMsUUFBUSxJQUFJO0FBQ3pELE1BQUksQ0FBQyxRQUFTLFFBQU8sQ0FBQztBQUN0QixNQUFJO0FBQ0YsVUFBTSxTQUFTO0FBQ2YsVUFBTSxNQUFNLGtEQUFrRCxPQUFPLHFCQUFxQixLQUFLLFdBQVcsTUFBTTtBQUNoSCxVQUFNLE1BQU8sTUFBTSxlQUFlLEtBQUssRUFBRSxTQUFTLFVBQVUsR0FBRyxTQUFTLEtBQU8sQ0FBQztBQUNoRixVQUFNLE9BQU8sTUFBTSxJQUFJLEtBQUs7QUFDNUIsWUFBUSxLQUFLLFFBQVEsQ0FBQyxHQUFHLElBQUksUUFBTTtBQUFBLE1BQ2pDLEdBQUcsRUFBRTtBQUFBLE1BQ0wsZUFBZTtBQUFBLE1BQ2YsZUFBZTtBQUFBLElBQ2pCLEVBQUUsRUFBRSxPQUFPLE9BQUssR0FBRyxPQUFPO0FBQUEsRUFDNUIsU0FBUyxHQUFHO0FBQUUsV0FBTyxDQUFDO0FBQUEsRUFBRztBQUMzQjtBQUdBLGVBQXNCLGVBQWUsU0FBUyxRQUFRLElBQUk7QUFDeEQsTUFBSSxDQUFDLFFBQVMsUUFBTyxDQUFDO0FBQ3RCLE1BQUk7QUFDRixVQUFNLFNBQVM7QUFDZixVQUFNLE1BQU0sa0RBQWtELE9BQU8sb0JBQW9CLEtBQUssV0FBVyxNQUFNO0FBQy9HLFVBQU0sTUFBTyxNQUFNLGVBQWUsS0FBSyxFQUFFLFNBQVMsVUFBVSxHQUFHLFNBQVMsS0FBTyxDQUFDO0FBQ2hGLFVBQU0sT0FBTyxNQUFNLElBQUksS0FBSztBQUM1QixZQUFRLEtBQUssUUFBUSxDQUFDLEdBQUcsSUFBSSxRQUFNO0FBQUEsTUFDakMsR0FBRyxFQUFFO0FBQUEsTUFDTCxjQUFjO0FBQUEsTUFDZCxlQUFlO0FBQUEsSUFDakIsRUFBRSxFQUFFLE9BQU8sT0FBSyxHQUFHLE9BQU87QUFBQSxFQUM1QixTQUFTLEdBQUc7QUFBRSxXQUFPLENBQUM7QUFBQSxFQUFHO0FBQzNCO0FBNEJBLGVBQXNCLG9CQUFvQixPQUFPLGFBQWEsSUFBSTtBQUNoRSxNQUFJO0FBQ0YsVUFBTSxNQUFNLHdEQUF3RCxtQkFBbUIsS0FBSyxDQUFDLGFBQWEsVUFBVTtBQUNwSCxVQUFNLE1BQU8sTUFBTSxlQUFlLEtBQUssRUFBRSxTQUFTLEtBQU8sQ0FBQztBQUMxRCxVQUFNLE9BQU8sTUFBTSxJQUFJLEtBQUs7QUFDNUIsWUFBUSxLQUFLLFdBQVcsQ0FBQyxHQUFHLElBQUksUUFBTTtBQUFBLE1BQ3BDLEdBQUc7QUFBQSxNQUNILGVBQWU7QUFBQSxJQUNqQixFQUFFO0FBQUEsRUFDSixTQUFTLEdBQUc7QUFBRSxXQUFPLENBQUM7QUFBQSxFQUFHO0FBQzNCO0FBR0EsZUFBc0IsYUFBYSxPQUFPLE9BQU8sSUFBSTtBQUNuRCxNQUFJLENBQUMsUUFBUSxJQUFJLGFBQWMsUUFBTyxDQUFDO0FBQ3ZDLE1BQUk7QUFDRixVQUFNLE1BQU87QUFDYixVQUFNLE9BQU87QUFBQSxNQUNYLE9BQU8sRUFBRSxjQUFjLEVBQUUsT0FBTyxRQUFRLENBQUMsU0FBUyxZQUFZLFFBQVEsRUFBRSxFQUFFO0FBQUEsTUFDMUU7QUFBQSxNQUNBLFNBQVMsQ0FBQyxXQUFVLFNBQVEsWUFBVyxZQUFXLGtCQUFpQixnQkFBZSxZQUFZO0FBQUEsSUFDaEc7QUFDQSxVQUFNLE1BQU0sTUFBTSxlQUFlLEtBQUs7QUFBQSxNQUNwQyxRQUFTO0FBQUEsTUFDVCxTQUFTLEVBQUUsaUJBQWlCLFVBQVUsUUFBUSxJQUFJLFlBQVksSUFBSSxnQkFBZ0IsbUJBQW1CO0FBQUEsTUFDckcsTUFBTSxLQUFLLFVBQVUsSUFBSTtBQUFBLE1BQ3pCLFNBQVM7QUFBQSxJQUNYLENBQUM7QUFDRCxVQUFNLE9BQU8sTUFBTSxJQUFJLEtBQUs7QUFDNUIsWUFBUSxLQUFLLFFBQVEsQ0FBQyxHQUFHLElBQUksUUFBTSxFQUFFLEdBQUcsR0FBRyxlQUFlLFNBQVMsRUFBRTtBQUFBLEVBQ3ZFLFNBQVMsR0FBRztBQUFFLFdBQU8sQ0FBQztBQUFBLEVBQUc7QUFDM0I7QUFHQSxlQUFzQixnQkFBZ0IsT0FBTyxhQUFhLElBQUk7QUFDNUQsTUFBSTtBQUNGLFVBQU0sYUFBYSxHQUFHLEtBQUs7QUFDM0IsVUFBTSxNQUFNLEdBQUcsV0FBVywrQkFBK0IsbUJBQW1CLFVBQVUsQ0FBQyxXQUFXLFVBQVUsK0JBQStCLFVBQVU7QUFDckosVUFBTSxNQUFPLE1BQU0sZUFBZSxLQUFLLEVBQUUsU0FBUyxJQUFPLENBQUM7QUFDMUQsVUFBTSxPQUFPLE1BQU0sSUFBSSxLQUFLO0FBQzVCLFVBQU0sTUFBTyxLQUFLLGVBQWUsVUFBVSxDQUFDO0FBQzVDLFFBQUksQ0FBQyxJQUFJLE9BQVEsUUFBTyxDQUFDO0FBRXpCLFVBQU0sVUFBVSxHQUFHLFdBQVcsOEJBQThCLElBQUksS0FBSyxHQUFHLENBQUMsZ0JBQWdCLFVBQVU7QUFDbkcsVUFBTSxTQUFVLE1BQU0sZUFBZSxTQUFTLEVBQUUsU0FBUyxJQUFPLENBQUM7QUFDakUsVUFBTSxVQUFVLE1BQU0sT0FBTyxLQUFLO0FBRWxDLFdBQU8sSUFBSSxJQUFJLFFBQU07QUFDbkIsWUFBTSxNQUFNLFFBQVEsU0FBUyxFQUFFO0FBQy9CLFVBQUksQ0FBQyxJQUFLLFFBQU87QUFDakIsYUFBTztBQUFBLFFBQ0wsTUFBTTtBQUFBLFFBQ04sT0FBTyxJQUFJLFNBQVM7QUFBQSxRQUNwQixTQUFTLElBQUksbUJBQW1CLElBQUksVUFBVTtBQUFBLFFBQzlDLE1BQU0sSUFBSSxVQUFVLFNBQVMsSUFBSSxPQUFPLElBQUk7QUFBQSxRQUM1QyxlQUFlO0FBQUEsUUFDZixhQUFhO0FBQUEsTUFDZjtBQUFBLElBQ0YsQ0FBQyxFQUFFLE9BQU8sT0FBTztBQUFBLEVBQ25CLFNBQVMsR0FBRztBQUFFLFdBQU8sQ0FBQztBQUFBLEVBQUc7QUFDM0I7QUFHQSxlQUFlLGtCQUFrQjtBQUMvQixNQUFJLE9BQU8sY0FBYyxZQUFhLFFBQU87QUFDN0MsTUFBSTtBQUNGLFVBQU0sRUFBRSxXQUFXLE9BQU8sSUFBSSxNQUFNLE9BQU8sK0RBQWdCO0FBQzNELFdBQU87QUFBQSxFQUNULFNBQVMsR0FBRztBQUNWLFdBQU8sTUFBTTtBQUFBLE1BQ1gsa0JBQWtCO0FBQ2hCLGVBQU8sRUFBRSxrQkFBa0IsTUFBTSxDQUFDLEVBQUU7QUFBQSxNQUN0QztBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBQ0Y7QUFqV0EsSUF1Q00sYUFDQSxZQW9IQTtBQTVKTjtBQUFBO0FBdUNBLElBQU0sY0FBYztBQUNwQixJQUFNLGFBQWMsUUFBUSxJQUFJLGlCQUFpQixZQUFZLFFBQVEsSUFBSSxjQUFjLEtBQUs7QUFvSDVGLElBQU0sZ0JBQWdCO0FBQUE7QUFBQTs7O0FDNUowTixPQUFPLFlBQVk7QUFJNVAsU0FBUyxhQUFhLEtBQUs7QUFDaEMsTUFBSSxDQUFDLElBQUssUUFBTztBQUNqQixNQUFJLEtBQUssTUFBTSxJQUNaLEtBQUssRUFDTCxZQUFZLEVBQ1osUUFBUSxrQ0FBa0MsRUFBRSxFQUM1QyxLQUFLO0FBQ1IsU0FBTyxFQUFFLFdBQVcsS0FBSyxLQUFLLENBQUMsRUFBRSxTQUFTLEdBQUcsS0FBSyxFQUFFLFNBQVMsSUFBSSxJQUFJO0FBQ3ZFO0FBR08sU0FBUyxlQUFlLEtBQUs7QUFDbEMsTUFBSSxDQUFDLElBQUssUUFBTztBQUNqQixVQUFRLE1BQU0sSUFDWCxZQUFZLEVBQ1osUUFBUSxZQUFZLEVBQUUsRUFDdEIsUUFBUSxZQUFZLEdBQUcsRUFDdkIsUUFBUSxRQUFRLEdBQUcsRUFDbkIsS0FBSztBQUNWO0FBR08sU0FBUyxPQUFPLEtBQUssT0FBTyxNQUFNO0FBQ3ZDLE1BQUksSUFBSyxRQUFPLE9BQU8sYUFBYSxHQUFHLEtBQUssR0FBRztBQUMvQyxRQUFNLE9BQU8sT0FDVixXQUFXLFFBQVEsRUFDbkIsT0FBTyxHQUFHLGVBQWUsS0FBSyxDQUFDLElBQUksUUFBUSxFQUFFLEVBQUUsRUFDL0MsT0FBTyxLQUFLLEVBQ1osTUFBTSxHQUFHLEVBQUU7QUFDZCxTQUFPLFFBQVEsSUFBSTtBQUNyQjtBQUdPLFNBQVMsU0FBUyxPQUFPLE1BQU07QUFDcEMsU0FBTyxHQUFHLGVBQWUsS0FBSyxFQUFFLE1BQU0sR0FBRyxFQUFFLENBQUMsSUFBSSxRQUFRLEVBQUU7QUFDNUQ7QUFHTyxTQUFTLGdCQUFnQixFQUFFLEtBQUssTUFBTSxLQUFLLFVBQVUsU0FBUyxNQUFNLFVBQVUsR0FBRztBQUN0RixRQUFNLFNBQVcsSUFBSSxTQUFTLFlBQVksUUFBUSxZQUFZLEVBQUUsRUFBRSxLQUFLO0FBQ3ZFLFFBQU0sVUFBVSxJQUFJLG1CQUFtQixJQUFJLFVBQVU7QUFDckQsUUFBTSxJQUFVLGFBQWEsR0FBRztBQUNoQyxRQUFNLEtBQVUsT0FBTyxHQUFHLE9BQU8sSUFBSTtBQUNyQyxRQUFNLFVBQVUsY0FBYyxRQUFRLE1BQU0sUUFBUTtBQUNwRCxRQUFNLFNBQVUsZUFBZSxRQUFRLE1BQU0sUUFBUTtBQUNyRCxRQUFNLFVBQVUsdUJBQXVCLE9BQU87QUFFOUMsU0FBTztBQUFBLElBQ0w7QUFBQSxJQUNBLEtBQUs7QUFBQSxJQUNMO0FBQUEsSUFDQSxVQUFVLFlBQVk7QUFBQSxJQUN0QixTQUFTLFdBQVcsQ0FBQztBQUFBLElBQ3JCO0FBQUEsSUFDQSxNQUFNLE9BQU8sU0FBUyxJQUFJLElBQUk7QUFBQSxJQUM5QixRQUFRLENBQUMsUUFBUTtBQUFBLElBQ2pCLFlBQVksYUFBYSxDQUFDO0FBQUEsSUFDMUIsVUFBVSxDQUFDO0FBQUEsSUFDWCxXQUFXO0FBQUEsSUFDWCxZQUFZLFFBQVE7QUFBQSxJQUNwQjtBQUFBLElBQ0EsaUJBQWlCO0FBQUEsSUFDakIsTUFBTSxRQUFRO0FBQUEsSUFDZCxNQUFNLG1DQUFtQyxJQUFJO0FBQUEsSUFDN0MsUUFBUSxRQUFRO0FBQUEsSUFDaEIsY0FBYztBQUFBLEVBQ2hCO0FBQ0Y7QUFHTyxTQUFTLGtCQUFrQixNQUFNO0FBQ3RDLFFBQU0sU0FBVyxLQUFLLFFBQVEsQ0FBQyxLQUFLLFlBQVksS0FBSztBQUNyRCxRQUFNLFVBQVUsS0FBSyxpQkFBaUIsSUFBSSxDQUFDLEtBQUs7QUFDaEQsUUFBTSxJQUFVLGFBQWEsS0FBSyxHQUFHO0FBQ3JDLFFBQU0sVUFBVSxLQUFLLFlBQVksWUFBWSxJQUFJLENBQUM7QUFDbEQsUUFBTSxPQUFVLFVBQVUsQ0FBQyxJQUFJLFNBQVMsUUFBUSxDQUFDLENBQUMsSUFBSTtBQUN0RCxRQUFNLEtBQVUsT0FBTyxHQUFHLE9BQU8sSUFBSTtBQUNyQyxRQUFNLFVBQVUsY0FBYyxLQUFLO0FBQ25DLFFBQU0sU0FBVSxlQUFlLFFBQVEsTUFBTSxPQUFPO0FBQ3BELFFBQU0sVUFBVSx1QkFBdUIsT0FBTztBQUU5QyxRQUFNLFdBQVcsS0FBSyxVQUFVLENBQUMsR0FBRyxNQUFNLEdBQUcsQ0FBQyxFQUFFLElBQUksT0FBSztBQUN2RCxVQUFNLE9BQU8sRUFBRSxVQUFVO0FBQ3pCLFVBQU0sT0FBTyxFQUFFLFFBQVEsRUFBRSxNQUFNLE9BQU8sQ0FBQyxJQUFJLE1BQU07QUFDakQsV0FBTyxPQUFPLEdBQUcsSUFBSSxJQUFJLElBQUksS0FBSztBQUFBLEVBQ3BDLENBQUMsRUFBRSxPQUFPLE9BQU87QUFFakIsUUFBTSxjQUFjLEtBQUssa0JBQ3RCLENBQUMsZ0JBQWdCLE1BQU0sRUFBRSxTQUFTLEtBQUssSUFBSSxJQUFJLGlCQUFpQjtBQUVuRSxTQUFPO0FBQUEsSUFDTDtBQUFBLElBQ0EsS0FBSztBQUFBLElBQ0w7QUFBQSxJQUNBLFVBQVU7QUFBQSxJQUNWO0FBQUEsSUFDQTtBQUFBLElBQ0E7QUFBQSxJQUNBLFFBQVEsQ0FBQyxVQUFVO0FBQUEsSUFDbkIsWUFBWSxDQUFDO0FBQUEsSUFDYixXQUFXLEtBQUssV0FBVyxDQUFDLEdBQUcsTUFBTSxHQUFHLEVBQUU7QUFBQSxJQUMxQyxXQUFXLEtBQUssd0JBQXdCLEtBQUs7QUFBQSxJQUM3QyxZQUFZLFFBQVE7QUFBQSxJQUNwQjtBQUFBLElBQ0EsaUJBQWlCO0FBQUEsSUFDakIsTUFBTTtBQUFBLElBQ04sTUFBTSxJQUFJLG1CQUFtQixDQUFDLEtBQUs7QUFBQSxJQUNuQyxRQUFRLFFBQVE7QUFBQSxJQUNoQixjQUFjO0FBQUEsRUFDaEI7QUFDRjtBQUdPLFNBQVMsa0JBQWtCLE1BQU07QUFDdEMsUUFBTSxTQUFXLEtBQUssU0FBUyxZQUFZLEtBQUs7QUFDaEQsUUFBTSxVQUFVLEtBQUssa0JBQWtCLFFBQVEsZ0JBQWdCO0FBQy9ELFFBQU0sSUFBVSxhQUFhLEtBQUssR0FBRztBQUNyQyxRQUFNLE9BQVUsS0FBSyxtQkFBbUIsU0FBUyxLQUFLLGdCQUFnQixJQUFJO0FBQzFFLFFBQU0sS0FBVSxPQUFPLEdBQUcsT0FBTyxJQUFJO0FBQ3JDLFFBQU0sVUFBVSxjQUFjLEtBQUs7QUFDbkMsUUFBTSxTQUFVLGVBQWUsUUFBUSxNQUFNLE9BQU87QUFDcEQsUUFBTSxVQUFVLHVCQUF1QixPQUFPO0FBRTlDLFFBQU0sV0FBVyxLQUFLLGVBQWUsQ0FBQyxHQUFHLE1BQU0sR0FBRyxDQUFDLEVBQUUsSUFBSSxPQUFLO0FBQzVELFVBQU0sT0FBUSxFQUFFLFFBQVEsZ0JBQWdCO0FBQ3hDLFVBQU0sUUFBUSxLQUFLLE1BQU0sR0FBRztBQUM1QixXQUFPLE1BQU0sVUFBVSxJQUNuQixHQUFHLE1BQU0sTUFBTSxTQUFTLENBQUMsQ0FBQyxJQUFJLE1BQU0sQ0FBQyxFQUFFLE9BQU8sQ0FBQyxDQUFDLE1BQ2hEO0FBQUEsRUFDTixDQUFDLEVBQUUsT0FBTyxPQUFPO0FBRWpCLE1BQUksV0FBVztBQUNmLE1BQUksS0FBSyx5QkFBeUI7QUFDaEMsUUFBSTtBQUNGLFlBQU0sU0FBUyxLQUFLLElBQUksR0FBRyxPQUFPLE9BQU8sS0FBSyx1QkFBdUIsRUFBRSxLQUFLLENBQUM7QUFDN0UsWUFBTSxRQUFTLElBQUksTUFBTSxTQUFTLENBQUMsRUFBRSxLQUFLLEVBQUU7QUFDNUMsaUJBQVcsQ0FBQyxNQUFNLFNBQVMsS0FBSyxPQUFPLFFBQVEsS0FBSyx1QkFBdUIsR0FBRztBQUM1RSxtQkFBVyxPQUFPLFVBQVcsT0FBTSxHQUFHLElBQUk7QUFBQSxNQUM1QztBQUNBLGlCQUFXLE1BQU0sS0FBSyxHQUFHLEVBQUUsS0FBSztBQUFBLElBQ2xDLFNBQVMsR0FBRztBQUFBLElBQUM7QUFBQSxFQUNmO0FBRUEsUUFBTSxZQUFZLEtBQUssWUFBWSxDQUFDLEdBQ2pDLE9BQU8sT0FBSyxFQUFFLFFBQVEsR0FBRyxFQUN6QixJQUFJLE9BQUssRUFBRSxZQUFZLEVBQ3ZCLE1BQU0sR0FBRyxFQUFFO0FBRWQsUUFBTSxjQUFjLEtBQUssa0JBQ3RCLENBQUMsZ0JBQWdCLE1BQU0sRUFBRSxTQUFTLEtBQUssSUFBSSxJQUFJLGlCQUFpQjtBQUVuRSxTQUFPO0FBQUEsSUFDTDtBQUFBLElBQ0EsS0FBSztBQUFBLElBQ0w7QUFBQSxJQUNBO0FBQUEsSUFDQTtBQUFBLElBQ0E7QUFBQSxJQUNBO0FBQUEsSUFDQSxRQUFRLENBQUMsVUFBVTtBQUFBLElBQ25CLFlBQVksQ0FBQztBQUFBLElBQ2IsVUFBVTtBQUFBLElBQ1YsV0FBVyxLQUFLLGtCQUFrQjtBQUFBLElBQ2xDLFlBQVksUUFBUTtBQUFBLElBQ3BCO0FBQUEsSUFDQSxpQkFBaUI7QUFBQSxJQUNqQixNQUFNLEtBQUssS0FBSyxNQUFNLFFBQVEsb0NBQW9DLEVBQUUsS0FBSztBQUFBLElBQ3pFLE1BQU0sSUFBSSxtQkFBbUIsQ0FBQyxLQUFNLEtBQUssTUFBTTtBQUFBLElBQy9DLFFBQVEsUUFBUTtBQUFBLElBQ2hCLGNBQWM7QUFBQSxFQUNoQjtBQUNGO0FBR08sU0FBUyx5QkFBeUIsT0FBTztBQUM5QyxRQUFNLFNBQVcsTUFBTSxTQUFTLFlBQVksS0FBSztBQUNqRCxRQUFNLFVBQVUsTUFBTSxTQUFTLFFBQVEsTUFBTSxTQUFTO0FBQ3RELFFBQU0sSUFBVSxhQUFhLE1BQU0sYUFBYSxHQUFHO0FBQ25ELFFBQU0sT0FBVSxNQUFNLE9BQU8sU0FBUyxNQUFNLElBQUksSUFBSTtBQUNwRCxRQUFNLEtBQVUsT0FBTyxHQUFHLE9BQU8sSUFBSTtBQUNyQyxRQUFNLFVBQVUsY0FBYyxRQUFRLE9BQU8sTUFBTSxZQUFZLEdBQUc7QUFDbEUsUUFBTSxTQUFVLGVBQWUsUUFBUSxNQUFNLE9BQU87QUFDcEQsUUFBTSxVQUFVLHVCQUF1QixPQUFPO0FBQzlDLFFBQU0sV0FBVyxNQUFNLFdBQVcsQ0FBQyxHQUFHLE1BQU0sR0FBRyxDQUFDLEVBQUUsSUFBSSxPQUFLLEVBQUUsUUFBUSxFQUFFLEVBQUUsT0FBTyxPQUFPO0FBRXZGLFFBQU0sT0FBTyxNQUFNLGFBQWEsVUFBVTtBQUUxQyxRQUFNLE9BQU8sT0FDVCxtQ0FBbUMsSUFBSSxNQUN0QyxJQUFJLG1CQUFtQixDQUFDLEtBQUssTUFBTSxPQUFPO0FBRS9DLFNBQU87QUFBQSxJQUNMO0FBQUEsSUFDQSxLQUFLO0FBQUEsSUFDTDtBQUFBLElBQ0EsVUFBVSxNQUFNLFlBQVk7QUFBQSxJQUM1QjtBQUFBLElBQ0E7QUFBQSxJQUNBO0FBQUEsSUFDQSxRQUFRLENBQUMsaUJBQWlCO0FBQUEsSUFDMUIsWUFBWSxDQUFDO0FBQUEsSUFDYixXQUFXLE1BQU0saUJBQWlCLENBQUMsR0FBRyxNQUFNLEdBQUcsRUFBRTtBQUFBLElBQ2pELFdBQVcsTUFBTSxpQkFBaUI7QUFBQSxJQUNsQyxZQUFZLFFBQVE7QUFBQSxJQUNwQjtBQUFBLElBQ0EsaUJBQWlCO0FBQUEsSUFDakI7QUFBQSxJQUNBO0FBQUEsSUFDQSxRQUFRLFFBQVE7QUFBQSxJQUNoQixjQUFjO0FBQUE7QUFBQSxJQUVkLGVBQWdCLE1BQU0saUJBQWtCO0FBQUEsSUFDeEMsY0FBZ0IsTUFBTSxnQkFBa0I7QUFBQSxJQUN4QyxlQUFnQixNQUFNLGlCQUFrQjtBQUFBLEVBQzFDO0FBQ0Y7QUFHTyxTQUFTLHVCQUF1QixPQUFPO0FBQzVDLFFBQU0sT0FBVSxNQUFNLG1CQUFtQjtBQUN6QyxRQUFNLFFBQVUsS0FBSyx3QkFBd0IsQ0FBQztBQUM5QyxRQUFNLFVBQVUsS0FBSyxxQkFBd0IsQ0FBQztBQUM5QyxRQUFNLFVBQVUsS0FBSyxnQkFBd0IsQ0FBQztBQUM5QyxRQUFNLFNBQVUsS0FBSyxnQkFBd0IsQ0FBQztBQUM5QyxRQUFNLFVBQVUsS0FBSywyQkFBMkIsQ0FBQztBQUVqRCxRQUFNLFFBQVMsTUFBTSxTQUFTLE1BQU0sU0FBUztBQUM3QyxRQUFNLFFBQVMsTUFBTSxpQkFBaUIsTUFBTSxjQUN2QyxNQUFNLGlCQUFpQixNQUFNLGNBQWM7QUFDaEQsUUFBTSxRQUFTLE1BQU0sZ0JBQWdCLFFBQVEsZ0JBQWdCO0FBQzdELFFBQU0sUUFBUyxNQUFNLFNBQVMsT0FBTyxRQUFRLEtBQUssSUFBSSxLQUFLO0FBQzNELFFBQU0sU0FBUyxNQUFNLGlCQUFpQixRQUFRLGlCQUFpQjtBQUMvRCxRQUFNLGdCQUFnQixNQUFNLG1CQUN2QixNQUFNLFFBQVEsTUFBTSxnQkFBZ0IsSUFBSSxNQUFNLG1CQUFtQixDQUFDLE1BQU0sZ0JBQWdCLEtBQ3hGLFFBQVEsaUJBQWlCLENBQUMsR0FBRyxJQUFJLE9BQUssRUFBRSxJQUFJLEVBQUUsT0FBTyxPQUFPO0FBRWpFLFFBQU0sVUFBVSxNQUFNLGFBQWEsUUFBUSxpQkFBaUIsUUFBUTtBQUNwRSxRQUFNLE9BQVUsVUFBVSxTQUFTLE9BQU8sSUFBSTtBQUM5QyxRQUFNLEtBQVUsT0FBTyxNQUFNLE9BQU8sSUFBSTtBQUV4QyxTQUFPO0FBQUEsSUFDTDtBQUFBLElBQ0EsS0FBSztBQUFBLElBQ0wsT0FBTyxNQUFNLFFBQVEsWUFBWSxFQUFFLEVBQUUsS0FBSztBQUFBLElBQzFDLFVBQVU7QUFBQSxJQUNWLFNBQVMsQ0FBQztBQUFBLElBQ1YsU0FBUyx1QkFBdUIsU0FBUyxNQUFNLElBQUksS0FBSztBQUFBLElBQ3hEO0FBQUEsSUFDQSxRQUFRLENBQUMsZ0JBQWdCO0FBQUEsSUFDekIsWUFBWSxDQUFDO0FBQUEsSUFDYixVQUFVLGNBQWMsTUFBTSxHQUFHLEVBQUU7QUFBQSxJQUNuQyxXQUFXO0FBQUEsSUFDWCxZQUFZO0FBQUEsSUFDWixRQUFRO0FBQUEsSUFDUixpQkFBaUI7QUFBQSxJQUNqQixNQUFNO0FBQUEsSUFDTixNQUFNLFFBQVEsb0NBQW9DLEtBQUssS0FBSztBQUFBLElBQzVELFFBQVE7QUFBQSxJQUNSLGNBQWM7QUFBQSxFQUNoQjtBQUNGO0FBR08sU0FBUyxnQkFBZ0IsUUFBUTtBQUN0QyxRQUFNLFNBQWEsT0FBTyxRQUFRLENBQUMsR0FBRyxRQUFRLE9BQU8sU0FBUyxZQUFZLEtBQUs7QUFDL0UsUUFBTSxPQUFZLE9BQU8saUJBQWlCLFNBQVMsT0FBTyxjQUFjLElBQUk7QUFDNUUsUUFBTSxLQUFZLE9BQU8sTUFBTSxPQUFPLElBQUk7QUFDMUMsUUFBTSxhQUFhLE9BQU8sWUFBWSxDQUFDLEdBQUcsSUFBSSxPQUFLLEVBQUUsUUFBUSxFQUFFLEVBQUUsT0FBTyxPQUFPLEVBQUUsTUFBTSxHQUFHLENBQUM7QUFFM0YsU0FBTztBQUFBLElBQ0w7QUFBQSxJQUNBLEtBQUs7QUFBQSxJQUNMO0FBQUEsSUFDQSxVQUFVLE9BQU8sV0FBVyxDQUFDLEdBQUcsUUFBUSxPQUFPLFlBQVk7QUFBQSxJQUMzRCxTQUFTO0FBQUEsSUFDVCxTQUFTLFdBQVcsT0FBTyxnQkFBZ0IsRUFBRSxJQUFJLEtBQUs7QUFBQSxJQUN0RDtBQUFBLElBQ0EsUUFBUSxDQUFDLE1BQU07QUFBQSxJQUNmLFlBQVksQ0FBQztBQUFBLElBQ2IsVUFBVSxDQUFDO0FBQUEsSUFDWCxXQUFXO0FBQUEsSUFDWCxZQUFZO0FBQUEsSUFDWixRQUFRO0FBQUEsSUFDUixpQkFBaUI7QUFBQSxJQUNqQixNQUFNO0FBQUEsSUFDTixNQUFNLE9BQU8sVUFBVSxnQ0FBZ0MsT0FBTyxPQUFPLEtBQUs7QUFBQSxJQUMxRSxRQUFRO0FBQUEsSUFDUixjQUFjO0FBQUEsRUFDaEI7QUFDRjtBQUdPLFNBQVMsYUFBYSxVQUFVLFVBQVU7QUFHL0MsUUFBTSxhQUFhLFNBQVMsUUFBUSxTQUFTLFFBQVE7QUFDckQsUUFBTSxhQUFhLGFBQ2YsbUNBQW1DLFVBQVUsTUFDNUMsU0FBUyxRQUFRLFNBQVMsUUFBUTtBQUV2QyxTQUFPO0FBQUEsSUFDTCxHQUFHO0FBQUEsSUFDSCxPQUFVLFNBQVMsTUFBTSxTQUFTLFNBQVMsTUFBTSxTQUFTLFNBQVMsUUFBUSxTQUFTO0FBQUEsSUFDcEYsV0FBVyxTQUFTLFlBQVksSUFBSSxVQUFVLFNBQVMsWUFBWSxJQUFJLFNBQ25FLFNBQVMsV0FBVyxTQUFTO0FBQUEsSUFDakMsUUFBYSxDQUFDLEdBQUcsb0JBQUksSUFBSSxDQUFDLEdBQUcsU0FBUyxRQUFZLEdBQUcsU0FBUyxNQUFNLENBQUMsQ0FBQztBQUFBLElBQ3RFLFlBQWEsQ0FBQyxHQUFHLG9CQUFJLElBQUksQ0FBQyxHQUFHLFNBQVMsWUFBWSxHQUFHLFNBQVMsVUFBVSxDQUFDLENBQUM7QUFBQSxJQUMxRSxVQUFhLENBQUMsR0FBRyxvQkFBSSxJQUFJLENBQUMsR0FBRyxTQUFTLFVBQVksR0FBRyxTQUFTLFFBQVEsQ0FBQyxDQUFDO0FBQUEsSUFDeEUsV0FBYSxLQUFLLElBQUksU0FBUyxhQUFhLEdBQUcsU0FBUyxhQUFhLENBQUM7QUFBQSxJQUN0RSxTQUFhLFNBQVMsUUFBUSxTQUFTLFNBQVMsUUFBUSxTQUNwRCxTQUFTLFVBQVUsU0FBUztBQUFBLElBQ2hDLGlCQUFpQixDQUFDLFFBQVEsVUFBVSxLQUFLLEVBQUUsUUFBUSxTQUFTLGVBQWUsSUFDMUQsQ0FBQyxRQUFRLFVBQVUsS0FBSyxFQUFFLFFBQVEsU0FBUyxlQUFlLElBQ3ZFLFNBQVMsa0JBQWtCLFNBQVM7QUFBQSxJQUN4QyxNQUFlO0FBQUEsSUFDZixNQUFlO0FBQUE7QUFBQSxJQUVmLGVBQWUsU0FBUyxpQkFBaUIsU0FBUyxpQkFBaUI7QUFBQSxJQUNuRSxjQUFlLFNBQVMsZ0JBQWlCLFNBQVMsZ0JBQWlCO0FBQUEsSUFDbkUsY0FBZSxTQUFTLGdCQUFpQixTQUFTLGdCQUFpQjtBQUFBLEVBQ3JFO0FBQ0Y7QUFyVUE7QUFBQTtBQUNBO0FBQUE7QUFBQTs7O0FDT08sU0FBUyxRQUFRLEtBQUs7QUFHM0IsTUFBSSxJQUFJLE1BQU8sUUFBTztBQUV0QixRQUFNLE1BQVEsSUFBSSxJQUFJLElBQUksS0FBSyxrQkFBa0I7QUFDakQsUUFBTSxRQUFRLENBQUM7QUFDZixhQUFXLENBQUMsR0FBRyxDQUFDLEtBQUssSUFBSSxhQUFjLE9BQU0sQ0FBQyxJQUFJO0FBRWxELFNBQU8sSUFBSSxNQUFNLEtBQUs7QUFBQSxJQUNwQixJQUFJLFFBQVEsTUFBTTtBQUNoQixVQUFJLFNBQVMsUUFBUyxRQUFPO0FBQzdCLFlBQU0sTUFBTSxPQUFPLElBQUk7QUFDdkIsYUFBTyxPQUFPLFFBQVEsYUFBYSxJQUFJLEtBQUssTUFBTSxJQUFJO0FBQUEsSUFDeEQ7QUFBQSxFQUNGLENBQUM7QUFDSDtBQUVPLFNBQVMsUUFBUSxLQUFLO0FBRTNCLE1BQUksT0FBTyxJQUFJLFNBQVMsY0FBYyxPQUFPLElBQUksUUFBUSxXQUFZLFFBQU87QUFFNUUsTUFBSSxVQUFVO0FBQ2QsUUFBTSxXQUFXLENBQUM7QUFFbEIsUUFBTSxPQUFPO0FBQUEsSUFDWCxhQUFhO0FBQUEsSUFFYixPQUFPLE1BQU07QUFDWCxnQkFBVTtBQUNWLGFBQU87QUFBQSxJQUNUO0FBQUEsSUFFQSxJQUFJLFVBQVUsT0FBTztBQUNuQixVQUFJLFlBQVksT0FBTyxhQUFhLFVBQVU7QUFDNUMsbUJBQVcsQ0FBQyxHQUFHLENBQUMsS0FBSyxPQUFPLFFBQVEsUUFBUSxFQUFHLFVBQVMsQ0FBQyxJQUFJO0FBQUEsTUFDL0QsV0FBVyxPQUFPLGFBQWEsVUFBVTtBQUN2QyxpQkFBUyxRQUFRLElBQUk7QUFBQSxNQUN2QjtBQUNBLGFBQU87QUFBQSxJQUNUO0FBQUEsSUFFQSxLQUFLLE1BQU07QUFDVCxVQUFJLEtBQUssWUFBYTtBQUN0QixXQUFLLGNBQWM7QUFDbkIsZUFBUyxjQUFjLElBQUk7QUFDM0IsVUFBSSxVQUFVLFNBQVMsUUFBUTtBQUMvQixVQUFJLElBQUksS0FBSyxVQUFVLElBQUksQ0FBQztBQUFBLElBQzlCO0FBQUEsSUFFQSxJQUFJLE1BQU07QUFDUixVQUFJLEtBQUssWUFBYTtBQUN0QixXQUFLLGNBQWM7QUFDbkIsVUFBSSxVQUFVLFNBQVMsUUFBUTtBQUMvQixVQUFJLElBQUksUUFBUSxFQUFFO0FBQUEsSUFDcEI7QUFBQSxFQUNGO0FBRUEsU0FBTztBQUNUO0FBbkVBO0FBQUE7QUFBQTtBQUFBOzs7QUN1RE8sU0FBUyxtQkFBbUIsT0FBTztBQUN4QyxRQUFNLFVBQVUsTUFBTSxVQUFVLENBQUM7QUFHakMsTUFBSSx3QkFBd0IsS0FBSyxPQUFLLEVBQUUsS0FBSyxNQUFNLFNBQVMsRUFBRSxDQUFDLEVBQUcsUUFBTztBQUd6RSxNQUFJLFFBQVEsU0FBUyxRQUFRLEtBQUssTUFBTSxLQUFNLFFBQU87QUFFckQsUUFBTSxnQkFBZ0IsTUFBTSxXQUFXLElBQUksWUFBWTtBQUl2RCxNQUFJLFFBQVEsU0FBUyxnQkFBZ0IsR0FBRztBQUN0QyxVQUFNLFdBQVcsTUFBTSxTQUFTLE1BQU0sT0FBTyxNQUFNLFlBQVksTUFBTSxNQUFNLGNBQWMsWUFBWTtBQUNyRyxXQUFPLG1CQUFtQixLQUFLLFNBQU8sT0FBTyxTQUFTLEdBQUcsQ0FBQztBQUFBLEVBQzVEO0FBR0EsTUFBSSwyQkFBMkIsS0FBSyxPQUFLLGFBQWEsU0FBUyxDQUFDLENBQUMsRUFBRyxRQUFPO0FBSTNFLFFBQU0saUJBQWlCO0FBQUEsSUFDckIsTUFBTSxTQUFZO0FBQUEsSUFDbEIsTUFBTSxZQUFZO0FBQUEsSUFDbEIsTUFBTSxXQUFZO0FBQUEsSUFDbEIsR0FBSSxNQUFNLGNBQWMsQ0FBQztBQUFBLElBQ3pCLEdBQUksTUFBTSxZQUFjLENBQUM7QUFBQSxFQUMzQixFQUFFLEtBQUssR0FBRyxFQUFFLFlBQVk7QUFFeEIsU0FBTyxtQkFBbUIsS0FBSyxTQUFPLGVBQWUsU0FBUyxHQUFHLENBQUM7QUFDcEU7QUFJTyxTQUFTLGtCQUFrQixPQUFPLFVBQVU7QUFDakQsTUFBSSxDQUFDLFVBQVUsT0FBUSxRQUFPO0FBQzlCLFFBQU0sTUFBUSxTQUFTLElBQUksT0FBSyxFQUFFLFlBQVksQ0FBQztBQUMvQyxRQUFNLFNBQVMsTUFBTSxTQUFZLElBQUksWUFBWTtBQUNqRCxRQUFNLFFBQVMsTUFBTSxZQUFZLElBQUksWUFBWTtBQUNqRCxNQUFJLElBQUksS0FBSyxPQUFLLE1BQU0sU0FBUyxDQUFDLEtBQUssS0FBSyxTQUFTLENBQUMsQ0FBQyxFQUFHLFFBQU87QUFDakUsU0FBTztBQUNUO0FBNkJPLFNBQVMsaUJBQWlCLFVBQVUsVUFBVTtBQUNuRCxRQUFNLFdBQVcsQ0FBQyxHQUFJLFlBQVksQ0FBQyxHQUFJLEdBQUksWUFBWSxDQUFDLENBQUUsRUFDdkQsSUFBSSxPQUFLLEVBQUUsWUFBWSxDQUFDLEVBQUUsS0FBSyxHQUFHO0FBQ3JDLFNBQU8sd0JBQXdCLEtBQUssU0FBTyxTQUFTLFNBQVMsR0FBRyxDQUFDO0FBQ25FO0FBRU8sU0FBUyxzQkFBc0IsT0FBTyxhQUFhO0FBQ3hELE1BQUksQ0FBQyxZQUFhLFFBQU87QUFDekIsUUFBTSxPQUFPO0FBQUEsSUFDWCxNQUFNLFNBQVk7QUFBQSxJQUNsQixNQUFNLFlBQVk7QUFBQSxJQUNsQixNQUFNLFdBQVk7QUFBQSxJQUNsQixHQUFJLE1BQU0sY0FBYyxDQUFDO0FBQUEsSUFDekIsR0FBSSxNQUFNLFlBQWMsQ0FBQztBQUFBLEVBQzNCLEVBQUUsS0FBSyxHQUFHLEVBQUUsWUFBWTtBQUN4QixTQUFPLHlCQUF5QixLQUFLLFNBQU8sS0FBSyxTQUFTLEdBQUcsQ0FBQztBQUNoRTtBQW1CTyxTQUFTLG9CQUFvQixVQUFVLFVBQVU7QUFDdEQsUUFBTSxXQUFXLENBQUMsR0FBSSxZQUFZLENBQUMsR0FBSSxHQUFJLFlBQVksQ0FBQyxDQUFFLEVBQ3ZELElBQUksT0FBSyxFQUFFLFlBQVksQ0FBQyxFQUFFLEtBQUssR0FBRztBQUNyQyxRQUFNLGFBQWEsb0JBQW9CLE9BQU8sU0FBTyxTQUFTLFNBQVMsR0FBRyxDQUFDLEVBQUU7QUFDN0UsU0FBTyxjQUFjO0FBQ3ZCO0FBRU8sU0FBUyxtQkFBbUIsT0FBTyxTQUFTO0FBQ2pELE1BQUksQ0FBQyxRQUFTLFFBQU87QUFDckIsUUFBTSxPQUFPO0FBQUEsSUFDWCxNQUFNLFNBQVk7QUFBQSxJQUNsQixNQUFNLFlBQVk7QUFBQSxJQUNsQixHQUFJLE1BQU0sY0FBYyxDQUFDO0FBQUEsSUFDekIsR0FBSSxNQUFNLFlBQWMsQ0FBQztBQUFBLEVBQzNCLEVBQUUsS0FBSyxHQUFHLEVBQUUsWUFBWTtBQUN4QixRQUFNLFVBQVUsYUFBYSxPQUFPLE9BQUssS0FBSyxTQUFTLENBQUMsQ0FBQyxFQUFFO0FBQzNELFNBQU8sV0FBVztBQUNwQjtBQXlGTyxTQUFTLDBCQUEwQixVQUFVLFVBQVU7QUFDNUQsUUFBTSxXQUFXLENBQUMsR0FBSSxZQUFZLENBQUMsR0FBSSxHQUFJLFlBQVksQ0FBQyxDQUFFLEVBQ3ZELElBQUksT0FBSyxFQUFFLFlBQVksQ0FBQyxFQUFFLEtBQUssR0FBRztBQUVyQyxRQUFNLFdBQWEsYUFBYSxPQUFPLE9BQUssU0FBUyxTQUFTLENBQUMsQ0FBQztBQUNoRSxRQUFNLGFBQWEsZ0JBQWdCLE9BQU8sT0FBSyxTQUFTLFNBQVMsQ0FBQyxDQUFDO0FBQ25FLFFBQU0sVUFBYSxhQUFhLE9BQU8sT0FBSyxTQUFTLFNBQVMsQ0FBQyxDQUFDO0FBR2hFLFFBQU0saUJBQWlCLHlCQUF5QixPQUFPLE9BQUssU0FBUyxTQUFTLENBQUMsQ0FBQztBQUVoRixTQUFPO0FBQUEsSUFDTCxhQUFnQixTQUFTLFNBQVc7QUFBQSxJQUNwQyxlQUFnQixXQUFXLFNBQVM7QUFBQSxJQUNwQyxZQUFnQixRQUFRLFNBQVk7QUFBQSxJQUNwQztBQUFBLElBQ0E7QUFBQSxJQUNBO0FBQUEsSUFDQTtBQUFBLElBQ0EsbUJBQW1CLGVBQWUsU0FBUztBQUFBO0FBQUEsSUFFM0MsaUJBQWlCLFNBQVMsU0FBUyxLQUFLLFdBQVcsU0FBUztBQUFBLEVBQzlEO0FBQ0Y7QUFjTyxTQUFTLHNCQUFzQixPQUFPLGVBQWU7QUFFMUQsTUFBSSxDQUFDLGNBQWMsZ0JBQWlCLFFBQU87QUFFM0MsUUFBTSxPQUFPO0FBQUEsSUFDWCxNQUFNLFNBQVk7QUFBQSxJQUNsQixNQUFNLFlBQVk7QUFBQSxJQUNsQixHQUFJLE1BQU0sY0FBYyxDQUFDO0FBQUEsSUFDekIsR0FBSSxNQUFNLFlBQWMsQ0FBQztBQUFBLEVBQzNCLEVBQUUsS0FBSyxHQUFHLEVBQUUsWUFBWTtBQUV4QixRQUFNLFlBQWUsY0FBYyxTQUFTLEtBQUssT0FBSyxLQUFLLFNBQVMsQ0FBQyxDQUFDO0FBQ3RFLFFBQU0sZUFBZSxjQUFjLFdBQVcsS0FBSyxPQUFLLEtBQUssU0FBUyxDQUFDLENBQUM7QUFHeEUsTUFBSSxDQUFDLGFBQWEsQ0FBQyxhQUFjLFFBQU87QUFJeEMsTUFBSSxjQUFjLG1CQUFtQjtBQUNuQyxVQUFNLGtCQUFrQixjQUFjLGVBQWUsS0FBSyxPQUFLLEtBQUssU0FBUyxDQUFDLENBQUM7QUFDL0UsUUFBSSxDQUFDLGdCQUFpQixRQUFPO0FBQUEsRUFDL0I7QUFFQSxTQUFPO0FBQ1Q7QUFPQSxTQUFTLG1CQUFtQixPQUFPLGVBQWU7QUFDaEQsTUFBSSxDQUFDLGNBQWMsa0JBQW1CLFFBQU87QUFFN0MsUUFBTSxTQUFTLE1BQU0sU0FBWSxJQUFJLFlBQVk7QUFDakQsUUFBTSxRQUFTLE1BQU0sWUFBWSxJQUFJLFlBQVk7QUFFakQsUUFBTSxVQUFhLGNBQWMsZUFBZSxLQUFLLE9BQUssTUFBTSxTQUFTLENBQUMsQ0FBQztBQUMzRSxRQUFNLGFBQWEsY0FBYyxlQUFlLEtBQUssT0FBSyxLQUFLLFNBQVMsQ0FBQyxDQUFDO0FBQzFFLFFBQU0sWUFBYSxXQUFXLGVBQWUsTUFBTTtBQUNqRCxVQUFNLE9BQU8sQ0FBQyxHQUFJLE1BQU0sY0FBYyxDQUFDLEdBQUksR0FBSSxNQUFNLFlBQVksQ0FBQyxDQUFFLEVBQ2pFLEtBQUssR0FBRyxFQUFFLFlBQVk7QUFDekIsV0FBTyxjQUFjLGVBQWUsS0FBSyxPQUFLLEtBQUssU0FBUyxDQUFDLENBQUM7QUFBQSxFQUNoRSxHQUFHO0FBRUgsTUFBSSxRQUFZLFFBQU87QUFDdkIsTUFBSSxXQUFZLFFBQU87QUFDdkIsTUFBSSxDQUFDLFVBQVcsUUFBTztBQUN2QixTQUFPO0FBQ1Q7QUErQ08sU0FBUyxpQkFBaUIsVUFBVSxVQUFVO0FBQ25ELFFBQU0sV0FBVyxDQUFDLEdBQUksWUFBWSxDQUFDLEdBQUksR0FBSSxZQUFZLENBQUMsQ0FBRSxFQUN2RCxJQUFJLE9BQUssRUFBRSxZQUFZLENBQUM7QUFDM0IsUUFBTSxjQUFjLElBQUksSUFBSSxRQUFRO0FBQ3BDLFFBQU0sY0FBYyxTQUFTLEtBQUssR0FBRztBQUVyQyxRQUFNLFNBQVMsRUFBRSxXQUFXLENBQUMsR0FBRyxTQUFTLENBQUMsR0FBRyxjQUFjLENBQUMsRUFBRTtBQUU5RCxhQUFXLENBQUMsT0FBTyxPQUFPLEtBQUssT0FBTyxRQUFRLFdBQVcsR0FBRztBQUMxRCxlQUFXLE9BQU8sU0FBUztBQUV6QixZQUFNLFVBQVUsSUFBSSxRQUFRLFFBQVEsS0FBSztBQUN6QyxZQUFNLEtBQUssSUFBSSxPQUFPLGNBQWMsT0FBTyxjQUFjLEdBQUc7QUFDNUQsVUFBSSxZQUFZLElBQUksR0FBRyxLQUFLLEdBQUcsS0FBSyxXQUFXLEdBQUc7QUFDaEQsZUFBTyxLQUFLLEVBQUUsS0FBSyxHQUFHO0FBQUEsTUFDeEI7QUFBQSxJQUNGO0FBQUEsRUFDRjtBQUVBLFFBQU0sZUFBZSxPQUFPLFFBQVEsTUFBTSxFQUN2QyxPQUFPLENBQUMsQ0FBQyxFQUFFLElBQUksTUFBTSxLQUFLLFNBQVMsQ0FBQyxFQUNwQyxJQUFJLENBQUMsQ0FBQyxJQUFJLE1BQU0sSUFBSTtBQUV2QixTQUFPO0FBQUEsSUFDTCxXQUFjLE9BQU87QUFBQSxJQUNyQixTQUFjLE9BQU87QUFBQSxJQUNyQixjQUFjLE9BQU87QUFBQSxJQUNyQjtBQUFBLElBQ0EsYUFBZ0IsYUFBYSxTQUFTO0FBQUEsSUFDdEMsWUFBZ0IsYUFBYSxVQUFVO0FBQUEsSUFDdkMsZUFBZ0IsQ0FBQyxHQUFHLE9BQU8sV0FBVyxHQUFHLE9BQU8sU0FBUyxHQUFHLE9BQU8sWUFBWTtBQUFBLEVBQ2pGO0FBQ0Y7QUFJTyxTQUFTLHNCQUFzQixPQUFPLFlBQVk7QUFDdkQsTUFBSSxDQUFDLFdBQVcsWUFBYSxRQUFPO0FBRXBDLFFBQU0sU0FBUyxNQUFNLFNBQVksSUFBSSxZQUFZO0FBQ2pELFFBQU0sUUFBUyxNQUFNLFlBQVksSUFBSSxZQUFZO0FBQ2pELFFBQU0sT0FBUTtBQUFBLElBQ1osR0FBSSxNQUFNLGNBQWMsQ0FBQztBQUFBLElBQ3pCLEdBQUksTUFBTSxZQUFjLENBQUM7QUFBQSxFQUMzQixFQUFFLEtBQUssR0FBRyxFQUFFLFlBQVk7QUFDeEIsUUFBTSxXQUFXLFFBQVEsTUFBTSxPQUFPLE1BQU07QUFFNUMsUUFBTSxXQUFXLFdBQVc7QUFHNUIsUUFBTSxVQUFhLFNBQVMsS0FBSyxPQUFLO0FBQ3BDLFVBQU0sS0FBSyxJQUFJLE9BQU8sY0FBYyxFQUFFLFFBQVEsUUFBTyxLQUFLLENBQUMsY0FBYyxHQUFHO0FBQzVFLFdBQU8sR0FBRyxLQUFLLEtBQUs7QUFBQSxFQUN0QixDQUFDO0FBQ0QsUUFBTSxhQUFhLENBQUMsV0FBVyxTQUFTLEtBQUssT0FBSztBQUNoRCxVQUFNLEtBQUssSUFBSSxPQUFPLGNBQWMsRUFBRSxRQUFRLFFBQU8sS0FBSyxDQUFDLGNBQWMsR0FBRztBQUM1RSxXQUFPLEdBQUcsS0FBSyxJQUFJO0FBQUEsRUFDckIsQ0FBQztBQUNELFFBQU0sUUFBUSxXQUFXLGNBQWMsU0FBUyxLQUFLLE9BQUs7QUFDeEQsVUFBTSxLQUFLLElBQUksT0FBTyxjQUFjLEVBQUUsUUFBUSxRQUFPLEtBQUssQ0FBQyxjQUFjLEdBQUc7QUFDNUUsV0FBTyxHQUFHLEtBQUssUUFBUTtBQUFBLEVBQ3pCLENBQUM7QUFFRCxNQUFJLFFBQVE7QUFDWixNQUFJLFFBQWlCLFVBQVM7QUFBQSxXQUNyQixXQUFZLFVBQVM7QUFBQSxXQUNyQixDQUFDLE1BQVcsVUFBUztBQUk5QixNQUFJLFdBQVcsWUFBWTtBQUN6QixRQUFJLGdCQUFnQjtBQUNwQixlQUFXLENBQUMsT0FBTyxPQUFPLEtBQUssT0FBTyxRQUFRLFdBQVcsR0FBRztBQUMxRCxVQUFJLENBQUMsV0FBVyxLQUFLLEdBQUcsT0FBUTtBQUNoQyxZQUFNLGdCQUFnQixRQUFRLE9BQU8sS0FBSyxDQUFDLEdBQUcsT0FBTyxFQUFFLEtBQUssT0FBSztBQUMvRCxZQUFJLENBQUMsV0FBVyxLQUFLLEVBQUUsU0FBUyxDQUFDLEVBQUcsUUFBTztBQUMzQyxjQUFNLEtBQUssSUFBSSxPQUFPLGNBQWMsRUFBRSxRQUFRLFFBQU8sS0FBSyxDQUFDLGNBQWMsR0FBRztBQUM1RSxlQUFPLEdBQUcsS0FBSyxRQUFRO0FBQUEsTUFDekIsQ0FBQztBQUNELFVBQUksY0FBZTtBQUFBLElBQ3JCO0FBRUEsUUFBSSxnQkFBZ0IsRUFBRyxVQUFTO0FBQUEsRUFDbEM7QUFFQSxTQUFPO0FBQ1Q7QUFPTyxTQUFTLHFCQUFxQixPQUFPLFVBQVUsZUFBZSxZQUFZO0FBQy9FLE1BQUksUUFBUTtBQUVaLFFBQU0sT0FBUyxZQUFZLENBQUMsR0FBRyxJQUFJLE9BQUssRUFBRSxZQUFZLENBQUM7QUFDdkQsUUFBTSxTQUFTLE1BQU0sU0FBWSxJQUFJLFlBQVk7QUFDakQsUUFBTSxRQUFTLE1BQU0sWUFBWSxJQUFJLFlBQVk7QUFDakQsUUFBTSxPQUFRLENBQUMsR0FBSSxNQUFNLGNBQWMsQ0FBQyxHQUFJLEdBQUksTUFBTSxZQUFZLENBQUMsQ0FBRSxFQUFFLEtBQUssR0FBRyxFQUFFLFlBQVk7QUFFN0YsUUFBTSxVQUFhLElBQUksS0FBSyxPQUFLLE1BQU0sU0FBUyxDQUFDLENBQUM7QUFDbEQsUUFBTSxhQUFhLElBQUksS0FBSyxPQUFLLEtBQUssU0FBUyxDQUFDLENBQUM7QUFDakQsUUFBTSxhQUFhLElBQUksS0FBSyxPQUFLLEtBQUssU0FBUyxDQUFDLENBQUM7QUFDakQsUUFBTSxTQUFhLE1BQU0saUJBQWlCLE1BQU07QUFFaEQsTUFBSSxRQUFZLFVBQVM7QUFDekIsTUFBSSxXQUFZLFVBQVM7QUFDekIsTUFBSSxXQUFZLFVBQVM7QUFDekIsTUFBSSxPQUFZLFVBQVM7QUFHekIsUUFBTSxVQUFVLE1BQU0sVUFBVSxDQUFDO0FBQ2pDLE1BQUksUUFBUSxTQUFTLFFBQVEsS0FBSyxNQUFNLEtBQU0sVUFBUztBQUd2RCxRQUFNLE1BQU0sTUFBTSxjQUFjLElBQUksWUFBWTtBQUNoRCxNQUFJLEdBQUcsU0FBUyxLQUFLLEtBQUssR0FBRyxTQUFTLFVBQVUsS0FBSyxHQUFHLFNBQVMsT0FBTyxLQUNwRSxHQUFHLFNBQVMsWUFBWSxLQUFLLEdBQUcsU0FBUyxNQUFNLEdBQUc7QUFDcEQsYUFBUztBQUFBLEVBQ1gsV0FBVyxHQUFHLFNBQVMsYUFBYSxLQUFLLEdBQUcsU0FBUyxVQUFVLEtBQ3BELEdBQUcsU0FBUyxRQUFRLEtBQUssR0FBRyxTQUFTLGlCQUFpQixHQUFHO0FBQ2xFLGFBQVM7QUFBQSxFQUNYO0FBR0EsTUFBSSxlQUFlO0FBQ2pCLGFBQVMsbUJBQW1CLE9BQU8sYUFBYTtBQUFBLEVBQ2xEO0FBR0EsTUFBSSxZQUFZO0FBQ2QsYUFBUyxzQkFBc0IsT0FBTyxVQUFVO0FBQUEsRUFDbEQ7QUFHQSxNQUFJLENBQUMsbUJBQW1CLEtBQUssRUFBRyxVQUFTO0FBRXpDLFNBQU87QUFDVDtBQWlCQSxTQUFTLHFCQUFxQixPQUFPLFlBQVk7QUFDL0MsTUFBSSxDQUFDLFdBQVcsZUFBZSxDQUFDLFdBQVcsV0FBWSxRQUFPO0FBRTlELFFBQU0sT0FBTztBQUFBLElBQ1gsTUFBTSxTQUFZO0FBQUEsSUFDbEIsTUFBTSxZQUFZO0FBQUEsSUFDbEIsR0FBSSxNQUFNLGNBQWMsQ0FBQztBQUFBLElBQ3pCLEdBQUksTUFBTSxZQUFjLENBQUM7QUFBQSxFQUMzQixFQUFFLEtBQUssR0FBRyxFQUFFLFlBQVk7QUFHeEIsTUFBSSxnQkFBZ0I7QUFDcEIsYUFBVyxTQUFTLFdBQVcsY0FBYztBQUMzQyxVQUFNLGVBQWUsV0FBVyxLQUFLLEtBQUssQ0FBQztBQUMzQyxRQUFJLGFBQWEsS0FBSyxTQUFPO0FBQzNCLFlBQU0sS0FBSyxJQUFJLE9BQU8sY0FBYyxJQUFJLFFBQVEsUUFBTyxLQUFLLENBQUMsY0FBYyxHQUFHO0FBQzlFLGFBQU8sR0FBRyxLQUFLLElBQUk7QUFBQSxJQUNyQixDQUFDLEdBQUc7QUFDRjtBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBRUEsTUFBSSxpQkFBaUIsRUFBRyxRQUFPO0FBRy9CLFFBQU0sYUFBYSxxQkFBcUIsS0FBSyxTQUFPLEtBQUssU0FBUyxHQUFHLENBQUM7QUFDdEUsU0FBTztBQUNUO0FBV08sU0FBUyx3QkFBd0IsUUFBUSxVQUFVLFVBQVU7QUFDbEUsUUFBTSxVQUFnQixvQkFBb0IsVUFBVSxRQUFRO0FBQzVELFFBQU0sY0FBZ0IsaUJBQWlCLFVBQVUsUUFBUTtBQUN6RCxRQUFNLGdCQUFnQiwwQkFBMEIsVUFBVSxRQUFRO0FBQ2xFLFFBQU0sYUFBZ0IsaUJBQWlCLFVBQVUsUUFBUTtBQUV6RCxRQUFNLFFBQVEsQ0FBQztBQUNmLFFBQU0sUUFBUSxDQUFDO0FBRWYsYUFBVyxTQUFTLFFBQVE7QUFFMUIsUUFBSSxDQUFDLG1CQUFtQixLQUFLLEVBQUc7QUFHaEMsUUFBSSxDQUFDLHNCQUFzQixPQUFPLFdBQVcsRUFBRztBQUtoRCxRQUFJLENBQUMsc0JBQXNCLE9BQU8sYUFBYSxFQUFHO0FBR2xELFFBQUksQ0FBQyxtQkFBbUIsT0FBTyxPQUFPLEVBQUc7QUFJekMsUUFBSSxDQUFDLHFCQUFxQixPQUFPLFVBQVUsRUFBRztBQUc5QyxVQUFNLFNBQVMscUJBQXFCLE9BQU8sVUFBVSxlQUFlLFVBQVU7QUFDOUUsUUFBSSxTQUFTLEVBQUc7QUFHaEIsVUFBTSxPQUFPLGtCQUFrQixPQUFPLFFBQVE7QUFDOUMsVUFBTSxTQUFTLEVBQUUsR0FBRyxPQUFPLGdCQUFnQixNQUFNLGlCQUFpQixPQUFPO0FBRXpFLFFBQUksU0FBUyxHQUFHO0FBQ2QsWUFBTSxLQUFLLE1BQU07QUFBQSxJQUNuQixPQUFPO0FBQ0wsWUFBTSxLQUFLLE1BQU07QUFBQSxJQUNuQjtBQUFBLEVBQ0Y7QUFFQSxRQUFNLGtCQUFrQixNQUFNLFNBQVM7QUFDdkMsUUFBTSxVQUFrQixNQUFNLFdBQVcsS0FBSyxNQUFNLFdBQVc7QUFFL0QsU0FBTyxFQUFFLE9BQU8sT0FBTyxpQkFBaUIsU0FBUyxTQUFTLGFBQWEsZUFBZSxXQUFXO0FBQ25HO0FBbm9CQSxJQVlNLHlCQWlCQSxvQkFrQkEsNEJBd0RBLHlCQWFBLDBCQWdDQSxxQkFTQSxjQW1DQSxjQXFCQSxpQkFvQ0EsY0FZQSwwQkFnSEEsYUFtTEE7QUF4aUJOO0FBQUE7QUFZQSxJQUFNLDBCQUEwQjtBQUFBLE1BQzlCO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxJQUNGO0FBSUEsSUFBTSxxQkFBcUI7QUFBQSxNQUN6QjtBQUFBLE1BQWE7QUFBQSxNQUFRO0FBQUEsTUFBWTtBQUFBLE1BQVk7QUFBQSxNQUFXO0FBQUEsTUFBVztBQUFBLE1BQ25FO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQWE7QUFBQSxNQUFRO0FBQUEsTUFDdEU7QUFBQSxNQUFXO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUFXO0FBQUEsTUFBYTtBQUFBLE1BQVU7QUFBQSxNQUNuRTtBQUFBLE1BQVU7QUFBQSxNQUFTO0FBQUEsTUFBYTtBQUFBLE1BQVM7QUFBQSxNQUFnQjtBQUFBLE1BQ3pEO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUFTO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUFjO0FBQUEsTUFDbkU7QUFBQSxNQUFVO0FBQUEsTUFBWTtBQUFBLE1BQVU7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQ3ZEO0FBQUEsTUFBVztBQUFBLE1BQVc7QUFBQSxNQUFVO0FBQUEsTUFBVztBQUFBLE1BQWE7QUFBQSxNQUN4RDtBQUFBLE1BQVU7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBLE1BQWE7QUFBQSxNQUFlO0FBQUEsTUFBWTtBQUFBLE1BQ3BFO0FBQUEsTUFBa0I7QUFBQSxNQUFXO0FBQUEsTUFBZ0I7QUFBQSxNQUFZO0FBQUEsTUFDekQ7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBLE1BQVk7QUFBQSxNQUFlO0FBQUEsTUFDN0M7QUFBQSxNQUFRO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQWE7QUFBQSxNQUM5RDtBQUFBLE1BQWdCO0FBQUEsTUFBZTtBQUFBLE1BQW1CO0FBQUEsTUFDbEQ7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQWM7QUFBQSxNQUFXO0FBQUEsTUFDaEQ7QUFBQSxNQUFxQjtBQUFBLE1BQWlCO0FBQUEsSUFDeEM7QUFHQSxJQUFNLDZCQUE2QjtBQUFBLE1BQ2pDO0FBQUEsTUFBVztBQUFBLE1BQVk7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQWE7QUFBQSxNQUMzRDtBQUFBLE1BQVc7QUFBQSxNQUFRO0FBQUEsTUFBYTtBQUFBLE1BQVU7QUFBQSxNQUFVO0FBQUEsTUFBUTtBQUFBLE1BQzVEO0FBQUEsTUFBVztBQUFBLE1BQVM7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsSUFDN0Q7QUFvREEsSUFBTSwwQkFBMEI7QUFBQSxNQUM5QjtBQUFBLE1BQWE7QUFBQSxNQUFpQjtBQUFBLE1BQWlCO0FBQUEsTUFBaUI7QUFBQSxNQUNoRTtBQUFBLE1BQW1CO0FBQUEsTUFBbUI7QUFBQSxNQUFnQjtBQUFBLE1BQ3REO0FBQUEsTUFBaUI7QUFBQSxNQUFpQjtBQUFBLE1BQWlCO0FBQUEsTUFBUTtBQUFBLE1BQzNEO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFjO0FBQUEsTUFBWTtBQUFBLE1BQVc7QUFBQSxNQUMvRDtBQUFBLE1BQWlCO0FBQUEsTUFBaUI7QUFBQSxNQUFpQjtBQUFBLE1BQ25EO0FBQUEsTUFBWTtBQUFBLE1BQWE7QUFBQSxNQUFlO0FBQUEsTUFBYTtBQUFBLE1BQ3JEO0FBQUEsTUFBYTtBQUFBLE1BQWU7QUFBQSxNQUFlO0FBQUEsTUFBZ0I7QUFBQSxNQUMzRDtBQUFBLE1BQVc7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQVM7QUFBQSxNQUFXO0FBQUEsTUFDckQ7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQXFCO0FBQUEsTUFBVTtBQUFBLE1BQ3REO0FBQUEsTUFBb0I7QUFBQSxNQUF3QjtBQUFBLElBQzlDO0FBRUEsSUFBTSwyQkFBMkI7QUFBQSxNQUMvQjtBQUFBLE1BQVM7QUFBQSxNQUFRO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFTO0FBQUEsTUFDcEQ7QUFBQSxNQUFZO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFjO0FBQUEsTUFBWTtBQUFBLE1BQ2hFO0FBQUEsTUFBVTtBQUFBLE1BQWU7QUFBQSxNQUFZO0FBQUEsTUFBWTtBQUFBLE1BQWM7QUFBQSxNQUMvRDtBQUFBLE1BQWlCO0FBQUEsTUFBVztBQUFBLE1BQVU7QUFBQSxNQUFhO0FBQUEsTUFBZTtBQUFBLE1BQ2xFO0FBQUEsTUFBZTtBQUFBLE1BQWE7QUFBQSxNQUFlO0FBQUEsTUFBZTtBQUFBLE1BQzFEO0FBQUEsTUFBWTtBQUFBLE1BQVc7QUFBQSxNQUFXO0FBQUEsTUFBVztBQUFBLE1BQVk7QUFBQSxNQUN6RDtBQUFBLE1BQWE7QUFBQSxNQUFrQjtBQUFBLE1BQWlCO0FBQUEsTUFDaEQ7QUFBQSxNQUF3QjtBQUFBLE1BQWE7QUFBQSxNQUFvQjtBQUFBLElBQzNEO0FBdUJBLElBQU0sc0JBQXNCO0FBQUEsTUFDMUI7QUFBQSxNQUFhO0FBQUEsTUFBWTtBQUFBLE1BQWtCO0FBQUEsTUFDM0M7QUFBQSxNQUE2QjtBQUFBLE1BQWdCO0FBQUEsTUFDN0M7QUFBQSxNQUFhO0FBQUEsTUFBcUI7QUFBQSxNQUFxQjtBQUFBLE1BQ3ZEO0FBQUEsTUFBYTtBQUFBLE1BQWM7QUFBQSxNQUFXO0FBQUEsTUFBaUI7QUFBQSxNQUN2RDtBQUFBLE1BQWdCO0FBQUEsTUFBZ0I7QUFBQSxNQUFVO0FBQUEsTUFBYTtBQUFBLE1BQ3ZEO0FBQUEsTUFBdUI7QUFBQSxNQUFPO0FBQUEsTUFBZTtBQUFBLE1BQVk7QUFBQSxJQUMzRDtBQUVBLElBQU0sZUFBZTtBQUFBLE1BQ25CO0FBQUEsTUFBYTtBQUFBLE1BQVk7QUFBQSxNQUE2QjtBQUFBLE1BQ3REO0FBQUEsTUFBYTtBQUFBLElBQ2Y7QUFnQ0EsSUFBTSxlQUFlO0FBQUE7QUFBQSxNQUVuQjtBQUFBLE1BQWdCO0FBQUEsTUFBWTtBQUFBLE1BQVM7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBLE1BQVk7QUFBQSxNQUN4RTtBQUFBLE1BQVc7QUFBQSxNQUFVO0FBQUEsTUFBUztBQUFBLE1BQWM7QUFBQSxNQUFXO0FBQUEsTUFBVztBQUFBLE1BQVM7QUFBQSxNQUMzRTtBQUFBLE1BQWdCO0FBQUEsTUFBZ0I7QUFBQSxNQUFrQjtBQUFBO0FBQUEsTUFFbEQ7QUFBQSxNQUFXO0FBQUEsTUFBWTtBQUFBLE1BQWM7QUFBQSxNQUFZO0FBQUEsTUFBYztBQUFBLE1BQy9EO0FBQUEsTUFBYztBQUFBLE1BQWM7QUFBQSxNQUFlO0FBQUEsTUFBVztBQUFBLE1BQW1CO0FBQUEsTUFDekU7QUFBQSxNQUFVO0FBQUEsTUFBVztBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsTUFBVztBQUFBLE1BQWE7QUFBQSxNQUNsRTtBQUFBLE1BQVc7QUFBQSxNQUFRO0FBQUEsTUFBYTtBQUFBLE1BQVM7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQy9EO0FBQUEsTUFBWTtBQUFBLE1BQWE7QUFBQSxNQUFpQjtBQUFBLE1BQWtCO0FBQUE7QUFBQSxNQUU1RDtBQUFBLE1BQWE7QUFBQSxNQUFZO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFvQjtBQUFBLE1BQ3ZFO0FBQUEsTUFBZTtBQUFBLE1BQW1CO0FBQUEsTUFBa0I7QUFBQSxNQUNwRDtBQUFBLE1BQW1CO0FBQUEsTUFBZ0I7QUFBQSxNQUFZO0FBQUEsTUFBVztBQUFBO0FBQUEsTUFFMUQ7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUFjO0FBQUEsTUFBVztBQUFBLE1BQzNEO0FBQUEsTUFBVTtBQUFBLE1BQWlCO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsSUFDbkQ7QUFHQSxJQUFNLGtCQUFrQjtBQUFBO0FBQUEsTUFFdEI7QUFBQSxNQUFRO0FBQUEsTUFBUTtBQUFBLE1BQU87QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQU07QUFBQSxNQUFPO0FBQUEsTUFBVztBQUFBLE1BQU07QUFBQSxNQUNuRTtBQUFBLE1BQVE7QUFBQSxNQUFNO0FBQUEsTUFBUTtBQUFBLE1BQVU7QUFBQSxNQUFlO0FBQUEsTUFBTTtBQUFBLE1BQU07QUFBQTtBQUFBLE1BRTNEO0FBQUEsTUFBWTtBQUFBLE1BQWU7QUFBQSxNQUFXO0FBQUEsTUFBZTtBQUFBLE1BQU87QUFBQSxNQUM1RDtBQUFBLE1BQVk7QUFBQSxNQUFnQjtBQUFBLE1BQWdCO0FBQUEsTUFBYztBQUFBLE1BQzFEO0FBQUEsTUFBYTtBQUFBLE1BQVM7QUFBQSxNQUFjO0FBQUEsTUFBWTtBQUFBO0FBQUEsTUFFaEQ7QUFBQSxNQUFXO0FBQUEsTUFBVTtBQUFBLE1BQWE7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUNwRTtBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsTUFBTztBQUFBLE1BQUs7QUFBQTtBQUFBLE1BRWpDO0FBQUEsTUFBWTtBQUFBLE1BQVk7QUFBQSxNQUFXO0FBQUEsTUFBYztBQUFBLE1BQWE7QUFBQSxNQUM5RDtBQUFBLE1BQW1CO0FBQUEsTUFBTTtBQUFBLE1BQTBCO0FBQUEsTUFBZTtBQUFBLE1BQ2xFO0FBQUEsTUFBNEI7QUFBQSxNQUFlO0FBQUEsTUFBcUI7QUFBQSxNQUNoRTtBQUFBLE1BQStCO0FBQUEsTUFDL0I7QUFBQSxNQUFhO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFLO0FBQUEsTUFBVTtBQUFBLE1BQUs7QUFBQSxNQUMzRDtBQUFBLE1BQWU7QUFBQSxNQUFhO0FBQUEsTUFBVztBQUFBLE1BQVk7QUFBQTtBQUFBLE1BRW5EO0FBQUEsTUFBVztBQUFBLE1BQWM7QUFBQSxNQUFPO0FBQUEsTUFBTztBQUFBLE1BQU07QUFBQSxNQUFhO0FBQUEsTUFDMUQ7QUFBQSxNQUFRO0FBQUEsTUFBTztBQUFBLE1BQWdCO0FBQUEsTUFBYztBQUFBLE1BQzdDO0FBQUEsTUFBUTtBQUFBLE1BQWU7QUFBQSxNQUFNO0FBQUEsTUFBcUI7QUFBQSxNQUNsRDtBQUFBLE1BQVk7QUFBQSxNQUFhO0FBQUEsTUFBYTtBQUFBLE1BQWE7QUFBQSxNQUFTO0FBQUEsTUFBUztBQUFBO0FBQUEsTUFFckU7QUFBQSxNQUFxQjtBQUFBLE1BQWlCO0FBQUEsTUFBYTtBQUFBLE1BQ25EO0FBQUEsTUFBYztBQUFBLE1BQVk7QUFBQSxNQUF1QjtBQUFBLE1BQ2pEO0FBQUEsTUFBTztBQUFBLE1BQVE7QUFBQSxNQUFPO0FBQUEsTUFBTTtBQUFBO0FBQUEsTUFFNUI7QUFBQSxNQUFVO0FBQUEsTUFBYztBQUFBLE1BQWM7QUFBQSxNQUFhO0FBQUEsTUFBVztBQUFBLE1BQVE7QUFBQSxNQUN0RTtBQUFBLE1BQXVCO0FBQUEsTUFBa0I7QUFBQSxNQUFPO0FBQUE7QUFBQSxNQUVoRDtBQUFBLE1BQWtCO0FBQUEsTUFBa0I7QUFBQSxNQUFhO0FBQUEsTUFBZTtBQUFBLE1BQ2hFO0FBQUEsTUFBUztBQUFBLE1BQVM7QUFBQSxNQUFpQjtBQUFBLE1BQWE7QUFBQSxNQUFZO0FBQUEsSUFDOUQ7QUFHQSxJQUFNLGVBQWU7QUFBQSxNQUNuQjtBQUFBLE1BQWdCO0FBQUEsTUFBVztBQUFBLE1BQWU7QUFBQSxNQUFlO0FBQUEsTUFBTztBQUFBLE1BQU07QUFBQSxNQUN0RTtBQUFBLE1BQWdCO0FBQUEsTUFBb0I7QUFBQSxNQUFrQjtBQUFBLE1BQ3REO0FBQUEsTUFBd0I7QUFBQSxNQUFvQjtBQUFBLE1BQzVDO0FBQUEsTUFBbUI7QUFBQSxNQUFpQjtBQUFBLE1BQWE7QUFBQSxNQUNqRDtBQUFBLE1BQVE7QUFBQSxNQUFVO0FBQUEsTUFBUTtBQUFBLE1BQVM7QUFBQSxNQUFZO0FBQUEsTUFBYztBQUFBLE1BQzdEO0FBQUEsTUFBaUI7QUFBQSxNQUF5QjtBQUFBLE1BQzFDO0FBQUEsTUFBc0I7QUFBQSxNQUFNO0FBQUEsTUFBa0I7QUFBQSxNQUM5QztBQUFBLE1BQWU7QUFBQSxNQUFZO0FBQUEsTUFBVTtBQUFBLE1BQVU7QUFBQSxJQUNqRDtBQUdBLElBQU0sMkJBQTJCO0FBQUEsTUFDL0I7QUFBQSxNQUFpQjtBQUFBLE1BQVU7QUFBQSxNQUFhO0FBQUEsTUFBaUI7QUFBQSxNQUN6RDtBQUFBLE1BQW1CO0FBQUEsTUFBbUI7QUFBQSxNQUFnQjtBQUFBLE1BQ3REO0FBQUEsSUFDRjtBQTRHQSxJQUFNLGNBQWM7QUFBQSxNQUNsQixXQUFXLG9CQUFJLElBQUk7QUFBQSxRQUNqQjtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQVE7QUFBQSxRQUFPO0FBQUEsUUFBTTtBQUFBLFFBQU07QUFBQSxRQUFPO0FBQUEsUUFBTTtBQUFBLFFBQzdEO0FBQUEsUUFBTztBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBTztBQUFBLFFBQU07QUFBQSxRQUFNO0FBQUEsUUFBTTtBQUFBLFFBQU87QUFBQSxRQUFRO0FBQUEsUUFDL0Q7QUFBQSxRQUFNO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFDckQ7QUFBQSxRQUFPO0FBQUEsUUFBVTtBQUFBLFFBQVc7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQVM7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQ2pFO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQU07QUFBQSxRQUNoRTtBQUFBLFFBQVM7QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQVM7QUFBQSxRQUFNO0FBQUEsUUFBTTtBQUFBLFFBQU87QUFBQSxRQUFNO0FBQUEsUUFDMUQ7QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQVk7QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQU87QUFBQSxRQUFNO0FBQUEsUUFBTTtBQUFBLE1BQy9ELENBQUM7QUFBQSxNQUNELFNBQVMsb0JBQUksSUFBSTtBQUFBLFFBQ2Y7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFVO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFDaEU7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFBVTtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQ25FO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFPO0FBQUEsUUFBTTtBQUFBLFFBQU07QUFBQSxRQUFNO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFPO0FBQUEsUUFDaEU7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFBUztBQUFBLFFBQVU7QUFBQSxRQUN2RDtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBUTtBQUFBLFFBQU87QUFBQSxRQUNsRDtBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQVE7QUFBQSxNQUNwRCxDQUFDO0FBQUEsTUFDRCxjQUFjLG9CQUFJLElBQUk7QUFBQSxRQUNwQjtBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVE7QUFBQSxRQUN4RDtBQUFBLFFBQVU7QUFBQSxRQUFVO0FBQUEsUUFBVTtBQUFBLFFBQVU7QUFBQSxRQUFVO0FBQUEsUUFDbEQ7QUFBQSxRQUFpQjtBQUFBLFFBQU07QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFPO0FBQUEsUUFDbkQ7QUFBQSxRQUFVO0FBQUEsUUFBVTtBQUFBLFFBQVU7QUFBQSxRQUFPO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUNuRDtBQUFBLFFBQVE7QUFBQSxRQUFRO0FBQUEsUUFBTztBQUFBLFFBQU87QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQU87QUFBQSxRQUNyRDtBQUFBLFFBQU87QUFBQSxRQUFRO0FBQUEsUUFBUTtBQUFBLFFBQVM7QUFBQSxRQUFTO0FBQUEsUUFBUTtBQUFBLE1BQ25ELENBQUM7QUFBQSxJQUNIO0FBeUpBLElBQU0sdUJBQXVCO0FBQUEsTUFDM0I7QUFBQSxNQUFPO0FBQUEsTUFBVTtBQUFBLE1BQVM7QUFBQSxNQUFZO0FBQUEsTUFBYTtBQUFBLE1BQ25EO0FBQUEsTUFBVTtBQUFBLE1BQVU7QUFBQSxNQUFXO0FBQUEsTUFBVTtBQUFBLE1BQWU7QUFBQSxNQUN4RDtBQUFBLE1BQWE7QUFBQSxNQUFVO0FBQUEsTUFBVTtBQUFBLE1BQVk7QUFBQSxNQUFZO0FBQUEsSUFDM0Q7QUFBQTtBQUFBOzs7QUM1aUJBO0FBQUE7QUFBQTtBQUFBO0FBK0NBLGVBQU8sUUFBK0IsUUFBUSxRQUFRO0FBQ3BELFFBQU0sTUFBTSxRQUFRLE1BQU07QUFDMUIsUUFBTSxNQUFNLFFBQVEsTUFBTTtBQUMxQixNQUFJLElBQUksV0FBVyxVQUFXLFFBQU8sSUFBSSxPQUFPLEdBQUcsRUFBRSxJQUFJLElBQUksRUFBRSxJQUFJO0FBRW5FLFFBQU0sVUFBVSxXQUFXO0FBQzNCLFFBQU0sS0FBVSxJQUFJLFFBQVEsaUJBQWlCLEdBQUcsTUFBTSxHQUFHLEVBQUUsQ0FBQyxLQUFLO0FBRWpFLFFBQU0sS0FBSyxVQUFVLElBQUksSUFBSSxHQUFNO0FBQ25DLE1BQUksQ0FBQyxHQUFHLFNBQVM7QUFDZixXQUFPLElBQUksT0FBTyxHQUFHLEVBQUUsSUFBSSxJQUFJLEVBQUUsS0FBSztBQUFBLE1BQ3BDLE9BQU87QUFBQSxNQUNQLFlBQVksS0FBSyxNQUFNLEdBQUcsUUFBUSxLQUFLLElBQUksS0FBSyxHQUFJO0FBQUEsSUFDdEQsQ0FBQztBQUFBLEVBQ0g7QUFFQSxRQUFNO0FBQUEsSUFDSixJQUFJO0FBQUEsSUFBSTtBQUFBLElBQVE7QUFBQSxJQUFZO0FBQUEsSUFBVTtBQUFBLElBQVU7QUFBQSxJQUNoRCxPQUFPO0FBQUEsSUFBSyxXQUFXO0FBQUEsRUFDekIsSUFBSSxJQUFJLFNBQVMsQ0FBQztBQUVsQixRQUFNLFFBQVEsRUFBRSxLQUFLO0FBQ3JCLE1BQUksQ0FBQyxTQUFTLE1BQU0sU0FBUztBQUMzQixXQUFPLElBQUksT0FBTyxHQUFHLEVBQUUsSUFBSSxJQUFJLEVBQUUsS0FBSyxFQUFFLE9BQU8saUNBQWlDLENBQUM7QUFDbkYsTUFBSSxNQUFNLFNBQVM7QUFDakIsV0FBTyxJQUFJLE9BQU8sR0FBRyxFQUFFLElBQUksSUFBSSxFQUFFLEtBQUssRUFBRSxPQUFPLDJCQUEyQixDQUFDO0FBRTdFLFFBQU0sVUFBVSxLQUFLLElBQUksR0FBRyxTQUFTLElBQUksS0FBUyxDQUFDO0FBQ25ELFFBQU0sVUFBVSxLQUFLLElBQUksSUFBSSxLQUFLLElBQUksR0FBRyxTQUFTLFFBQVEsS0FBSyxFQUFFLENBQUM7QUFDbEUsUUFBTSxXQUFXLFVBQVUsS0FBSztBQUVoQyxRQUFNLFdBQVcsTUFBTSxLQUFLLElBQUksTUFBTSxJQUFJLFVBQVUsSUFBSSxRQUFRLElBQUksUUFBUSxJQUFJLGVBQWUsSUFBSSxPQUFPLElBQUksT0FBTztBQUNySCxRQUFNLFNBQVcsVUFBVSxRQUFRO0FBQ25DLE1BQUksUUFBUTtBQUNWLFdBQU8sS0FBSyxhQUFhLEVBQUUsT0FBTyxXQUFXLFFBQVEsRUFBRSxDQUFDO0FBQ3hELFdBQU8sSUFBSSxPQUFPLEdBQUcsRUFBRSxJQUFJLElBQUksRUFBRSxLQUFLLE1BQU07QUFBQSxFQUM5QztBQUVBLE1BQUk7QUFJRixVQUFNLEtBQUssZUFBZSxLQUFLO0FBQy9CLFdBQU8sS0FBSyxnQkFBZ0I7QUFBQSxNQUMxQixVQUFrQixHQUFHO0FBQUEsTUFDckIsWUFBa0IsR0FBRztBQUFBLE1BQ3JCLFFBQWtCLEdBQUc7QUFBQSxNQUNyQixrQkFBa0IsR0FBRyxvQkFBb0I7QUFBQSxNQUN6QyxnQkFBa0IsR0FBRyxrQkFBb0I7QUFBQSxNQUN6QztBQUFBLElBQ0YsQ0FBQztBQWFELFVBQU0sYUFBYSxFQUFFLFFBQVEsWUFBWSxVQUFVLFVBQVUsZ0JBQWdCO0FBRTdFLFVBQU0sYUFBYSxlQUFlLEVBQUU7QUFDcEMsVUFBTSxlQUFlLFdBQVcsU0FBUztBQUV6QyxRQUFJLGNBQWM7QUFDaEIsYUFBTyxLQUFLLG9CQUFvQjtBQUFBLFFBQzlCLFVBQVksR0FBRztBQUFBLFFBQ2YsWUFBWSxXQUFXLElBQUksUUFBTTtBQUFBLFVBQy9CLE9BQVksRUFBRTtBQUFBLFVBQ2QsWUFBWSxFQUFFLFdBQVcsTUFBTSxHQUFHLEVBQUU7QUFBQSxRQUN0QyxFQUFFO0FBQUEsTUFDSixDQUFDO0FBQUEsSUFDSDtBQUlBLFVBQU0sY0FBYyxlQUNoQixLQUFLLElBQUksTUFBUSxLQUFLLE1BQU0sT0FBUyxXQUFXLE1BQU0sQ0FBQyxJQUN2RDtBQUdKLFVBQU0sa0JBQWtCLGVBQWUsS0FBSyxLQUFLLEtBQUssV0FBVyxNQUFNLElBQUksS0FBSztBQUVoRixVQUFNLENBQUMsU0FBUyxHQUFHLGNBQWMsSUFBSSxNQUFNLFFBQVEsSUFBSTtBQUFBLE1BQ3JELHVCQUF1QixJQUFJLFVBQVU7QUFBQSxNQUNyQyxHQUFHLFdBQVc7QUFBQSxRQUFJLFNBQ2hCLFFBQVEsS0FBSztBQUFBLFVBQ1gsaUJBQWlCLEtBQUssZUFBZTtBQUFBLFVBQ3JDLElBQUksUUFBUSxhQUFXLFdBQVcsTUFBTSxRQUFRLENBQUMsQ0FBQyxHQUFHLFdBQVcsQ0FBQztBQUFBLFFBQ25FLENBQUM7QUFBQSxNQUNIO0FBQUEsSUFDRixDQUFDO0FBRUQsVUFBTSxVQUFVLGVBQWUsS0FBSztBQUNwQyxVQUFNLFVBQVUsa0JBQWtCLENBQUMsR0FBRyxTQUFTLEdBQUcsT0FBTyxDQUFDO0FBQzFELFdBQU8sS0FBSyw0QkFBNEIsRUFBRSxPQUFPLFFBQVEsT0FBTyxDQUFDO0FBT2pFLFFBQUksV0FBVyxRQUFRLE9BQU8sT0FBSyxnQkFBZ0IsR0FBRyxFQUFFLENBQUM7QUFDekQsV0FBTyxLQUFLLGlDQUFpQyxFQUFFLE9BQU8sU0FBUyxPQUFPLENBQUM7QUFLdkUsUUFBSSxTQUFTLFNBQVMsSUFBSTtBQUN4QixhQUFPLEtBQUssNEJBQTRCLEVBQUUsUUFBUSxTQUFTLE9BQU8sQ0FBQztBQUduRSxZQUFNLGFBQWEsTUFBTSxRQUFRLEtBQUs7QUFBQSxRQUNwQyxpQkFBaUIsRUFBRSxHQUFHLElBQUksWUFBWSxHQUFHLFNBQVMsR0FBRyxFQUFFO0FBQUEsUUFDdkQsSUFBSSxRQUFRLGFBQVcsV0FBVyxNQUFNLFFBQVEsQ0FBQyxDQUFDLEdBQUcsSUFBTSxDQUFDO0FBQUEsTUFDOUQsQ0FBQztBQUNELFlBQU0sY0FBYyxrQkFBa0IsQ0FBQyxHQUFHLFNBQVMsR0FBRyxVQUFVLENBQUM7QUFFakUsWUFBTSxrQkFBa0IsWUFBWSxPQUFPLE9BQUssZ0JBQWdCLEdBQUcsRUFBRSxDQUFDO0FBRXRFLFVBQUksZ0JBQWdCLFNBQVMsU0FBUyxPQUFRLFlBQVc7QUFFekQsVUFBSSxTQUFTLFNBQVMsTUFBTSxZQUFZLFNBQVMsR0FBRztBQUNsRCxtQkFBVztBQUFBLE1BQ2I7QUFDQSxhQUFPLEtBQUsseUJBQXlCLEVBQUUsT0FBTyxTQUFTLE9BQU8sQ0FBQztBQUFBLElBQ2pFO0FBS0EsVUFBTSxZQUFZLFNBQVMsSUFBSSxPQUFLO0FBQ2xDLFlBQU0sT0FBTyxtQkFBbUIsR0FBRyxHQUFHLFFBQVE7QUFDOUMsWUFBTSxnQkFBZ0IsZ0JBQWdCLElBQUksS0FBSztBQUMvQyxhQUFPO0FBQUEsUUFDTCxHQUFHO0FBQUEsUUFDSCxPQUFPO0FBQUEsUUFDUCxXQUFXLGtCQUFrQjtBQUFBLFVBQzNCLGdCQUFpQixFQUFFLG1CQUFtQixvQkFBb0IsR0FBRyxHQUFHLFFBQVE7QUFBQSxVQUN4RSxXQUFpQixFQUFFO0FBQUEsVUFDbkIsT0FBaUIsRUFBRTtBQUFBLFVBQ25CLFdBQWlCLEVBQUU7QUFBQSxVQUNuQixnQkFBaUIsRUFBRTtBQUFBLFVBQ25CLE1BQWlCLEVBQUU7QUFBQSxVQUNuQixRQUFpQixFQUFFO0FBQUEsVUFDbkIsYUFBaUIsRUFBRTtBQUFBLFVBQ25CLGFBQWlCLEVBQUUsaUJBQWlCO0FBQUEsVUFDcEMsWUFBaUIsRUFBRSxnQkFBaUI7QUFBQSxVQUNwQztBQUFBLFFBQ0YsQ0FBQztBQUFBLE1BQ0g7QUFBQSxJQUNGLENBQUM7QUFDRCxjQUFVLEtBQUssQ0FBQyxHQUFHLE1BQU07QUFDdkIsVUFBSSxFQUFFLFVBQVUsRUFBRSxNQUFPLFFBQU8sRUFBRSxRQUFRLEVBQUU7QUFDNUMsY0FBUSxFQUFFLGFBQWEsTUFBTSxFQUFFLGFBQWE7QUFBQSxJQUM5QyxDQUFDO0FBRUQsVUFBTSxhQUFhLEtBQUssSUFBSSxJQUFJLEtBQUssSUFBSSxJQUFJLFVBQVUsTUFBTSxDQUFDO0FBQzlELFFBQUksUUFBUSxVQUFVLE1BQU0sR0FBRyxVQUFVO0FBR3pDLFlBQVEscUJBQXFCLE9BQU8sVUFBVSxNQUFNLFlBQVksYUFBYSxFQUFFLENBQUM7QUFDaEYsV0FBTyxLQUFLLDhCQUE4QixFQUFFLE9BQU8sTUFBTSxPQUFPLENBQUM7QUFPakUsUUFBSSxpQkFBaUIsQ0FBQztBQUN0QixRQUFJO0FBQ0YsWUFBTSxpQkFBaUIsTUFBTSxNQUFNLEdBQUcsS0FBSyxJQUFJLElBQUksS0FBSyxJQUFJLElBQUksTUFBTSxNQUFNLENBQUMsQ0FBQztBQUU5RSx1QkFBaUIsTUFBTSxRQUFRLEtBQUs7QUFBQSxRQUNsQyxvQkFBb0IsZ0JBQWdCLEdBQUcsVUFBVSxHQUFHLFFBQVE7QUFBQSxRQUM1RCxJQUFJLFFBQVEsYUFBVyxXQUFXLE1BQU0sUUFBUSxDQUFDLENBQUMsR0FBRyxJQUFNLENBQUM7QUFBQSxNQUM5RCxDQUFDO0FBQ0QsYUFBTyxLQUFLLGlDQUFpQyxFQUFFLE9BQU8sZUFBZSxPQUFPLENBQUM7QUFBQSxJQUMvRSxTQUFTLFFBQVE7QUFFZixhQUFPLEtBQUssNEJBQTRCLEVBQUUsS0FBSyxPQUFPLFFBQVEsQ0FBQztBQUFBLElBQ2pFO0FBS0EsVUFBTSxXQUFXLGtCQUFrQixDQUFDLEdBQUcsV0FBVyxHQUFHLGNBQWMsQ0FBQztBQUtwRSxVQUFNLGVBQWUsaUJBQWlCLFVBQVUsVUFBVTtBQUsxRCxVQUFNLFdBQVcsYUFBYSxJQUFJLE9BQUs7QUFDckMsWUFBTSxPQUFnQixFQUFFLFNBQVMsbUJBQW1CLEdBQUcsR0FBRyxRQUFRO0FBQ2xFLFlBQU0sZ0JBQWdCLGdCQUFnQixJQUFJLEtBQUs7QUFDL0MsWUFBTSxZQUFnQixnQkFBZ0IsRUFBRSxTQUFTLEVBQUUsR0FBRyxHQUFHLFFBQVE7QUFDakUsWUFBTSxRQUFnQixrQkFBa0I7QUFBQSxRQUN0QyxnQkFBaUIsRUFBRSxtQkFBbUIsb0JBQW9CLEdBQUcsR0FBRyxRQUFRO0FBQUEsUUFDeEUsV0FBaUIsRUFBRTtBQUFBLFFBQ25CLE9BQWlCLEVBQUU7QUFBQSxRQUNuQixXQUFpQixFQUFFO0FBQUEsUUFDbkIsZ0JBQWlCLEVBQUU7QUFBQSxRQUNuQixNQUFpQixFQUFFO0FBQUEsUUFDbkIsUUFBaUIsRUFBRTtBQUFBLFFBQ25CLGFBQWlCLEVBQUU7QUFBQSxRQUNuQixhQUFpQixFQUFFLGlCQUFpQjtBQUFBLFFBQ3BDLFlBQWlCLEVBQUUsZ0JBQWlCO0FBQUEsUUFDcEM7QUFBQSxNQUNGLENBQUM7QUFDRCxhQUFPLEVBQUUsR0FBRyxTQUFTLEdBQUcsT0FBTyxTQUFTLEdBQUcsT0FBTyxLQUFLO0FBQUEsSUFDekQsQ0FBQztBQUVELFFBQUksU0FBUyxTQUFTLElBQUk7QUFDeEIsYUFBTyxLQUFLLDRCQUE0QixFQUFFLFVBQVUsU0FBUyxRQUFRLFdBQVcsVUFBVSxPQUFPLENBQUM7QUFDbEcsWUFBTSxjQUFjLElBQUksSUFBSSxTQUFTLElBQUksT0FBSyxFQUFFLEVBQUUsQ0FBQztBQUNuRCxZQUFNLFdBQVcsVUFDZCxPQUFPLE9BQUssQ0FBQyxZQUFZLElBQUksRUFBRSxFQUFFLENBQUMsRUFDbEMsTUFBTSxHQUFHLEtBQUssU0FBUyxNQUFNLEVBQzdCLElBQUksT0FBSztBQUNSLGNBQU0sT0FBTyxFQUFFLFNBQVMsbUJBQW1CLEdBQUcsR0FBRyxRQUFRO0FBQ3pELGVBQU8sRUFBRSxHQUFHLFNBQVMsR0FBRyxFQUFFLGFBQWEsR0FBRyxnQkFBZ0IsRUFBRSxTQUFTLEVBQUUsR0FBRyxHQUFHLFFBQVEsQ0FBQyxHQUFHLE9BQU8sS0FBSztBQUFBLE1BQ3ZHLENBQUM7QUFDSCxlQUFTLEtBQUssR0FBRyxRQUFRO0FBQUEsSUFDM0I7QUFHQSxVQUFNLFNBQVMsV0FBVyxRQUFRO0FBS2xDLFFBQUksVUFBVSxPQUFPLE1BQU0sR0FBRyxHQUFHO0FBTWpDLFFBQUksUUFBUSxTQUFTLE1BQU0sVUFBVSxTQUFTLEdBQUc7QUFDL0MsYUFBTyxLQUFLLDRCQUE0QixFQUFFLFNBQVMsUUFBUSxPQUFPLENBQUM7QUFDbkUsWUFBTSxjQUFjLElBQUksSUFBSSxRQUFRLElBQUksT0FBSyxFQUFFLEVBQUUsQ0FBQztBQUNsRCxZQUFNLFdBQWMsVUFDakIsT0FBTyxPQUFLLENBQUMsWUFBWSxJQUFJLEVBQUUsRUFBRSxDQUFDLEVBQ2xDLE1BQU0sR0FBRyxLQUFLLFFBQVEsTUFBTSxFQUM1QixJQUFJLE9BQUs7QUFDUixjQUFNLE9BQU8sRUFBRSxTQUFTLG1CQUFtQixHQUFHLEdBQUcsUUFBUTtBQUN6RCxlQUFPLEVBQUUsR0FBRyxTQUFTLEdBQUcsRUFBRSxhQUFhLEdBQUcsZ0JBQWdCLEVBQUUsU0FBUyxFQUFFLEdBQUcsR0FBRyxRQUFRLENBQUMsR0FBRyxPQUFPLEtBQUs7QUFBQSxNQUN2RyxDQUFDO0FBQ0gsZ0JBQVUsV0FBVyxDQUFDLEdBQUcsU0FBUyxHQUFHLFFBQVEsQ0FBQyxFQUFFLE1BQU0sR0FBRyxFQUFFO0FBQUEsSUFDN0Q7QUFLQSxjQUFVLFdBQVcsT0FBTztBQUM1QixXQUFPLEtBQUssOEJBQThCLEVBQUUsT0FBTyxRQUFRLE9BQU8sQ0FBQztBQVVuRSxVQUFNLEtBQUssd0JBQXdCLFNBQVMsR0FBRyxVQUFVLEdBQUcsUUFBUTtBQUNwRSxXQUFPLEtBQUssNkJBQTZCO0FBQUEsTUFDdkMsT0FBaUIsR0FBRyxNQUFNO0FBQUEsTUFDMUIsT0FBaUIsR0FBRyxNQUFNO0FBQUEsTUFDMUIsVUFBaUIsR0FBRztBQUFBLE1BQ3BCLFNBQWlCLEdBQUc7QUFBQSxNQUNwQixhQUFpQixHQUFHO0FBQUEsTUFDcEIsaUJBQWlCLEdBQUcsZUFBZSxtQkFBbUI7QUFBQSxNQUN0RCxnQkFBaUIsR0FBRyxlQUFlLGtCQUFtQixDQUFDO0FBQUEsTUFDdkQsYUFBaUIsR0FBRyxZQUFZLGVBQXNCO0FBQUEsTUFDdEQsWUFBaUIsR0FBRyxZQUFZLGdCQUFzQixDQUFDO0FBQUEsTUFDdkQsWUFBaUIsR0FBRyxZQUFZLGNBQXNCO0FBQUEsTUFDdEQsU0FBaUIsR0FBRztBQUFBLElBQ3RCLENBQUM7QUFNRCxRQUFJO0FBQ0osUUFBSTtBQUNKLFFBQUksR0FBRyxpQkFBaUI7QUFDdEIsb0JBQWMsR0FBRztBQUNqQixtQkFBYztBQUFBLElBQ2hCLFdBQVcsQ0FBQyxHQUFHLFNBQVM7QUFDdEIsb0JBQWMsR0FBRztBQUNqQixtQkFBYztBQUNkLGFBQU8sS0FBSyxrQkFBa0IsRUFBRSxPQUFPLEdBQUcsVUFBVSxRQUFRLDhDQUF5QyxDQUFDO0FBQUEsSUFDeEcsT0FBTztBQUVMLFlBQU0sZ0JBQWdCO0FBQUEsUUFDcEIsT0FBWSxHQUFHO0FBQUEsUUFDZixRQUFZLEdBQUc7QUFBQSxRQUNmLE9BQVk7QUFBQSxRQUNaLE1BQVk7QUFBQSxRQUNaLFVBQVk7QUFBQSxRQUNaLFNBQVksQ0FBQztBQUFBLFFBQ2IsUUFBWSxDQUFDO0FBQUEsUUFDYixZQUFZLFFBQVE7QUFBQSxRQUNwQixTQUFZLENBQUM7QUFBQSxRQUNiLG1CQUFtQjtBQUFBLE1BQ3JCO0FBQ0EsZ0JBQVUsVUFBVSxlQUFlLEdBQU07QUFDekMsYUFBTyxLQUFLLHFCQUFxQixFQUFFLE9BQU8sV0FBVyxRQUFRLEVBQUUsQ0FBQztBQUNoRSxhQUFPLElBQUksT0FBTyxHQUFHLEVBQUUsSUFBSSxJQUFJLEVBQUUsS0FBSyxhQUFhO0FBQUEsSUFDckQ7QUFJQSxjQUFVLFdBQVcsWUFBWSxJQUFJLFFBQU0sRUFBRSxHQUFHLEdBQUcsYUFBYSxXQUFXLEVBQUUsQ0FBQztBQUs5RSxVQUFNLFFBQVcsUUFBUTtBQUN6QixVQUFNLFdBQVcsUUFBUSxNQUFNLFNBQVMsVUFBVSxPQUFPO0FBQ3pELFVBQU0sU0FBVyxZQUFZLE9BQU87QUFFcEMsVUFBTSxXQUFXO0FBQUEsTUFDZixPQUFjLEdBQUc7QUFBQSxNQUNqQixlQUFlLEdBQUcsb0JBQW9CLGNBQWMsR0FBRyxrQkFBa0IsR0FBRztBQUFBLE1BQzVFLFFBQWMsR0FBRztBQUFBLE1BQ2pCLGFBQWM7QUFBQSxNQUNkO0FBQUEsTUFDQSxNQUFjO0FBQUEsTUFDZCxVQUFjO0FBQUEsTUFDZCxTQUFjO0FBQUEsTUFDZDtBQUFBLE1BQ0EsWUFBYyxRQUFRO0FBQUEsTUFDdEIsU0FBYyxpQkFBaUIsT0FBTztBQUFBLE1BQ3RDLEdBQUksZ0JBQWdCO0FBQUEsUUFDbEIsWUFBYTtBQUFBLFFBQ2IsWUFBYSxXQUFXLElBQUksT0FBSyxFQUFFLGNBQWM7QUFBQSxNQUNuRDtBQUFBLE1BQ0EsR0FBSSxHQUFHLG9CQUFvQixXQUFXO0FBQUEsUUFDcEMsYUFBYSxHQUFHLG1CQUFtQjtBQUFBLFFBQ25DLGNBQWMsR0FBRyxtQkFBbUI7QUFBQSxNQUN0QztBQUFBLElBQ0Y7QUFFQSxjQUFVLFVBQVUsVUFBVSxHQUFNO0FBQ3BDLFdBQU8sS0FBSyxlQUFlLEVBQUUsT0FBTyxPQUFPLFdBQVcsUUFBUSxFQUFFLENBQUM7QUFDakUsV0FBTyxJQUFJLE9BQU8sR0FBRyxFQUFFLElBQUksSUFBSSxFQUFFLEtBQUssUUFBUTtBQUFBLEVBRWhELFNBQVMsS0FBSztBQUNaLFdBQU8sTUFBTSxnQkFBZ0IsRUFBRSxPQUFPLEtBQUssSUFBSSxTQUFTLE9BQU8sSUFBSSxNQUFNLENBQUM7QUFDMUUsUUFBSTtBQUNGLFlBQU0sV0FBVyxNQUFNLHFCQUFxQixLQUFLO0FBQ2pELGFBQU8sSUFBSSxPQUFPLEdBQUcsRUFBRSxJQUFJLElBQUksRUFBRSxLQUFLLFFBQVE7QUFBQSxJQUNoRCxTQUFTLEdBQUc7QUFBQSxJQUFDO0FBQ2IsV0FBTyxJQUFJLE9BQU8sR0FBRyxFQUFFLElBQUksSUFBSSxFQUFFLEtBQUssRUFBRSxPQUFPLDBDQUEwQyxDQUFDO0FBQUEsRUFDNUY7QUFDRjtBQUdBLFNBQVMsU0FBUyxHQUFHLE9BQU8sV0FBVztBQUNyQyxTQUFPO0FBQUEsSUFDTCxJQUFpQixFQUFFO0FBQUEsSUFDbkIsT0FBaUIsRUFBRSxTQUFtQjtBQUFBLElBQ3RDLFVBQWlCLEVBQUUsWUFBbUI7QUFBQSxJQUN0QyxTQUFpQixFQUFFLFdBQW1CLENBQUM7QUFBQSxJQUN2QyxTQUFpQixFQUFFLFdBQW1CO0FBQUEsSUFDdEMsTUFBaUIsRUFBRSxRQUFtQjtBQUFBLElBQ3RDLEtBQWlCLEVBQUUsT0FBbUI7QUFBQSxJQUN0QyxNQUFpQixFQUFFLFFBQW1CO0FBQUEsSUFDdEMsV0FBaUIsRUFBRSxhQUFtQjtBQUFBLElBQ3RDLFlBQWlCLEVBQUUsY0FBbUI7QUFBQSxJQUN0QyxRQUFpQixFQUFFLFVBQW1CO0FBQUEsSUFDdEMsaUJBQWlCLEVBQUUsbUJBQW1CO0FBQUEsSUFDdEMsWUFBaUIsRUFBRSxjQUFtQixDQUFDO0FBQUEsSUFDdkMsVUFBaUIsRUFBRSxZQUFtQixDQUFDO0FBQUEsSUFDdkMsUUFBaUIsRUFBRSxRQUFRLEVBQUUsRUFBRSxVQUFVLENBQUMsR0FBRyxTQUFTLFFBQVEsSUFDekMsQ0FBQyxHQUFJLEVBQUUsVUFBVSxDQUFDLEdBQUksUUFBUSxJQUM3QixFQUFFLFVBQVUsQ0FBQztBQUFBLElBQ25DLE1BQWlCLEVBQUUsT0FBTyxtQ0FBbUMsRUFBRSxJQUFJLE1BQU8sRUFBRSxTQUFTLEVBQUUsTUFBTSxtQkFBbUIsRUFBRSxHQUFHLEtBQUs7QUFBQSxJQUMxSCxjQUFpQixFQUFFLGdCQUFtQjtBQUFBLElBQ3RDLGNBQWlCLEVBQUUsaUJBQW1CO0FBQUEsSUFDdEMsYUFBaUIsRUFBRSxnQkFBbUI7QUFBQSxJQUN0QztBQUFBLElBQ0EsWUFBaUI7QUFBQSxJQUNqQixRQUFpQixFQUFFLFVBQW1CO0FBQUEsRUFDeEM7QUFDRjtBQUtBLFNBQVMsZ0JBQWdCLEdBQUcsSUFBSTtBQUM5QixNQUFJLENBQUMsR0FBRyxVQUFVLE9BQVEsUUFBTztBQUVqQyxRQUFNLGlCQUFpQjtBQUFBLElBQ3JCLEVBQUUsU0FBZTtBQUFBLElBQ2pCLEVBQUUsWUFBZTtBQUFBLElBQ2pCLEVBQUUsV0FBZTtBQUFBLElBQ2pCLEdBQUksRUFBRSxjQUFjLENBQUM7QUFBQSxJQUNyQixHQUFJLEVBQUUsWUFBYyxDQUFDO0FBQUEsRUFDdkIsRUFBRSxLQUFLLEdBQUcsRUFBRSxZQUFZO0FBR3hCLE1BQUksR0FBRyxTQUFTLEtBQUssT0FBSyxlQUFlLFNBQVMsRUFBRSxZQUFZLENBQUMsQ0FBQyxFQUFHLFFBQU87QUFHNUUsTUFBSSxvQkFBb0IsR0FBRyxHQUFHLFFBQVEsSUFBSSxLQUFNLFFBQU87QUFFdkQsU0FBTztBQUNUO0FBR0EsZUFBZSx1QkFBdUIsSUFBSSxZQUFZO0FBQ3BELE1BQUk7QUFDRixVQUFNLEtBQVUsVUFBVTtBQUMxQixVQUFNLFVBQVUsYUFBYSxVQUFVO0FBRXZDLFVBQU0sQ0FBQyxZQUFZLFNBQVMsSUFBSSxNQUFNLFFBQVEsSUFBSTtBQUFBLE1BQ2hELEdBQUcsT0FBTztBQUFBLFFBQ1IsT0FBTztBQUFBLFFBQ1AsTUFBTztBQUFBLFFBQ1AsT0FBTyxrQkFBa0IsR0FBRyxZQUFZLE9BQU87QUFBQSxRQUMvQyxTQUFTO0FBQUEsTUFDWCxDQUFDLEVBQUUsTUFBTSxNQUFNLElBQUk7QUFBQSxNQUNuQixVQUFVLEdBQUcsVUFBVSxFQUFFLE1BQU0sTUFBTSxJQUFJLE1BQU0sR0FBRyxFQUFFLEtBQUssQ0FBQyxDQUFDO0FBQUEsSUFDN0QsQ0FBQztBQUVELFVBQU0sY0FBZSxZQUFZLE1BQU0sUUFBUSxDQUFDO0FBQ2hELFFBQU0sZUFBZSxDQUFDO0FBRXRCLFFBQUksQ0FBQyxVQUFVLE1BQU0sT0FBSyxNQUFNLENBQUMsR0FBRztBQUNsQyxVQUFJO0FBQ0YsY0FBTSxTQUFTLE1BQU0sR0FBRyxPQUFPO0FBQUEsVUFDN0IsT0FBTztBQUFBLFVBQ1AsS0FBSztBQUFBLFlBQ0gsT0FBTztBQUFBLFlBQWEsY0FBYztBQUFBLFlBQ2xDLEdBQUc7QUFBQSxZQUFLLGdCQUFnQjtBQUFBLFlBQ3hCLFFBQVEsUUFBUSxTQUFTLFVBQVU7QUFBQSxVQUNyQztBQUFBLFVBQ0EsTUFBTTtBQUFBLFVBQUssU0FBUztBQUFBLFFBQ3RCLENBQUM7QUFDRCx1QkFBZSxPQUFPLE1BQU0sUUFBUSxDQUFDO0FBQUEsTUFDdkMsU0FBUyxHQUFHO0FBQUEsTUFBQztBQUFBLElBQ2Y7QUFFQSxRQUFJLENBQUMsWUFBWSxVQUFVLENBQUMsYUFBYSxPQUFRLFFBQU8sQ0FBQztBQUd6RCxVQUFNLFlBQVksWUFBWSxNQUFNLE9BQU8sU0FBUyxZQUFZO0FBQ2hFLFVBQU0sV0FBWSxZQUFZO0FBRTlCLFVBQU0sUUFBUSxxQkFBcUIsYUFBYSxZQUFZO0FBQzVELFVBQU0sU0FBUyxNQUFNLENBQUMsR0FBRyxhQUFhO0FBRXRDLFdBQU8sTUFBTSxNQUFNLEdBQUcsRUFBRSxFQUFFLElBQUksVUFBUTtBQUFBLE1BQ3BDLEdBQUksSUFBSSxXQUFXLENBQUM7QUFBQSxNQUNwQixJQUFJLElBQUk7QUFBQSxNQUNSLGlCQUFpQixZQUNYLElBQUksYUFBYSxLQUFLLFNBQVUsT0FDakMsSUFBSSxhQUFhLEtBQUs7QUFBQSxJQUM3QixFQUFFO0FBQUEsRUFDSixTQUFTLEdBQUc7QUFDVixXQUFPLENBQUM7QUFBQSxFQUNWO0FBQ0Y7QUFHQSxlQUFlLGlCQUFpQixJQUFJLGNBQWM7QUFDaEQsUUFBTSxTQUFTLENBQUM7QUFDaEIsUUFBTSxJQUFTLEdBQUcsWUFBWSxHQUFHO0FBRWpDLFFBQU0sQ0FBQyxJQUFJLElBQUksSUFBSSxJQUFJLElBQUksSUFBSSxNQUFNLE1BQU0sRUFBRSxJQUFJLE1BQU0sUUFBUSxXQUFXO0FBQUEsSUFDeEUsWUFBWSxHQUFHLFlBQThCLEtBQUssSUFBSSxjQUFjLEVBQUUsQ0FBQztBQUFBLElBQ3ZFLGNBQWMsR0FBRyxZQUE0QixLQUFLLElBQUksY0FBYyxFQUFFLENBQUM7QUFBQSxJQUN2RSxjQUFjLEdBQUcsWUFBNEIsS0FBSyxJQUFJLGNBQWMsRUFBRSxDQUFDO0FBQUEsSUFDdkUscUJBQXFCLEdBQUcsWUFBcUIsS0FBSyxJQUFJLGNBQWMsRUFBRSxDQUFDO0FBQUEsSUFDdkUsb0JBQW9CLEdBQXlCLEVBQUU7QUFBQSxJQUMvQyxnQkFBZ0IsR0FBNkIsRUFBRTtBQUFBLElBQy9DLG1CQUFtQixHQUEwQixFQUFFO0FBQUEsSUFDL0MsbUJBQW1CLEdBQTBCLEVBQUU7QUFBQSxJQUMvQyxhQUFhLEdBQWdDLEVBQUU7QUFBQSxFQUNqRCxDQUFDO0FBR0QsYUFBVyxPQUFRLEdBQUcsU0FBVyxDQUFDLEdBQUk7QUFBRSxRQUFJO0FBQUUsYUFBTyxLQUFLLGdCQUFnQixHQUFHLENBQUM7QUFBQSxJQUFHLFNBQVMsR0FBRztBQUFBLElBQUM7QUFBQSxFQUFFO0FBQ2hHLGFBQVcsT0FBUSxHQUFHLFNBQVcsQ0FBQyxHQUFJO0FBQUUsUUFBSTtBQUFFLGFBQU8sS0FBSyxrQkFBa0IsR0FBRyxDQUFDO0FBQUEsSUFBRyxTQUFTLEdBQUc7QUFBQSxJQUFDO0FBQUEsRUFBRTtBQUNsRyxhQUFXLE9BQVEsR0FBRyxTQUFXLENBQUMsR0FBSTtBQUFFLFFBQUk7QUFBRSxhQUFPLEtBQUssa0JBQWtCLEdBQUcsQ0FBQztBQUFBLElBQUcsU0FBUyxHQUFHO0FBQUEsSUFBQztBQUFBLEVBQUU7QUFDbEcsYUFBVyxPQUFRLEdBQUcsU0FBVyxDQUFDLEdBQUk7QUFBRSxRQUFJO0FBQUUsYUFBTyxLQUFLLHlCQUF5QixHQUFHLENBQUM7QUFBQSxJQUFHLFNBQVMsR0FBRztBQUFBLElBQUM7QUFBQSxFQUFFO0FBR3pHLGFBQVcsT0FBUSxHQUFHLFNBQVcsQ0FBQyxHQUFJO0FBQUUsUUFBSTtBQUFFLGFBQU8sS0FBSyx1QkFBdUIsR0FBRyxDQUFDO0FBQUEsSUFBRyxTQUFTLEdBQUc7QUFBQSxJQUFDO0FBQUEsRUFBRTtBQUd2RyxhQUFXLE9BQVEsR0FBRyxTQUFXLENBQUMsR0FBSTtBQUNwQyxRQUFJO0FBQ0YsWUFBTSxJQUFJLGdCQUFnQjtBQUFBLFFBQ3hCLEtBQUssSUFBSSxlQUFlO0FBQUEsUUFBSyxNQUFNLElBQUk7QUFBQSxRQUFNLEtBQUs7QUFBQSxRQUNsRCxVQUFVLElBQUksWUFBWTtBQUFBLFFBQUksU0FBUyxDQUFDO0FBQUEsUUFBRyxNQUFNLElBQUk7QUFBQSxRQUFNLFdBQVcsQ0FBQztBQUFBLE1BQ3pFLENBQUM7QUFDRCxhQUFPLEtBQUssRUFBRSxHQUFHLEdBQUcsY0FBYyxhQUFhLFFBQVEsSUFBSSxDQUFDO0FBQUEsSUFDOUQsU0FBUyxHQUFHO0FBQUEsSUFBQztBQUFBLEVBQ2Y7QUFHQSxhQUFXLE9BQVEsS0FBSyxTQUFTLENBQUMsR0FBSTtBQUNwQyxRQUFJO0FBQ0YsWUFBTSxJQUFJLGtCQUFrQixHQUFHO0FBQy9CLGFBQU8sS0FBSyxFQUFFLEdBQUcsR0FBRyxjQUFjLGVBQWUsQ0FBQztBQUFBLElBQ3BELFNBQVMsR0FBRztBQUFBLElBQUM7QUFBQSxFQUNmO0FBQ0EsYUFBVyxPQUFRLEtBQUssU0FBUyxDQUFDLEdBQUk7QUFDcEMsUUFBSTtBQUNGLFlBQU0sSUFBSSxrQkFBa0IsR0FBRztBQUMvQixhQUFPLEtBQUssRUFBRSxHQUFHLEdBQUcsY0FBYyxlQUFlLENBQUM7QUFBQSxJQUNwRCxTQUFTLEdBQUc7QUFBQSxJQUFDO0FBQUEsRUFDZjtBQUdBLGFBQVcsT0FBUSxHQUFHLFNBQVcsQ0FBQyxHQUFJO0FBQUUsUUFBSTtBQUFFLGFBQU8sS0FBSyxnQkFBZ0IsR0FBRyxDQUFDO0FBQUEsSUFBRyxTQUFTLEdBQUc7QUFBQSxJQUFDO0FBQUEsRUFBRTtBQUVoRyxTQUFPLEtBQUssZ0JBQWdCO0FBQUEsSUFDMUIsUUFBYyxHQUFHLE9BQU8sVUFBWTtBQUFBLElBQ3BDLFVBQWMsR0FBRyxPQUFPLFVBQVk7QUFBQSxJQUNwQyxVQUFjLEdBQUcsT0FBTyxVQUFZO0FBQUEsSUFDcEMsaUJBQWlCLEdBQUcsT0FBTyxVQUFVO0FBQUEsSUFDckMsZ0JBQWlCLEdBQUcsT0FBTyxVQUFVO0FBQUEsSUFDckMsWUFBYyxHQUFHLE9BQU8sVUFBWTtBQUFBLElBQ3BDLFVBQWMsS0FBSyxPQUFPLFVBQVU7QUFBQSxJQUNwQyxVQUFjLEtBQUssT0FBTyxVQUFVO0FBQUEsSUFDcEMsU0FBYyxHQUFHLE9BQU8sVUFBWTtBQUFBLEVBQ3RDLENBQUM7QUFFRCxTQUFPO0FBQ1Q7QUFJQSxlQUFlLG9CQUFvQixPQUFPLFVBQVUsVUFBVTtBQUM1RCxRQUFNLGVBQWU7QUFDckIsUUFBTSxnQkFBZ0I7QUFDdEIsUUFBTSxjQUFjO0FBRXBCLFFBQU0sV0FBVyxDQUFDO0FBR2xCLFFBQU0sWUFBWSxDQUFDLEtBQUssWUFBWSxrQkFBa0IsSUFBSSxJQUFJLE9BQUs7QUFDakUsUUFBSSxDQUFDLEdBQUcsTUFBTyxRQUFPO0FBRXRCLFFBQUk7QUFDRixZQUFNLE9BQU8seUJBQXlCLENBQUM7QUFFdkMsV0FBSyxnQkFBZ0IsZUFBZTtBQUNwQyxXQUFLLGVBQWdCLGVBQWU7QUFDcEMsV0FBSyxnQkFBZ0I7QUFFckIsV0FBSyxnQkFBa0Isb0JBQW9CLE1BQU0sUUFBUTtBQUN6RCxXQUFLLGtCQUFrQixLQUFLO0FBRTVCLGFBQU87QUFBQSxJQUVULFNBQVMsR0FBRztBQUNWLGFBQU87QUFBQSxJQUNUO0FBQUEsRUFDRixDQUFDLEVBQUUsT0FBTyxPQUFPO0FBR2pCLFdBQVMsSUFBSSxHQUFHLElBQUksTUFBTSxRQUFRLEtBQUssYUFBYTtBQUNsRCxVQUFNLFFBQVEsTUFBTSxNQUFNLEdBQUcsSUFBSSxXQUFXO0FBRTVDLFVBQU0sVUFBVSxNQUFNLFFBQVEsV0FBVyxNQUFNLElBQUksT0FBTyxTQUFTO0FBQ2pFLFVBQUksVUFBVTtBQUVkLFVBQUk7QUFDRixrQkFBVSxNQUFNLHlCQUF5QixLQUFLLEtBQUssS0FBSyxPQUFPLEtBQUssSUFBSTtBQUFBLE1BQzFFLFNBQVMsR0FBRztBQUFBLE1BQUM7QUFFYixVQUFJLENBQUMsUUFBUyxRQUFPLENBQUM7QUFHdEIsWUFBTSxjQUFjLENBQUMsTUFBTSxRQUFRLEtBQUssQ0FBQyxHQUFHLElBQUksUUFBUSxPQUFLLFdBQVcsTUFBTSxFQUFFLENBQUMsQ0FBQyxHQUFHLEdBQUssQ0FBQyxDQUFDLENBQUM7QUFDN0YsWUFBTSxDQUFDLFNBQVMsUUFBUSxJQUFJLE1BQU0sUUFBUSxXQUFXO0FBQUEsUUFDbkQsWUFBWSxnQkFBZ0IsU0FBUyxFQUFFLENBQUM7QUFBQSxRQUN4QyxZQUFZLGVBQWUsU0FBUyxFQUFFLENBQUM7QUFBQSxNQUN6QyxDQUFDO0FBRUQsWUFBTSxVQUFXLFFBQVEsU0FBVSxDQUFDO0FBQ3BDLFlBQU0sV0FBVyxTQUFTLFNBQVMsQ0FBQztBQUdwQyxZQUFNLFdBQVksVUFBVSxTQUFVLGFBQWEsT0FBTztBQUMxRCxZQUFNLFlBQVksVUFBVSxVQUFVLFlBQWEsT0FBTztBQUcxRCxZQUFNLFdBQVcsQ0FBQyxNQUNoQixzQkFBc0IsR0FBRyxVQUFVLElBQUksS0FDdkMsb0JBQW9CLEdBQUcsUUFBUSxJQUFJO0FBRXJDLFlBQU0sZUFBZ0IsU0FBUyxPQUFPLFFBQVE7QUFDOUMsWUFBTSxnQkFBZ0IsVUFBVSxPQUFPLFFBQVE7QUFHL0MsWUFBTSxPQUFPLENBQUMsUUFBUSxJQUNuQixLQUFLLENBQUMsR0FBRyxNQUFNO0FBQ2QsY0FBTSxNQUFNLEVBQUUsYUFBYSxLQUFLLE9BQU8sRUFBRSxpQkFBaUIsS0FBSztBQUMvRCxjQUFNLE1BQU0sRUFBRSxhQUFhLEtBQUssT0FBTyxFQUFFLGlCQUFpQixLQUFLO0FBQy9ELGVBQU8sS0FBSztBQUFBLE1BQ2QsQ0FBQyxFQUNBLE1BQU0sR0FBRyxhQUFhO0FBRXpCLGFBQU87QUFBQSxRQUNMLEdBQUcsS0FBSyxZQUFZO0FBQUEsUUFDcEIsR0FBRyxLQUFLLGFBQWE7QUFBQSxNQUN2QjtBQUFBLElBQ0YsQ0FBQyxDQUFDO0FBRUYsZUFBVyxLQUFLLFNBQVM7QUFDdkIsVUFBSSxFQUFFLFdBQVcsYUFBYTtBQUM1QixpQkFBUyxLQUFLLEdBQUcsRUFBRSxLQUFLO0FBQUEsTUFDMUI7QUFBQSxJQUNGO0FBQUEsRUFDRjtBQUdBLE1BQUksU0FBUyxTQUFTLGNBQWM7QUFDbEMsYUFBUyxLQUFLLENBQUMsR0FBRyxNQUFNO0FBQ3RCLFlBQU0sTUFBTSxFQUFFLGFBQWEsS0FBSyxPQUFPLEVBQUUsaUJBQWlCLEtBQUs7QUFDL0QsWUFBTSxNQUFNLEVBQUUsYUFBYSxLQUFLLE9BQU8sRUFBRSxpQkFBaUIsS0FBSztBQUMvRCxhQUFPLEtBQUs7QUFBQSxJQUNkLENBQUM7QUFDRCxhQUFTLFNBQVM7QUFBQSxFQUNwQjtBQUVBLFNBQU87QUFDVDtBQUdBLFNBQVMsa0JBQWtCLFFBQVE7QUFDakMsUUFBTSxPQUFVLG9CQUFJLElBQUk7QUFDeEIsUUFBTSxVQUFVLG9CQUFJLElBQUk7QUFFeEIsYUFBVyxLQUFLLFFBQVE7QUFDdEIsUUFBSSxDQUFDLEdBQUcsTUFBTztBQUVmLFFBQUksS0FBSyxJQUFJLEVBQUUsRUFBRSxHQUFHO0FBQ2xCLFdBQUssSUFBSSxFQUFFLElBQUksYUFBYSxLQUFLLElBQUksRUFBRSxFQUFFLEdBQUcsQ0FBQyxDQUFDO0FBQzlDO0FBQUEsSUFDRjtBQUVBLFVBQU0sS0FBSyxTQUFTLEVBQUUsT0FBTyxFQUFFLElBQUk7QUFDbkMsUUFBSSxRQUFRLElBQUksRUFBRSxHQUFHO0FBQ25CLFlBQU0sVUFBVSxRQUFRLElBQUksRUFBRTtBQUM5QixXQUFLLElBQUksU0FBUyxhQUFhLEtBQUssSUFBSSxPQUFPLEdBQUcsQ0FBQyxDQUFDO0FBQ3BEO0FBQUEsSUFDRjtBQUVBLFNBQUssSUFBSSxFQUFFLElBQUksQ0FBQztBQUNoQixZQUFRLElBQUksSUFBSSxFQUFFLEVBQUU7QUFBQSxFQUN0QjtBQUVBLFNBQU8sQ0FBQyxHQUFHLEtBQUssT0FBTyxDQUFDO0FBQzFCO0FBR0EsU0FBUyxXQUFXLFFBQVE7QUFDMUIsUUFBTSxPQUFPLG9CQUFJLElBQUk7QUFDckIsU0FBTyxPQUFPLE9BQU8sT0FBSztBQUN4QixVQUFNLE1BQU0sRUFBRSxNQUFNLE9BQU8sRUFBRSxHQUFHLEtBQUssU0FBUyxFQUFFLE9BQU8sRUFBRSxJQUFJO0FBQzdELFFBQUksS0FBSyxJQUFJLEdBQUcsRUFBRyxRQUFPO0FBQzFCLFNBQUssSUFBSSxHQUFHO0FBQ1osV0FBTztBQUFBLEVBQ1QsQ0FBQztBQUNIO0FBR0EsU0FBUyxpQkFBaUIsUUFBUSxFQUFFLFFBQVEsWUFBWSxVQUFVLFVBQVUsZ0JBQWdCLEdBQUc7QUFDN0YsU0FBTyxPQUFPLE9BQU8sT0FBSztBQUN4QixRQUFJLFVBQW1CLEVBQUUsV0FBb0IsT0FBaUIsUUFBTztBQUNyRSxRQUFJLGNBQW1CLEVBQUUsZUFBb0IsV0FBaUIsUUFBTztBQUNyRSxRQUFJLG1CQUFtQixFQUFFLG9CQUFvQixnQkFBaUIsUUFBTztBQUNyRSxRQUFJLFlBQVksRUFBRSxRQUFRLEVBQUUsT0FBTyxTQUFTLFFBQVEsRUFBVSxRQUFPO0FBQ3JFLFFBQUksWUFBWSxFQUFFLFFBQVEsRUFBRSxPQUFPLFNBQVMsUUFBUSxFQUFVLFFBQU87QUFDckUsV0FBTztBQUFBLEVBQ1QsQ0FBQztBQUNIO0FBR0EsU0FBUyxhQUFhLEVBQUUsUUFBUSxZQUFZLFVBQVUsVUFBVSxnQkFBZ0IsR0FBRztBQUNqRixRQUFNLElBQUksQ0FBQztBQUNYLE1BQUksT0FBaUIsR0FBRSxLQUFLLEVBQUUsTUFBTSxFQUFFLE9BQU8sRUFBRSxDQUFDO0FBQ2hELE1BQUksV0FBaUIsR0FBRSxLQUFLLEVBQUUsTUFBTSxFQUFFLFdBQVcsRUFBRSxDQUFDO0FBQ3BELE1BQUksZ0JBQWlCLEdBQUUsS0FBSyxFQUFFLE1BQU0sRUFBRSxnQkFBZ0IsRUFBRSxDQUFDO0FBQ3pELE1BQUksWUFBWSxVQUFVO0FBQ3hCLE1BQUUsS0FBSyxFQUFFLE9BQU8sRUFBRSxNQUFNO0FBQUEsTUFDdEIsR0FBSSxXQUFXLEVBQUUsS0FBSyxTQUFTLFFBQVEsRUFBRSxJQUFJLENBQUM7QUFBQSxNQUM5QyxHQUFJLFdBQVcsRUFBRSxLQUFLLFNBQVMsUUFBUSxFQUFFLElBQUksQ0FBQztBQUFBLElBQ2hELEVBQUMsRUFBQyxDQUFDO0FBQUEsRUFDTDtBQUNBLFNBQU87QUFDVDtBQUVBLFNBQVMsa0JBQWtCLFlBQVksU0FBUztBQUM5QyxTQUFPO0FBQUEsSUFDTCxNQUFNO0FBQUEsTUFDSixNQUFNO0FBQUEsUUFDSixhQUFhO0FBQUEsVUFDWCxPQUFPO0FBQUEsVUFDUCxRQUFRLENBQUMsV0FBVyxjQUFjLGtCQUFrQixnQkFBZ0IsU0FBUztBQUFBLFVBQzdFLE1BQU07QUFBQSxVQUFlLFdBQVc7QUFBQSxVQUFRLHNCQUFzQjtBQUFBLFFBQ2hFO0FBQUEsTUFDRjtBQUFBLE1BQ0EsR0FBSSxRQUFRLFNBQVMsRUFBRSxRQUFRLFFBQVEsSUFBSSxDQUFDO0FBQUEsSUFDOUM7QUFBQSxFQUNGO0FBQ0Y7QUFHQSxTQUFTLFlBQVksTUFBTTtBQUN6QixRQUFNLFVBQVUsQ0FBQyxHQUFHLFFBQVEsQ0FBQyxHQUFHLFFBQVEsQ0FBQyxHQUFHLFVBQVUsQ0FBQztBQUN2RCxhQUFXLEtBQUssTUFBTTtBQUNwQixZQUFRLEVBQUUsTUFBTSxLQUFjLFFBQVEsRUFBRSxNQUFNLEtBQWMsS0FBSztBQUNqRSxVQUFNLEVBQUUsVUFBVSxLQUFZLE1BQU0sRUFBRSxVQUFVLEtBQVksS0FBSztBQUNqRSxZQUFRLEVBQUUsZUFBZSxLQUFLLFFBQVEsRUFBRSxlQUFlLEtBQUssS0FBSztBQUNqRSxRQUFJLEVBQUUsTUFBTTtBQUNWLFlBQU0sTUFBTSxLQUFLLE1BQU0sRUFBRSxPQUFPLEVBQUUsSUFBSTtBQUN0QyxZQUFNLEdBQUcsS0FBSyxNQUFNLEdBQUcsS0FBSyxLQUFLO0FBQUEsSUFDbkM7QUFBQSxFQUNGO0FBQ0EsUUFBTSxTQUFTLFNBQU8sT0FBTyxRQUFRLEdBQUcsRUFDckMsS0FBSyxDQUFDLEdBQUcsTUFBTSxFQUFFLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQyxFQUMxQixJQUFJLENBQUMsQ0FBQyxPQUFPLEtBQUssT0FBTyxFQUFFLE9BQU8sTUFBTSxFQUFFO0FBQzdDLFNBQU8sRUFBRSxTQUFTLE9BQU8sT0FBTyxHQUFHLGFBQWEsT0FBTyxLQUFLLEdBQUcsT0FBTyxPQUFPLEtBQUssR0FBRyxpQkFBaUIsT0FBTyxPQUFPLEVBQUU7QUFDeEg7QUFFQSxTQUFTLGlCQUFpQixNQUFNO0FBQzlCLFFBQU0sSUFBSSxDQUFDO0FBQ1gsYUFBVyxLQUFLLEtBQU0sWUFBVyxLQUFNLEVBQUUsVUFBVSxDQUFDLEVBQUksR0FBRSxDQUFDLEtBQUssRUFBRSxDQUFDLEtBQUssS0FBSztBQUM3RSxTQUFPO0FBQ1Q7QUFHQSxlQUFlLHFCQUFxQixPQUFPO0FBQ3pDLFFBQU0sT0FBTztBQUNiLFFBQU0sT0FBTyxNQUFNLE1BQU0sR0FBRyxJQUFJLCtCQUErQixtQkFBbUIsS0FBSyxDQUFDLDBDQUEwQyxFQUFFLFFBQVEsWUFBWSxRQUFRLEdBQUksRUFBRSxDQUFDO0FBQ3ZLLFFBQU0sUUFBUSxNQUFNLEtBQUssS0FBSztBQUM5QixRQUFNLE1BQVEsTUFBTSxlQUFlLFVBQVUsQ0FBQztBQUM5QyxNQUFJLENBQUMsSUFBSSxPQUFRLFFBQU8sRUFBRSxPQUFPLE9BQU8sR0FBRyxTQUFTLENBQUMsR0FBRyxRQUFRLENBQUMsR0FBRyxVQUFVLEtBQUs7QUFFbkYsUUFBTSxTQUFVLE1BQU0sTUFBTSxHQUFHLElBQUksOEJBQThCLElBQUksS0FBSyxHQUFHLENBQUMsaUJBQWlCLEVBQUUsUUFBUSxZQUFZLFFBQVEsR0FBSSxFQUFFLENBQUM7QUFDcEksUUFBTSxVQUFVLE1BQU0sT0FBTyxLQUFLO0FBRWxDLFFBQU0sVUFBVSxJQUFJLElBQUksUUFBTTtBQUM1QixVQUFNLE1BQU0sUUFBUSxTQUFTLEVBQUU7QUFDL0IsUUFBSSxDQUFDLElBQUssUUFBTztBQUNqQixXQUFPO0FBQUEsTUFDTCxJQUFJLFVBQVUsRUFBRTtBQUFBLE1BQUksT0FBTyxJQUFJLFNBQVM7QUFBQSxNQUFJLFVBQVU7QUFBQSxNQUFJLFNBQVMsQ0FBQztBQUFBLE1BQ3BFLFNBQVMsSUFBSSxtQkFBbUIsSUFBSSxVQUFVO0FBQUEsTUFDOUMsTUFBTSxJQUFJLFVBQVUsU0FBUyxJQUFJLE9BQU8sSUFBSTtBQUFBLE1BQzVDLEtBQUs7QUFBQSxNQUFNLE1BQU07QUFBQSxNQUFJLFdBQVc7QUFBQSxNQUNoQyxZQUFZO0FBQUEsTUFBUyxRQUFRO0FBQUEsTUFBZ0IsaUJBQWlCO0FBQUEsTUFDOUQsUUFBUSxDQUFDLFFBQVE7QUFBQSxNQUFHLE1BQU0sbUNBQW1DLEVBQUU7QUFBQSxNQUMvRCxPQUFPO0FBQUEsTUFBSSxZQUFZO0FBQUEsTUFBVyxRQUFRO0FBQUEsSUFDNUM7QUFBQSxFQUNGLENBQUMsRUFBRSxPQUFPLE9BQU87QUFFakIsU0FBTyxFQUFFLE9BQU8sT0FBTyxRQUFRLFFBQVEsU0FBUyxRQUFRLENBQUMsR0FBRyxVQUFVLE1BQU0sWUFBWSxFQUFFO0FBQzVGO0FBcHpCQSxJQXdCTTtBQXhCTjtBQUFBO0FBQTJOO0FBQzNOO0FBQ0E7QUFDQTtBQUtBO0FBQ0E7QUFDQTtBQU1BO0FBS0E7QUFDQTtBQUVBLElBQU0sT0FBTztBQUFBLE1BQ1gsK0JBQWdDO0FBQUEsTUFDaEMsZ0NBQWdDO0FBQUEsTUFDaEMsZ0NBQWdDO0FBQUEsTUFDaEMsZ0JBQWdCO0FBQUEsSUFDbEI7QUFBQTtBQUFBOzs7QUM3QkE7QUFBQTtBQUFBLGlCQUFBQztBQUFBO0FBWUEsZUFBT0EsU0FBK0IsUUFBUSxRQUFRO0FBQ3BELFFBQU0sTUFBTSxRQUFRLE1BQU07QUFDMUIsUUFBTSxNQUFNLFFBQVEsTUFBTTtBQUMxQixNQUFJLElBQUksV0FBVyxVQUFXLFFBQU8sSUFBSSxPQUFPLEdBQUcsRUFBRSxJQUFJQyxLQUFJLEVBQUUsSUFBSTtBQUVuRSxRQUFNLEtBQUssSUFBSSxRQUFRLGlCQUFpQixHQUFHLE1BQU0sR0FBRyxFQUFFLENBQUMsS0FBSztBQUM1RCxRQUFNLEtBQUssVUFBVSxJQUFJLElBQUksR0FBTTtBQUNuQyxNQUFJLENBQUMsR0FBRyxTQUFTO0FBQ2YsV0FBTyxJQUFJLE9BQU8sR0FBRyxFQUFFLElBQUlBLEtBQUksRUFBRSxLQUFLLEVBQUUsYUFBYSxDQUFDLEVBQUUsQ0FBQztBQUFBLEVBQzNEO0FBRUEsUUFBTSxLQUFLLElBQUksT0FBTyxLQUFLLElBQUksS0FBSztBQUNwQyxNQUFJLENBQUMsS0FBSyxFQUFFLFNBQVMsR0FBRztBQUN0QixXQUFPLElBQUksT0FBTyxHQUFHLEVBQUUsSUFBSUEsS0FBSSxFQUFFLEtBQUssRUFBRSxhQUFhLENBQUMsRUFBRSxDQUFDO0FBQUEsRUFDM0Q7QUFFQSxRQUFNLFdBQVcsV0FBVyxFQUFFLFlBQVksQ0FBQztBQUMzQyxRQUFNLFNBQVcsVUFBVSxRQUFRO0FBQ25DLE1BQUksT0FBUSxRQUFPLElBQUksT0FBTyxHQUFHLEVBQUUsSUFBSUEsS0FBSSxFQUFFLEtBQUssTUFBTTtBQUV4RCxNQUFJO0FBQ0YsVUFBTSxLQUFNLFVBQVU7QUFJdEIsVUFBTSxTQUFTLE1BQU0sR0FBRyxPQUFPO0FBQUEsTUFDN0IsT0FBTztBQUFBLE1BQ1AsTUFBTztBQUFBLE1BQ1AsU0FBUyxDQUFDLFNBQVMsVUFBVSxNQUFNO0FBQUEsTUFDbkMsT0FBTztBQUFBLFFBQ0wsTUFBTTtBQUFBLFVBQ0osUUFBUTtBQUFBLFlBQ047QUFBQSxjQUNFLHFCQUFxQjtBQUFBLGdCQUNuQixPQUFPLEVBQUUsT0FBTyxHQUFHLGdCQUFnQixJQUFJLE9BQU8sRUFBRTtBQUFBLGNBQ2xEO0FBQUEsWUFDRjtBQUFBLFlBQ0E7QUFBQSxjQUNFLGFBQWE7QUFBQSxnQkFDWCxPQUFPO0FBQUEsZ0JBQ1AsUUFBUSxDQUFDLGNBQWMsa0JBQWtCLE9BQU87QUFBQSxnQkFDaEQsTUFBTTtBQUFBLGNBQ1I7QUFBQSxZQUNGO0FBQUEsVUFDRjtBQUFBLFVBQ0Esc0JBQXNCO0FBQUEsUUFDeEI7QUFBQSxNQUNGO0FBQUEsSUFDRixDQUFDO0FBRUQsVUFBTSxPQUFPLE9BQU8sTUFBTSxRQUFRLENBQUM7QUFDbkMsVUFBTSxjQUFjLEtBQUssSUFBSSxRQUFNO0FBQUEsTUFDakMsTUFBUSxFQUFFLFFBQVE7QUFBQSxNQUNsQixRQUFRLEVBQUUsUUFBUTtBQUFBLE1BQ2xCLE1BQVEsRUFBRSxRQUFRO0FBQUEsSUFDcEIsRUFBRTtBQUdGLFVBQU0sVUFBVSxzQkFBc0IsQ0FBQztBQUV2QyxVQUFNLFdBQVcsQ0FBQyxHQUFHLFNBQVMsR0FBRyxXQUFXLEVBQUUsTUFBTSxHQUFHLEVBQUU7QUFDekQsVUFBTSxXQUFXLEVBQUUsYUFBYSxTQUFTO0FBRXpDLGNBQVUsVUFBVSxVQUFVLEdBQU87QUFDckMsV0FBTyxJQUFJLE9BQU8sR0FBRyxFQUFFLElBQUlBLEtBQUksRUFBRSxLQUFLLFFBQVE7QUFBQSxFQUVoRCxTQUFTLEtBQUs7QUFDWixXQUFPLEtBQUssaUJBQWlCLEVBQUUsS0FBSyxJQUFJLFFBQVEsQ0FBQztBQUVqRCxXQUFPLElBQUksT0FBTyxHQUFHLEVBQUUsSUFBSUEsS0FBSSxFQUFFLEtBQUssRUFBRSxhQUFhLENBQUMsRUFBRSxDQUFDO0FBQUEsRUFDM0Q7QUFDRjtBQStCQSxTQUFTLHNCQUFzQixHQUFHO0FBQ2hDLFFBQU0sS0FBSyxFQUFFLFlBQVk7QUFDekIsU0FBTyxRQUNKLE9BQU8sT0FBSyxFQUFFLFlBQVksRUFBRSxXQUFXLEVBQUUsS0FBSyxFQUFFLFlBQVksRUFBRSxTQUFTLEVBQUUsQ0FBQyxFQUMxRSxNQUFNLEdBQUcsQ0FBQyxFQUNWLElBQUksV0FBUyxFQUFFLE1BQU0sUUFBUSxNQUFNLE1BQU0sTUFBTSxTQUFTLEtBQUssRUFBRTtBQUNwRTtBQXhIQSxJQUtNQSxPQWlGQTtBQXRGTjtBQUFBO0FBQTZOO0FBQzdOO0FBQ0E7QUFDQTtBQUVBLElBQU1BLFFBQU87QUFBQSxNQUNYLCtCQUFnQztBQUFBLE1BQ2hDLGdDQUFnQztBQUFBLE1BQ2hDLGdDQUFnQztBQUFBLE1BQ2hDLGdCQUFnQjtBQUFBLElBQ2xCO0FBNEVBLElBQU0sVUFBVTtBQUFBLE1BQ2Q7QUFBQSxNQUE4QjtBQUFBLE1BQTRCO0FBQUEsTUFDMUQ7QUFBQSxNQUF5QjtBQUFBLE1BQ3pCO0FBQUEsTUFBOEI7QUFBQSxNQUM5QjtBQUFBLE1BQTRCO0FBQUEsTUFDNUI7QUFBQSxNQUFzQjtBQUFBLE1BQ3RCO0FBQUEsTUFBOEI7QUFBQSxNQUM5QjtBQUFBLE1BQStCO0FBQUEsTUFDL0I7QUFBQSxNQUEyQjtBQUFBLE1BQzNCO0FBQUEsTUFBOEI7QUFBQSxNQUM5QjtBQUFBLE1BQThCO0FBQUEsTUFDOUI7QUFBQSxNQUFnQztBQUFBLE1BQ2hDO0FBQUEsTUFBbUM7QUFBQSxNQUNuQztBQUFBLE1BQW9DO0FBQUEsTUFDcEM7QUFBQSxNQUFxQztBQUFBLE1BQ3JDO0FBQUEsTUFBb0M7QUFBQSxNQUNwQztBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLElBQ0Y7QUFBQTtBQUFBOzs7QUNoSEE7QUFBQTtBQUFBLGlCQUFBQztBQUFBO0FBVUEsZUFBT0EsU0FBK0IsUUFBUSxRQUFRO0FBQ3BELFFBQU0sTUFBTSxRQUFRLE1BQU07QUFDMUIsUUFBTSxNQUFNLFFBQVEsTUFBTTtBQUMxQixNQUFJLElBQUksV0FBVyxVQUFXLFFBQU8sSUFBSSxPQUFPLEdBQUcsRUFBRSxJQUFJQyxLQUFJLEVBQUUsSUFBSTtBQUVuRSxRQUFNLFVBQVUsV0FBVztBQUUzQixRQUFNLFNBQVM7QUFBQSxJQUNiLFFBQVE7QUFBQSxJQUNSLFlBQVcsb0JBQUksS0FBSyxHQUFFLFlBQVk7QUFBQSxJQUNsQyxTQUFTO0FBQUEsSUFDVCxVQUFVLENBQUM7QUFBQSxFQUNiO0FBR0EsTUFBSTtBQUNGLFVBQU0sS0FBVSxVQUFVO0FBQzFCLFVBQU0sT0FBVSxNQUFNLEdBQUcsUUFBUSxPQUFPLEVBQUUsU0FBUyxLQUFLLENBQUM7QUFDekQsV0FBTyxTQUFTLGdCQUFnQjtBQUFBLE1BQzlCLFFBQVEsS0FBSyxVQUFVO0FBQUEsTUFDdkIsWUFBWSxRQUFRO0FBQUEsSUFDdEI7QUFBQSxFQUNGLFNBQVMsS0FBSztBQUNaLFdBQU8sU0FBUyxnQkFBZ0IsRUFBRSxRQUFRLFFBQVEsT0FBTyxJQUFJLFFBQVE7QUFDckUsV0FBTyxTQUFTO0FBQUEsRUFDbEI7QUFHQSxTQUFPLFNBQVM7QUFBQSxJQUNkLG9CQUF5QixDQUFDLEVBQUUsUUFBUSxJQUFJLGVBQWUsUUFBUSxJQUFJO0FBQUEsSUFDbkUsc0JBQXlCLENBQUMsQ0FBQyxRQUFRLElBQUk7QUFBQSxJQUN2Qyx1QkFBeUIsQ0FBQyxDQUFDLFFBQVEsSUFBSTtBQUFBLEVBQ3pDO0FBRUEsUUFBTSxhQUFhLE9BQU8sV0FBVyxPQUFPLE1BQU07QUFDbEQsU0FBTyxLQUFLLGdCQUFnQixFQUFFLFFBQVEsT0FBTyxRQUFRLFdBQVcsUUFBUSxFQUFFLENBQUM7QUFFM0UsU0FBTyxJQUFJLE9BQU8sVUFBVSxFQUFFLElBQUlBLEtBQUksRUFBRSxLQUFLLE1BQU07QUFDckQ7QUFoREEsSUFJTUE7QUFKTjtBQUFBO0FBQTJOO0FBQzNOO0FBQ0E7QUFFQSxJQUFNQSxRQUFPO0FBQUEsTUFDWCwrQkFBZ0M7QUFBQSxNQUNoQyxnQ0FBZ0M7QUFBQSxNQUNoQyxnQkFBZ0I7QUFBQSxJQUNsQjtBQUFBO0FBQUE7OztBQ1J5TixTQUFTLG9CQUFvQjtBQUN0UCxPQUFPLFdBQVc7QUFLbEIsU0FBUyxZQUFZO0FBQ25CLFNBQU87QUFBQSxJQUNMLE1BQU07QUFBQSxJQUNOLE1BQU0sZ0JBQWdCLFFBQVE7QUFFNUIsWUFBTTtBQUFBLFFBQ0osRUFBRSxTQUFTLGNBQWM7QUFBQSxRQUN6QixFQUFFLFNBQVMsZUFBZTtBQUFBLFFBQzFCLEVBQUUsU0FBUyxjQUFjO0FBQUEsTUFDM0IsSUFBSSxNQUFNLFFBQVEsSUFBSTtBQUFBLFFBQ3BCO0FBQUEsUUFDQTtBQUFBLFFBQ0E7QUFBQSxNQUNGLENBQUM7QUFHRCxlQUFTLFFBQVEsU0FBUztBQUN4QixZQUFJLGFBQWE7QUFDakIsY0FBTSxVQUFVLENBQUM7QUFDakIsY0FBTSxPQUFPO0FBQUEsVUFDWCxhQUFhO0FBQUEsVUFDYixPQUFPLE1BQU07QUFBRSx5QkFBYTtBQUFNLG1CQUFPO0FBQUEsVUFBTTtBQUFBLFVBQy9DLElBQUksS0FBSztBQUNQLGdCQUFJLE9BQU8sT0FBTyxRQUFRLFVBQVU7QUFDbEMseUJBQVcsQ0FBQyxHQUFHLENBQUMsS0FBSyxPQUFPLFFBQVEsR0FBRyxFQUFHLFNBQVEsQ0FBQyxJQUFJO0FBQUEsWUFDekQ7QUFDQSxtQkFBTztBQUFBLFVBQ1Q7QUFBQSxVQUNBLEtBQUssTUFBTTtBQUNULGlCQUFLLGNBQWM7QUFDbkIsa0JBQU0sT0FBTyxLQUFLLFVBQVUsSUFBSTtBQUNoQyxvQkFBUSxjQUFjLElBQUk7QUFDMUIsb0JBQVEsVUFBVSxZQUFZLE9BQU87QUFDckMsb0JBQVEsSUFBSSxJQUFJO0FBQUEsVUFDbEI7QUFBQSxVQUNBLE1BQU07QUFDSixpQkFBSyxjQUFjO0FBQ25CLG9CQUFRLFVBQVUsWUFBWSxPQUFPO0FBQ3JDLG9CQUFRLElBQUk7QUFBQSxVQUNkO0FBQUEsUUFDRjtBQUNBLGVBQU87QUFBQSxNQUNUO0FBRUEsZUFBUyxRQUFRLFNBQVMsTUFBTTtBQUM5QixjQUFNLE1BQU8sSUFBSSxJQUFJLFFBQVEsS0FBSyxrQkFBa0I7QUFDcEQsY0FBTSxRQUFRLENBQUM7QUFDZixtQkFBVyxDQUFDLEdBQUcsQ0FBQyxLQUFLLElBQUksYUFBYyxPQUFNLENBQUMsSUFBSTtBQUNsRCxlQUFPO0FBQUEsVUFDTCxRQUFTLFFBQVE7QUFBQSxVQUNqQixLQUFTLFFBQVE7QUFBQSxVQUNqQixTQUFTLFFBQVE7QUFBQSxVQUNqQjtBQUFBLFVBQ0E7QUFBQSxRQUNGO0FBQUEsTUFDRjtBQUVBLGFBQU8sWUFBWSxJQUFJLE9BQU8sU0FBUyxTQUFTLFNBQVM7QUFDdkQsY0FBTSxPQUFPLElBQUksSUFBSSxRQUFRLEtBQUssa0JBQWtCLEVBQUU7QUFFdEQsWUFBSUMsV0FBVTtBQUNkLFlBQUksU0FBUyxjQUFnQixDQUFBQSxXQUFVO0FBQ3ZDLFlBQUksU0FBUyxlQUFnQixDQUFBQSxXQUFVO0FBQ3ZDLFlBQUksU0FBUyxjQUFnQixDQUFBQSxXQUFVO0FBRXZDLFlBQUksQ0FBQ0EsU0FBUyxRQUFPLEtBQUs7QUFHMUIsWUFBSSxPQUFPLENBQUM7QUFDWixZQUFJLFFBQVEsV0FBVyxRQUFRO0FBQzdCLGlCQUFPLE1BQU0sSUFBSSxRQUFRLGFBQVc7QUFDbEMsZ0JBQUksTUFBTTtBQUNWLG9CQUFRLEdBQUcsUUFBUSxPQUFLO0FBQUUscUJBQU87QUFBQSxZQUFHLENBQUM7QUFDckMsb0JBQVEsR0FBRyxPQUFPLE1BQU07QUFDdEIsa0JBQUk7QUFBRSx3QkFBUSxLQUFLLE1BQU0sR0FBRyxDQUFDO0FBQUEsY0FBRyxRQUFRO0FBQUUsd0JBQVEsQ0FBQyxDQUFDO0FBQUEsY0FBRztBQUFBLFlBQ3pELENBQUM7QUFBQSxVQUNILENBQUM7QUFBQSxRQUNIO0FBRUEsY0FBTSxNQUFNLFFBQVEsU0FBUyxJQUFJO0FBQ2pDLGNBQU0sTUFBTSxRQUFRLE9BQU87QUFDM0IsWUFBSTtBQUNGLGdCQUFNQSxTQUFRLEtBQUssR0FBRztBQUFBLFFBQ3hCLFNBQVMsS0FBSztBQUNaLGtCQUFRLE1BQU0sU0FBUyxNQUFNLElBQUksT0FBTztBQUN4QyxjQUFJLENBQUMsSUFBSSxhQUFhO0FBQ3BCLG9CQUFRLFVBQVUsS0FBSyxFQUFFLGdCQUFnQixtQkFBbUIsQ0FBQztBQUM3RCxvQkFBUSxJQUFJLEtBQUssVUFBVSxFQUFFLE9BQU8sSUFBSSxRQUFRLENBQUMsQ0FBQztBQUFBLFVBQ3BEO0FBQUEsUUFDRjtBQUFBLE1BQ0YsQ0FBQztBQUFBLElBQ0g7QUFBQSxFQUNGO0FBQ0Y7QUFFQSxJQUFPLHNCQUFRLGFBQWE7QUFBQSxFQUMxQixTQUFTLENBQUMsTUFBTSxHQUFHLFVBQVUsQ0FBQztBQUFBLEVBQzlCLE9BQU87QUFBQSxJQUNMLGVBQWU7QUFBQSxNQUNiLFFBQVE7QUFBQSxRQUNOLGNBQWMsRUFBRSxPQUFPLENBQUMsU0FBUyxXQUFXLEVBQUU7QUFBQSxNQUNoRDtBQUFBLElBQ0Y7QUFBQSxFQUNGO0FBQ0YsQ0FBQzsiLAogICJuYW1lcyI6IFsia2V5VGVybXMiLCAiYWxsVGVybXMiLCAiRE9NUGFyc2VyIiwgImhhbmRsZXIiLCAiQ09SUyIsICJoYW5kbGVyIiwgIkNPUlMiLCAiaGFuZGxlciJdCn0K
