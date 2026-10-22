// Task 316 — xprime/febbox replacement candidates + lumen origin retry
import { promises as dns } from 'dns';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
for (const h of ['api.xprime.tv', 'xprime.tv', 'backend.xprime.gay', 'xprimeAPI.xyz', 'fembox.aether.cx', 'aether.cx', 'febbox.app', 'api.febbox.com']) {
  try { const a = await dns.resolve4(h); console.log(`DNS ${h}: OK ${a[0]}`); }
  catch { console.log(`DNS ${h}: DEAD`); }
}
// lumen with Origin on the stream fetch
const lj = await fetch('https://lul.aether.cx/movie/27205', { headers: { 'User-Agent': UA, Referer: 'https://aether.cx/', Origin: 'https://aether.cx' } }).then(r => r.json()).catch(() => ({}));
console.log('lumen:', JSON.stringify(lj).slice(0, 200));
if (lj.stream) {
  for (const origin of ['https://aether.cx', 'https://lul.aether.cx', 'https://beta.cinecat.eu']) {
    try {
      const sr = await fetch(lj.stream, { headers: { 'User-Agent': UA, Origin: origin, Referer: `${origin}/` }, signal: AbortSignal.timeout(10000) });
      const b = await sr.text();
      console.log(`lumen stream w/ Origin ${origin}: ${sr.status} ct=${sr.headers.get('content-type')} head=${b.slice(0, 120).replace(/\n/g, ' ')}`);
      if (sr.status === 200) break;
    } catch (e) { console.log(`lumen stream Origin ${origin}: ${e.message}`); }
  }
}
// fembox fem API probe (febbox-class gateway)
try {
  const fr = await fetch('https://fembox.aether.cx/fem/movie/tt1375666', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  const b = await fr.text();
  console.log(`fembox: ${fr.status} head=${b.slice(0, 150).replace(/\n/g, ' ')}`);
} catch (e) { console.log(`fembox: ${e.message}`); }
