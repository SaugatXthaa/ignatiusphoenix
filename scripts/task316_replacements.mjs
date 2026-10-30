// Task 316 — ① what does lumen's new "stream" URL serve? ② does cinecat's
// LIVE site bundle carry new hosts for xprime/febbox-class legs?
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// ① lumen stream URL
const lr = await fetch('https://lul.aether.cx/movie/27205', { headers: { 'User-Agent': UA, Referer: 'https://aether.cx/' } });
const lj = await lr.json().catch(() => ({}));
console.log('lumen resp:', JSON.stringify(lj).slice(0, 300));
if (lj.stream) {
  try {
    const sr = await fetch(lj.stream, { headers: { 'User-Agent': UA, Referer: 'https://aether.cx/' }, signal: AbortSignal.timeout(12000) });
    const body = await sr.text();
    console.log(`lumen stream: ${sr.status} ct=${sr.headers.get('content-type')} head=${body.slice(0, 200).replace(/\n/g, ' ')}`);
  } catch (e) { console.log(`lumen stream fail: ${e.message}`); }
}
// ② cinecat live bundle — find current provider hosts
const page = await fetch('https://beta.cinecat.eu/', { headers: { 'User-Agent': UA } }).then(r => r.text()).catch(() => '');
console.log('cinecat page bytes:', page.length);
const scripts = [...page.matchAll(/src="([^"]+\.js)"/g)].map(m => m[1]);
console.log('scripts:', scripts.slice(0, 10).join(', '));
