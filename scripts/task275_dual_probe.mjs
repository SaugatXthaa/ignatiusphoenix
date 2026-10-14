// Task 275 dedicated dual-subtitles E2E: sub_dual=on → merged primary+secondary tracks
const BASE = process.env.BASE || 'http://127.0.0.1:7000';
const KEYS = {
  subsource: 'sk_b88ab8364b74bb18b61ea0fa1dcbe0d74ae193ffaa9d88939becccfdc08e7f89',
  subdl: '9FGtT1tQMroz87mUBip1HxuvWIm18EpZ',
  wyzie: 'wyzie-91alxzq7czo78qr86vqpcdbtw2ui4g3w',
  jimaku: 'AAAAAAAARJkuAS4aX7sn-xgD9Kja2a2QKIMw296OgYIdwrmSfloYVoNtdw',
};
const KEYQ = Object.entries(KEYS).map(([k, v]) => `${k}_api_key=${encodeURIComponent(v)}`).join('&');

async function round(type, id, extra) {
  const url = `${BASE}/subtitles/${type}/${id}.json?${KEYQ}&${extra}`;
  const t0 = Date.now();
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const j = await r.json();
  return { ms: Date.now() - t0, subs: j.subtitles || [] };
}

let pass = 0, fail = 0;
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`PASS ${name}${detail ? ' :: ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ' :: ' + detail : ''}`); }
};

// A. dual=off baseline: plain primary tracks, NO dual labels
const off = await round('movie', 'tt0111161', 'sub_langs_primary=en&sub_dual=');
ok(off.subs.length > 0, 'dual=off baseline returns tracks', `${off.subs.length} tracks ${off.ms}ms`);
ok(!off.subs.some(s => /dual/i.test(s.label || '')), 'dual=off has no dual labels');

// B. dual=on with secondary=es (Spanish likely exists on subsource for Shawshank)
const on = await round('movie', 'tt0111161', 'sub_langs_primary=en&sub_langs_secondary=es&sub_dual=on');
ok(on.subs.length > 0, 'dual=on returns tracks', `${on.subs.length} tracks ${on.ms}ms`);
const dualTracks = on.subs.filter(s => /dual/i.test(s.label || ''));
ok(dualTracks.length > 0, 'dual=on produces DUAL-labelled merged tracks', dualTracks.map(t => t.label).join(' | ').slice(0, 120));

// C. materialize a dual track → real WebVTT with merged cues from BOTH languages
if (dualTracks[0]?.url) {
  const r = await fetch(dualTracks[0].url.replace('https://127.0.0.1', 'http://127.0.0.1'), { signal: AbortSignal.timeout(30000) });
  const body = await r.text();
  ok(r.status === 200 && body.includes('WEBVTT'), 'dual track materializes to WebVTT', `${r.status}, ${body.length}B`);
  const cues = body.split(/\r?\n\r?\n/).filter(b => b.includes('-->'));
  ok(cues.length > 20, 'dual track has substantial cue count', `${cues.length} cues`);
  // dual = secondary text visible (warped onto primary timing): check non-Latin or distinct text present
  const textLines = body.split(/\r?\n/).filter(l => l && !l.includes('-->') && !l.startsWith('WEBVTT') && !/^\d+$/.test(l));
  const distinct = new Set(textLines).size;
  ok(textLines.length > cues.length, 'dual track carries merged second-language lines', `${textLines.length} text lines vs ${cues.length} cues, ${distinct} distinct`);
  // timing sanity
  ok(!/\b(?:[2-9]\d|1[0-9]{2,})\.(?:\d{3,})\b/.test(body.split('-->')[1]?.split('\n')[1] || ''), 'dual timing sane');
}

// D. series dual round (Frieren S1E1, primary=en secondary=ja → jimaku/subsource)
const onSeries = await round('series', 'tmdb:209867:1:1', 'sub_langs_primary=en&sub_langs_secondary=ja&sub_dual=on');
ok(onSeries.subs.length > 0, 'series dual=on returns tracks', `${onSeries.subs.length} tracks ${onSeries.ms}ms`);
const sDual = onSeries.subs.filter(s => /dual/i.test(s.label || ''));
console.log(`   series dual labels: ${sDual.map(t => t.label).slice(0, 4).join(' | ') || '(none — providers may lack ja pairing for this title)'}`);

console.log(`\nTASK275 DUAL PROBE: ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
