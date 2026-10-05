// Task 181: prod verification — wave-3 extractors + gate upgrade live on Render
const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${extra}`); } };

const manifest = await (await fetch(`${BASE}/manifest.json`)).json();
t('manifest 1.4.19', manifest.version === '1.4.19', `got ${manifest.version}`);

// movix still present (wave-3 rides its player_links); /sources.json is a plain array
const sources = await (await fetch(`${BASE}/sources.json`)).json();
const ids = Array.isArray(sources) ? sources.map(s => s.id) : (sources.sources?.map(s => s.id) || []);
t('movix source present', ids.includes('movix'));
t('70 sources', ids.length === 70, `got ${ids.length}`);

// Inception: veev delivery on prod (the live id) — poll for the free-tier ramp
let veevCard = null, round = null;
for (let i = 0; i < 3 && !veevCard; i++) {
  round = await (await fetch(`${BASE}/stream/movie/tt1375666.json`)).json();
  const streams = round.streams || [];
  veevCard = (streams || []).find(s => /veev/i.test(s.name || s.title || ''));
  console.log(`  [poll ${i + 1}] streams=${streams.length} veev=${veevCard ? 'YES' : 'no'}`);
  if (!veevCard) await new Promise(r => setTimeout(r, 6000));
}
t('veev card on prod (Inception)', !!veevCard);
if (veevCard) {
  try {
    const localProbe = await fetch(veevCard.url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', Range: 'bytes=0-16' }, signal: AbortSignal.timeout(30000) });
    const magic = Buffer.from(await localProbe.arrayBuffer());
    t('veev prod card 206 mp4', localProbe.status === 206 && magic.slice(4, 8).toString('ascii') === 'ftyp', `got ${localProbe.status} magic=${magic.slice(4, 8).toString('ascii')}`);
  } catch (e) { t('veev prod card 206 mp4', false, e.message.slice(0, 60)); }
}

// Dark Knight: StreamHG (wishonly) live id on prod
let wishCard = null;
for (let i = 0; i < 3 && !wishCard; i++) {
  const dk = await (await fetch(`${BASE}/stream/movie/tt0468569.json`)).json();
  wishCard = (dk.streams || []).find(s => /streamhg/i.test(s.name || s.title || ''));
  console.log(`  [poll ${i + 1}] DK streamhg=${wishCard ? 'YES' : 'no'}`);
  if (!wishCard) await new Promise(r => setTimeout(r, 6000));
}
t('StreamHG card on prod (Dark Knight)', !!wishCard);
if (wishCard) {
  try {
    const pr = await fetch(wishCard.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(25000) });
    const text = await pr.text();
    t('StreamHG prod card 200 m3u8', pr.status === 200 && text.includes('#EXTM3U'), `got ${pr.status}`);
  } catch (e) { t('StreamHG prod card 200 m3u8', false, e.message.slice(0, 60)); }
}

// no error/external cards from the new hosts on prod
const badTitles = (round?.streams || []).filter(s => /external url|error/i.test(s.name || s.title || '') && /veev|streamhg|coflix|wishonly/i.test(s.name || s.title || ''));
t('no new-host error cards on prod', badTitles.length === 0, JSON.stringify(badTitles.map(s => s.name || s.title).slice(0, 3)));

// pixeldrain gate upgrade: probe a known-live file through the /debug gate route if exposed, else skip
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
