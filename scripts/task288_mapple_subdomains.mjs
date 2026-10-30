// Task 288d — alternate-domain + relay probes for mapple.fun
const { execFile } = await import('child_process');
const { promisify } = await import('util');
const pexec = promisify(execFile);

// 1. TLS cert SANs — discover sibling domains
try {
  const { stdout } = await pexec('bash', ['-c',
    `echo | timeout 15 openssl s_client -connect mapple.fun:443 -servername mapple.fun 2>/dev/null | openssl x509 -noout -ext subjectAltName 2>/dev/null`]);
  console.log(`cert SANs: ${stdout.trim().slice(0, 500)}`);
} catch (e) { console.log(`openssl ERR: ${e.message.slice(0, 100)}`); }

// 2. Subdomain candidates
const subs = ['api.mapple.fun', 'cdn.mapple.fun', 'stream.mapple.fun', 'play.mapple.fun', 'mapple.fun'];
for (const host of subs) {
  try {
    const { stdout } = await pexec('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '12', `https://${host}/`], { timeout: 15000 });
    console.log(`${host}: ${stdout}`);
  } catch (e) { console.log(`${host}: ERR`); }
}

// 3. corsproxy.io POST relay test (reputation egress may pass CF)
async function viaCorsProxy() {
  try {
    const t0 = Date.now();
    const r = await fetch('https://corsproxy.io/?url=' + encodeURIComponent('https://mapple.fun/api/request-token'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Origin': 'https://mapple.fun', 'Referer': 'https://mapple.fun/' },
      body: '', signal: AbortSignal.timeout(20000),
    });
    const txt = await r.text();
    console.log(`\ncorsproxy.io request-token: ${r.status} in ${Date.now() - t0}ms`);
    console.log(`  body: ${txt.slice(0, 250).replace(/\n/g, ' ')}`);
    return r.status === 200;
  } catch (e) { console.log(`corsproxy.io ERR: ${e.message.slice(0, 120)}`); return false; }
}
await viaCorsProxy();

// 4. SHORT_UA curl test (repo doctrine — full UA is sometimes the bot trigger)
try {
  const { stdout } = await pexec('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '12',
    '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'https://mapple.fun/'], { timeout: 15000 });
  console.log(`\nSHORT_UA curl home: ${stdout}`);
} catch (e) { console.log(`SHORT_UA curl ERR`); }

// 5. Check www variant
try {
  const { stdout } = await pexec('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '12', 'https://www.mapple.fun/'], { timeout: 15000 });
  console.log(`www.mapple.fun: ${stdout}`);
} catch { console.log(`www.mapple.fun: ERR`); }
