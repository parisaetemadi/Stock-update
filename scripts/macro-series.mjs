/* The macro series published to data/macro.json, and the pure helpers that
   shape them. Kept apart from the fetcher so the maths is testable without a
   network call.

   Every series here is a FRED series id. FRED's graph CSV endpoint needs no API
   key — it is what backs the public chart on fred.stlouisfed.org — so nothing
   in this pipeline depends on a secret. */

// A FRED series can be published either as it comes ("level") or as a
// year-over-year percentage change ("yoy"), which is how a price index becomes
// an inflation rate, or as the month-on-month difference ("diff"), which is how
// a payroll count becomes a jobs-added number.
export const SERIES = [
  // --- US Treasury yields: the short, the long, and the very long ---
  { id: 'dgs2', fred: 'DGS2', group: 'US Treasury yields', label: '2-Year Treasury', transform: 'level', unit: '%', decimals: 2, freq: 'daily',
    note: 'What the US government pays to borrow for two years. Moves on what the market expects the Fed to do next.' },
  { id: 'dgs10', fred: 'DGS10', group: 'US Treasury yields', label: '10-Year Treasury', transform: 'level', unit: '%', decimals: 2, freq: 'daily',
    note: 'The long rate most other borrowing costs \u2014 mortgages included \u2014 are priced off.' },
  { id: 'dgs30', fred: 'DGS30', group: 'US Treasury yields', label: '30-Year Treasury', transform: 'level', unit: '%', decimals: 2, freq: 'daily',
    note: 'The longest point on the curve. Reflects what the market thinks inflation and growth look like decades out.' },

  // --- United States ---
  { id: 'cpi', fred: 'CPIAUCSL', group: 'United States', label: 'US CPI Inflation', transform: 'yoy', unit: '%', decimals: 1, freq: 'monthly',
    release: { who: 'US', what: 'inflation' },
    note: 'Consumer price index for all urban consumers, all items, against the same month a year earlier.' },
  { id: 'unrate', fred: 'UNRATE', group: 'United States', label: 'US Unemployment Rate', transform: 'level', unit: '%', decimals: 1, freq: 'monthly',
    release: { who: 'US', what: 'unemployment' },
    note: 'Share of the US labour force without a job and looking for one. Seasonally adjusted.' },
  // The jobs report's headline number. PAYEMS is a level — a count of jobs in
  // thousands — and the figure everyone quotes is the month's change in it, so
  // the 'diff' transform turns the one into the other rather than charting a
  // line that only ever creeps upward.
  { id: 'payems', fred: 'PAYEMS', group: 'United States', label: 'US Jobs Added', transform: 'diff', unit: 'k', decimals: 0, freq: 'monthly',
    release: { who: 'The US', what: 'jobs' },
    note: 'Change in total nonfarm payrolls over the month \u2014 the headline of the US jobs report. Seasonally adjusted, in thousands of jobs.' },

  // --- Canada ---
  // StatCan first: it is the authority for its own CPI and it is current.
  // FRED's Canadian series are OECD-derived mirrors that have been renamed and,
  // in CANCPIALLMINMEI's case, frozen — it still answers, with history that
  // stops in March 2025. That is exactly why a candidate has to prove it is
  // recent before it is used, not merely that it replies.
  { id: 'cacpi', candidates: ['statcan:41690973', 'CANCPIALLMINMEI', 'CPALTT01CAM659N', 'CPALTT01CAM661N'],
    group: 'Canada', label: 'Canada CPI Inflation', transform: 'yoy', unit: '%', decimals: 1, freq: 'monthly',
    release: { who: 'Canada', what: 'inflation' },
    note: 'Canadian all-items consumer price index against the same month a year earlier.' },
  { id: 'caunrate', candidates: ['LRUNTTTTCAM156S', 'LRUN64TTCAM156S', 'CANURHARMMDSMEI'],
    group: 'Canada', label: 'Canada Unemployment Rate', transform: 'level', unit: '%', decimals: 1, freq: 'monthly',
    release: { who: 'Canada', what: 'unemployment' },
    note: 'Share of the Canadian labour force without a job and looking for one. Seasonally adjusted.' },
  // The Labour Force Survey's headline, the Canadian counterpart to payrolls.
  // StatCan vector 2062811 is total employment, both sexes, 15 and over,
  // seasonally adjusted, in thousands. No FRED fallback on purpose: the OECD
  // mirrors of this count persons rather than thousands, so a month's change
  // taken from one would read 50,300 where StatCan reads 50 \u2014 a fallback
  // that silently multiplies the chart by a thousand is worse than no chart.
  { id: 'caemp', candidates: ['statcan:2062811'],
    group: 'Canada', label: 'Canada Jobs Added', transform: 'diff', unit: 'k', decimals: 0, freq: 'monthly',
    release: { who: 'Canada', what: 'jobs' },
    note: 'Change in the number of Canadians employed over the month \u2014 the headline of the Labour Force Survey. Seasonally adjusted, in thousands of jobs.' },

  // --- Markets ---
  // A multiple, not a rate, which is why its unit is 'x' and its change is
  // quoted in turns rather than percentage points.
  { id: 'sp500pe', candidates: ['multpl:s-p-500-pe-ratio'],
    group: 'Markets', label: 'S&P 500 P/E', transform: 'level', unit: 'x', decimals: 1, freq: 'monthly',
    note: 'What a dollar of the index\u2019s trailing annual earnings costs. History runs to 1871, which is long enough to see that the long-run average sits in the mid-teens and that every number above it has had an explanation at the time.' }
];

// A spec names either one source or a list tried in order. A plain string is a
// FRED series id; the "statcan:" prefix names a StatCan vector instead.
export const candidatesFor = spec => spec.candidates || [spec.fred];

/* ---------- multpl's HTML tables ----------
   There is no S&P 500 price/earnings series on FRED, and the two sources that
   do publish one are a 1.6MB legacy .xls from Yale, which would mean adding a
   spreadsheet parser to a repository with no dependencies at all, and
   multpl.com, which serves a plain two-column table. This takes the table.

   Being a scrape, it is the most breakable thing in this pipeline, and it is
   written to fail loudly rather than quietly: anything that does not yield a
   sane run of dated numbers throws, and the caller keeps last week's file.

   The real rows look like ["Oct 16, 2026", "† 26.12"] — a dagger marks a value
   multpl is estimating, and older rows carry an en-quad entity in the same
   place, so the number has to be pulled out rather than parsed off the front. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const stripTags = html => html
  .replace(/<[^>]*>/g, ' ')
  .replace(/&[#a-z0-9]+;/gi, ' ')     // &nbsp;, &#x2002; and friends
  .replace(/\s+/g, ' ')
  .trim();

export function parseMultplTable(html) {
  const rows = [...String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (rows.length < 50) throw new Error(`multpl: only ${rows.length} rows — the page shape has changed`);

  const out = [];
  for (const [, body] of rows) {
    const cells = [...body.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => stripTags(c[1]));
    if (cells.length < 2) continue;

    const when = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})$/.exec(cells[0]);
    if (!when) continue;                      // the header row, and anything else
    const month = MONTHS.indexOf(when[1].toLowerCase());
    if (month < 0) continue;

    // The marker sits before the number, so take the number itself. A negative
    // one is real: trailing earnings went negative in 2009 and the ratio with
    // it, and dropping those would quietly flatten the most interesting part
    // of the chart.
    const found = /-?\d[\d,]*(?:\.\d+)?/.exec(cells[1]);
    if (!found) continue;
    const value = Number(found[0].replace(/,/g, ''));
    if (!Number.isFinite(value)) continue;

    const date = `${when[3]}-${String(month + 1).padStart(2, '0')}-${when[2].padStart(2, '0')}`;
    out.push({ date, value, estimated: /[\u2020*]/.test(cells[1]) });
  }

  if (out.length < 50) throw new Error(`multpl: parsed only ${out.length} usable rows`);
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/* ---------- freshness ----------
   A source that answers is not the same as a source that is current. FRED still
   serves CANCPIALLMINMEI, and it still looks like a normal series — it simply
   stopped being updated in March 2025. Charting it would have shown Canadian
   inflation as of eighteen months ago under a heading that says it is the
   latest. So every candidate must prove its most recent observation is recent
   enough for its own frequency before it is accepted.

   The allowances are generous, because these are release schedules rather than
   deadlines: monthly statistics can run six weeks behind, quarterly GDP a
   quarter, and a daily series has to survive a long weekend. */
export const MAX_STALE_DAYS = { daily: 12, weekly: 21, monthly: 120, quarterly: 250 };

export function stalenessDays(latestISO, now = Date.now()) {
  return (now - new Date(latestISO + 'T00:00:00Z').getTime()) / 86400000;
}

export function isFresh(latestISO, freq, now = Date.now()) {
  const limit = MAX_STALE_DAYS[freq] ?? 120;
  return stalenessDays(latestISO, now) <= limit;
}

/* ---------- parsing ----------
   FRED writes "." for a missing observation. Dropping those rows is correct —
   a gap is not a zero — but it means no transform may ever index by position.
   Each one below matches on the observation date instead. */
export function parseFredCsv(text) {
  const lines = String(text).trim().split('\n').filter(Boolean);
  // FRED's header column name has varied ("DATE" vs "observation_date").
  if (lines.length < 2 || !lines[0].toLowerCase().includes('date')) {
    throw new Error(`unexpected fred response: ${String(text).slice(0, 100)}`);
  }
  const rows = [];
  for (const line of lines.slice(1)) {
    const [date, raw] = line.split(',');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) continue;
    // FRED marks a missing observation two different ways, and only one of them
    // is obvious. Some series write "." — Number(".") is NaN, so that falls out
    // on its own. Others write nothing at all ("2024-01-01,"), and Number("") is
    // 0, which is finite, so a market holiday sails through the numeric check
    // and charts as a genuine 0% yield. Every US holiday in DGS1MO was drawn as
    // a spike to zero because of this. A blank is missing data, not a reading.
    const text = (raw ?? '').trim();
    if (text === '' || text === '.') continue;
    const value = Number(text);
    if (!Number.isFinite(value)) continue;
    rows.push({ date, value });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

function shiftMonths(dateISO, months) {
  const [y, m] = dateISO.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Year-over-year percentage change, anchored on the observation dates rather
// than on row positions, so a gap in the series can never quietly turn a
// 12-month comparison into a 13-month one.
export function toYoY(rows) {
  const byMonth = new Map(rows.map(r => [r.date.slice(0, 7), r.value]));
  const out = [];
  for (const row of rows) {
    const base = byMonth.get(shiftMonths(row.date, -12));
    if (base == null || base === 0) continue;
    out.push({ date: row.date, value: ((row.value - base) / base) * 100 });
  }
  return out;
}

// Change from the previous month, for a count that is more legible as a delta
// than as a level. Same rule: the previous month must actually be there.
export function toDiff(rows) {
  const byMonth = new Map(rows.map(r => [r.date.slice(0, 7), r.value]));
  const out = [];
  for (const row of rows) {
    const base = byMonth.get(shiftMonths(row.date, -1));
    if (base == null) continue;
    out.push({ date: row.date, value: row.value - base });
  }
  return out;
}

export function applyTransform(rows, transform) {
  if (transform === 'yoy') return toYoY(rows);
  if (transform === 'diff') return toDiff(rows);
  return rows;
}

/* ---------- thinning ----------
   A daily series back to 1962 is some sixteen thousand points. Every one of
   them is real, but a chart a few hundred pixels wide cannot draw them, and
   shipping them all would make the feed heavier than everything else in it put
   together. So recent history is kept exactly as published, and older history
   is thinned to one observation per month — the last of each month, which is
   the convention for a long-run chart. The boundary is recorded in the feed so
   the page can say so rather than implying the whole series is daily. */
export const FULL_DETAIL_YEARS = 5;

export function thin(rows, cutoffISO) {
  const out = [];
  let carried = null;            // last row of the month being walked
  for (const row of rows) {
    if (row.date >= cutoffISO) {
      if (carried) { out.push(carried); carried = null; }
      out.push(row);
      continue;
    }
    if (carried && carried.date.slice(0, 7) !== row.date.slice(0, 7)) out.push(carried);
    carried = row;
  }
  if (carried) out.push(carried);
  return out;
}

export function cutoffISO(now = new Date()) {
  return new Date(Date.UTC(
    now.getUTCFullYear() - FULL_DETAIL_YEARS, now.getUTCMonth(), now.getUTCDate()
  )).toISOString().slice(0, 10);
}

// Two parallel arrays rather than an array of objects: the same numbers in
// roughly a third of the bytes, which matters at this length.
export function pack(rows) {
  return { d: rows.map(r => r.date), v: rows.map(r => Number(r.value.toFixed(4))) };
}

/* ---------- release headlines ----------
   - Turns one new macro reading into a sentence the dashboard can print where
     a hand-written description used to sit.
   - Only series carrying a `release` descriptor count as news. A Treasury
     yield moves every weekday and a P/E every day the market opens; neither is
     an event, and letting them in would mean the tile never said anything but
     "the 10-year moved a basis point".
   - Pure and dateless on purpose, so the tests can state the whole input.

   Wording is deliberately plain: what happened, to whom, in which month, and
   how it compares with the month before. A change is always absolute — a
   jobless rate going 4.0 to 4.1 rose a tenth of a point, not 2.5%. */

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

export function monthName(iso) {
  return MONTH_NAMES[Number(iso.slice(5, 7)) - 1] ?? iso;
}

function moveWords(diff, digits, unit) {
  // A reading can repeat exactly; "up 0.0pp" is not something a person writes.
  if (!Number.isFinite(diff) || Math.abs(diff) < 0.5 / 10 ** digits) return 'unchanged';
  const size = Math.abs(diff).toFixed(digits);
  return `${diff > 0 ? 'up' : 'down'} ${size}${unit === 'k' ? 'k' : 'pp'}`;
}

export function releaseHeadline(spec, latest, previousValue) {
  if (!spec?.release || !latest || !Number.isFinite(latest.value)) return null;
  const { who, what } = spec.release;
  const digits = spec.decimals ?? 1;
  const when = monthName(latest.date);
  const value = latest.value;

  if (what === 'jobs') {
    // The sign is the story here, so it is spelled out rather than printed as
    // a minus sign that is easy to miss at the size a tile shows it.
    const n = Math.abs(value).toFixed(digits);
    const verb = value >= 0 ? 'added' : 'lost';
    const base = `${who} ${verb} ${n}k jobs in ${when}`;
    if (!Number.isFinite(previousValue)) return base;
    const before = `${previousValue >= 0 ? '' : 'losing '}${Math.abs(previousValue).toFixed(digits)}k`;
    return `${base}, after ${before} the month before`;
  }

  const body = `${value.toFixed(digits)}%`;
  const noun = what === 'inflation' ? 'inflation' : 'unemployment';
  const base = `${who} ${noun} ${body} in ${when}`;
  if (!Number.isFinite(previousValue)) return base;
  return `${base}, ${moveWords(value - previousValue, digits, spec.unit)}`;
}

/* ---------- the release log ----------
   A reading's observation date is the month it describes, not the day it was
   published: October's CPI lands in the middle of November. Sorting by
   observation date would therefore order the news wrongly — a jobs report out
   this morning for November would rank below a CPI print for October that
   came out three weeks ago.

   So the run records when the feed first saw each reading. Comparing this
   run's index with the last one gives exactly the readings that are new, and
   those are stamped with the run's own time, which is within hours of the
   real release because the job runs four times a day. */
export const RELEASE_LOG_LIMIT = 60;

export function newReleases(specs, series, previous, seenAt) {
  const out = [];
  for (const spec of specs) {
    if (!spec.release) continue;
    const now = series[spec.id];
    if (!now?.latest) continue;
    const was = previous[spec.id]?.latest;
    if (was && was.date === now.latest.date) continue;   // nothing new published
    out.push({
      id: spec.id,
      label: spec.label,
      date: now.latest.date,
      value: now.latest.value,
      previous: was && Number.isFinite(was.value) ? was.value : null,
      seenAt,
      text: releaseHeadline(spec, now.latest, was?.value)
    });
  }
  return out;
}

export function mergeReleaseLog(existing, fresh, limit = RELEASE_LOG_LIMIT) {
  // Keyed by series and observation date so a re-run, or a revision arriving
  // the same day, replaces its entry instead of printing the news twice.
  const byKey = new Map(existing.map(e => [`${e.id}@${e.date}`, e]));
  for (const entry of fresh) byKey.set(`${entry.id}@${entry.date}`, entry);
  return [...byKey.values()]
    .sort((a, b) => String(b.seenAt).localeCompare(String(a.seenAt)))
    .slice(0, limit);
}
