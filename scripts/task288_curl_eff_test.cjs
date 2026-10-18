// Task 288 — cf-fetch reportEffectiveUrl live verification
const { execFile } = require('child_process');
const { fetchWithCurlStatus } = require('/home/z/my-project/phoenix-analysis/src/utils/cf-fetch.cjs');

async function raw() {
  return new Promise((resolve) => {
    execFile('curl', ['-sL', '--max-time', '15', '--compressed', '--proto', '=http,https', '--proto-redir', '=http,https',
      '-H', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      '-w', '\n__CURL_EFF__%{url_effective}__CURL_STATUS__%{http_code}', '--', 'https://example.com/'],
      { encoding: 'buffer', maxBuffer: 50 * 1024 * 1024, timeout: 30000 }, (err, stdout, stderr) => {
        if (err) { resolve({ err: String(err.code) + ' stderr:' + String(stderr).slice(0, 200) }); return; }
        const text = stdout.toString('utf8');
        resolve({ tail: text.slice(-130) });
      });
  });
}

async function main() {
  console.log('raw tail:', JSON.stringify((await raw()).tail || (await raw()).err));
  try {
    const r1 = await fetchWithCurlStatus('https://example.com/', { maxTimeSec: 15, reportEffectiveUrl: true });
    console.log('effective mode: status', r1.status, '| eff:', r1.effectiveUrl, '| bodyLen:', r1.text.length,
      '| no marker leak:', !r1.text.includes('__CURL_EFF__') && !r1.text.includes('__CURL_STATUS__'));
  } catch (e) { console.log('effective mode ERR:', e.message); }
  try {
    const r2 = await fetchWithCurlStatus('https://example.com/', { maxTimeSec: 15 });
    console.log('legacy mode: status', r2.status, '| bodyLen:', r2.text.length, '| no eff key:', r2.effectiveUrl === undefined);
  } catch (e) { console.log('legacy mode ERR:', e.message); }
  // redirect case: httpbin redirects are flaky; use a known redirector — example.com/302 style
  try {
    const r3 = await fetchWithCurlStatus('https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F', { maxTimeSec: 20, reportEffectiveUrl: true });
    console.log('redirect mode: status', r3.status, '| eff:', r3.effectiveUrl);
  } catch (e) { console.log('redirect mode ERR (non-fatal):', e.message.slice(0, 80)); }
}
main();
