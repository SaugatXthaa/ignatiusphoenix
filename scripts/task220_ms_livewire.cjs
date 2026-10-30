#!/usr/bin/env node
// Task 220 — multishows Livewire 3 update-call RE: updateSeason → episodes → watch links.
'use strict';
const { buildChallengeQuery } = require('/home/z/my-project/phoenix-analysis/src/nuvio/multishows.cjs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const SITE = 'https://multishows.top';

async function main() {
  const { gotScraping } = await import('got-scraping');
  const headers = { 'User-Agent': UA };
  const state = { jar: new Map(), csrf: '' };
  const jarHeader = () => [...state.jar.values()].join('; ');
  const absorb = (res) => {
    for (const c of (res.headers['set-cookie'] || [])) {
      const pair = String(c).split(';')[0];
      const k = pair.split('=')[0].trim();
      state.jar.set(k, pair);
    }
  };
  const solve = async (r) => {
    const q = buildChallengeQuery(r.body);
    const res = await gotScraping(q.action + '?' + new URLSearchParams(q.fields).toString(), {
      headers: { ...headers, referer: SITE + '/', origin: SITE },
      throwHttpErrors: false, followRedirect: false, timeout: { request: 30000 },
    });
    absorb(res);
  };
  const fetchPage = async (url) => {
    for (let i = 0; i < 2; i++) {
      const r = await gotScraping(url, { headers: { ...headers, ...(state.jar.size && { cookie: jarHeader() }) }, throwHttpErrors: false, followRedirect: true, timeout: { request: 30000 } });
      absorb(r);
      if (String(r.body).includes('wsidchk')) { await solve(r); continue; }
      state.csrf = (String(r.body).match(/name="csrf-token" content="([^"]+)"/) || [])[1] || state.csrf;
      return String(r.body);
    }
    return '';
  };

  const html = await fetchPage(SITE + '/tv-show/breaking-bad');
  console.log('detail size:', html.length, 'csrf:', state.csrf.slice(0, 10));

  // find the S1 season-component snapshot (season_number === '1')
  const snaps = [...html.matchAll(/wire:snapshot="([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#039;/g, "'"));
  let target = null;
  for (const s of snaps) {
    try {
      const j = JSON.parse(s);
      if (j.memo?.name === 'season-component' && String(j.data?.season_number) === '1') { target = j; break; }
    } catch { /* skip */ }
  }
  if (!target) { console.error('S1 season-component not found'); return; }
  console.log('S1 component id:', target.memo.id, 'model key:', target.data.model?.[1]?.key);

  // POST /livewire/update with updateSeason(key)
  const updateBody = {
    _token: state.csrf,
    components: [{
      snapshot: JSON.stringify(target),
      updates: { calls: [{ path: '', method: 'updateSeason', params: [String(target.data.model[1].key)] }] },
      calls: [{ path: '/tv-show/breaking-bad', method: 'GET' }],
    }],
  };
  const res = await gotScraping.post(SITE + '/livewire/update', {
    json: updateBody,
    headers: {
      ...headers,
      cookie: jarHeader(),
      'X-CSRF-TOKEN': state.csrf,
      'X-Livewire': '3',
      referer: SITE + '/tv-show/breaking-bad',
      origin: SITE,
    },
    throwHttpErrors: false,
    timeout: { request: 30000 },
  });
  console.log('livewire update:', res.statusCode, 'size:', String(res.body || '').length, 'ct:', res.headers['content-type']);
  const body = String(res.body || '');
  if (res.statusCode === 200) {
    const j = JSON.parse(body);
    const comps = j.components || [];
    for (const c of comps) {
      const htmlOut = c.effects?.html || '';
      console.log('comp', c.snapshot ? JSON.parse(c.snapshot).memo?.name : '?', 'html size:', htmlOut.length);
      require('fs').writeFileSync('/tmp/ms_episodes.html', htmlOut);
      const hrefs = [...new Set([...htmlOut.matchAll(/(https?:\/\/[^"'\s]+|\/embed\/[^"'\s]+)/g)].map(m => m[1]))];
      console.log('links in html:', hrefs.slice(0, 6));
    }
  } else {
    console.log('body head:', body.slice(0, 300));
  }
}

main().catch(e => { console.error('ERR', e.message); process.exit(1); });
