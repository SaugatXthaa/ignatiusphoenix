import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// short.azonahub page + JS (the 302 target is cloud. which is CF-walled; but the short page itself may have the player bootstrap)
for (const u of ['https://short.azonahub.biz/embed/vpixvtMJ08qm2FR5', 'https://cloud.azonahub.biz/embed/vpixvtMJ08qm2FR5']) {
  try {
    const r = await got(u, { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, followRedirect: false, https: { rejectUnauthorized: false }, timeout: { request: 25000 } });
    console.log(`=== ${u.slice(8, 50)}: ${r.statusCode} len=${r.body.length} loc=${(r.headers.location || '-').slice(0, 60)}`);
    if (r.statusCode === 200) fs.writeFileSync('/tmp/ms_azona_' + u.includes('short') ? '/tmp/ms_azona_short.html' : '/tmp/ms_azona_cloud.html', r.body);
  } catch (e) { console.log(`=== ${u.slice(8, 50)}: ERR ${e.message.slice(0, 70)}`); }
}
// check the DNS + probe API paths on cloud.azonahub
const { execSync } = await import('child_process');
console.log(execSync('timeout 15 curl -s "https://dns.google/resolve?name=cloud.azonahub.biz&type=A" | head -c 300').toString());
