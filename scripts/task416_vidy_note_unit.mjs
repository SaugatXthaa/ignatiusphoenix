// Task 416 continuation — vidy sweep-failure note (status-page honesty):
//   ① vidy.cjs records WHY a sweep zeroed (per-city 403/timeout tally) and
//     exports getLastSweepNote; the note is cleared on success and expires.
//   ② Vidy.js exposes probeNote() so the monitor can read the note.
//   ③ probeSourceBasket folds a fresh probeNote() into finalizeBasket and the
//     down branch sets rec.statusNote — verdict math untouched (behavioral,
//     fake source, no network).
//   ④ The success branch still clears the note (a healed upstream never keeps
//     a stale excuse) — behavioral.
//   ⑤ status.html renders a distinct label for the upstream-refusal note.
//   ⑥ VERSION bumped (1.9.206).
// Measured context (2026-10-31, prod A/B): api.wecollege.net returns Cloudflare
// 403 block pages (and 7s tarpits) to the server's egress on every seed
// attempt while the SAME request shape returns a valid seed in 0.5s from a
// non-blocked network; vidy.st itself answers 200 from prod; the real vidy.cjs
// sweep from a healthy network delivered 14 rows (4K→480p, 5 cities) in 27.6s.
import { readFileSync } from 'node:fs';
import { probeSourceBasket, getMonitorStatus } from '../src/utils/SourceMonitor.js';
import vidyProvider from '../src/nuvio/vidy.cjs';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

const VIDY = readFileSync(new URL('../src/nuvio/vidy.cjs', import.meta.url), 'utf8');
const VIDYWRAP = readFileSync(new URL('../src/source/Vidy.js', import.meta.url), 'utf8');
const MON = readFileSync(new URL('../src/utils/SourceMonitor.js', import.meta.url), 'utf8');
const ST = readFileSync(new URL('../public/status.html', import.meta.url), 'utf8');
const IDX = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// ① provider-side note machinery
check('vidy.cjs exports getLastSweepNote', typeof vidyProvider.getLastSweepNote === 'function');
check('note starts null (fresh boot — no invented excuses)', vidyProvider.getLastSweepNote() === null);
check('note TTL is 30 minutes (covers the ~28min sweep cadence)', /SWEEP_NOTE_TTL_MS = 30 \* 60 \* 1000/.test(VIDY));
check('probeCity failures feed the tally', /sweepDiag\.cityErrs\.push\(msg\)/.test(VIDY));
check('seed failures feed the tally', /sweepDiag\.seedErrs\.push/.test(VIDY));
check('tally resets per sweep (no cross-sweep contamination)', /sweepDiag\.seedErrs = \[\]; sweepDiag\.cityErrs = \[\];/.test(VIDY));
check('zero sweep composes the why (403/timeout classification)', /c403 = errs\.filter/.test(VIDY) && /cTimeout = errs\.filter/.test(VIDY));
check('note names the real host + the IP-gate finding', /api\.wecollege\.net.*IP-gat(e|ing)/.test(VIDY));
check('success clears the note (healed upstream never keeps a stale excuse)', /lastSweepNote = null; \/\/ healed/.test(VIDY));

// ② wrapper exposure
check('Vidy.js exposes probeNote() reading the provider note', /probeNote\(\)\s*\{[\s\S]{0,300}?getLastSweepNote/.test(VIDYWRAP));

// ③ monitor plumbing — behavioral (fake source, general basket, no network)
const NOTE = "vidy's API (api.wecollege.net) refuses this server's network — 6× HTTP 403 across the city seed attempts (unit-test note).";
{
  let calls = 0;
  const fake = {
    id: 'vidy-note-test', label: 'Vidy Note Test',
    tags: [], // general basket: 3 movie + 2 series probes
    probeNote() { return NOTE; },
    async handleInternal() { calls++; return []; },
  };
  const anyOk = await probeSourceBasket(fake, false, 1, { timeoutMs: 5_000 });
  check('zero basket with a probeNote → verdict down', anyOk === false);
  check('basket actually probed the source', calls === 5, `calls=${calls}`);
  const row = getMonitorStatus().providers['vidy-note-test'];
  check('down row carries the note as its visible statusNote', row?.statusNote === NOTE, `got=${JSON.stringify(row?.statusNote).slice(0, 80)}`);
  check('verdict math untouched (status stays down, not up)', row?.status === 'down');
  check('generic error string intact (probe truth preserved)', /No results across 5 titles|Probe timed out \(5 titles\)/.test(row?.error || ''));
}
// ④ success clears the note — behavioral
{
  const fake = {
    id: 'vidy-note-test-up', label: 'Vidy Note Test Up',
    tags: [],
    probeNote() { return NOTE; },
    async handleInternal(_ctx, _type, parsedId) {
      const key = `${parsedId?.tmdb || parsedId?.id || ''}`;
      return [{ url: `https://cdn.example/${key}/s1.m3u8`, name: 'Vidy Test', title: 'distinct per title' }];
    },
  };
  const anyOk = await probeSourceBasket(fake, false, 2, { timeoutMs: 5_000 });
  const row = getMonitorStatus().providers['vidy-note-test-up'];
  check('delivering basket → up regardless of a stale note', anyOk === true && row?.status === 'up');
  check('success branch still clears statusNote (no stale excuse on a healthy row)', row?.statusNote === null || row?.statusNote === undefined, `got=${JSON.stringify(row?.statusNote)}`);
}
// ③b no probeNote → no behavior change for every other source
{
  const fake = {
    id: 'vidy-note-test-plain', label: 'Vidy Note Test Plain',
    tags: [],
    async handleInternal() { return []; },
  };
  await probeSourceBasket(fake, false, 3, { timeoutMs: 5_000 });
  const row = getMonitorStatus().providers['vidy-note-test-plain'];
  check('sources without probeNote behave exactly as before (statusNote null)', row?.statusNote == null);
}

// ⑤ status.html — distinct upstream-refusal label
check('status.html renders the upstream note as "upstream refuses server"', /"upstream refuses server"/.test(ST));
check('status.html keeps the existing note labels', ST.includes('basket empty · re-checking') && ST.includes('probe empty · real ok') && ST.includes('quick-check note'));

// ⑥ version + record comment
// §66 shape-pins (re-pointed Task 417: the literal 1.9.207 pins went stale at
// every later bump — pin the SHAPES that must survive, not the number).
check('VERSION stays semver-shaped', /const VERSION = '\d+\.\d+\.\d+';/.test(IDX));
check('vidy.cjs records the measured root cause (api.wecollege.net IP-gates the Render egress)', /api\.wecollege\.net IP-gates the Render/.test(readFileSync(new URL('../src/nuvio/vidy.cjs', import.meta.url), 'utf8')));
check('vidy sweep note carries the healthy-network proof (same request works from other networks)', /the same request works from other networks/.test(readFileSync(new URL('../src/nuvio/vidy.cjs', import.meta.url), 'utf8')));
{
  const VSRC = readFileSync(new URL('../src/nuvio/vidy.cjs', import.meta.url), 'utf8');
  check('vidy sweep note names the accepted-egress fix (VIDY_RELAY_URL / VIDY_PROXY_URL / operator whitelist)', /VIDY_RELAY_URL|VIDY_PROXY_URL/.test(VSRC));
  // Task 417: the note is cap-truncated (writer 300, restore 300) — pin that
  // BOTH templates fit ≤300 chars under the longest plausible interpolations,
  // or the actionable tail is silently cut (measured live on prod: the 1.9.210
  // template exceeded the 260 cap and VIDY_RELAY_URL never rendered).
  const m = VSRC.match(/const note = proxyTag\s*\? `([^`]+)`\s*:\s*`([^`]+)`;/);
  check('both sweep-note templates are present (armed + direct branches)', !!m);
  if (m) {
    const tally = '56\u00d7 HTTP 403, 2\u00d7 timeout, 1\u00d7 other'; // longest plausible tally
    const tag = 'https://some-relay.example.workers.dev (auth)';     // longest plausible tag
    const lens = [m[1], m[2]].map((t) => t
      .replace(/\$\{parts\.join\(', '\)\}/g, tally)
      .replace(/\$\{vidyEgressMode\(\)\}/g, 'relay')
      .replace(/\$\{proxyTag\}/g, tag)
      .length);
    check(`armed template fits the 300-char cap (measured ${lens[0]})`, lens[0] <= 300, lens[0]);
    check(`direct template fits the 300-char cap (measured ${lens[1]})`, lens[1] <= 300, lens[1]);
  }
  check('noteSweepFailure writer cap is 300 (matches the monitor restore cap)', /lastSweepNote = String\(text\)\.slice\(0, 300\)/.test(VSRC));
}
check('monitor exports probeSourceBasket for the behavioral suite', /export \{ probeSource, probeSourceBasket \};/.test(MON));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
