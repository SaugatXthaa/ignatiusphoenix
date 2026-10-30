const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r0 = await fetch('https://multishows.top/', { headers: { 'user-agent': UA }, redirect: 'manual' });
const html = await r0.text();
// dump last script block raw
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const big = scripts.filter(s => s.length > 1000);
for (const s of big) {
  // find the var declarations of interest
  const lines = s.split(/[;;]/).filter(l => /id|ts|wsidchk|pdata|z0f|chk|path|action|href|location/.test(l));
  for (const l of lines) console.log('>>', l.trim().slice(0, 300));
}
