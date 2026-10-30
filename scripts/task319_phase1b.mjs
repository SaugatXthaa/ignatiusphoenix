// Task 319 phase 1b — fem multi-title probe + the REAL showbox share chain (hf.space mapping → share_link → file_share_list → console/video_quality_list) with the fresh JWT.
import { writeFileSync } from 'node:fs';
import { gotScraping } from 'got-scraping';

const JWT = process.env.FEBBOX_COOKIE || '';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROXY_BASE = 'https://id-mapping-api-showbox-proxy.hf.space/api/media';
const out = { at: new Date().toISOString() };

// ─── fem multi-title: is the 404-with-token per-title or universal? ───
console.log('FEM MULTI-TITLE (?ui=freshJWT)');
out.fem = {};
const titles = [
  ['movie/27205', 'Inception'], ['movie/155', 'DarkKnight'], ['movie/157336', 'Interstellar'],
  ['tv/1396-1-1', 'BreakingBad S1E1'], ['tv/94605-1-1', 'Arcane S1E1'], ['tv/209867-2-1', 'Frieren S2E1'],
];
for (const [path, name] of titles) {
  try {
    const r = await fetch(`https://fembox.aether.cx/${path}?ui=${encodeURIComponent(JWT)}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch {}
    out.fem[name] = { status: r.status, sources: j?.sources?.length ?? null, subs: j?.subtitles?.length ?? null, firstSrc: j?.sources?.[0] ? String(JSON.stringify(j.sources[0])).slice(0, 120) : undefined, body: j ? undefined : txt.slice(0, 100) };
    console.log(`  ${name} → HTTP ${r.status} sources=${j?.sources?.length ?? '-'} subs=${j?.subtitles?.length ?? '-'}${j ? '' : ' body=' + txt.slice(0, 60)}`);
  } catch (e) { out.fem[name] = { error: e.message }; console.log(`  ${name} failed: ${e.message}`); }
}

// ─── REAL share chain ───
console.log('REAL SHARE CHAIN (Peckle flow)');
out.chain = {};
const chainUA = { 'User-Agent': UA, Accept: 'application/json' };
for (const [tmdb, label] of [[27205, 'Inception'], [37287335, 'Obsession'], [155, 'DarkKnight']]) {
  try {
    const pr = await gotScraping.get(`${PROXY_BASE}/movie/${tmdb}`, { headers: chainUA, timeout: { request: 12000 }, throwHttpErrors: false });
    const pj = JSON.parse(pr.body).catch ? null : (typeof pr.body === 'string' ? JSON.parse(pr.body) : pr.body);
    out.chain[`p_${label}`] = { status: pr.statusCode, success: pj?.success, id: pj?.id, name: pj?.name };
    console.log(`  proxy ${label} → HTTP ${pr.statusCode} success=${pj?.success} id=${pj?.id}`);
    if (!pj?.success || !pj?.id) continue;
    const sid = pj.id;
    const sr = await gotScraping.get(`https://showbox.media/index/share_link?id=${sid}&type=movie`, { headers: { ...chainUA, 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://showbox.media/' }, timeout: { request: 10000 }, throwHttpErrors: false });
    let sj = null; try { sj = JSON.parse(sr.body); } catch {}
    const link = sj?.data?.link || '';
    const code = link.replace(/\/$/, '').split('/').pop();
    out.chain[`s_${label}`] = { status: sr.statusCode, code: sj?.code, shareCode: code, link: link.slice(0, 60) };
    console.log(`  share_link ${label} → HTTP ${sr.statusCode} code=${sj?.code} shareCode=${code}`);
    if (!sj?.code || sj?.code !== 1 || !code) continue;
    const fr = await gotScraping.get(`https://www.febbox.com/file/file_share_list?share_key=${code}&parent_id=0&lang=en`, { headers: { ...chainUA, 'X-Requested-With': 'XMLHttpRequest', Referer: `https://www.febbox.com/share/${code}` }, timeout: { request: 12000 }, throwHttpErrors: false });
    let fj = null; try { fj = JSON.parse(fr.body); } catch {}
    const files = fj?.data?.list || [];
    out.chain[`f_${label}`] = { status: fr.statusCode, code: fj?.code, files: files.length, first: files[0] ? { fid: files[0].fid, name: String(files[0].file_name || files[0].name || '').slice(0, 70) } : null };
    console.log(`  file_share_list ${label} → HTTP ${fr.statusCode} code=${fj?.code} files=${files.length}`);
    const fid = files[0]?.fid;
    if (fid) {
      for (const [tag, cookie] of [['freshJWT', `ui=${JWT}`], ['anon', '']]) {
        const qr = await gotScraping.get(`https://www.febbox.com/console/video_quality_list?fid=${fid}&share_key=${code}&lang=en`, { headers: { ...chainUA, 'X-Requested-With': 'XMLHttpRequest', Referer: `https://www.febbox.com/share/${code}`, Cookie: cookie }, timeout: { request: 12000 }, throwHttpErrors: false });
        let qj = null; try { qj = JSON.parse(qr.body); } catch {}
        out.chain[`q_${label}_${tag}`] = { status: qr.statusCode, code: qj?.code, msg: String(qj?.msg || '').slice(0, 50), login: qj?.data?.login ?? qj?.login ?? null, hasHtml: !!qj?.html, listLen: qj?.data?.list?.length ?? null };
        console.log(`  video_quality_list ${label} ${tag} → HTTP ${qr.statusCode} code=${qj?.code} msg=${String(qj?.msg || '').slice(0, 40)} list=${qj?.data?.list?.length ?? '-'}`);
      }
    }
  } catch (e) { out.chain[`err_${label}`] = e.message; console.log(`  ${label} failed: ${e.message}`); }
}

writeFileSync('/tmp/task319_phase1b.json', JSON.stringify(out, null, 2));
console.log('DONE → /tmp/task319_phase1b.json');
