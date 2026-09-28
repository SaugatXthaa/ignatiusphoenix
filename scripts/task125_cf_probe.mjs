// Task 125 — cinefreak generate.php interstitial transport probe.
// Establishes which rung (curl/got-scraping/native) retrieves the go token
// from this egress, and whether the &go= redirect step still 302s to cinecloud.
const TOKEN = 'v2FOC0msEfrwk7SfIzoYHMXZxzOK_9QLzj_b2Kj4K8jY5huv73I4PyyUN12AVwzXSWJTduiUGpOkf6MILwQ4t02gWM';
const BASE = 'https://cinefreak.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const GEN = `${BASE}/generate.php?id=${encodeURIComponent(TOKEN)}`;
const GO_RE = /\bgo=(\d{9,12}\.[0-9a-fA-F]{8,40})/;

async function rungCurl() {
  const { fetchWithCurlStatus } = await import('/home/z/my-project/phoenix-analysis/src/utils/cf-fetch.cjs');
  const t0 = Date.now();
  try {
    const r = await fetchWithCurlStatus(GEN, { headers: { Referer: `${BASE}/` }, maxTimeSec: 12, userAgent: UA });
    const m = r.text.match(GO_RE);
    return { rung: 'curl', ms: Date.now() - t0, status: r.status, go: m ? m[1] : null, title: (r.text.match(/<title>([^<]*)<\/title>/i) || [])[1] };
  } catch (e) { return { rung: 'curl', ms: Date.now() - t0, error: String(e.message).slice(0, 90) }; }
}

async function rungGot() {
  const t0 = Date.now();
  try {
    const { gotScraping } = await import('/home/z/my-project/phoenix-analysis/node_modules/got-scraping/dist/index.js');
    const res = await gotScraping(GEN, {
      headers: { 'User-Agent': UA, Referer: `${BASE}/` },
      timeout: { request: 12000 }, throwHttpErrors: false, followRedirect: true,
    });
    const body = String(res.body || '');
    const m = body.match(GO_RE);
    return { rung: 'got', ms: Date.now() - t0, status: res.statusCode, go: m ? m[1] : null, title: (body.match(/<title>([^<]*)<\/title>/i) || [])[1] };
  } catch (e) { return { rung: 'got', ms: Date.now() - t0, error: String(e.message).slice(0, 90) }; }
}

async function rungNative() {
  const t0 = Date.now();
  try {
    const res = await fetch(GEN, { headers: { 'User-Agent': UA, Referer: `${BASE}/` }, signal: AbortSignal.timeout(12000) });
    const body = await res.text();
    const m = body.match(GO_RE);
    return { rung: 'native', ms: Date.now() - t0, status: res.status, go: m ? m[1] : null, title: (body.match(/<title>([^<]*)<\/title>/i) || [])[1] };
  } catch (e) { return { rung: 'native', ms: Date.now() - t0, error: String(e.message).slice(0, 90) }; }
}

async function goStep(goValue) {
  // The &go= step: native fetch manual-redirect (addon's primary) then got.
  const url = `${GEN}&go=${goValue}`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA, Referer: `${BASE}/` }, signal: AbortSignal.timeout(12000) });
    const loc = res.headers.get('location') || '';
    const m = loc.match(/cinecloud\.site\/f\/([a-z0-9]+)/i);
    return { step: 'go-redirect', ms: Date.now() - t0, status: res.status, location: loc.slice(0, 80), fileId: m ? m[1] : null };
  } catch (e) {
    try {
      const { gotScraping } = await import('/home/z/my-project/phoenix-analysis/node_modules/got-scraping/dist/index.js');
      const res = await gotScraping(url, { headers: { 'User-Agent': UA, Referer: `${BASE}/` }, timeout: { request: 12000 }, throwHttpErrors: false, followRedirect: false });
      const loc = String(res.headers.location || '');
      const m = loc.match(/cinecloud\.site\/f\/([a-z0-9]+)/i);
      return { step: 'go-redirect-got', ms: Date.now() - t0, status: res.statusCode, location: loc.slice(0, 80), fileId: m ? m[1] : null };
    } catch (e2) { return { step: 'go-redirect', ms: Date.now() - t0, error: String(e2.message).slice(0, 90) }; }
  }
}

console.log('── interstitial rungs ──');
for (const fn of [rungCurl, rungGot, rungNative]) {
  const r = await fn();
  console.log(JSON.stringify(r));
  if (r.go) {
    const g = await goStep(r.go);
    console.log(JSON.stringify(g));
    break; // first rung that yields a go value defines the working path
  }
}
