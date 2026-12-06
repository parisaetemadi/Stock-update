/* Publishes data/news.json: the week's finance stories, ranked by how many
   outlets ran each one.

   - Source is Google News' RSS search, which needs no key. Several topical
     queries rather than one, so markets, the Fed, crypto and the AI stories
     that move them all get a look in.
   - A query that fails is skipped; the rest still publish. Everything failing
     leaves the previous file alone rather than publishing an empty week.
   - Nothing here is trusted: titles are stripped of markup in news.mjs and the
     page inserts them as text. */

import { writeFile, readFile } from 'node:fs/promises';
import { parseRss, topStories } from './news.mjs';

const QUERIES = [
  'stock market OR wall street',
  'federal reserve OR interest rates OR inflation',
  'bitcoin OR crypto',
  'nvidia OR ai chips OR tech earnings',
  'bank OR hack OR cyberattack finance'
];

const DAYS = 7;
const STORY_LIMIT = 6;

const feedUrl = q =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:${DAYS}d`)}&hl=en-US&gl=US&ceid=US:en`;

async function fetchQuery(q) {
  const res = await fetch(feedUrl(q), {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; dashboard-cron)', Accept: 'application/rss+xml,application/xml' }
  });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return parseRss(await res.text());
}

async function main() {
  const generatedAt = new Date().toISOString();
  const cutoff = Date.now() - DAYS * 86400000;
  const items = [];
  const failed = [];

  for (const q of QUERIES) {
    try {
      const got = await fetchQuery(q);
      items.push(...got);
      console.error(`[news] ${q}: ${got.length} items`);
    } catch (err) {
      failed.push(q);
      console.error(`[news] ${q}: ${err.message}`);
    }
  }

  if (items.length === 0) {
    console.error('[news] every query failed — keeping the previous file');
    return;
  }

  // A feed can carry an older piece that still matches; the section says "this
  // week", so anything outside the window is dropped rather than relabelled.
  const recent = items.filter(i => !i.at || Date.parse(i.at) >= cutoff);
  const stories = topStories(recent, STORY_LIMIT);

  await writeFile('data/news.json', JSON.stringify({
    generatedAt, days: DAYS, queries: QUERIES.length, failed, stories
  }) + '\n');
  console.log(`Wrote data/news.json — ${stories.length} stories from ${recent.length} items.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error(err); process.exit(1); });
}

export { QUERIES, DAYS, STORY_LIMIT };
