// Diagnose: does the challenge path rotate? Sample 3 pages with delays.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
for (let i = 0; i < 3; i++) {
  const r = await fetch('https://multishows.top/', { headers: { 'user-agent': UA } });
  const html = await r.text();
  const o = (html.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const idX = ([...html.matchAll(/'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{1,12})'/g)].map(m => m.slice(1).join('')))[0];
  const idF = (html.match(/'value'='7fa3b767c4'\+C\(a0F\.Y\)\+"([0-9a-f]{8,12})"\+'c7'/) || [])[1];
  console.log(`#${i} path=${o} xhrId=${idX} formMid=${idF} len=${html.length}`);
  await sleep(3000);
}
