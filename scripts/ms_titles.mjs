import { msFetch } from '../src/source/MultiShows.js';
for (const p of ['/movie/the-colony-2', '/movie/the-colony', '/movie/doing-life', '/movie/hacksaw-ridge', '/movie/sardar-2', '/movie/superman']) {
  const r = await msFetch(p, { timeoutMs: 30000 });
  if (r.status !== 200) { console.log(p, r.status); continue; }
  const t = (r.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim();
  // year from meta
  const y = (r.body.match(/(\d{4})<\/span>/) || [])[1] || (r.body.match(/"release_date":"(\d{4})/) || [])[1];
  console.log(p, '→', t?.slice(0, 70), '| year:', y);
}
