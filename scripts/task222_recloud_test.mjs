import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = (url, hdr = {}) => gotScraping({
  url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  headers: { 'User-Agent': UA, ...hdr }, throwHttpErrors: false, timeout: { request: 20000 },
});
const BASE = 'https://cdn.4animo.xyz';
async function recloud(alId, ep, cat) {
  const page = await g(`${BASE}/embed/ani/${alId}/${ep}/${cat}?k=1`, { Referer: 'https://4animo.xyz/' });
  const html = String(page.body || '');
  if (page.statusCode !== 200) return { err: `page ${page.statusCode}` };
  const m = html.match(/var\s+sourcesUrl\s*=\s*['"]([^'"]+)['"]/);
  if (!m) return { err: 'no sourcesUrl', len: html.length };
  const su = m[1].startsWith('http') ? m[1] : BASE + m[1];
  const api = await g(su, { Referer: `${BASE}/embed/ani/${alId}/${ep}/${cat}?k=1`, Accept: 'application/json, text/plain, */*' });
  if (api.statusCode !== 200) return { err: `api ${api.statusCode}` };
  try { const j = JSON.parse(String(api.body)); return { sources: j.sources, tracks: (j.tracks || []).length }; }
  catch { return { err: 'json fail', head: String(api.body).slice(0, 80) }; }
}
for (const [id, cat] of [[154587, 'sub'], [154587, 'dub'], [21, 'sub'], [21, 'dub']]) {
  const r = await recloud(id, 1, cat);
  const s = r.sources?.[0] || {};
  console.log(`al ${id} ${cat}:`, r.err || `src=${r.sources.length} tracks=${r.tracks} file=${String(s.file).slice(0, 75)}`);
}
// playability of the first master
const r = await recloud(154587, 1, 'sub');
if (r.sources?.length) {
  const f = r.sources[0].file;
  const url = f.startsWith('http') ? f : BASE + f;
  const m = await g(url, { Referer: `${BASE}/` });
  console.log('master:', m.statusCode, String(m.body).slice(0, 70).replace(/\n/g, ' | '));
}
