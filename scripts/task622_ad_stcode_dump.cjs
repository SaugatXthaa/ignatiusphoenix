// Task 622 — LANE 2 part 3: dump the STCode Player page served by
// api.anivideo.net when fetched WITH the Sec-Fetch-Dest: iframe context,
// and chase whatever it uses to deliver the stream (API/JSON/encrypted blob).
"use strict";

const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const UA_LANE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';

const BASE = 'https://animesdigital.org';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchOne(url, { ua = UA_DESKTOP, headers = {}, method = 'GET', form = null } = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const opts = {
      url, http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: {
        'User-Agent': ua,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        ...headers,
      },
      throwHttpErrors: false,
      timeout: { request: 15000 },
      followRedirect: false,
      method,
    };
    if (form) opts.form = form;
    const r = await gotScraping(opts);
    return { status: r.statusCode, location: r.headers.location || null, body: String(r.body || ''), ct: r.headers['content-type'] || '' };
  } catch (e) {
    return { status: -1, location: null, body: '', ct: '', err: e.code || e.message };
  }
}

const IFRAME_CTX = { Referer: BASE + '/video/a/104543/', 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' };

async function main() {
  const vp = await fetchOne(BASE + '/video/a/104543/', {});
  const iframe = vp.body.match(/<iframe[^>]+src=["'](https?:\/\/api\.anivideo\.net[^"']+)["']/i)?.[1];
  console.log('iframe:', iframe ? iframe.slice(0, 80) + `… (${iframe.length})` : 'NOT FOUND');
  await sleep(2500);

  // 1. the 403 block page — what does it say?
  const block = await fetchOne(iframe, { ua: UA_LANE, headers: { Referer: BASE + '/' } });
  console.log(`\n=== 403 page (${block.body.length}b) ===`);
  console.log(block.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300));
  await sleep(2500);

  // 2. the 200 STCode player page — full dump of scripts
  const ok = await fetchOne(iframe, { ua: UA_LANE, headers: IFRAME_CTX });
  console.log(`\n=== STCode page (${ok.status}, ${ok.body.length}b, ct=${ok.ct}) ===`);
  console.log('--- RAW BODY ---');
  console.log(ok.body);

  // 3. parse out anything that looks like a stream source or API call
  const m3u8 = [...new Set(ok.body.match(/[^"'\s<>]*\.m3u8[^"'\s<>]*/gi) || [])];
  const mp4 = [...new Set(ok.body.match(/[^"'\s<>]*\.mp4[^"'\s<>]*/gi) || [])];
  const fetchCalls = [...ok.body.matchAll(/(?:fetch|XMLHttpRequest|ajax|axios|\.open)\s*\(\s*['"`]([^'"`]+)/gi)].map((m) => m[1]);
  const srcs = [...ok.body.matchAll(/(?:file|source|src)\s*[:=]\s*['"]([^'"]+)['"]/gi)].map((m) => m[1]).slice(0, 12);
  console.log('\n=== parsed ===');
  console.log('m3u8:', m3u8, '\nmp4:', mp4, '\nfetch/ajax calls:', fetchCalls, '\nfile/source/src vars:', srcs);

  console.log('\nDONE lane2 part3');
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
