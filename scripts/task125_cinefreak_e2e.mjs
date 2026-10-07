// Task 125 — cinefreak end-to-end through the addon's own class after the
// \u0026go= regex fix: search → post → generate token → cinecloud fileid →
// direct googleusercontent URL.
const { CineFreak } = await import('/home/z/my-project/phoenix-analysis/src/source/CineFreak.js');
// minimal fetcher stub (class only uses it for getTmdbId — bypassed here)
const cf = new CineFreak({});

let pass = 0, fail = 0;
const t = (name, ok, info) => { if (ok) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name, '—', info); } };

// 1. find detail page (search-api)
const detail = await cf.findDetailPage('Inception', 2010, {});
t('findDetailPage', !!detail && detail.includes('cinefreak.net'), detail);

// 2. links + v2 tokens
const links = await cf.findDownloadLinks(detail);
t('findDownloadLinks > 0', links.length > 0, `n=${links.length}`);
const v2 = links.find((l) => l.v2Token);
t('v2 token present (site is on the v2 scheme)', !!v2, JSON.stringify(links.slice(0, 2)).slice(0, 120));

// 3. THE FIX: v2 token → cinecloud fileid (was "no go token after retries")
const fileId = await cf.resolveGenerateToken(v2.v2Token);
t('resolveGenerateToken returns fileid', !!fileId, `got=${fileId}`);
const cached = cf._tokenCache.get(v2.v2Token);
t('positive cached (not the 10-min negative)', !!cached && !!cached.fileId, JSON.stringify(cached));

// 4. fileid → direct googleusercontent URL
const streamUrl = await cf.resolveStreamUrl(fileId);
t('resolveStreamUrl → direct video URL', !!streamUrl && /googleusercontent\.com/.test(streamUrl), String(streamUrl).slice(0, 90));

console.log(`\ntask125_cinefreak_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
