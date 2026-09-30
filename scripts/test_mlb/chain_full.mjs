// FULL chain resolution with timing: landing -> drive POST -> file probe
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function t(label, fn) {
  const s = Date.now();
  try {
    const r = fn();
    console.log(`  [${label}] ${Date.now() - s}ms`);
    return r;
  } catch (e) { console.log(`  [${label}] FAIL ${Date.now() - s}ms: ${e.message.slice(0, 80)}`); return null; }
}

async function resolveCode(code) {
  console.log(`\n=== resolving ${code} ===`);
  const landing = t('landing', () => execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, `https://kitecloud.me/${code}`], { encoding: 'utf8', timeout: 35000 }));
  if (!landing) return null;
  const fname = (landing.match(/<title>([^<]+)<\/title>/) || [])[1];
  const drive = (landing.match(/href="(\/drive\/[^"]+)"/) || [])[1];
  if (!drive) { console.log('  DEAD (generic page)'); return { dead: true }; }
  const meta = {
    res: (landing.match(/badge bg-primary badge-spec">([\d x]+)</) || [])[1],
    audio: (landing.match(/Audio Tracks<\/span>[\s\S]*?<i[^>]*>\s*([\s\S]*?)<\/i>/) || [])[1]?.trim(),
    subs: (landing.match(/Subtitles<\/span>[\s\S]*?<i[^>]*>\s*([\s\S]*?)<\/i>/) || [])[1]?.trim(),
    size: (landing.match(/<i id="size">([^<]+)</) || [])[1],
    type: (landing.match(/File Type<\/i><i>([^<]+)</) || [])[1] || (landing.match(/File Type<i>([^<]+)</) || [])[1],
  };
  console.log('  FILE:', fname, JSON.stringify(meta));

  const driveUrl = `https://kitecloud.me${drive}`;
  const loc = t('drive POST', () => execFileSync('curl', [
    '-s', '-o', '/dev/null', '-w', '%{redirect_url}', '-m', '35',
    '-H', `User-Agent: ${SHORT_UA}`, '-H', `Referer: ${driveUrl}`, '-H', 'Origin: https://kitecloud.me',
    '--data', 'get_10gbps_link=1', driveUrl,
  ], { encoding: 'utf8', timeout: 45000 }));
  if (!loc) { console.log('  NO REDIRECT'); return null; }
  const fileUrl = new URL(loc).searchParams.get('file');
  console.log('  FILEURL:', fileUrl ? fileUrl.slice(0, 90) + '...' : 'none');

  if (fileUrl) {
    t('file HEAD', () => execFileSync('curl', ['-s', '-I', '-o', '/dev/null', '-m', '20', '-H', `User-Agent: ${SHORT_UA}`, fileUrl], { encoding: 'utf8', timeout: 30000 }));
    // first bytes check (careful: no Range support, so use --max-filesize small with -o /dev/null)
    const probe = t('file probe', () => execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type}', '--max-time', '15', '--max-filesize', '3000000', '-H', `User-Agent: ${SHORT_UA}`, fileUrl], { encoding: 'utf8', timeout: 25000 })) || '';
    console.log('  PROBE:', probe);
  }
  return { fname, meta, fileUrl };
}

const t0 = Date.now();
const r = await resolveCode('eh7NdOe02NCn'); // Squid Game E1 1080p
console.log(`\nTOTAL: ${Date.now() - t0}ms`);
