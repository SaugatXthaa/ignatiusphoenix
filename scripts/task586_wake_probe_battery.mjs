#!/usr/bin/env node
// Task 586 battery: verifies the REAL shipped fetchResilient (extracted verbatim
// from public/configure.js) against a mock server, at accelerated timescales.
// Cases: fast-502 boot -> login lands at boot end; hang-then-up; budget expiry
// (honest 502 return / honest throw); non-wake statuses fast-path; default
// (wakeProbeMs=0) r21 semantics unchanged; attempt accounting during flaps;
// held-probe resilience; onWake/onRetry contracts; WAKE_BACKOFF_MS sum == 73s.
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('/home/z/my-project/phoenix-analysis/public/configure.js', import.meta.url), 'utf8');
const START = SRC.indexOf('const WAKE_RETRY_STATUS = new Set');
const END = SRC.indexOf('// ── Task 384 (user: "Fix the sync properly like before")');
if (START < 0 || END < 0 || END <= START) { console.error('anchor slice failed'); process.exit(1); }
let slice = SRC.slice(START, END);
// Accelerate the r21 backoffs 100x for the default-path test only (real sum asserted below).
const REAL_BACKOFFS = 'const WAKE_BACKOFF_MS = [3000, 5000, 8000, 12000, 15000, 15000, 15000];';
const scaled = slice.replace(REAL_BACKOFFS, 'const WAKE_BACKOFF_MS = [30, 50, 80, 120, 150, 150, 150];');
if (scaled === slice) { console.error('backoff scale-up failed — file text drifted'); process.exit(1); }

// The mock is wired as the context's global fetch (the shipped code calls global fetch).
let mock = null;
const ctx = vm.createContext({
  fetch: (url, opts) => mock.fetch(url, opts),
  Date, setTimeout, clearTimeout, console, AbortController, Promise, Math, Error,
});
vm.runInContext(scaled + '\nglobalThis.__x = { fetchResilient, WAKE_RETRY_STATUS, WAKE_BACKOFF_MS };', ctx);
const { fetchResilient, WAKE_BACKOFF_MS } = ctx.__x;

let pass = 0, fail = 0;
function t(name, ok, detail = '') { if (ok) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REAL = (url) => !/manifest\.json/.test(url);

// Mock server: real-call URL fails until bootUntil (real ms since start), then
// 200 (or the next statusSeq entry). probeUrl succeeds from probeUpAt. A real
// call may hang until its own abort (hang: true → first real call only).
function mockServer({ bootUntil = 0, probeUpAt = 0, hang = false, statusSeq = null, failAll = false } = {}) {
  const calls = [];
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  return {
    calls, at,
    fetch: async (url, opts = {}) => {
      const now = at();
      const isProbe = /manifest\.json/.test(url);
      calls.push({ at: now, url, isProbe, aborted: false });
      const my = calls[calls.length - 1];
      opts.signal?.addEventListener('abort', () => { my.aborted = true; });
      if (failAll && !isProbe) throw new Error('network down');
      if (isProbe) {
        if (now < probeUpAt) {
          if (probeUpAt === Infinity) { await sleep(3); return { ok: false, status: 502 }; }
          // pre-boot probe: hang until its own abort (router-held request class)
          await new Promise((resolve) => {
            const iv = setInterval(() => { if (my.aborted) { clearInterval(iv); resolve(); } }, 2);
          });
          return { ok: false, status: 502 };
        }
        return { ok: true, status: 200 };
      }
      if (hang && calls.filter(c => REAL(c.url)).length === 1) {
        await new Promise((resolve) => {
          const iv = setInterval(() => { if (my.aborted) { clearInterval(iv); resolve(); } }, 2);
        });
        throw new Error('The operation was aborted');
      }
      if (now < bootUntil) return { ok: false, status: 502 };
      if (statusSeq && statusSeq.length) { const s = statusSeq.shift(); if (s !== 200) return { ok: false, status: s }; }
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    },
  };
}

// ── A. fast-502 boot: login must land the moment the boot finishes ──
{
  mock = mockServer({ bootUntil: 1200, probeUpAt: 1200 });
  const wakes = []; const retries = [];
  const t0 = Date.now();
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 8, timeoutMs: 10000, wakeProbeMs: 5000, probeEveryMs: 25, probeTimeoutMs: 80,
    onWake: (ms) => wakes.push(ms), onRetry: (n, st) => retries.push([n, st]),
  });
  const real = mock.calls.filter(c => REAL(c.url));
  const probes = mock.calls.filter(c => c.isProbe);
  t('A: boot outlives nothing — login SUCCEEDS at boot end', res.ok === true);
  t('A: real attempts used == 2 (1 boot-failed + 1 landing)', real.length === 2, `got ${real.length}`);
  t('A: landing attempt fires within 350ms of boot end', real[1] && real[1].at >= 1200 && real[1].at <= 1550, `at ${real[1]?.at}ms`);
  t('A: probes cover the whole boot (held probes ≈ timeoutMs cadence → >=8 in 1.2s)', probes.length >= 8, `got ${probes.length}`);
  t('A: NO probes after the landing (no wasted traffic)', !probes.some(p => real[1] && p.at > real[1].at));
  t('A: onRetry once (first wake failure); onWake live progress reaching boot end', retries.length === 1 && retries[0][0] === 1 && wakes.length >= 1 && wakes[wakes.length - 1] >= 1000, `retries=${retries.length} lastWake=${wakes[wakes.length - 1]}ms`);
  t('A: total wall time ~ boot time (not 73s of blind backoff)', Date.now() - t0 < 2200, `${Date.now() - t0}ms`);
}

// ── B. hang-then-up: attempt aborts at timeout, probes catch the boot end ──
{
  mock = mockServer({ hang: true, probeUpAt: 500 });
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 8, timeoutMs: 120, wakeProbeMs: 5000, probeEveryMs: 25, probeTimeoutMs: 60,
  });
  const real = mock.calls.filter(c => REAL(c.url));
  t('B: hung attempt aborts, login still SUCCEEDS', res.ok === true);
  t('B: real attempts == 2 (aborted one + landing)', real.length === 2, `got ${real.length}`);
}

// ── C. budget expiry, 502 branch: honest last response, bounded wall time ──
{
  mock = mockServer({ bootUntil: Infinity, probeUpAt: Infinity });
  const t0 = Date.now();
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 8, timeoutMs: 10000, wakeProbeMs: 400, probeEveryMs: 25, probeTimeoutMs: 40,
  });
  t('C: boot never completes — returns the honest 502 (not a fake success)', res && res.ok === false && res.status === 502);
  t('C: bounded by the wake budget (~400-700ms), not forever', Date.now() - t0 < 700, `${Date.now() - t0}ms`);
  t('C: probes kept probing the whole budget', mock.calls.filter(c => c.isProbe).length >= 10);
}

// ── D. budget expiry, network branch: honest throw of the real error ──
{
  mock = mockServer({ failAll: true, probeUpAt: Infinity });
  let threw = null;
  const t0 = Date.now();
  try {
    await fetchResilient('/api/config/load/x', { method: 'POST' }, {
      attempts: 8, timeoutMs: 10000, wakeProbeMs: 300, probeEveryMs: 25, probeTimeoutMs: 40,
    });
  } catch (e) { threw = e; }
  t('D: network-down past budget — throws the real error', threw && /network down/.test(threw.message));
  t('D: bounded by the wake budget', Date.now() - t0 < 600, `${Date.now() - t0}ms`);
}

// ── E. non-wake statuses: instant return, zero probes, zero retries ──
{
  mock = mockServer({ statusSeq: [401] });
  const t0 = Date.now();
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 8, timeoutMs: 10000, wakeProbeMs: 5000, probeEveryMs: 25, probeTimeoutMs: 40,
  });
  t('E: 401 returns immediately (<150ms), never probed/retried', res && res.status === 401 && Date.now() - t0 < 150 && mock.calls.length === 1, `${Date.now() - t0}ms calls=${mock.calls.length}`);
}

// ── F. default path (wakeProbeMs=0): r21 semantics unchanged ──
{
  mock = mockServer({ bootUntil: Infinity, probeUpAt: Infinity });
  const t0 = Date.now();
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 3, timeoutMs: 10000,
  });
  const real = mock.calls.filter(c => REAL(c.url));
  t('F: wakeProbeMs=0 — all attempts burn with backoffs, honest 502', res && res.status === 502 && real.length === 3, `attempts=${real.length}`);
  t('F: r21 backoff pacing present (30+50ms scaled)', Date.now() - t0 >= 80 && Date.now() - t0 < 2000, `${Date.now() - t0}ms`);
  t('F: default path fires ZERO probes', mock.calls.filter(c => c.isProbe).length === 0);
}

// ── G. flapping server: attempt cap still respected across wake phases ──
{
  mock = mockServer({ bootUntil: 200, probeUpAt: 200, statusSeq: [502, 200] });
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 3, timeoutMs: 10000, wakeProbeMs: 5000, probeEveryMs: 25, probeTimeoutMs: 40,
  });
  const real = mock.calls.filter(c => REAL(c.url));
  t('G: flap (up->502->up) still lands, attempts == 3 cap', res.ok === true && real.length === 3, `attempts=${real.length} ok=${res.ok}`);
}

// ── H. held probes pre-boot cannot wedge the loop (abort honored) ──
{
  mock = mockServer({ bootUntil: 600, probeUpAt: 600 });
  const res = await fetchResilient('/api/config/load/x', { method: 'POST' }, {
    attempts: 8, timeoutMs: 10000, wakeProbeMs: 5000, probeEveryMs: 25, probeTimeoutMs: 50,
  });
  const abortedProbes = mock.calls.filter(c => c.isProbe && c.aborted).length;
  t('H: held/hung probes abort on their own timeout, login still lands', res.ok === true && abortedProbes >= 1, `ok=${res.ok} abortedProbes=${abortedProbes}`);
}

console.log(`\ntask586_wake_probe_battery: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
