// Survey HTML post pages for quality ceiling
import { execFileSync } from 'child_process';

const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const posts = [
  'part-timers-2026', 'has-fallen-2024', 'legacy-2026', 'mobland-2026', 'the-court-2026',
  'jana-nayagan-2026', 'lust-stories-3-2026', 'bigg-boss-2026-2', 'daayra-2026', 'kattalan-2026',
];

for (const slug of posts) {
  let html = '';
  try {
    html = execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, `https://movielinkbd.net/${slug}/`], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, timeout: 30000 });
  } catch (e) { console.log(`${slug}: FETCH FAIL`); continue; }
  const qs = [...html.matchAll(/dl-quality-text">([^<]+)</g)].map(m => m[1]);
  const pills = [...html.matchAll(/>(\d{3,4}p(?: Pack)?)</g)].map(m => m[1]);
  const seasons = [...html.matchAll(/yv-season-header">\s*<span>([^<]+)</g)].map(m => m[1]);
  const eps = [...html.matchAll(/yv-ep-title">([^<]+)</g)].map(m => m[1]);
  const kites = (html.match(/kitecloud\.me/g) || []).length;
  console.log(`${slug.padEnd(22)} dlQ=[${[...new Set(qs)].join(',')}] pills=[${[...new Set(pills)].slice(0, 8).join(',')}] seasons=[${seasons.join(',')}] eps=${eps.length} kite=${kites}`);
}
