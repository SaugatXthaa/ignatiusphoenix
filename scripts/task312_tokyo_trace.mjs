// Task 312 — tokyo protocol trace: run the vendored engine's tokyo source with a
// full outbound-recorder wrapped around globalThis.fetch. Reveals the exact
// discovery request (URL, sig headers), the _pk PoW calls, relay URLs, and the
// decoy response shape — the raw protocol, hand-driven.
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENG = path.join(__dirname, '..', 'src', 'nuvio', 'cinecat-engine');

// ─── recorder (installed BEFORE engine boot so the wrapper captures us) ──────
const REC = [];
const MAXB = 420;
function head(s, n = MAXB) { const t = String(s ?? ''); return t.length > n ? t.slice(0, n) : t; }

const realFetch = globalThis.fetch;
globalThis.fetch = async function recordedFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : (input && input.url) || String(input);
  const reqHeaders = {};
  try {
    const h = new Headers(init.headers || (input && input.headers) || undefined);
    h.forEach((v, k) => { reqHeaders[k] = v; });
  } catch {}
  const entry = { url: head(url, 900), method: init.method || 'GET', reqHeaders, at: Date.now() };
  REC.push(entry);
  const res = await realFetch(input, init);
  entry.status = res.status;
  entry.ct = res.headers.get('content-type') || '';
  entry.resHeaders = {};
  for (const k of ['x-token', 'x-ps-sig', 'x-tk-key', 'server', 'cf-ray', 'location', 'access-control-allow-origin']) {
    const v = res.headers.get(k); if (v) entry.resHeaders[k] = head(v, 200);
  }
  try {
    const cl = res.clone();
    const buf = await Promise.race([cl.arrayBuffer(), new Promise((r) => setTimeout(() => r(null), 4000))]);
    if (buf) entry.bodyHead = head(Buffer.from(buf).toString('utf8'), MAXB);
  } catch {}
  return res;
};
// silence engine console noise
const realLog = console.log; console.log = () => {}; console.warn = () => {}; console.error = () => {};

// ─── shims (same as runner.mjs) ──────────────────────────────────────────────
function installShims() {
  const mkStore = () => { const m = new Map(); return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; } }; };
  if (typeof globalThis.localStorage === 'undefined') globalThis.localStorage = mkStore();
  if (typeof globalThis.sessionStorage === 'undefined') globalThis.sessionStorage = mkStore();
  if (typeof globalThis.document === 'undefined') globalThis.document = {
    querySelector: () => null, addEventListener: () => {},
    createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} }),
    body: { appendChild: () => {} }, currentScript: null };
  if (typeof globalThis.navigator === 'undefined') globalThis.navigator = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    hardwareConcurrency: 8, language: 'en-US' };
  if (typeof globalThis.location === 'undefined') globalThis.location = new URL('https://beta.cinecat.eu/');
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.Element === 'undefined') globalThis.Element = class {};
  if (typeof globalThis.HTMLElement === 'undefined') globalThis.HTMLElement = class {};
  if (typeof globalThis.CustomEvent === 'undefined') globalThis.CustomEvent = class {};
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  }
}
installShims();

// ─── boot engine exactly like runner.mjs ─────────────────────────────────────
const dibo = await import(path.join(ENG, 'Dibo53rH.js'));
const mod = await import(path.join(ENG, 'Qz09uYWU.js'));
dibo.a();
const stdFetch = dibo.n();
const engine = mod.a({
  fetcher: stdFetch, proxiedFetcher: stdFetch,
  target: mod.u.BROWSER_EXTENSION, consistentIpForRequests: true,
});

// ─── baseline: plain fetch to tokyo discovery (no sig wrapper) ───────────────
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const baseline = [];
for (const u of ['https://stream.hls.lol/tokyo', 'https://stream.hls.lol/kyoto']) {
  const t0 = Date.now();
  try {
    const r = await realFetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(9000) });
    const t = await r.text();
    baseline.push({ url: u, status: r.status, ms: Date.now() - t0, bodyHead: head(t, 300) });
  } catch (e) { baseline.push({ url: u, err: String(e?.message || e).slice(0, 80), ms: Date.now() - t0 }); }
}

// ─── run tokyo through the engine (Frieren S1E1, tmdb 209867) ────────────────
const media = { type: 'show', title: 'a', releaseYear: 2000, tmdbId: '209867', imdbId: 'tt13186462',
  season: { number: 1, tmdbId: '209867' }, episode: { number: 1, tmdbId: '209867' } };
const t0 = Date.now();
let out = null, err = null;
try {
  out = await Promise.race([
    engine.runSourceScraper({ media, id: 'tokyo' }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('trace-budget')), 22000)),
  ]);
} catch (e) { err = String(e?.message || e).slice(0, 120); }
const wallMs = Date.now() - t0;

const result = {
  when: new Date().toISOString(), wallMs, err,
  engineOut: out ? { streamCount: (out.stream || []).length, embedCount: (out.embeds || []).length,
    stream: out.stream || [], embeds: out.embeds || [] } : null,
  baseline,
  requests: REC,
};
fs.writeFileSync('/tmp/task312_engine_trace.json', JSON.stringify(result, null, 1));
console.log = realLog;
console.log('wallMs=' + wallMs, 'err=' + err,
  'streams=' + (out ? (out.stream || []).length : 'n/a'),
  'embeds=' + (out ? (out.embeds || []).length : 'n/a'),
  'captured_requests=' + REC.length);
