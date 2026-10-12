#!/usr/bin/env node
// Task 255 — harvest a gofile code via the addon's own katdrama chain
// (search → post content → extractGofileIds). Uses the module internals by
// re-implementing the two-line extraction on top of the module's own fetch
// helpers (searchSite + fetchSlugContent are module-private, so call
// getStreams? No — too heavy. Instead: run the module's getStreams for
// money-heist S2 and pull the gofile fileId from the transport log/streams.)
// Simpler and fully honest: call getStreams(tmdbId) for Money Heist S2
// (TV 71446 per katdrama.cjs header comment) and read the returned cards.
const path = require('node:path');
const { getStreams } = require(path.join(process.cwd(), 'src/nuvio/katdrama.cjs'));
const fs = require('node:fs');

(async () => {
  const OUT = '/home/z/my-project/scripts/task255_out';
  const cards = await getStreams('71446', 'series', 2, 1);
  console.log('cards:', (cards || []).length);
  for (const c of (cards || []).slice(0, 12)) {
    const url = c.url || '';
    const tag = /gofile/i.test(url) ? 'GOFILE' : (/katdrama|kmhd|mnmcloud|hubcloud/i.test(url) ? 'other' : '');
    console.log(' -', c.name || c.title, '|', c.quality || '', '|', url.slice(0, 110), tag);
  }
  const gofileCards = (cards || []).filter((c) => /gofile/i.test(c.url || ''));
  if (gofileCards.length) {
    fs.writeFileSync(`${OUT}/kat_streams.json`, JSON.stringify(gofileCards, null, 1));
    console.log('gofile cards:', gofileCards.length, '(saved kat_streams.json)');
  } else {
    console.log('no gofile cards — check transport log shape');
  }
})();
