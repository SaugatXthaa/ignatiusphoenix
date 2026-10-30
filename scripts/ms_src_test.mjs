// Direct source-level test with step logging
import { MultiShows } from '../src/source/MultiShows.js';
import { msFetch, ensureSiteAccess } from '../src/source/MultiShows.js';

const step = (n, msg, extra) => console.log(`[${n}]`, msg, extra ?? '');

// 1. site access
await ensureSiteAccess();
step(1, 'site access ok');

// 2. search for Inception
const { searchItem } = await import('../src/source/MultiShows.js');
const path = await searchItem({ title: 'Inception', year: 2010 }, false);
step(2, 'search result:', path);

if (path) {
  const r = await msFetch(path, { timeoutMs: 30000 });
  step(3, 'item page:', r.status, 'len', r.body.length);
  const { extractServers } = await import('../src/source/MultiShows.js');
  const servers = extractServers(r.body);
  step(4, 'servers:', servers.length, JSON.stringify(servers.map(s => s.label + '|' + s.type)));
}
