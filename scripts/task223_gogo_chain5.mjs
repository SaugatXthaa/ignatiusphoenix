// Task 223 B2g — megavid.buzz embed-context retry + frieren exact links.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const g = async (url, headers) => {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, ...(headers || {}) },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  return { status: r.statusCode, body: String(r.body || '') };
};

// frieren series page: exact episode links
const sr = await g('https://gogoanime.by/series/sousou-no-frieren-online/');
const eps = [...new Set([...sr.body.matchAll(/href=["']https?:\/\/gogoanime\.by\/([a-z0-9-]+-episode-\d+-english-(?:subbed|dubbed))\/["']/g)].map((m) => m[1]))];
console.log('frieren episode links:', eps.slice(0, 5).join(' | ') || '(none)');
const friEp = `https://gogoanime.by/${eps.find((e) => /episode-1-/.test(e)) || eps[0]}`;
console.log('target:', friEp);
const fr = await g(friEp, { Referer: 'https://gogoanime.by/series/sousou-no-frieren-online/' });
console.log(`frieren ep page → ${fr.status} players=${fr.body.includes('player-type-link')}`);

// megavid.buzz with full iframe-context headers
console.log('\n=== megavid.buzz embed-context retries ===');
const PLAYER = 'https://gogoanime.by/player/?source=embed&url=V3oraS9OdVNOdFNoTUZuWm9qa1FrUHptelpLOXBvUkdNVGJFVmNOY0RaeHp6SzB3NkVsdF';
const attempts = [
  ['referer=player', { Referer: PLAYER }],
  ['referer+origin', { Referer: PLAYER, Origin: 'https://gogoanime.by' }],
  ['fetch-dest iframe', { Referer: PLAYER, 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html,application/xhtml+xml' }],
  ['no-headers', {}],
];
for (const [label, headers] of attempts) {
  const r = await g('https://megavid.buzz/mal/21/1/sub', headers);
  const dataId = r.body.match(/data-id=["'](\d+)["']/)?.[1];
  const file = r.body.match(/file:\s*["']([^"']+)["']/)?.[1];
  console.log(`${label.padEnd(18)} → ${r.status} len=${r.body.length} dataId=${dataId || '-'} file=${file ? file.slice(0, 70) : '-'} | ${r.body.replace(/\s+/g, ' ').slice(0, 110)}`);
}
