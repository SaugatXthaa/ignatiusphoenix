// Task 598 — verify the existing solver against the NEW challenge shell.
const path = require('path');
const I = require(path.join(process.cwd(), 'src/nuvio/anisnatch.cjs'))._internals;
(async () => {
  const BASE = 'https://anisnatch.cz';
  const url = BASE + '/video/snatch/FnSUPElLRtdMpOgT9PfbprfkJnQuSJbzqsmuhMZd_Vs/52991-1';
  const page = await I.fetchWithReferer(url, BASE + '/home');
  console.log('challenge detected by CURRENT detector:', I.isVideoChallenge(page.body));
  // force the solve path regardless of the stale detector
  const solved = await I.solveVideoChallenge(page.body.toString('utf8'), { snatchToken: null, animeId: 52991, referer: BASE + '/home', force: true });
  console.log('solve result:', solved);
  if (!solved) process.exit(2);
  // re-fetch: binding should now pass → player page with source blob
  const page2 = await I.fetchWithReferer(url, BASE + '/home');
  console.log('re-fetch status:', page2.status, 'len:', page2.body.length);
  const blob = I.parseSourceBlob(page2.body.toString('utf8'));
  console.log('blob:', blob ? JSON.stringify({ src: blob.src ? blob.src.url.slice(0, 80) : null, srcs: (blob.srcs || []).length, subs: (blob.subtitles || []).length }) : 'NULL');
  if (!blob) {
    const iframe = I.extractIframe(page2.body.toString('utf8'));
    console.log('iframe:', iframe);
    console.log('head after solve:', page2.body.toString('utf8').slice(0, 200).replace(/\s+/g, ' '));
  }
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
