// Liveness v2: newer post links (squid game singles + fresh movies)
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const codes = [
  ['squid-e1-480', 'A0C0AAHVcYZx'],
  ['squid-e1-720', 'CQcXNvlAtJNr'],
  ['squid-e1-1080', 'eh7NdOe02NCn'],
  ['squid-e1-720b', '7mQMir8f7EnQ'], // from earlier GoT? no this was GoT E1 720p alt; keep anyway
];

for (const [label, code] of codes) {
  try {
    const body = execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, `https://kitecloud.me/${code}`], { encoding: 'utf8', timeout: 35000 });
    const title = (body.match(/<title>([^<]+)<\/title>/) || [])[1] || '?';
    const drive = (body.match(/href="(\/drive\/[^"]+)"/) || [])[1];
    const isGeneric = body.includes('Secure Cloud Storage & File Sharing');
    console.log(`${label.padEnd(14)} ${isGeneric ? 'GENERIC(dead)' : title.slice(0, 80)} drive=${drive || 'none'}`);
  } catch (e) { console.log(`${label}: FAIL ${e.message.slice(0, 60)}`); }
}

// Fresh movie post kattalan-2026 kite links
console.log('\n=== kattalan-2026 post ===');
const post = execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, 'https://movielinkbd.net/kattalan-2026/'], { encoding: 'utf8', timeout: 35000 });
const boxes = [...post.matchAll(/<div class="dl-box">([\s\S]*?)<\/div>\s*<\/div>/g)];
for (const b of boxes) {
  const q = (b[1].match(/dl-quality-text">([^<]+)/) || [])[1];
  const s = (b[1].match(/dl-size-badge">([^<]+)/) || [])[1];
  const l = (b[1].match(/href="(https:\/\/kitecloud\.me\/[^"]+)"/) || [])[1];
  console.log(`Q=${q} SIZE=${s} ${l}`);
  if (l) {
    const body = execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, l], { encoding: 'utf8', timeout: 35000 });
    const title = (body.match(/<title>([^<]+)<\/title>/) || [])[1] || '?';
    const drive = (body.match(/href="(\/drive\/[^"]+)"/) || [])[1];
    const isGeneric = body.includes('Secure Cloud Storage & File Sharing');
    console.log(`   -> ${isGeneric ? 'GENERIC(dead)' : title.slice(0, 80)} drive=${drive || 'none'}`);
  }
}
