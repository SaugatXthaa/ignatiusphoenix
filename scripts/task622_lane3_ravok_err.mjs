// Task 622 — LANE 3i debug 2: extract the ravok error page MESSAGE text.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');
const gs = (await import('got-scraping')).gotScraping;

const parsed = assertPublicProbeEntry('https://ravok.buzz/video/a693585b9a146f10110cc02796e18144');
const res = await gs(parsed.href, {
  headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Referer: 'https://animesalt.cx/' },
  timeout: { request: 14000 }, throwHttpErrors: false, https: { rejectUnauthorized: false },
});
const b = typeof res.body === 'string' ? res.body : String(res.body || '');
const text = b.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
console.log('status', res.statusCode, 'len', b.length);
console.log('TEXT:', text.slice(0, 400));
