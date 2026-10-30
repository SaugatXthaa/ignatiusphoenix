// Task 256 — does the vegadrive /d/{id}/pixeldrain hop yield a pixeldrain
// file/slus PID we can ship? Persisted per rule 9.
import { gotScraping } from 'got-scraping';

const CHROME = { browsers: ['chrome'], devices: ['desktop'] };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ID = 'jJWxua04PtuRNDJpcI4dgZRa899fCyODymU7ckA3yO8aiHdD';

for (const provider of ['pixeldrain', 'transferit', 'skydrop']) {
  const url = `https://one.vegadrive.me/d/${ID}/${provider}`;
  const r = await gotScraping({
    url, headers: { 'user-agent': UA, referer: `https://one.vegadrive.me/s/${ID}` },
    headerGeneratorOptions: CHROME, throwHttpErrors: false, timeout: { request: 25000 },
    followRedirect: true,
  }).catch(e => ({ statusCode: 0, url: '', body: String(e.message) }));
  const final = String(r.url || '');
  const body = r.body || '';
  const pd = (body.match(/pixeldrain\.com\/(?:u|l)\/[A-Za-z0-9]+/gi) || []).slice(0, 2);
  console.log(provider.padEnd(11), r.statusCode, 'final:', final.slice(0, 100));
  if (pd.length) console.log('  → pixeldrain refs:', pd);
  if (/transferit|skydrop|transfer\./i.test(final) && !/vegadrive/.test(final)) {
    console.log('  → leaves vegadrive to:', final.slice(0, 100));
  }
}
process.exit(0);
