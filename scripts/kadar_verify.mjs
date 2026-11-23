// kadar servers playability verification: masters, ladders, subs, dub lanes.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA };

async function jget(url, extra = {}) {
  const res = await fetch(url, { headers: { ...H, ...extra }, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) }; } catch { return { status: res.status, text }; }
}

async function master(name, url, extra = {}) {
  try {
    const res = await fetch(url, { headers: { ...H, ...extra }, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    const lines = text.split('\n').filter(l => l.trim());
    const resos = [...text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map(m => `${m[1]}x${m[2]}`);
    const bws = [...text.matchAll(/BANDWIDTH=(\d+)/g)].map(m => `${Math.round(+m[1] / 100000) / 10}Mbps`);
    const child = lines.find(l => l && !l.startsWith('#')) || '';
    console.log(`${name}: ${res.status} ${res.headers.get('content-type')} | variants=${resos.length} resos=${[...new Set(resos)].join(',')} | first-child=${child.slice(0, 90)}`);
    return { status: res.status, text, child };
  } catch (e) {
    console.log(`${name}: ERROR ${e.message}`);
    return { status: 0, text: '', child: '' };
  }
}

// 1) anigato roster (sub + dub)
console.log('=== anigato sub ===');
const sub = await jget('https://anigato.lol/api/watch/154587/sub/1', { 'Referer': 'https://anigato.lol/' });
const subStreams = (sub.json && sub.json.streams) || [];
console.log('streams:', subStreams.length, 'partial:', sub.json && sub.json.partial);
for (const s of subStreams.slice(0, 6)) console.log('  -', s.serverName, s.name, s.quality, (s.url || '').slice(0, 80), 'subs:', (s.subtitles || []).length);
console.log('=== anigato dub ===');
const dub = await jget('https://anigato.lol/api/watch/154587/dub/1', { 'Referer': 'https://anigato.lol/' });
const dubStreams = (dub.json && dub.json.streams) || [];
console.log('streams:', dubStreams.length, 'partial:', dub.json && dub.json.partial);
for (const s of dubStreams.slice(0, 6)) console.log('  -', s.serverName, s.name, s.quality, (s.url || '').slice(0, 80));

// masters
const firstSub = subStreams[0];
if (firstSub) await master('anigato master', firstSub.url, { 'Referer': 'https://anigato.lol/' });

console.log('\n=== megavid dub ===');
const mvdub = await jget('https://megavid.buzz/ani/154587/1/dub/source', { 'Referer': 'https://megavid.buzz/' });
console.log('status:', mvdub.status, 'keys:', mvdub.json && Object.keys(mvdub.json), (mvdub.json && mvdub.json.source || '').slice(0, 80));
const mv = await jget('https://megavid.buzz/ani/154587/1/sub/source', { 'Referer': 'https://megavid.buzz/' });
if (mv.json && mv.json.source) {
  const m = await master('megavid master', mv.json.source, { 'Referer': 'https://megavid.buzz/' });
  console.log('megavid tracks:', (mv.json.tracks || []).map(t => t.label || t.lang || '?').slice(0, 10));
}

console.log('\n=== anixo ===');
const ax = await jget('https://anixo.buzz/api/stream/resolve?anilistId=154587&episode=1&track=sub&server=0', { 'Referer': 'https://anixo.buzz/embed/ani/154587/1/sub' });
console.log('server:', ax.json && ax.json.server, 'keys:', ax.json && Object.keys(ax.json));
if (ax.json && ax.json.streamUrl) {
  const m = await master('anixo master', ax.json.streamUrl, { 'Referer': 'https://anixo.buzz/' });
  console.log('anixo subtitles:', ax.json.subtitles ? Object.keys(ax.json.subtitles).length || 'obj' : 'none');
}
