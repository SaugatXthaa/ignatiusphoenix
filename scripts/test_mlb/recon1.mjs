// Task 58 recon: probe movielinkbd with got-scraping (CF bypass attempt)
import { gotScraping } from 'got-scraping';

const BASE = 'https://ssged4.movielinkbd.li/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probe(url, label, extra = {}) {
  try {
    const res = await gotScraping({
      url,
      headers: { 'user-agent': UA, ...extra },
      timeout: { request: 30000 },
      responseType: 'text',
      followRedirect: true,
    });
    const body = res.body || '';
    const isCF = body.includes('Just a moment') || body.includes('challenges.cloudflare.com');
    console.log(`[${label}] ${res.statusCode} len=${body.length} cf=${isCF} title=${(body.match(/<title>([^<]*)<\/title>/) || [])[1] || '?'}`);
    return { status: res.statusCode, body, isCF };
  } catch (e) {
    console.log(`[${label}] ERROR ${e.message}`);
    return { status: 0, body: '', isCF: false, error: e.message };
  }
}

const r = await probe(BASE, 'home');
if (!r.isCF && r.body) {
  // dump nav links
  const links = [...r.body.matchAll(/href="([^"]+)"[^>]*>([^<]{2,60})</g)].slice(0, 80);
  console.log('--- LINKS ---');
  for (const [_, href, text] of links) console.log(`${text.trim().slice(0, 50)} => ${href}`);
}
