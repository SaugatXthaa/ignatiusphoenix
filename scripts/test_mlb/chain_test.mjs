// Full kitecloud chain test for a series episode pill
import { execFileSync } from 'child_process';

const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function curl(url, opts = {}) {
  const args = ['-sL', '-m', String(opts.maxTime || 30), '--compressed', '-H', `User-Agent: ${SHORT_UA}`];
  for (const [k, v] of Object.entries(opts.headers || {})) args.push('-H', `${k}: ${v}`);
  if (opts.post) args.push('-X', 'POST', '--data', opts.post);
  if (opts.saveHeaders) args.push('-D', opts.saveHeaders);
  if (opts.noRedirect) args[0] = '-s';
  args.push(url);
  return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 60 * 1024 * 1024, timeout: (opts.maxTime || 30) * 1000 + 15000 });
}

// GoT S1E1 1080p pill
const code = 'JrzKAv9UcWDb'; // 1080p Episode 01
const landing = curl(`https://kitecloud.me/${code}`, { saveHeaders: '/tmp/k_landing.h' });
const fname = (landing.match(/<title>([^<]+)<\/title>/) || [])[1];
console.log('FILENAME:', fname);
const driveHref = (landing.match(/href="(\/drive\/[^"]+)"/) || [])[1];
console.log('DRIVE HREF:', driveHref);
const meta = {
  res: (landing.match(/badge bg-primary badge-spec">([\d x]+)</) || [])[1],
  audio: (landing.match(/Audio Tracks<\/span>[\s\S]*?>([^<]+)<\/i>/) || [])[1]?.trim(),
  subs: (landing.match(/Subtitles<\/span>[\s\S]*?>([^<]+)<\/i>/) || [])[1]?.trim(),
  size: (landing.match(/<i id="size">([^<]+)</) || [])[1],
  codec: (landing.match(/badge-spec">([^<]+)</) || [])[1],
};
console.log('META:', meta);

// POST to drive page
const driveUrl = `https://kitecloud.me${driveHref}`;
console.log('DRIVE URL:', driveUrl);
const loc = execFileSync('curl', [
  '-s', '-o', '/dev/null', '-w', '%{redirect_url}', '-m', '30',
  '-H', `User-Agent: ${SHORT_UA}`,
  '-H', `Referer: ${driveUrl}`,
  '-H', `Origin: https://kitecloud.me`,
  '--data', 'get_10gbps_link=1',
  driveUrl,
], { encoding: 'utf8', timeout: 45000 });
console.log('REDIRECT:', loc ? loc.slice(0, 100) + '...' : 'NONE');
const fileUrl = new URL(loc).searchParams.get('file');
console.log('FILE URL:', fileUrl ? fileUrl.slice(0, 100) + '...' : 'NONE');

// Probe file (HEAD-ish: dump headers only)
if (fileUrl) {
  const h = execFileSync('curl', ['-s', '-I', '-m', '20', '-H', `User-Agent: ${SHORT_UA}`, fileUrl], { encoding: 'utf8', timeout: 30000 });
  console.log('--- FILE HEADERS ---');
  console.log(h.split('\r\n').filter(l => /HTTP|content-type|content-length|content-disposition/i.test(l)).join('\n'));
}
