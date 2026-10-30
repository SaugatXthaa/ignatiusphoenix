// Decode the wsidchk challenge: GET / -> parse id/ts/jsfuck exprs -> GET verify endpoint -> capture cookie
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const r0 = await fetch('https://multishows.top/', { headers: { 'user-agent': UA }, redirect: 'manual' });
const html = await r0.text();
console.log('page status:', r0.status);
console.log('set-cookies page:', [...r0.headers.getSetCookie?.() || []]);

// Extract id, ts, pdata, verify path, and the two JSFuck expressions
const idM = html.match(/id['"]?\s*,\s*['"]([0-9a-f]{32})['"]/i) || html.match(/'id','([0-9a-f]{32})'/);
console.log('id match:', idM?.[1]);
// id is built by concat: n['append']('id','a6105c0a61'+'1b41b08f12'+...)
const idConcat = [...html.matchAll(/'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{8,12})'\s*\+\s*'([0-9a-f]{1,12})'/g)].map(m => m.slice(1).join(''));
console.log('id concat candidates:', idConcat);
const tsM = [...html.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]);
console.log('ts:', tsM);
const pathM = [...html.matchAll(/'(\/[0-9a-f]{30,})'/g)].map(m => m[1]);
console.log('verify path:', pathM);
// The two big JSFuck arithmetic expressions ending in e+L / L
const exprs = [...html.matchAll(/\+?\(\((?:[+!()\[\]0-9a-f])+?\)\)/g)].map(m => m[0]);
console.log('candidate exprs:', exprs.length);
// grab the two assignments e= and L= via the var names — they were e= window... actually defined as e=+((...)), L=+((...))
const eM = html.match(/e=\+((\([^()]*\([^()]*(?:\([^()]*\))?[^()]*\))+)\)/);
console.log('e rough:', eM?.[1]?.slice(0, 200));
