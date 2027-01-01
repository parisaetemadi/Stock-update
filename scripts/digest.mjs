/* Composing data/digest.json: the one line the dashboard prints where a
   hand-written description used to sit, and the week's recap the macro page
   shows under its chart.

   - Pure. Everything that touches the network or the disk stays in
     update-macro.mjs; this is the shaping, so the tests can state the input.
   - The headline is the most recently *published* release, not the most recent
     observation date — see the release log in macro-series.mjs for why those
     differ.
   - The week is seven days back from the run, which is the window a reader
     means by "this week" on a page they open on any day.
   - Stories are screened again here, since news.json can be an older file kept
     from before a filter existed. */

import { isStory } from './news.mjs';

export const WEEK_DAYS = 7;

// What the weekly market line covers, and what to call each one. Matches the
// dashboard's own names so the two never disagree in public.
export const MARKET_LABELS = [
  ['GSPC', 'S&P 500'],
  ['IXIC', 'Nasdaq'],
  ['CL', 'Crude oil'],
  ['GC', 'Gold'],
  ['SI', 'Silver'],
  ['BTC', 'Bitcoin']
];

const pct = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`;

function withinWeek(seenAt, now, days = WEEK_DAYS) {
  const t = Date.parse(seenAt);
  return Number.isFinite(t) && now - t <= days * 86400000 && t <= now + 86400000;
}

/* The level as well as the move. "Nasdaq +0.2%" says what happened without
   saying where it happened from, and the price is already in market.json, so
   not carrying it was leaving half the answer on the floor. */
export function weeklyMarkets(returns, instruments = {}) {
  const out = [];
  for (const [id, label] of MARKET_LABELS) {
    const change = returns?.[id]?.['1W'];
    if (!Number.isFinite(change)) continue;
    const price = instruments?.[id]?.price;
    out.push({
      id, label,
      changePct: Number(change.toFixed(2)),
      price: Number.isFinite(price) ? price : null
    });
  }
  return out;
}

/* One sentence over the week's market moves. Named movers rather than a list
   of six numbers, because the list is already on the page right above it and
   a sentence that repeats a table earns nothing. */
export function marketSentence(markets) {
  if (markets.length === 0) return '';
  const sorted = [...markets].sort((a, b) => b.changePct - a.changePct);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const index = markets.find(m => m.id === 'GSPC');

  const parts = [];
  if (index) {
    // Printed to one decimal, so anything under half a tenth is flat. Saying
    // "fell 0.0%" is how a week that did nothing ends up sounding like a move.
    const flat = Math.abs(index.changePct) < 0.05;
    parts.push(flat
      ? 'The S&P 500 ended the week flat'
      : `The S&P 500 ${index.changePct > 0 ? 'rose' : 'fell'} ${Math.abs(index.changePct).toFixed(1)}% over the week`);
  }
  // Only worth naming a leader and a laggard when they are actually different
  // instruments and actually moved in opposite directions.
  if (best.id !== worst.id && best.changePct > 0 && worst.changePct < 0) {
    parts.push(`${best.label} led at ${pct(best.changePct)} and ${worst.label} lagged at ${pct(worst.changePct)}`);
  } else if (best.id !== worst.id) {
    parts.push(`${best.label} ${pct(best.changePct)} was the strongest and ${worst.label} ${pct(worst.changePct)} the weakest`);
  }
  return parts.join(', ') + '.';
}

export function buildDigest({ releaseLog = [], returns = {}, instruments = {}, stories = [], now = Date.now(), generatedAt }) {
  // The log is already newest-first, so the head of it is the latest news.
  const headline = releaseLog[0]
    ? { id: releaseLog[0].id, date: releaseLog[0].date, seenAt: releaseLog[0].seenAt, text: releaseLog[0].text }
    : null;

  const releases = releaseLog.filter(e => withinWeek(e.seenAt, now));
  const markets = weeklyMarkets(returns, instruments);
  const from = new Date(now - WEEK_DAYS * 86400000).toISOString().slice(0, 10);

  const lines = [];
  if (releases.length) {
    lines.push(releases.length === 1
      ? `One macro release landed this week: ${releases[0].text?.replace(/\.$/, '')}.`
      : `${releases.length} macro releases landed this week.`);
  } else {
    lines.push('No macro releases landed this week.');
  }
  const market = marketSentence(markets);
  if (market) lines.push(market);

  return {
    generatedAt: generatedAt ?? new Date(now).toISOString(),
    headline,
    week: {
      from,
      to: new Date(now).toISOString().slice(0, 10),
      releases: releases.map(({ id, label, date, text, seenAt }) => ({ id, label, date, text, seenAt })),
      // What the week's reporting was about, next to what the week's numbers
      // did. The stories come from news.json and are headlines other people
      // wrote: the page prints them as text and never as markup.
      stories: stories.filter(s => s?.title && isStory(s.title)).map(({ title, source, link, at, outlets }) =>
        ({ title, source, link, at, outlets })),
      markets,
      summary: lines.join(' ')
    }
  };
}
