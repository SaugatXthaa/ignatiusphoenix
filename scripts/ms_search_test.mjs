import { __internals, ensureSiteAccess } from '../src/source/MultiShows.js';
await ensureSiteAccess();
console.log('access ok');
const p = await __internals.searchItem({ title: 'Inception', year: 2010 }, false);
console.log('search result:', p);
if (!p) {
  // manual: run the POST here to see status
  const { msFetch } = __internals;
  const home = await msFetch('/');
  const t = home.body;
  console.log('csrf:', (t.match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1]?.slice(0, 10));
}
