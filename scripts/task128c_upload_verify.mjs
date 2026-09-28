// Task 128c prod verify: image-upload pipeline end-to-end.
//  1. /upload page serves            2. real PNG upload → URL
//  3. URL fetch-back = byte-exact    4. non-image rejected (415)
const BASE = "https://ignatiusphoenix-5zrn.onrender.com";
import { readFileSync } from "fs";

let fail = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) fail++;
};

// deploy poll: /upload must answer 200
let page = null;
for (let i = 0; i < 12; i++) {
  try {
    const r = await fetch(`${BASE}/upload`, { signal: AbortSignal.timeout(20000) });
    if (r.status === 200) { page = await r.text(); break; }
  } catch {}
  console.log(`deploy poll ${i + 1}: not live yet, waiting 25s…`);
  await new Promise((r) => setTimeout(r, 25000));
}
check("/upload page serves", typeof page === "string" && page.includes("PhoeniX Image Upload"));

// 2. upload a real image (logo.png) with a deliberately messy filename
const img = readFileSync(new URL("../public/logo.png", import.meta.url));
const up = await fetch(`${BASE}/api/upload?name=${encodeURIComponent("My Messy  Screenshot(1).PNG")}`, {
  method: "POST",
  headers: { "Content-Type": "application/octet-stream" },
  body: img,
  signal: AbortSignal.timeout(60000),
});
const upBody = await up.json().catch(() => ({}));
check("upload accepted", up.status === 200 && upBody.ok === true, JSON.stringify(upBody));
check("returned URL shape", typeof upBody.url === "string" && upBody.url.includes("/public/uploads/") && upBody.url.endsWith(".png"), upBody.url || "none");
check("filename sanitized", typeof upBody.url === "string" && upBody.url.includes("my-messy-screenshot-1.png") && !/[^a-z0-9._-]/.test((upBody.url || "").split("/").pop()), (upBody.url || "").split("/").pop());

// 3. fetch the URL back — must be byte-exact and viewable
if (upBody.url) {
  const back = await fetch(upBody.url, { signal: AbortSignal.timeout(30000) });
  const backBuf = Buffer.from(await back.arrayBuffer());
  check("fetch-back 200", back.status === 200, `${back.headers.get("content-type")}`);
  check("byte-exact roundtrip", backBuf.length === img.length && backBuf.equals(img), `${backBuf.length}/${img.length} bytes`);
  console.log(`AGENT-VIEWABLE URL: ${upBody.url}`);
}

// 4. non-image must be rejected
const bad = await fetch(`${BASE}/api/upload?name=evil.txt`, {
  method: "POST",
  headers: { "Content-Type": "application/octet-stream" },
  body: Buffer.from("this is not an image"),
  signal: AbortSignal.timeout(30000),
});
check("non-image rejected 415", bad.status === 415, String(bad.status));

if (fail) { console.log(`RESULT: FAIL (${fail})`); process.exit(1); }
console.log("RESULT: PASS — image-upload pipeline works end to end");
