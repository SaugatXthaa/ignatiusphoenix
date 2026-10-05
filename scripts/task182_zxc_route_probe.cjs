// Task 182 (rebased) — live-measure zxcstream 10th-rotation token route contract
const crypto = require('node:crypto');

const SECRET = "23423653";
const FIELD_MAP = {
  id: "a7f39c821d604e5b9c71f36e1547b",
  fToken: "e83c4b719a52d3136052479c1635a",
  ts: "61d9a5274c8e3b29afd6384c291e6",
  token: "c492f7a183d6502b1e7436c538a716d",
  season: "d8427b59ce30684a2f957c3613e85b",
  episode: "91c6e4a728503d1f785c92346b713d",
  imdbId: "f35a8c19d674b3265e871c4933a725f",
  path: "6b491e7253ad84d392e7561a9384c",
  mediaType: "c285f91ab306d28147a35632e816b",
};
const BASE = "https://player.zxcprime.xyz";
const PAGE = "/embed/movie/27205";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";

function token(tmdbId) {
  const ts = Date.now();
  const xt = crypto.createHash("sha512").update(`${ts}:${SECRET}:${tmdbId}`).digest("hex").slice(0, 64);
  return { xt, rt: ts };
}

async function post(url, body) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/plain, */*",
        "Origin": BASE,
        "Referer": BASE + PAGE,
        "User-Agent": UA,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const text = await r.text();
    return { status: r.status, ms: Date.now() - t0, body: text.slice(0, 220) };
  } catch (e) {
    return { status: 0, ms: Date.now() - t0, body: String(e.message || e).slice(0, 100) };
  }
}

async function main() {
  const { xt, rt } = token("27205");
  const three = { [FIELD_MAP.id]: "27205", [FIELD_MAP.fToken]: xt, [FIELD_MAP.ts]: rt };
  const five = { ...three, [FIELD_MAP.path]: BASE + PAGE, [FIELD_MAP.mediaType]: "movie" };

  const tests = [
    ["NEW route /imalwaywatching/noscrapingpls + 5-field", "/imalwaywatching/noscrapingpls", five],
    ["NEW route + 3-field (bundle shape)", "/imalwaywatching/noscrapingpls", three],
    ["OLD route /backend/gago + 5-field", "/backend/gago", five],
  ];
  for (const [label, route, body] of tests) {
    const r = await post(BASE + route, body);
    console.log(`[${r.status}] ${label} (${r.ms}ms) → ${r.body}`);
  }
}
main();
