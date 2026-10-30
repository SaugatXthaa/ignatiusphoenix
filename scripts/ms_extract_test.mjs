import fs from 'fs';
function extractVideos(html) {
  let t = html.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
  const vi = t.indexOf('"videos":[');
  if (vi < 0) return { err: 'no-videos-key' };
  let depth = 0, end = -1;
  for (let i = vi + 9; i < t.length; i++) {
    if (t[i] === '[') depth++; else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  try { return { vids: JSON.parse(t.slice(vi + 9, end)) }; }
  catch (e) { return { err: 'parse: ' + e.message }; }
}
for (const f of ['/tmp/ms_jjk.html', '/tmp/ms_ep11.html', '/tmp/ms_frieren.html']) {
  const ex = extractVideos(fs.readFileSync(f, 'utf8'));
  const servers = ex.vids ? ex.vids.flat().filter(v => v && v.label) : [];
  console.log(f.split('/').pop(), '→', servers.length, 'servers', ex.err || '');
  servers.forEach(s => console.log('   ·', s.label, '|', s.type, '|', s.link));
}
