// Task 622 — videasy DNS + API final check (google DoH cross-check + .net apex API)
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function doh(server, name, type = 'A') {
  try {
    const r = await gotScraping(`${server}?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
      timeout: { request: 10000 }, throwHttpErrors: false,
    });
    const j = JSON.parse(r.body);
    return { status: j.Status, answers: (j.Answer || []).map(a => `${a.type === 1 ? 'A' : a.type === 5 ? 'CNAME' : a.type}:${a.data}`), ns: type === 'NS' ? (j.Answer || []).map(a => a.data) : undefined };
  } catch (e) { return { status: -1, answers: [String(e?.message || e).slice(0, 80)] }; }
}

const CF = 'https://cloudflare-dns.com/dns-query';
const GG = 'https://dns.google/resolve';
for (const host of ['videasy.to', 'player.videasy.to', 'videasy.net', 'player.videasy.net', 'api.videasy.to']) {
  const a = await doh(CF, host);
  const b = await doh(GG, host);
  console.log(`${host}\n  cloudflare: status=${a.status} ${a.answers.join(' | ')}\n  google:     status=${b.status} ${b.answers.join(' | ')}`);
  await sleep(1500);
}
const ns = await doh(CF, 'videasy.to', 'NS');
console.log('videasy.to NS:', JSON.stringify(ns));

// raw (no-follow) probes of the .net apex API + player paths
async function raw(url, headers = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36', Accept: 'application/json, text/plain, */*', ...headers },
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    const t = await res.text().catch(() => '');
    return `${res.status} loc=${res.headers.get('location')} ct=${res.headers.get('content-type')} body=${t.slice(0, 200).replace(/\s+/g, ' ')}`;
  } catch (e) { return `ERR ${String(e?.cause?.code || e?.message || e).slice(0, 120)}`; }
}
for (const u of [
  'https://player.videasy.net/api/movie/872585',
  'https://videasy.net/api/movie/872585',
  'https://player.videasy.net/movie/872585',
]) {
  console.log(`GET ${u} → ${await raw(u)}`);
  await sleep(2000);
}
process.exit(0);
