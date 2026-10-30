// Task 288c — 403 forensics: what exactly blocks mapple.fun? Dump body, try API POST directly.
const { gotScraping } = await import('got-scraping');
const BASE_URL = "https://mapple.fun";
const MBILE_UA = "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36";

const r = await gotScraping.get(`${BASE_URL}/`, {
  headers: { "User-Agent": MBILE_UA, Accept: "text/html" },
  timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
});
const body = String(r.body);
console.log(`home: ${r.statusCode}`);
console.log(`server: ${r.headers['server']}, cf-ray: ${r.headers['cf-ray'] || '-'}, cf-mitigated: ${r.headers['cf-mitigated'] || '-'}`);
console.log(`--- body head ---`);
console.log(body.slice(0, 1200));
console.log(`--- markers ---`);
console.log(`cloudflare: ${/cloudflare|cf-ray|turnstile/i.test(body)}`);
console.log(`just_a_moment: ${/just a moment|checking your browser/i.test(body)}`);
console.log(`blocked-title: ${/(title>.{0,80}<\/title>)/i.exec(body)?.[1] || '-'}`);

// Try the API POST directly (maybe only HTML is gated)
const t0 = Date.now();
const api = await gotScraping.post(`${BASE_URL}/api/request-token`, {
  headers: { "User-Agent": MBILE_UA, Accept: "*/*", Origin: BASE_URL, Referer: `${BASE_URL}/movie/27205`, "Content-Type": "application/json" },
  body: "", timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
});
console.log(`\nrequest-token via got-scraping: ${api.statusCode} in ${Date.now() - t0}ms`);
console.log(`  body: ${String(api.body).slice(0, 300)}`);
console.log(`  cf-ray: ${api.headers['cf-ray'] || '-'}, cf-mitigated: ${api.headers['cf-mitigated'] || '-'}`);

// Plain node fetch on the API too
try {
  const af = await fetch(`${BASE_URL}/api/request-token`, {
    method: "POST",
    headers: { "User-Agent": MBILE_UA, Accept: "*/*", Origin: BASE_URL, Referer: `${BASE_URL}/movie/27205`, "Content-Type": "application/json" },
    body: ""
  });
  console.log(`\nrequest-token via fetch: ${af.status}`);
  console.log(`  body: ${(await af.text()).slice(0, 300)}`);
} catch (e) {
  console.log(`\nrequest-token via fetch ERR: ${e.message}`);
}
