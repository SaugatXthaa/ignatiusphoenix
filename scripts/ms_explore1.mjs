import { solveChallenge } from './ms_solve2.mjs';
import fs from 'fs';
const s = await solveChallenge(false);
if (!s.passed) { console.log('challenge failed'); process.exit(1); }
const CK = s.cookieHeader;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'user-agent': UA, cookie: CK };
const get = async (u) => { const r = await fetch(u, { headers: H }); return { status: r.status, body: await r.text() }; };
const home = s.html;
fs.writeFileSync('/tmp/ms_home2.html', home);
// nav links & structure
const links = [...home.matchAll(/href="(https?:\/\/multishows\.top[^"]*|\/[^"]*)"/g)].map(m => m[1]).filter(l => !/\.(css|js|png|jpg|svg|ico)/.test(l));
console.log('=== LINKS (unique first 40) ===');
console.log([...new Set(links)].slice(0, 40).join('\n'));
// look for search form
const forms = [...home.matchAll(/<form[\s\S]*?<\/form>/g)].map(m => m[0].slice(0, 300));
console.log('=== FORMS ===');
console.log(forms.join('\n---\n'));
