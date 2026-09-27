// Task 110: merged /stream end-to-end verification
const BASE = 'http://127.0.0.1:7155';

async function merged(type, id, label) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/stream/${type}/${id}.json`);
  const json = await res.json();
  const streams = json.streams || [];
  console.log(`\n════ ${label} — /stream/${type}/${id} — ${streams.length} streams in ${((Date.now() - t0) / 1000).toFixed(1)}s ════`);

  const bySource = {};
  for (const s of streams) {
    const name = s.name || '';
    const m = name.match(/PhoeniX[^]*?·\s*([^·]+)$/);
    const src = (name.split('·').pop() || '').trim();
    bySource[src] = (bySource[src] || 0) + 1;
  }
  // Task 110: match on the FULL card name — the trailing segment is the
  // extractor label ("Nuvio"), the source label sits in the middle.
  const newSources = {};
  for (const s of streams) {
    const nm = s.name || '';
    const src = /castle/i.test(nm) ? 'castle' : /purstream/i.test(nm) ? 'purstream' : /dahmer/i.test(nm) ? 'dahmermovies4k' : null;
    if (src) (newSources[src] ||= []).push(s);
  }
  console.log('new-source cards:', Object.fromEntries(Object.entries(newSources).map(([k, v]) => [k, v.length])));

  for (const [src, cards] of Object.entries(newSources)) {
    for (const c of cards.slice(0, 3)) {
      const subs = c.subtitles || [];
      console.log(`  ${src}: ${c.name?.slice(0, 80)}`);
      console.log(`    title: ${c.title?.slice(0, 110)}`);
      console.log(`    url: ${c.url?.slice(0, 95)}`);
      console.log(`    subs: ${subs.length} [${subs.slice(0, 4).map(x => x.lang || x.id).join(', ')}] | behaviorHints: ${JSON.stringify(c.behaviorHints || {})}`);
    }
  }

  // 4K-first sanity: first 2160p index vs first 1080p index
  const heightOf = (s) => {
    const n = `${s.name} ${s.title}`;
    if (/4K|2160/.test(n)) return 2160;
    const m = n.match(/(\d{3,4})p/);
    return m ? parseInt(m[1], 10) : 0;
  };
  const heights = streams.map(heightOf);
  const first4k = heights.indexOf(2160);
  let violations = 0;
  for (let i = 0; i < heights.length; i++) {
    for (let j = i + 1; j < heights.length; j++) {
      if (heights[i] > 0 && heights[j] > heights[i] && heights[j] > 1080 && heights[i] < heights[j]) { /* soft check below */ }
    }
  }
  // strict tier check: no 1080p card before a 4K card within the SAME run
  let seen4k = false, tierViolations = 0;
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] >= 2160) seen4k = true;
    else if (seen4k && heights[i] < 2160 && heights[i] > 0 && heights[i] <= 1080) tierViolations++;
  }
  console.log(`first-4K index: ${first4k} | strict tier violations after first 4K: ${tierViolations}`);
  return streams;
}

await merged('movie', 'tmdb:27205', 'Inception (movie)');
await merged('series', 'tmdb:1396:1:1', 'Breaking Bad S01E01');
await merged('series', 'tmdb:208492:1:1', 'Haikyu!! (anime)');
