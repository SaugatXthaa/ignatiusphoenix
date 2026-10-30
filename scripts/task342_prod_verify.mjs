// task342_prod_verify.mjs — prod verification of v1.9.138 (Task 342-b residual wave)
// Checks: manifest/configure on 1.9.138; AniSnatch-only bounded honest probe (the
// fetchWithReferer real-status face's source); full-registry sanity probe (no global break).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const j = async (u, t = 90000) => {
  const r = await fetch(u, { signal: AbortSignal.timeout(t) });
  return { status: r.status, text: await r.text() };
};
const seg = (cfg) => Buffer.from(JSON.stringify(cfg)).toString('base64');

const out = { at: new Date().toISOString(), checks: [] };
const push = (name, data) => { out.checks.push({ name, ...data }); console.log(`\n== ${name}`); console.log(JSON.stringify(data).slice(0, 500)); };

// 1. manifest + configure
const man = await j(`${BASE}/manifest.json`);
let mv = '?'; try { mv = JSON.parse(man.text).version; } catch { }
push('manifest', { status: man.status, version: mv });
const cfg = await j(`${BASE}/configure`);
push('configure', { status: cfg.status });

// 2. AniSnatch-only — the anisnatch fetchWithReferer/probeStream path; the recorded
//    CF-gated class expects a bounded honest empty (no crash, no hang, no guard errors)
const t0 = Date.now();
const ani = await j(`${BASE}/${encodeURIComponent(seg({ source_anisnatch: 'on' }))}/stream/movie/tt1375666.json`);
const aniMs = Date.now() - t0;
let aniCount = -1, aniEgress = null;
try { const jj = JSON.parse(ani.text); aniCount = (jj.streams || []).length; aniEgress = ani.text.includes('EGRESS_') ? 'EGRESS_TOKEN_IN_BODY' : 'clean'; } catch { }
push('anisnatch-only tt1375666', { status: ani.status, ms: aniMs, count: aniCount, egressTokens: aniEgress, bounded: aniMs < 90000 });

// 3. Full-registry sanity — the Task 341-b title; expect the multi-host delivery class
const t1 = Date.now();
const full = await j(`${BASE}/stream/movie/tt37287335.json`);
const fullMs = Date.now() - t1;
let fullCount = -1, hosts = new Set();
try { const jj = JSON.parse(full.text); for (const s of (jj.streams || [])) { const m = (s.url || s.externalUrl || '').match(/https?:\/\/([^/]+)/); if (m) hosts.add(m[1].replace(/^www\./, '')); } fullCount = (jj.streams || []).length; } catch { }
push('full-registry tt37287335', { status: full.status, ms: fullMs, count: fullCount, hosts: [...hosts].slice(0, 14) });

out.verdict = (mv === '1.9.138' && man.status === 200 && cfg.status === 200 && ani.status === 200 && aniMs < 90000 && full.status === 200 && fullCount > 0) ? 'PASS' : 'REVIEW';
console.log('\nVERDICT:', out.verdict);
writeFileSync: {
  const { writeFileSync } = await import('node:fs');
  writeFileSync('/home/z/my-project/security-audit-runs/phoenix-analysis/run-13/task342_prod_verify.json', JSON.stringify(out, null, 2));
}
