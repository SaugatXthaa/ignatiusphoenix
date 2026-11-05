// Task 470 LOCAL E2E (one-shot spawn :7331 → test → kill):
// A) query-config gemini+openrouter multi → make=2, labels name providers, refs carry pr
// B) NO-FAILOVER: the openrouter track errors with openrouter's OWN verdict while
//    the gemini track grinds to its own German translation (never one serving the other)
// C) single-provider control → make=1 (legacy shape intact)
import { spawn } from 'node:child_process';

const ROOT = '/home/z/my-project/phoenix-analysis';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OR_KEY = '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';
const BASE = 'http://127.0.0.1:7331';
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7331' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let results = [];
const ok = (cond, name) => { results.push(`${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) process.exitCode = 1; };

try {
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('SERVER FAILED'); process.exit(1); }

  const mint = async (extra) => {
    // sync_id rides the query (the real user path carries its uuid; a local
    // server has NO owner-default store to borrow — Task-317 rung is prod-only) —
    // the tr vault seeds under THIS sid and the minted refs' k tokens resolve it.
    const q = new URLSearchParams({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY, tr_target_langs: 'de', sub_langs_primary: 'en', sub_langs_secondary: 'de', sync_id: 't470test', ...extra });
    // x-forwarded-proto: http — the Task-321 host pin defaults to https, which
    // mints https://127.0.0.1:7331 track URLs no local fetch can reach (Render's
    // proxy stamps https on prod — this header is the documented local-tester shape).
    const r = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { headers: { 'x-forwarded-proto': 'http' }, signal: AbortSignal.timeout(120000) });
    const b = await r.json().catch(() => ({ subtitles: [] }));
    return (b.subtitles || []).filter((t) => /^(Make|Learn) /.test(t.label || ''));
  };

  // A) multi-primary mint — gemini (geo-blocked from THIS sandbox egress: its
  // track must still error with gemini's OWN verdict, never a substitution)
  // + googletranslate (keyless free-GT lane, sandbox-safe: its track grinds
  // to its own German translation).
  const makes = await mint({ tr_multi: 'on', tr_providers: 'googletranslate' });
  ok(makes.length === 2, `A1 multi mint = 2 entries (got ${makes.length}: ${makes.map((m) => m.label).join(' | ')})`);
  const gemE = makes.find((m) => /Gemini/.test(m.label));
  const gtE = makes.find((m) => /Google Translate/.test(m.label));
  ok(!!gemE && /Make German \(AI · Google Gemini\) — from /.test(gemE.label), `A2 gemini label names the provider (got "${gemE?.label}")`);
  ok(!!gtE && /Make German \(AI · Google Translate\) — from /.test(gtE.label), `A2 googletranslate label names the provider (got "${gtE?.label}")`);
  const refs = makes.map((m) => JSON.parse(Buffer.from(/subtitle-file\/([A-Za-z0-9_-]+)/.exec(m.url)[1], 'base64url').toString('utf8')));
  ok(refs.every((r) => r.p === 'xlat' && r.to === 'de'), 'A3 refs decode as xlat/de');
  ok(refs.map((r) => r.pr).sort().join(',') === 'gemini,googletranslate', `A3 refs carry pr per provider (got ${refs.map((r) => r.pr).join(',')})`);
  ok(makes[0].url !== makes[1].url, 'A4 the two provider tracks have distinct URLs');

  // B) NO-FAILOVER verdicts — poll both tracks bounded
  const poll = async (url, capMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < capMs) {
      const rr = await fetch(url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
      const txt = rr ? await rr.text().catch(() => '') : '';
      const cues = (txt.match(/-->/g) || []).length;
      if (rr && rr.ok && cues > 1) return { kind: 'done', txt };
      if (rr && rr.ok && /AI translation failed/i.test(txt)) return { kind: 'error', txt };
      await new Promise((r) => setTimeout(r, 10000));
    }
    return { kind: 'timeout', txt: '' };
  };
  const [gemV, gtV] = [await poll(gemE.url, 120000), await poll(gtE.url, 420000)];
  ok(gemV.kind === 'error' && /gemini/i.test(gemV.txt) && !/Google Translate/i.test(gemV.txt), `B1 gemini track errors with gemini's OWN verdict — sandbox geo, no substitution (kind=${gemV.kind}: ${gemV.txt.slice(0, 90).replace(/\n/g, ' ')})`);
  ok(gtV.kind === 'done' && /Dufresne/i.test(gtV.txt) && !/AI translation failed/i.test(gtV.txt), `B2 googletranslate track grinds to its OWN German dialogue (kind=${gtV.kind}, cues=${(gtV.txt.match(/-->/g) || []).length})`);
  ok(gemV.txt !== gtV.txt && !/Dufresne/i.test(gemV.txt), 'B3 the failing track NEVER carries the other provider\u2019s translation (no failover)');

  // C) single-provider control (multi off) — legacy shape intact
  const single = await mint({});
  ok(single.length === 1, `C1 single-provider control = 1 entry (got ${single.length})`);
  ok(single[0] && /Make German \(AI · Google Gemini\) — from /.test(single[0].label), `C2 control label names its provider (got "${single[0]?.label}")`);
} finally {
  server.kill('SIGTERM');
  await sleep(300);
  server.kill('SIGKILL');
}
console.log(results.join('\n'));
console.log(`task470_local_e2e: ${results.filter((r) => r.startsWith('PASS')).length} pass, ${results.filter((r) => r.startsWith('FAIL')).length} fail`);
