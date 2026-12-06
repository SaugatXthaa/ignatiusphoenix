// Task 661 debug: replicate the engine transport against movies4u.fly wp-json
const BASE = 'https://movies4u.fly/wp-json/wp/v2/search?search=Inception&per_page=12';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

async function main() {
  // 1. plain undici fetch (what the engine's fetch rung uses)
  try {
    const r = await fetch(BASE, { headers: { 'User-Agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    const t = await r.text();
    console.log('node-fetch:', r.status, 'bytes', t.length, '| head:', t.slice(0, 120).replace(/\n/g, ' '));
  } catch (e) { console.log('node-fetch ERR:', String(e && e.cause && e.cause.code || e)); }
  // 2. curl rung (what the engine falls back to)
  const { execSync } = await import('child_process');
  try {
    const out = execSync(`curl -s --max-time 12 -A "${UA}" -H "accept: application/json" "${BASE}"`, { encoding: 'utf8' });
    console.log('curl:', 'bytes', out.length, '| head:', out.slice(0, 120).replace(/\n/g, ' '));
  } catch (e) { console.log('curl ERR:', String(e).slice(0, 120)); }
}
main();
