// Test multiple kitecloud codes for liveness
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const codes = [
  // GoT S1E1 pills
  ['got-e1-480p', 'rcZbDXfM1TR3'],
  ['got-e1-720p', '4juQtHNFhwZW'],
  ['got-e1-1080p', 'JrzKAv9UcWDb'],
  // Squid Game S1E1 pills (from squid.html)
  ['squid-e1-a', ''], // fill below from page
];

for (const [label, code] of codes) {
  if (!code) continue;
  try {
    const body = execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, `https://kitecloud.me/${code}`], { encoding: 'utf8', timeout: 35000 });
    const title = (body.match(/<title>([^<]+)<\/title>/) || [])[1] || '?';
    const drive = (body.match(/href="(\/drive\/[^"]+)"/) || [])[1];
    const isGeneric = body.includes('Secure Cloud Storage & File Sharing');
    console.log(`${label.padEnd(14)} title=${isGeneric ? 'GENERIC-PAGE' : title.slice(0, 70)} drive=${drive ? 'YES' : 'no'}`);
  } catch (e) { console.log(`${label}: FAIL ${e.message.slice(0, 60)}`); }
}
