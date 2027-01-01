/* Regression tests for the macro transforms. Run with: node scripts/macro-series.test.mjs

   These cover the two ways a series like this goes quietly wrong: indexing by
   row position across a gap (which turns a 12-month comparison into a 13-month
   one), and thinning that drops or duplicates the boundary observation. */

import assert from 'node:assert/strict';
import { parseFredCsv, parseMultplTable, toYoY, toDiff, thin, pack, isFresh, stalenessDays, SERIES, candidatesFor, releaseHeadline, newReleases, mergeReleaseLog } from './macro-series.mjs';
import { buildDigest, marketSentence, weeklyMarkets } from './digest.mjs';
import { parseRss, splitSource, stripEntities, topStories, isStory, cluster } from './news.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok   ${name}`); }
  catch (err) { console.error(`  FAIL ${name}\n       ${err.message}`); process.exitCode = 1; }
}

console.log('parseFredCsv');

test('drops "." rows rather than reading them as zero', () => {
  const rows = parseFredCsv('DATE,DGS10\n2026-01-01,.\n2026-01-02,4.10\n');
  assert.deepEqual(rows, [{ date: '2026-01-02', value: 4.1 }]);
});

test('drops BLANK rows rather than reading them as zero', () => {
  // The one that actually shipped. FRED writes a missing observation as "."
  // in some series and as nothing at all in others. Number(".") is NaN and
  // falls out on its own; Number("") is 0, which is finite, so every market
  // holiday in DGS1MO was published as a real 0% yield and drawn as a spike
  // to the axis. These three dates are Good Friday, Memorial Day and New
  // Year's Day, taken from the feed that was live when this was found.
  const rows = parseFredCsv(
    'DATE,DGS1MO\n2002-03-28,1.77\n2002-03-29,\n2004-05-31,\n2024-01-01,\n2024-01-02,5.40\n'
  );
  assert.deepEqual(rows, [
    { date: '2002-03-28', value: 1.77 },
    { date: '2024-01-02', value: 5.4 }
  ]);
  assert.equal(rows.some(r => r.value === 0), false, 'a holiday came through as a zero reading');
});

test('a genuine zero is still kept', () => {
  // The guard must not overshoot: a policy rate really can print 0.00.
  const rows = parseFredCsv('DATE,FEDFUNDS\n2021-05-01,0.00\n2021-06-01,0.01\n');
  assert.deepEqual(rows.map(r => r.value), [0, 0.01]);
});

test('tolerates trailing whitespace and CRLF line endings', () => {
  const rows = parseFredCsv('DATE,X\r\n2026-01-01, 4.10 \r\n2026-01-02,\r\n');
  assert.deepEqual(rows, [{ date: '2026-01-01', value: 4.1 }]);
});

test('accepts the observation_date header spelling', () => {
  const rows = parseFredCsv('observation_date,UNRATE\n2026-01-01,4.0\n');
  assert.equal(rows.length, 1);
});

test('rejects a response that is not the CSV at all', () => {
  assert.throws(() => parseFredCsv('<html>rate limited</html>'), /unexpected fred response/);
});

test('sorts into date order', () => {
  const rows = parseFredCsv('DATE,X\n2026-03-01,3\n2026-01-01,1\n2026-02-01,2\n');
  assert.deepEqual(rows.map(r => r.value), [1, 2, 3]);
});

console.log('parseMultplTable');

// Rows exactly as the live page serves them, taken from a probe run: a header,
// a mid-month current value, month starts, a dagger marking an estimate, and
// an en-quad entity where the dagger is not.
const multplRow = (date, cell) => `<tr class="odd"><td>${date}</td><td>${cell}</td></tr>`;
const multplPage = rows => `<html><body><table>
  <tr><th>Date</th><th>Value</th></tr>
  ${rows.join('\n')}
</table></body></html>`;
const manyRows = (n, from = 1900) => Array.from({ length: n }, (_, i) =>
  multplRow(`Jan 1, ${from + i}`, `&#x2002; ${(10 + i / 10).toFixed(2)}`));

test('reads the real row shapes', () => {
  const rows = parseMultplTable(multplPage([
    multplRow('Oct 16, 2026', '&dagger; 26.12'),
    multplRow('Oct 1, 2026', '\u2020 26.29'),
    multplRow('Sep 1, 2026', '\u2020 25.96'),
    multplRow('Jan 1, 1871', '&#x2002; 11.10'),
    ...manyRows(50)
  ]));
  const byDate = Object.fromEntries(rows.map(r => [r.date, r.value]));
  assert.equal(byDate['2026-10-16'], 26.12);
  assert.equal(byDate['2026-10-01'], 26.29);
  assert.equal(byDate['1871-01-01'], 11.10);
});

test('comes back in date order, oldest first', () => {
  const rows = parseMultplTable(multplPage([
    multplRow('Oct 1, 2026', '\u2020 26.29'),
    multplRow('Jan 1, 1871', '&#x2002; 11.10'),
    multplRow('Jun 1, 1990', '&#x2002; 15.00'),
    ...manyRows(50)
  ]));
  const dates = rows.map(r => r.date);
  assert.deepEqual(dates, [...dates].sort());
});

test('the header row is not read as data', () => {
  const rows = parseMultplTable(multplPage(manyRows(60)));
  assert.equal(rows.some(r => !/^\d{4}-\d{2}-\d{2}$/.test(r.date)), false);
  assert.equal(rows.length, 60);
});

test('a dagger marks an estimate without being read as a digit', () => {
  const rows = parseMultplTable(multplPage([
    multplRow('Oct 1, 2026', '\u2020 26.29'),
    multplRow('Jan 1, 2000', '&#x2002; 29.04'),
    ...manyRows(50)
  ]));
  assert.equal(rows.find(r => r.date === '2026-10-01').estimated, true);
  assert.equal(rows.find(r => r.date === '2000-01-01').estimated, false);
});

test('a negative ratio survives', () => {
  // Trailing earnings went negative in 2009 and the ratio with them. Dropping
  // those rows would quietly flatten the most interesting part of the chart.
  const rows = parseMultplTable(multplPage([
    multplRow('May 1, 2009', '&#x2002; -12.40'),
    ...manyRows(50)
  ]));
  assert.equal(rows.find(r => r.date === '2009-05-01').value, -12.4);
});

test('a thousands separator is not read as a decimal point', () => {
  const rows = parseMultplTable(multplPage([
    multplRow('Jan 1, 2010', '&#x2002; 1,234.50'),
    ...manyRows(50)
  ]));
  assert.equal(rows.find(r => r.date === '2010-01-01').value, 1234.5);
});

test('a redesigned page throws rather than publishing a few stray rows', () => {
  // The failure mode that matters: the scrape silently returning almost
  // nothing, which would replace a century of history with a stub.
  assert.throws(() => parseMultplTable('<html><body><p>no table here</p></body></html>'), /multpl/);
  assert.throws(() => parseMultplTable(multplPage(manyRows(3))), /multpl/);
});

console.log('toYoY');

test('compares against the same month a year earlier', () => {
  const rows = [
    { date: '2025-06-01', value: 100 },
    { date: '2026-06-01', value: 103 }
  ];
  assert.deepEqual(toYoY(rows), [{ date: '2026-06-01', value: 3 }]);
});

test('a gap 12 months back yields nothing, not a 13-month comparison', () => {
  // June 2025 is missing; May 2025 sits in the row directly before June 2026.
  // Position-indexing would compare June 2026 against May 2025 and call it YoY.
  const rows = [
    { date: '2025-05-01', value: 50 },
    { date: '2026-06-01', value: 103 }
  ];
  assert.deepEqual(toYoY(rows), []);
});

test('handles a December-to-January year boundary', () => {
  const rows = [
    { date: '2025-12-01', value: 200 },
    { date: '2026-12-01', value: 210 }
  ];
  const [point] = toYoY(rows);
  assert.equal(point.date, '2026-12-01');
  assert.ok(Math.abs(point.value - 5) < 1e-9);
});

test('a zero base is skipped instead of producing Infinity', () => {
  const out = toYoY([{ date: '2025-01-01', value: 0 }, { date: '2026-01-01', value: 4 }]);
  assert.deepEqual(out, []);
});

console.log('toDiff');

test('subtracts the previous month', () => {
  const rows = [
    { date: '2026-01-01', value: 159000 },
    { date: '2026-02-01', value: 159150 }
  ];
  assert.deepEqual(toDiff(rows), [{ date: '2026-02-01', value: 150 }]);
});

test('a missing previous month yields nothing', () => {
  const rows = [
    { date: '2026-01-01', value: 159000 },
    { date: '2026-03-01', value: 159300 }
  ];
  assert.deepEqual(toDiff(rows), []);
});

console.log('thin');

test('keeps every observation at or after the cutoff', () => {
  const rows = [
    { date: '2026-01-05', value: 1 },
    { date: '2026-01-06', value: 2 },
    { date: '2026-01-07', value: 3 }
  ];
  assert.equal(thin(rows, '2026-01-01').length, 3);
});

test('keeps one observation per month before the cutoff — the last', () => {
  const rows = [
    { date: '1990-01-02', value: 1 },
    { date: '1990-01-30', value: 2 },
    { date: '1990-02-05', value: 3 },
    { date: '1990-02-27', value: 4 }
  ];
  assert.deepEqual(thin(rows, '2020-01-01'), [
    { date: '1990-01-30', value: 2 },
    { date: '1990-02-27', value: 4 }
  ]);
});

test('does not drop the last old month when the cutoff falls mid-month', () => {
  // The month straddling the cutoff is the one a naive carry loses: its early
  // rows are thinned, its later rows are kept, and the carried row has to be
  // flushed before them or the join skips a point.
  const rows = [
    { date: '2021-03-01', value: 1 },
    { date: '2021-03-02', value: 2 },
    { date: '2021-03-03', value: 3 },
    { date: '2021-03-04', value: 4 }
  ];
  assert.deepEqual(thin(rows, '2021-03-03').map(r => r.value), [2, 3, 4]);
});

test('never emits a duplicate or an out-of-order date', () => {
  const rows = [];
  for (let y = 2000; y <= 2026; y++) {
    for (let m = 1; m <= 12; m++) {
      for (const day of [1, 15, 28]) {
        rows.push({ date: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, value: y + m });
      }
    }
  }
  const out = thin(rows, '2021-06-15');
  const dates = out.map(r => r.date);
  assert.deepEqual(dates, [...dates].sort(), 'dates came out unsorted');
  assert.equal(new Set(dates).size, dates.length, 'a date was emitted twice');
  assert.ok(out.length < rows.length, 'thinning removed nothing');
});

test('an empty series thins to an empty series', () => {
  assert.deepEqual(thin([], '2020-01-01'), []);
});

console.log('pack');

test('packs into parallel arrays and rounds to four places', () => {
  const out = pack([{ date: '2026-01-01', value: 3.3965478924 }]);
  assert.deepEqual(out, { d: ['2026-01-01'], v: [3.3965] });
});

console.log('freshness');

const NOW = Date.UTC(2026, 8, 15);   // 2026-09-15

test('a monthly series six weeks behind is still current', () => {
  // Statistical agencies run behind by design; a six-week lag is a release
  // schedule, not a dead series.
  assert.equal(isFresh('2026-08-01', 'monthly', NOW), true);
});

test('the frozen Canadian CPI mirror is rejected', () => {
  // FRED still serves CANCPIALLMINMEI and it still parses cleanly. It simply
  // stopped being updated in March 2025, which no part of the response says.
  // Without this gate the page charts eighteen-month-old Canadian inflation
  // under a heading that calls it the latest reading.
  assert.equal(Math.round(stalenessDays('2025-03-01', NOW)), 563);
  assert.equal(isFresh('2025-03-01', 'monthly', NOW), false);
});

test('a daily series survives a long weekend but not a dead month', () => {
  assert.equal(isFresh('2026-09-11', 'daily', NOW), true);
  assert.equal(isFresh('2026-08-01', 'daily', NOW), false);
});

test('the curve is the three maturities asked for, and no others', () => {
  const yields = SERIES.filter(s => s.group === 'US Treasury yields').map(s => s.id);
  assert.deepEqual(yields, ['dgs2', 'dgs10', 'dgs30']);
});

test('the P/E is a multiple, not a rate', () => {
  const pe = SERIES.find(s => s.id === 'sp500pe');
  assert.ok(pe, 'no S&P 500 P/E series');
  assert.equal(pe.unit, 'x');
  assert.equal(pe.transform, 'level');
  assert.deepEqual(candidatesFor(pe), ['multpl:s-p-500-pe-ratio']);
});

test('Canada carries no yields', () => {
  const canada = SERIES.filter(s => s.group === 'Canada').map(s => s.id);
  assert.deepEqual(canada, ['cacpi', 'caunrate', 'caemp']);
});

test('both jobs reports are a monthly change, counted in thousands', () => {
  for (const id of ['payems', 'caemp']) {
    const spec = SERIES.find(s => s.id === id);
    assert.equal(spec.transform, 'diff', `${id} must chart the month's change, not the level`);
    assert.equal(spec.unit, 'k');
  }
});

/* Canada's employment count comes from StatCan in thousands; FRED's OECD
   mirrors of it are in persons. A fallback across that boundary would
   multiply every month's change by a thousand, so there is deliberately no
   fallback at all. */
test('Canadian employment has no source that would change its units', () => {
  assert.deepEqual(candidatesFor(SERIES.find(s => s.id === 'caemp')), ['statcan:2062811']);
});

test('every series names at least one source, and no id is blank', () => {
  for (const spec of SERIES) {
    const candidates = candidatesFor(spec);
    assert.ok(candidates.length > 0, `${spec.id} names no source`);
    for (const c of candidates) assert.ok(c && c.trim(), `${spec.id} has a blank candidate`);
    assert.ok(spec.label && spec.group && spec.unit && spec.freq, `${spec.id} is missing metadata`);
  }
});

test('series ids are unique', () => {
  const ids = SERIES.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

console.log('releaseHeadline');

const jobsSpec = { id: 'payems', label: 'US Jobs Added', unit: 'k', decimals: 0, release: { who: 'The US', what: 'jobs' } };
const rateSpec = { id: 'unrate', label: 'US Unemployment Rate', unit: '%', decimals: 1, release: { who: 'US', what: 'unemployment' } };

test('a jobs print says which way it went in words, not just in a sign', () => {
  assert.equal(releaseHeadline(jobsSpec, { date: '2026-11-01', value: 64 }, 119),
    'The US added 64k jobs in November, after 119k the month before');
  assert.equal(releaseHeadline(jobsSpec, { date: '2026-11-01', value: -32 }, -8),
    'The US lost 32k jobs in November, after losing 8k the month before');
});

test('a rate change is quoted in points, never as a percentage of a percentage', () => {
  // 3.9 -> 4.0 is a tenth of a point. As a percentage it would be "up 2.6%",
  // which is the error this whole file exists to prevent.
  assert.equal(releaseHeadline(rateSpec, { date: '2026-11-01', value: 4.0 }, 3.9),
    'US unemployment 4.0% in November, up 0.1pp');
});

test('a reading that did not move says so rather than printing "up 0.0pp"', () => {
  assert.equal(releaseHeadline(rateSpec, { date: '2026-11-01', value: 4.0 }, 4.0),
    'US unemployment 4.0% in November, unchanged');
});

test('a series with no release descriptor is never news', () => {
  const yields = SERIES.find(s => s.id === 'dgs10');
  assert.equal(releaseHeadline(yields, { date: '2026-12-03', value: 5.08 }, 5.07), null);
});

console.log('the release log');

test('only a new observation date counts as a release', () => {
  const series = { payems: { latest: { date: '2026-11-01', value: 64 } }, unrate: { latest: { date: '2026-11-01', value: 4 } } };
  const previous = { unrate: { latest: { date: '2026-11-01', value: 4 } } };   // already published
  const fresh = newReleases(SERIES, series, previous, '2026-12-05T15:00:00Z');
  assert.deepEqual(fresh.map(e => e.id), ['payems']);
});

test('a re-run replaces its own entry instead of printing the news twice', () => {
  const one = { id: 'payems', date: '2026-11-01', seenAt: '2026-12-05T15:00:00Z', text: 'a' };
  const again = { id: 'payems', date: '2026-11-01', seenAt: '2026-12-05T22:00:00Z', text: 'b' };
  const log = mergeReleaseLog([one], [again]);
  assert.equal(log.length, 1);
  assert.equal(log[0].text, 'b');
});

test('the log is newest-published first, not newest-dated first', () => {
  // October's CPI is published in November, after a jobs report dated the 1st
  // of the same month. Sorting by observation date would get this backwards.
  const log = mergeReleaseLog([], [
    { id: 'cpi', date: '2026-10-01', seenAt: '2026-11-13T13:30:00Z' },
    { id: 'payems', date: '2026-11-01', seenAt: '2026-12-05T13:30:00Z' }
  ]);
  assert.deepEqual(log.map(e => e.id), ['payems', 'cpi']);
});

console.log('the weekly digest');

const WEEK_NOW = Date.parse('2026-12-06T12:00:00Z');

test('only releases from the last seven days are in the week', () => {
  const digest = buildDigest({
    releaseLog: [
      { id: 'payems', label: 'US Jobs Added', date: '2026-11-01', seenAt: '2026-12-05T13:30:00Z', text: 'x' },
      { id: 'cpi', label: 'US CPI Inflation', date: '2026-10-01', seenAt: '2026-11-13T13:30:00Z', text: 'y' }
    ],
    returns: {}, now: WEEK_NOW
  });
  assert.deepEqual(digest.week.releases.map(e => e.id), ['payems']);
  assert.equal(digest.headline.id, 'payems');
});

test('the level rides along with the move, and a missing one is null not zero', () => {
  const markets = weeklyMarkets(
    { GSPC: { '1W': 1.2 }, BTC: { '1W': -3 } },
    { GSPC: { price: 7297.07 } }
  );
  assert.equal(markets.find(m => m.id === 'GSPC').price, 7297.07);
  // A price the feed does not have must not read as a price of zero.
  assert.equal(markets.find(m => m.id === 'BTC').price, null);
});

test('a week that moved nothing does not claim the index fell 0.0%', () => {
  assert.match(marketSentence(weeklyMarkets({ GSPC: { '1W': -0.004 }, BTC: { '1W': -3 } })), /ended the week flat/);
});

test('an empty feed still produces a digest rather than throwing', () => {
  const digest = buildDigest({ releaseLog: [], returns: {}, now: WEEK_NOW });
  assert.equal(digest.headline, null);
  assert.match(digest.week.summary, /No macro releases/);
});

test('every release series can actually write a headline', () => {
  for (const spec of SERIES.filter(s => s.release)) {
    const text = releaseHeadline(spec, { date: '2026-11-01', value: 1.5 }, 1.2);
    assert.ok(text && text.length > 10, `${spec.id} produced ${text}`);
  }
});

console.log('the news feed');

const RSS = `<rss><channel>
<item><title>Bitcoin Tumbles Below $42,000 on AI-Driven Encryption Fears - Bloomberg.com</title><link>https://x/1</link><pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate></item>
<item><title>Bitcoin plunges on fears of A.I. attacks on encryption - The New York Times</title><link>https://x/2</link><pubDate>Thu, 03 Dec 2026 13:00:00 GMT</pubDate></item>
<item><title><![CDATA[Fed to raise interest rates this month &amp; again early next year - Reuters]]></title><link>https://x/3</link><pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>Nissan Motor Co., Ltd. (NSANY) Stock Price, News, Quote &amp; History - Yahoo</title><link>https://x/4</link><pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>10 Best Stocks to Buy Now - Some Blog</title><link>https://x/5</link><pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate></item>
</channel></rss>`;

test('the outlet is split off the title, not left mid-sentence', () => {
  assert.deepEqual(splitSource('Bitcoin falls sharply overnight - Reuters'),
    { text: 'Bitcoin falls sharply overnight', source: 'Reuters' });
  // A hyphenated headline with no outlet must not lose its tail.
  assert.equal(splitSource('A well-known problem').text, 'A well-known problem');
});

test('entities and CDATA are decoded, markup is dropped', () => {
  assert.equal(stripEntities('<![CDATA[Fed &amp; Treasury <b>act</b>]]>'), 'Fed & Treasury act');
  assert.equal(stripEntities('Up 5&#37; &#x2014; a record'), 'Up 5% — a record');
});

test('quote pages and listicles are not stories', () => {
  assert.equal(isStory('Nissan Motor Co., Ltd. (NSANY) Stock Price, News, Quote & History'), false);
  assert.equal(isStory('10 Best Stocks to Buy Now'), false);
  assert.equal(isStory('Stock Market News for Dec 4, 2026'), false);
  assert.equal(isStory('Bitcoin Tumbles Below $42,000 on AI-Driven Encryption Fears'), true);
});

test('unfilled templates and error pages are not stories', () => {
  for (const bad of ['META_TITLE_QUOTE', 'META_TITLE_QUOTE for NVDA', '{{ page.title }} today', 'undefined stock falls',
    'Access Denied', '404 Not Found', 'article.headline.main']) {
    assert.equal(isStory(bad), false, bad);
  }
  const digest = buildDigest({ stories: [{ title: 'META_TITLE_QUOTE' }, { title: 'Fed holds rates steady' }], now: WEEK_NOW });
  assert.deepEqual(digest.week.stories.map(s => s.title), ['Fed holds rates steady']);
});

test('topic pages from one site do not cluster into a story', () => {
  const rss = ['NTT', 'Lenovo', 'Vantage Data Centers', 'NH Investment & Securities']
    .map(n => `<item><title>${n} news - MLQ.ai</title><link>https://x/${n}</link></item>`).join('');
  assert.deepEqual(parseRss(rss), []);
  assert.equal(isStory('Bitcoin slides after bad news on inflation'), true);
});

test('the same story from two outlets is one story, counted twice', () => {
  const stories = topStories(parseRss(RSS), 6);
  const bitcoin = stories.find(s => /bitcoin/i.test(s.title));
  assert.ok(bitcoin, 'the bitcoin story is missing');
  assert.equal(bitcoin.outlets, 2);
  // The junk rows were filtered, so only the two real stories survive.
  assert.equal(stories.length, 2);
});

test('coverage decides the order, not recency', () => {
  const stories = topStories(parseRss(RSS), 6);
  assert.match(stories[0].title, /bitcoin/i);
});

test('the digest carries the stories through', () => {
  const digest = buildDigest({ releaseLog: [], returns: {}, stories: topStories(parseRss(RSS)), now: WEEK_NOW });
  assert.equal(digest.week.stories.length, 2);
  assert.ok(digest.week.stories.every(s => s.title && 'outlets' in s));
});

console.log(`\n${passed} passed`);
