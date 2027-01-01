/* Turning a pile of RSS items into the week's finance stories.

   - Pure: parsing, clustering and ranking only. The fetching lives in
     update-news.mjs so this can be tested without a network call.
   - Google News returns the same story from a dozen outlets. That repetition
     is the useful signal here: how many newsrooms ran a story is the closest
     thing to an importance score available without an editor, so items are
     clustered and the clusters ranked by how many outlets covered them.
   - Everything is treated as untrusted text. Titles are stripped of markup and
     entities and are never inserted as HTML by the page.
   - A title an outlet published unfilled ("META_TITLE_QUOTE") or an error
     page's title is not a story, however many outlets it clusters with. */

const STOP = new Set(`a an the and or but of for to in on at by with from as is are was were be been
being this that these those it its they them their what which who whom how why when where will would
can could should may might must new news says said say after before over under up down about more most
than then just also into out off again very s t re ve ll d m o y amid as per via you your we our us`
  .split(/\s+/));

export function stripEntities(text) {
  return String(text)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
      const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
      if (named[body.toLowerCase()]) return named[body.toLowerCase()];
      const code = body[0] === '#'
        ? Number(body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : body.slice(1))
        : NaN;
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/* Google News appends " - Outlet" to every title. Keeping it would put the
   outlet in the middle of the sentence the page prints, and would also make
   two reports of the same story look like different stories to the clusterer.
   Short titles are split too: left whole, a site's topic pages ("NTT news -
   MLQ.ai") share the outlet name and cluster into one widely covered story. */
export function splitSource(title) {
  const at = title.lastIndexOf(' - ');
  if (at < 1 || title.length - at > 44) return { text: title, source: '' };
  return { text: title.slice(0, at).trim(), source: title.slice(at + 3).trim() };
}

/* A Google News search for "stock market" also returns quote pages, earnings
   calendars and sponsored roundups. None of them is a story, and one of them
   in the top six is the whole section's credibility. */
const NOT_A_STORY = [
  /stock price, news, quote/i,
  /\b(quote|chart|forecast|price target|technical analysis)\b.*\b(history|today)\b/i,
  /^(why|how|what|is|should|are) .{0,60}\?$/i,       // explainers, not events
  /^\d+\s+(most|best|top|cheap|undervalued)\b/i,     // listicles
  /\b(most popular|top \d+|best) .{0,30}(stocks|etfs|funds|picks)\b/i,
  /\bstocks? to (buy|watch|sell)\b/i,
  /^\d+\s+(stocks|etfs|funds|picks|reasons|things)\b/i,
  /^stock market news for\b/i,                      // a daily roundup, not a story
  /\b(weekly|daily|midday|premarket) (market )?(wrap|roundup|recap|movers|update)\b/i,
  /^(\S+ ){1,6}news$/i,                             // a topic page: "Lenovo news"
  /\bmotley fool\b/i,
  /\bsponsored\b/i
];

/* When a dozen outlets run the same story the cluster has a dozen possible
   headlines. Preferring a wire or a major paper is an editorial choice, and a
   deliberate one: the shortest headline alone kept handing a Fed story to
   whichever aggregator wrote the tersest version of it. */
const MAJOR = ['Reuters', 'Associated Press', 'AP News', 'Bloomberg', 'The Wall Street Journal', 'WSJ',
  'The New York Times', 'Financial Times', 'CNBC', 'BBC', 'CNN', 'The Washington Post', 'Axios',
  'NPR', 'The Economist', 'Barron\u2019s', 'MarketWatch', 'Yahoo Finance', 'Forbes', 'The Guardian'];

const outletRank = source => {
  const at = MAJOR.findIndex(m => source && source.toLowerCase().includes(m.toLowerCase()));
  return at < 0 ? MAJOR.length : at;
};

const BROKEN_TITLE = [
  /^\S*$/,                                          // one token is a key, not a headline
  /\w_\w/,                                          // META_TITLE_QUOTE, page_title
  /\{\{|\}\}|\$\{|<%|%>|%[sd]\b|\[object /,         // unrendered templates
  /^(undefined|null)\b|\bNaN\b/,
  /^(untitled|lorem ipsum|access denied|page not found|just a moment|(403|404) (forbidden|not found|error))\b/i
];

export const isStory = title => ![...BROKEN_TITLE, ...NOT_A_STORY].some(rx => rx.test(title));

export function parseRss(xml) {
  const out = [];
  for (const [, body] of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const rawTitle = /<title>([\s\S]*?)<\/title>/i.exec(body)?.[1];
    if (!rawTitle) continue;
    const { text, source } = splitSource(stripEntities(rawTitle));
    if (text.length < 15 || !isStory(text)) continue;
    const link = stripEntities(/<link>([\s\S]*?)<\/link>/i.exec(body)?.[1] ?? '');
    const when = Date.parse(stripEntities(/<pubDate>([\s\S]*?)<\/pubDate>/i.exec(body)?.[1] ?? ''));
    out.push({ title: text, source, link, at: Number.isFinite(when) ? new Date(when).toISOString() : null });
  }
  return out;
}

export function keywords(title) {
  return new Set(
    title.toLowerCase()
      .replace(/[^a-z0-9$% ]+/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !STOP.has(w))
  );
}

function overlap(a, b) {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / Math.min(a.size, b.size || 1);
}

/* Two headlines are the same story when most of the words that carry meaning
   are shared. The threshold is deliberately loose: "Bitcoin tumbles as AI
   breakthroughs intensify fears about security of crypto" and "Bitcoin Plunges
   on Fears of A.I. Attacks on Foundations of Encryption" are one story, and a
   stricter rule would print both. */
export const SAME_STORY = 0.38;

export function cluster(items, threshold = SAME_STORY) {
  const groups = [];
  for (const item of items) {
    const words = keywords(item.title);
    if (words.size < 2) continue;
    const found = groups.find(g => overlap(words, g.words) >= threshold);
    if (found) {
      found.items.push(item);
      found.outlets.add(item.source || item.link);
      continue;
    }
    groups.push({ words, items: [item], outlets: new Set([item.source || item.link]) });
  }
  return groups;
}

/* Ranked by coverage first — how many separate outlets ran it — and by
   recency second, so a story everyone carried on Thursday outranks one outlet's
   Friday piece. The headline kept for a cluster is its shortest, which is
   reliably the plainest of the set. */
export function topStories(items, limit = 6) {
  return cluster(items)
    .map(group => {
      const sorted = [...group.items].sort((a, b) =>
        outletRank(a.source) - outletRank(b.source) || a.title.length - b.title.length);
      const newest = group.items.reduce((best, i) => (i.at && (!best || i.at > best) ? i.at : best), null);
      return {
        title: sorted[0].title,
        source: sorted[0].source,
        link: sorted[0].link,
        at: newest,
        outlets: group.outlets.size
      };
    })
    .sort((a, b) => b.outlets - a.outlets || String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);
}
