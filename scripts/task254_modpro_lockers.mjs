#!/usr/bin/env node
// Task 254 — modpro locker links follow-up (urlflix / thenaukriadda / timed-content)
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function probe(url, referer, tag) {
  try {
    const r = await gotScraping({ url, headers: { 'user-agent': UA, referer }, followRedirect: false, timeout: { request: 20000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] } });
    console.log(`== ${tag}: HTTP ${r.statusCode} loc=${(r.headers.location || '').slice(0, 130)}`);
    const b = String(r.body || '');
    if (r.statusCode === 200 && b.length > 100) {
      const t = b.match(/<title>([^<]*)<\/title>/i); if (t) console.log('   title:', t[1].slice(0, 90));
      const hrefs = [...new Set((b.match(/href="(https?:\/\/[^"]{8,140})"/g) || []))].filter(h => !/feed|wp-json|xmlrpc|gmpg|comments/.test(h));
      console.log('   hrefs:'); hrefs.slice(0, 10).forEach(h => console.log('    ', h.slice(0, 130)));
    }
  } catch (e) { console.log(`== ${tag}: ERR ${e.code || e.message}`); }
}
await probe('https://urlflix.xyz/gets/IsHRitpJIL', 'https://links.modpro.blog/', 'urlflix');
await probe('https://en.thenaukriadda.in/?sid=ZTdmdGxWaGYzUXFrR3V4OEZPd1NlSWJwZzlBM3hZNXh4aG1OeUNUTFNndz0=', 'https://links.modpro.blog/', 'naukriadda-1');
const r3 = await gotScraping({ url: 'https://links.modpro.blog/archives/5787', headers: { 'user-agent': UA }, timeout: { request: 20000 }, throwHttpErrors: false });
const b3 = String(r3.body || '');
console.log('timed-content markers:', [...new Set((b3.match(/timed-content[^"'\s<>]{0,50}/g) || []))].slice(0, 6));
console.log('drive-ish markers:', [...new Set((b3.match(/(?:gdrivepro|drive\.google|driveseed|hubcloud|gdflix|urlflix|vegadrive|gofile|pixeldrain|vikingfile|1fichier|filepress|filebee)[^"'<>\s]{0,70}/gi) || []))].slice(0, 12));
