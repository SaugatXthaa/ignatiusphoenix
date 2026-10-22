// Task 319 TV watcher — catch a live fem window for tv/1396 and decide whether
// the served content is episodic (Breaking Bad) or a mislabeled movie (Mirror):
//   • S1E1 vs S5E16 URL equality (identical URLs for different episodes ⇒ movie data)
//   • ORG mp4 path file name (contains the real title string when present)
import { writeFileSync } from 'node:fs';
const JWT = process.env.FEBBOX_COOKIE || '';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString(), rounds: [] };
const deadline = Date.now() + 10 * 60 * 1000;
let caught = null;
while (Date.now() < deadline && !caught) {
  try {
    const r = await fetch('https://fembox.aether.cx/tv/1396/1/1?ui=' + encodeURIComponent(JWT), { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    const j = await r.json().catch(() => null);
    const n = j?.sources?.length || 0;
    out.rounds.push({ t: new Date().toISOString(), n });
    if (n > 0) {
      const r2 = await fetch('https://fembox.aether.cx/tv/1396/5/16?ui=' + encodeURIComponent(JWT), { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
      const j2 = await r2.json().catch(() => null);
      const urls1 = (j?.sources || []).map((s) => s.url);
      const urls2 = (j2?.sources || []).map((s) => s.url);
      caught = {
        s1e1: { status: r.status, sources: j?.sources, subCount: j?.subtitles?.length },
        s5e16: { status: r2.status, sources: j2?.sources, subCount: j2?.subtitles?.length },
        urlOverlap: urls1.filter((u) => urls2.includes(u)).length,
        identical: urls1.length > 0 && JSON.stringify(urls1) === JSON.stringify(urls2),
        orgNames: [...urls1, ...urls2].filter((u) => /org_/.test(u)).map((u) => decodeURIComponent(u.split('/').pop() || '').slice(0, 90)),
      };
    }
  } catch (e) { out.rounds.push({ t: new Date().toISOString(), err: e.message }); }
  await new Promise((r) => setTimeout(r, 20000));
}
out.caught = caught;
writeFileSync('/tmp/task319_tv_watch.json', JSON.stringify(out, null, 2));
console.log(caught ? `LIVE WINDOW: identical=${caught.identical} overlap=${caught.urlOverlap} org=${JSON.stringify(caught.orgNames)}` : 'NO LIVE WINDOW in 10min');
