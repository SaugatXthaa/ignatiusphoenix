// Probe domain variants of movielinkbd
const { gotScraping } = await import('got-scraping');
const { execFileSync } = await import('child_process');

const candidates = [
  'https://ssged4.movielinkbd.li/',
  'https://movielinkbd.li/',
  'https://www.movielinkbd.li/',
  'https://ssged3.movielinkbd.li/',
  'https://ssged5.movielinkbd.li/',
  'https://movielinkbd.xyz/',
  'https://movielinkbd.com/',
  'https://movielinkbd.net/',
];

const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

for (const url of candidates) {
  // curl probe
  let code = '?', size = 0, cf = '';
  try {
    const out = execFileSync('curl', ['-sL', '-o', '/dev/null', '-w', '%{http_code} %{size_download}', '--max-time', '20', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, url], { encoding: 'utf8', timeout: 25000 });
    [code, size] = out.split(' ');
  } catch (e) { code = 'ERR:' + (e.status || e.message.slice(0, 30)); }
  console.log(`${url} => HTTP ${code} size=${size}`);
}
