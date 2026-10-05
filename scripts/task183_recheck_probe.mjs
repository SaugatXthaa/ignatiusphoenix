// Task 183: re-check the moviesdrive-seekable / pixeldrain-403 backlog items
// against PRODUCTION (v1.4.21 @ a350cf8).
//  A. moviesdrive: pull fresh cards (_src=moviesdrivev2), classify URL forms
//     (/range-proxy google / direct google / pixeldrain / workers.dev),
//     then Range-probe the REAL google finals the way seekGate does.
//  B. pixeldrain: collect pixeldrain cards across titles, probe each with
//     HEAD + 403-body + /info (Task 181 semantics) and tally verdict classes.
import fs from 'fs';

const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TITLES = [
  { label: 'Inception', type: 'movie', id: 'tt1375666' },
  { label: 'Obsession', type: 'movie', id: 'tt37287335' },
  { label: 'BreakingBad', type: 'series', id: 'tt0903747:1:1' },
];

async function fetchCards(title) {
  const url = `${PROD}/stream/${title.type}/${title.id}.json`;
  const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  const j = await r.json();
  return (j.streams || []).map((s, i) => ({ i, ...s }));
}

function hostOf(href) { try { return new URL(href).hostname; } catch { return '?'; } }
function innerOf(href) {
  try {
    const u = new URL(href);
    if (u.pathname === '/range-proxy' || u.pathname === '/proxy') return u.searchParams.get('url') || href;
    return href;
  } catch { return href; }
}

// 1KB-capped Range probe (seekGate semantics)
async function rangeProbe(targetHref, extraHeaders = {}) {
  try {
    const r = await fetch(targetHref, {
      headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-1023', ...extraHeaders },
      signal: AbortSignal.timeout(8000),
      redirect: 'follow',
    });
    let consumed = 0;
    if (r.body) {
      const reader = r.body.getReader();
      try { while (consumed < 1024) { const { done, value } = await reader.read(); if (done) break; consumed += value.length; } } catch {}
      try { await reader.cancel(); } catch {}
    }
    return { status: r.status, cr: r.headers.get('content-range'), ct: r.headers.get('content-type'), ar: r.headers.get('accept-ranges'), consumed };
  } catch (e) {
    return { error: (e?.message || String(e)).slice(0, 80) };
  }
}

// pixeldrain probe (Task 181 semantics: HEAD → 403-body → /info)
async function pdProbe(url) {
  const out = { url };
  try {
    const h = await fetch(url, { method: 'HEAD', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
    out.headStatus = h.status;
    out.headCt = h.headers.get('content-type');
    out.headCd = (h.headers.get('content-disposition') || '').slice(0, 60);
  } catch (e) { out.headErr = (e?.message || String(e)).slice(0, 60); return out; }
  if (out.headStatus === 403) {
    try {
      const b = await fetch(url, { headers: { 'user-agent': UA, range: 'bytes=0-2047' }, signal: AbortSignal.timeout(8000) });
      const body = await b.text();
      try { await b.body.cancel(); } catch {}
      out.body403 = body.slice(0, 120);
    } catch (e) { out.body403Err = (e?.message || String(e)).slice(0, 60); }
    const m = url.match(/\/api\/file\/([^/?#]+)/);
    if (m) {
      try {
        const u = new URL(url);
        const ir = await fetch(`${u.protocol}//${u.hostname}/api/file/${m[1]}/info`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
        const ib = await ir.text();
        out.infoStatus = ir.status;
        try { const j = JSON.parse(ib); out.infoMime = j?.mime_type; out.infoName = j?.name?.slice(0, 50); out.infoSize = j?.size; } catch { out.infoBody = ib.slice(0, 80); }
      } catch (e) { out.infoErr = (e?.message || String(e)).slice(0, 60); }
    }
  }
  return out;
}

const report = { at: new Date().toISOString(), prod: PROD, moviesdrive: [], pixeldrain: [], summary: {} };

for (const title of TITLES) {
  let cards;
  try { cards = await fetchCards(title); } catch (e) { console.log(`${title.label}: FETCH FAIL ${e.message}`); continue; }
  const md = cards.filter(s => s._src === 'moviesdrivev2' || /moviesdrive/i.test(s.name || ''));
  console.log(`\n=== ${title.label}: ${cards.length} cards total, ${md.length} moviesdrive ===`);
  for (const s of md) {
    const url = s.url || s.externalUrl || '';
    const inner = innerOf(url);
    const entry = {
      title: title.label,
      name: (s.name || '').slice(0, 70),
      quality: /2160/.test(s.name + s.title) ? '2160p' : /1080/.test(s.name + s.title) ? '1080p' : /720/.test(s.name + s.title) ? '720p' : '?',
      form: url.includes('/range-proxy') ? 'range-proxy' : url.includes('/proxy?') ? 'proxy' : 'direct',
      innerHost: hostOf(inner),
      seekableHint: null,
    };
    if (/googleusercontent|google\.com/.test(inner)) {
      const p = await rangeProbe(inner);
      entry.rangeProbe = p;
      entry.seekableHint = p.status === 206 && p.cr ? 'SEEKABLE(206)' : p.status === 200 ? 'linear(200)' : `other(${p.status || p.error})`;
    } else if (/pixeldrain/.test(inner)) {
      const p = await rangeProbe(inner, { Referer: 'https://pixeldrain.dev/' });
      entry.rangeProbe = { status: p.status, cr: !!p.cr };
      entry.seekableHint = p.status === 206 ? 'SEEKABLE(206)' : `other(${p.status})`;
    } else if (/workers\.dev/.test(inner)) {
      const p = await rangeProbe(inner, { Referer: 'https://hubcloud.cx/' });
      entry.rangeProbe = { status: p.status, cr: !!p.cr };
      entry.seekableHint = p.status === 206 ? 'SEEKABLE(206)' : `other(${p.status})`;
    }
    report.moviesdrive.push(entry);
    console.log(`  [${entry.quality}] ${entry.form} ${entry.innerHost.slice(0, 44)} → ${entry.seekableHint}`);
  }

  // pixeldrain cards for this title
  const pd = cards.filter(s => /pixeldrain\.(dev|com)/.test(innerOf(s.url || s.externalUrl || '')));
  console.log(`  pixeldrain cards: ${pd.length}`);
  for (const s of pd.slice(0, 6)) {
    const url = innerOf(s.url || s.externalUrl || '');
    const pr = await pdProbe(url);
    pr.title = title.label;
    pr.name = (s.name || '').slice(0, 50);
    report.pixeldrain.push(pr);
    const verdict = pr.headStatus === 404 ? 'DEAD(404)' : pr.headStatus === 403
      ? (pr.body403?.includes('captcha') ? 'DEAD(captcha)' : pr.infoMime ? `INFO:${pr.infoMime}` : '403-plain')
      : pr.headStatus === 200 || pr.headStatus === 206 ? `alive(${pr.headStatus})` : `other(${pr.headStatus})`;
    console.log(`    ${verdict} ${pr.infoName || ''} ${pr.headCd || ''}`);
  }
  await new Promise(r => setTimeout(r, 2000));
}

report.summary.moviesdriveCards = report.moviesdrive.length;
report.summary.moviesdriveSeekable = report.moviesdrive.filter(x => /SEEKABLE/.test(x.seekableHint || '')).length;
report.summary.pixeldrainProbed = report.pixeldrain.length;
fs.writeFileSync('scripts/task183_recheck_results.json', JSON.stringify(report, null, 2));
console.log('\nSaved scripts/task183_recheck_results.json');
