#!/usr/bin/env node
/**
 * Elasticsearch index setup script.
 * Run once before first deployment: node scripts/setup-index.js
 *
 * Requires env vars: ELASTIC_URL, ELASTIC_API_KEY
 */

import { Client } from '@elastic/elasticsearch';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));

// Load .env manually (no dotenv dependency)
try {
  const envPath = join(__dir, '..', '.env');
  const envText = readFileSync(envPath, 'utf8');
  for (const line of envText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx < 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !process.env[key]) process.env[key] = val;
  }
} catch (_) {}

const INDEX = 'papers_v1';

const MAPPING = {
  settings: {
    number_of_shards:   2,
    number_of_replicas: 1,
    analysis: {
      analyzer: {
        std_en: {
          type:      'standard',
          stopwords: '_english_',
        },
        scientific: {
          type: 'custom',
          tokenizer: 'standard',
          filter: ['lowercase', 'asciifolding', 'scientific_synonym'],
        },
      },
      filter: {
        scientific_synonym: {
          type: 'synonym_graph',
          synonyms: [
            'turmeric, curcumin, Curcuma longa',
            'garlic, Allium sativum, allicin',
            'green tea, Camellia sinensis, EGCG, epigallocatechin',
            'ginger, Zingiber officinale, gingerol',
            'black seed, Nigella sativa, thymoquinone',
            'ginkgo, Ginkgo biloba',
            'ginseng, Panax ginseng, ginsenosides',
            'milk thistle, Silybum marianum, silymarin',
            'ashwagandha, Withania somnifera, withanolides',
            'artemisia, artemisinin, Artemisia annua',
            'St Johns Wort, Hypericum perforatum',
            'resveratrol, stilbene, Vitis vinifera',
            'quercetin, flavonol, quercetin-3-glucoside',
            'RCT, randomized controlled trial',
            'SR, systematic review',
            'in vitro, cell culture, cell-based assay',
          ],
        },
      },
    },
  },
  mappings: {
    properties: {
      title:           { type: 'text',    analyzer: 'scientific', fields: { keyword: { type: 'keyword', ignore_above: 512 } } },
      abstract:        { type: 'text',    analyzer: 'scientific' },
      full_text:       { type: 'text',    analyzer: 'std_en', index_options: 'positions' },
      authors:         { type: 'keyword', ignore_above: 256 },
      journal:         { type: 'keyword', ignore_above: 256 },
      year:            { type: 'integer' },
      doi:             { type: 'keyword' },
      pmid:            { type: 'keyword' },
      mesh_terms:      { type: 'keyword', ignore_above: 256 },
      keywords:        { type: 'keyword', ignore_above: 256 },
      citations:       { type: 'integer' },
      study_type:      { type: 'keyword' },
      domain:          { type: 'keyword' },
      journal_quality: { type: 'keyword' },
      source:          { type: 'keyword' },
      link:            { type: 'keyword', index: false },
      _level:          { type: 'keyword' },
      embedding: {
        type:       'dense_vector',
        dims:       384,
        index:      true,
        similarity: 'cosine',
      },
    },
  },
};

async function main() {
  const url    = process.env.ELASTIC_URL;
  const apiKey = process.env.ELASTIC_API_KEY;

  if (!url || !apiKey) {
    console.error('ERROR: ELASTIC_URL and ELASTIC_API_KEY must be set in .env');
    process.exit(1);
  }

  const client = new Client({ node: url, auth: { apiKey } });

  console.log(`\nConnecting to Elasticsearch: ${url}`);

  // Test connection
  try {
    const info = await client.info();
    console.log(`Connected. Cluster: ${info.cluster_name}, version: ${info.version.number}`);
  } catch (err) {
    console.error('Connection failed:', err.message);
    process.exit(1);
  }

  // Check if index exists
  const exists = await client.indices.exists({ index: INDEX });

  if (exists) {
    console.log(`\nIndex "${INDEX}" already exists.`);
    console.log('Options:');
    console.log('  To update mapping: add fields to MAPPING above and re-run (non-destructive)');
    console.log('  To recreate:       delete index manually first: DELETE /papers_v1');

    // Try to update mapping (safe — only adds new fields)
    try {
      await client.indices.putMapping({ index: INDEX, ...MAPPING.mappings });
      console.log('Mapping updated (additive changes only).');
    } catch (err) {
      console.warn('Mapping update skipped (likely no changes):', err.meta?.body?.error?.reason || err.message);
    }

    return;
  }

  // Create index
  console.log(`\nCreating index "${INDEX}"...`);
  await client.indices.create({ index: INDEX, ...MAPPING });
  console.log(`Index "${INDEX}" created successfully.\n`);

  console.log('Mapping:');
  console.log(JSON.stringify(MAPPING.mappings, null, 2));
  console.log('\nNext steps:');
  console.log('1. Deploy to Vercel: vercel --prod');
  console.log('2. Trigger initial ingestion:');
  console.log('   curl -X GET https://your-app.vercel.app/api/ingest/pubmed -H "Authorization: Bearer $CRON_SECRET"');
  console.log('   curl -X GET https://your-app.vercel.app/api/ingest/crossref -H "Authorization: Bearer $CRON_SECRET"');
  console.log('   curl -X GET https://your-app.vercel.app/api/ingest/openalex -H "Authorization: Bearer $CRON_SECRET"');
}

main().catch(err => {
  console.error('Setup failed:', err);
  process.exit(1);
});
