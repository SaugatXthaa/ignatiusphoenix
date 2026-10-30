// Task 288b — transport ladder probe for mapple.fun (fetch vs got-scraping vs curl)
const BASE_URL = "https://mapple.fun";
const MBILE_UA = "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36";

async function tryGotScraping() {
  const { gotScraping } = await import('got-scraping');
  const t0 = Date.now();
  const r = await gotScraping.get(`${BASE_URL}/`, {
    headers: { "User-Agent": MBILE_UA, Accept: "text/html,application/xhtml+xml" },
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  console.log(`got-scraping home: ${r.statusCode} in ${Date.now() - t0}ms, body ${r.body.length}b`);
  const marker = r.body.includes('mapple') || r.body.includes('Mapple');
  console.log(`  body marker: ${marker}, first 200: ${String(r.body).slice(0, 200).replace(/\s+/g, ' ')}`);
  return r.statusCode === 200;
}

async function tryCurl() {
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const pexec = promisify(execFile);
  const t0 = Date.now();
  try {
    const { stdout } = await pexec('curl', [
      '-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '20',
      '-A', MBILE_UA, '-H', 'Accept: text/html', BASE_URL + '/'
    ], { timeout: 25000 });
    console.log(`curl home: ${stdout} in ${Date.now() - t0}ms`);
    return stdout === '200';
  } catch (e) {
    console.log(`curl ERR: ${e.message.slice(0, 150)}`);
    return false;
  }
}

const gs = await tryGotScraping().catch(e => { console.log(`got-scraping ERR: ${e.message}`); return false; });
const cl = await tryCurl();
console.log(`\nVERDICT: got-scraping=${gs ? 'PASS' : 'FAIL'} curl=${cl ? 'PASS' : 'FAIL'}`);
