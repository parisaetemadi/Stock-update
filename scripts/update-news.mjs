/* Publishes data/news.json: the week's finance stories, ranked by how many
   outlets ran each one.

   - Source is Google News' RSS search, which needs no key. Several topical
     queries rather than one, so markets, the Fed, crypto and the AI stories
     that move them all get a look in.
   - Google answers bursts with 429, so queries are spaced out and retried.
   - A query that still fails is skipped. When most fail, the previous file is
     left alone: one topic's leftovers are not the week's news.
   - Nothing here is trusted: titles are stripped of markup in news.mjs and the
     page inserts them as text. */

import { writeFile, readFile } from 'node:fs/promises';
import { parseRss, topStories } from './news.mjs';

const RETRY_MS = [5000, 20000, 45000];
const GAP_MS = 3000;
const sleep = ms => new Promise(done => setTimeout(done, ms));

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

async function fetchQuery(q, attempt = 0) {
  const res = await fetch(feedUrl(q), {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; dashboard-cron)', Accept: 'application/rss+xml,application/xml' }
  });
  if ((res.status === 429 || res.status >= 500) && attempt < RETRY_MS.length) {
    await sleep(RETRY_MS[attempt]);
    return fetchQuery(q, attempt + 1);
  }
  if (!res.ok) throw new Error(`http ${res.status}`);
  return parseRss(await res.text());
}

async function main() {
  const generatedAt = new Date().toISOString();
  const cutoff = Date.now() - DAYS * 86400000;
  const items = [];
  const failed = [];

  for (const [n, q] of QUERIES.entries()) {
    if (n > 0) await sleep(GAP_MS);
    try {
      const got = await fetchQuery(q);
      items.push(...got);
      console.error(`[news] ${q}: ${got.length} items`);
    } catch (err) {
      failed.push(q);
      console.error(`[news] ${q}: ${err.message}`);
    }
  }

  if (items.length === 0 || failed.length > QUERIES.length / 2) {
    console.error(`[news] ${failed.length} of ${QUERIES.length} queries failed — keeping the previous file`);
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
