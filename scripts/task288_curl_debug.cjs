// Task 288 — replicate cf-fetch's exact execFile call and capture stderr
const { execFile } = require('child_process');
const { curlArgsFor } = require('/home/z/my-project/phoenix-analysis/src/utils/cf-fetch.cjs');

const args = curlArgsFor('https://example.com/', {
  headers: {},
  maxTimeSec: 15,
});
args.push('-w', '\n__CURL_EFF__%{url_effective}__CURL_STATUS__%{http_code}');
console.log('argv:', JSON.stringify(args));
execFile('curl', args, { encoding: 'buffer', maxBuffer: 50 * 1024 * 1024, timeout: 30000 }, (err, stdout, stderr) => {
  if (err) {
    console.log('err.code:', err.code);
    console.log('err.killed:', err.killed, 'signal:', err.signal);
    console.log('stderr:', String(stderr).slice(0, 500));
    console.log('stdout len:', stdout.length, 'tail:', JSON.stringify(stdout.toString().slice(-80)));
  } else {
    console.log('OK — stdout tail:', JSON.stringify(stdout.toString().slice(-80)));
  }
});
