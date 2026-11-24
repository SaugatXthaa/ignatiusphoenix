// Task 622 — gogo one-off: (a) in-process lane on Frieren S2E10 (delivery-proven
// baseline from task 607) and S1E28 (the newest S1 ep the site still serves);
// (b) dump the dramastream admin-ajax episode-list config from the series page
// and check whether pruned S1 eps (1-24) exist under any URL the AJAX knows.
"use strict";

const UA_LANE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://gogoanime.by';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function got(url, opts = {}) {
  const { gotScraping } = await import('got-scraping');
  try {
    const r = await gotScraping({
      url, http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: { 'User-Agent': UA_LANE, Referer: BASE + '/', Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ...(opts.headers || {}) },
      throwHttpErrors: false, timeout: { request: 15000 }, followRedirect: false,
      method: opts.method || 'GET',
      form: opts.form,
    });
    const setc = r.headers['set-cookie'];
    return { status: r.statusCode, location: r.headers.location || null, body: String(r.body || '') };
  } catch (e) {
    return { status: -1, location: null, body: '', err: e.code || e.message };
  }
}

async function main() {
  // (a) in-process lane runs
  process.env.DISABLED_SOURCES = '';
  process.env.USERSTORE_DISABLE = '1';
  const { createRequire } = await import('module');
  const require_ = createRequire(import.meta.url);
  const { Fetcher } = require_('../src/utils/Fetcher.js');
  const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: (...a) => console.log('[e]', ...a) };
  const fetcher = new Fetcher(logger);
  const { createSources } = require_('../src/source/index.js');
  const sources = createSources(fetcher);
  const { TmdbId } = require_('../src/utils/index.js');
  const src = sources.find((s) => s.id === 'gogoanime');

  for (const id of ['209867:2:10', '209867:1:28']) {
    console.log(`\n===== gogoanime series ${id} =====`);
    const parsed = TmdbId.fromString(id);
    const ctx = { hostUrl: new URL('http://127.0.0.1:7000/'), id: '', ip: '127.0.0.1', config: { multi: 'on', en: 'on' }, addonConfig: {} };
    try {
      const res = await Promise.race([src.handleInternal(ctx, 'series', parsed), new Promise((r) => setTimeout(() => r({ __timeout: true }), 60000))]);
      if (res?.__timeout) { console.log('TIMEOUT'); continue; }
      console.log(`-> ${(res || []).length} cards`);
      (res || []).slice(0, 4).forEach((c) => console.log('   card:', String(c?.meta?.title || '').slice(0, 80), '| h:', c?.meta?.height, '|', String(c?.url?.href || c?.url || '').slice(0, 70)));
    } catch (e) { console.log('THREW', String(e?.message || e).slice(0, 150)); }
    await sleep(4000);
  }

  // (b) dramastream AJAX episode-list config on the S1 series page
  console.log('\n===== admin-ajax config on /series/sousou-no-frieren-online/ =====');
  const sp = await got(`${BASE}/series/sousou-no-frieren-online/`);
  if (sp.status !== 200) { console.log('series fetch', sp.status, sp.err); }
  else {
    const hits = [];
    for (const m of sp.body.matchAll(/.{0,160}(?:admin-ajax|ajax_url|action\s*[:=]|data-id|episode-option|eps-select|load-episode|var\s+\w*[Ee]p\w*\s*=).{0,200}/g)) {
      const s = m[0].replace(/\s+/g, ' ').trim();
      if (!hits.includes(s)) hits.push(s);
    }
    console.log(hits.slice(0, 14).join('\n---\n'));
  }

  console.log('\nDONE gogo oneoff');
  process.exit(0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
