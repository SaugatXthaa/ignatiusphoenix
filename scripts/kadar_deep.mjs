// Deep pass: anigato all-server ladders + 4K check, megavid providers detail,
// anixo resolve retry (server param 1-based?).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA };

const get = async (url, extra = {}, timeout = 25000) => {
  try {
    const res = await fetch(url, { headers: { ...H, ...extra }, signal: AbortSignal.timeout(timeout) });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { }
    return { status: res.status, text, json };
  } catch (e) { return { status: 0, text: '', json: null, err: e.message }; }
};

const ladder = (text) => {
  const variants = [...text.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n#][^\n]*)/g)].map(m => {
    const attrs = m[1];
    const res = (attrs.match(/RESOLUTION=(\d+x\d+)/) || [])[1] || '?';
    const bw = (attrs.match(/BANDWIDTH=(\d+)/) || [])[1];
    return { res, bw: bw ? `${Math.round(+bw / 1000)}k` : '?', uri: m[2].trim().slice(0, 70) };
  });
  return variants;
};

// anigato: all sub servers
const sub = await get('https://anigato.lol/api/watch/154587/sub/1', { 'Referer': 'https://anigato.lol/' });
console.log('anigato sub streams:', (sub.json?.streams || []).length);
for (const s of sub.json?.streams || []) {
  const url = s.url.startsWith('/') ? 'https://anigato.lol' + s.url : s.url;
  const r = await get(url, { 'Referer': 'https://anigato.lol/' });
  const v = r.status === 200 ? ladder(r.text) : [];
  console.log(`  ${s.serverName} (${s.name}) q=${s.quality}: HTTP ${r.status} variants=${v.length} ${v.map(x => x.res).join(',')}`);
}

// megavid full JSON
const mv = await get('https://megavid.buzz/ani/154587/1/sub/source', { 'Referer': 'https://megavid.buzz/' });
console.log('\nmegavid json keys:', mv.json && Object.keys(mv.json));
if (mv.json) {
  console.log('  provider:', JSON.stringify(mv.json.provider)?.slice(0, 120));
  console.log('  providers:', JSON.stringify(mv.json.providers)?.slice(0, 200));
  console.log('  mega:', String(mv.json.mega).slice(0, 100));
  console.log('  animex:', String(mv.json.animex).slice(0, 100));
  console.log('  source host:', (() => { try { return new URL(mv.json.source).host; } catch { return '?'; } })());
  const r2 = await get(mv.json.source, { 'Referer': 'https://megavid.buzz/' });
  console.log('  master fetch:', r2.status, r2.err || '');
  if (r2.status === 200) {
    const v = ladder(r2.text);
    console.log('  variants:', v.map(x => `${x.res}@${x.bw}`).join(' '));
  }
}

// anixo retry with different server numbers
for (const sv of [0, 1, 2]) {
  const ax = await get(`https://anixo.buzz/api/stream/resolve?anilistId=154587&episode=1&track=sub&server=${sv}`, { 'Referer': 'https://anixo.buzz/embed/ani/154587/1/sub' });
  console.log(`\nanixo server=${sv}: HTTP ${ax.status}`, ax.err || '', ax.json ? Object.keys(ax.json).join(',') : (ax.text || '').slice(0, 120));
  if (ax.json?.streamUrl) {
    const r3 = await get(ax.json.streamUrl, { 'Referer': 'https://anixo.buzz/' });
    console.log('  master:', r3.status, r3.status === 200 ? ladder(r3.text).map(x => x.res).join(',') : (r3.err || r3.text.slice(0, 80)));
    console.log('  subtitles:', ax.json.subtitles ? JSON.stringify(ax.json.subtitles).slice(0, 150) : 'none');
  }
}
