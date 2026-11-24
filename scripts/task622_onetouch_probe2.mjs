// task622_onetouch_probe2.mjs — catalogue composition census: does the anime
// section still exist? (Task 487 measured "Solo Leveling: ReAwakening" as a
// movie-type row; probe a few more known anime/drama titles.)
import { createDecipheriv } from 'crypto';

const MAIN_URL = 'https://api3.devcorp.me';
const AES_KEY = Buffer.from('im72charPasswordofdInitVectorStm', 'utf8');
const AES_IV = Buffer.from('im72charPassword', 'utf8');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function decryptArmored(text) {
  let s = String(text || '').split('-_.').join('/').replace(/@/g, '+').replace(/\s+/g, '');
  const pad = s.length % 4;
  if (pad !== 0) s += '='.repeat(4 - pad);
  const dec = createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
  return JSON.parse(Buffer.concat([dec.update(Buffer.from(s, 'base64')), dec.final()]).toString('utf8'));
}

async function search(kw) {
  const t0 = Date.now();
  const res = await fetch(`${MAIN_URL}/vod/search?keyword=${encodeURIComponent(kw)}`, {
    headers: { 'user-agent': UA, referer: 'https://onetouchtv.xyz/' },
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text();
  let d = null;
  try { d = decryptArmored(raw); } catch { return { status: res.status, rows: null, ms: Date.now() - t0 }; }
  return { status: res.status, ms: Date.now() - t0, rows: (Array.isArray(d?.result) ? d.result : []).map((r) => ({ title: r?.title, type: r?.type, year: r?.year, country: r?.country })) };
}

async function main() {
  console.log(`=== onetouchtv catalogue composition census ${new Date().toISOString()} ===`);
  for (const kw of ['Solo Leveling: ReAwakening', 'Solo Leveling', 'Squid Game', 'Naruto', 'Demon Slayer', 'Tower of God']) {
    await new Promise((r) => setTimeout(r, 900));
    const r = await search(kw);
    if (!r.rows) { console.log(`"${kw}" → HTTP ${r.status} DECRYPT FAIL (${r.ms}ms)`); continue; }
    console.log(`"${kw}" → ${r.rows.length} row(s) (${r.ms}ms):`);
    for (const row of r.rows.slice(0, 5)) console.log(`    ${JSON.stringify(row)}`);
  }
  console.log('=== composition census done ===');
}
main();
