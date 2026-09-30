// Resolve the /file/ 2-stage chain for season-pack inspection
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const B = 'https://w23gdv.movielinkbd.pw';

function get(url, referer) {
  const args = ['-sL', '-m', '30', '--compressed', '-H', `User-Agent: ${SHORT_UA}`];
  if (referer) args.push('-H', `Referer: ${referer}`);
  args.push(url);
  return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024, timeout: 40000 });
}

// Stage 1: Cloud Downloader page for the 720p 5.0GB pack
const t1 = get(`${B}/file/BO06ZuWdempIXCJvLwd3`);
console.log('T1 title:', (t1.match(/<title>([^<]*)<\/title>/) || [])[1]);
const fsl = (t1.match(/<a href="(\/file\/[^"]+)"[^>]*data-host="fsl"/) || [])[1];
console.log('FSL next:', fsl ? fsl.slice(0, 40) + '...' : 'NONE');
if (fsl) {
  const t2 = get(B + fsl, `${B}/file/x`);
  console.log('T2 title:', (t2.match(/<title>([^<]*)<\/title>/) || [])[1]);
  const direct = (t2.match(/<a[^>]*href="(https:\/\/cdn\.dramalinkbd\.tv\/d\/[^"]+)"/) || [])[1];
  console.log('DIRECT:', direct ? direct.slice(0, 80) + '...' : 'NONE');
  if (direct) {
    const h = execFileSync('curl', ['-s', '-I', '-m', '20', '-H', `User-Agent: ${SHORT_UA}`, direct.replace(/&amp;/g, '&')], { encoding: 'utf8', timeout: 30000 });
    console.log(h.split('\r\n').filter(l => /HTTP|content-type|content-length|content-disposition|accept-ranges/i.test(l)).join('\n'));
  }
}
