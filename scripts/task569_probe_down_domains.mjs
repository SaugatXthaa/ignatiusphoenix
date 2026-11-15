#!/usr/bin/env node
// Probe domains of the down sources: DNS + HTTPS status.
import dns from 'node:dns/promises';
import https from 'node:https';
import http from 'node:http';

const PROBES = [
  ['cineby',        ['cineby.by']],
  ['playimdb',      ['playimdb.com', 'nextgencloudfabric.com', 'streamdata.vaplayer.ru']],
  ['videasy',       ['player.videasy.net', 'www.vidking.net']],
  ['imdbplay',      ['www.imdbplay.tech', 'proxy.garageband.rocks', 'data.vidsrcme.ru', 'cloudorchestranova.com']],
  ['rivestream',    ['rivestream.ru']],
  ['desiflix',      ['manifest.desitvhub.eu.org', 'vixsrc.to']],
  ['nexa',          ['nexa.mov', 'providers.nexa.mov', 'backend.nexa.mov']],
  ['persianstremio',['persianstremio.vercel.app']],
  ['rogmovies',     ['rogmovies.im']],
  ['vidy',          ['vidy.st']],
  ['vidly',         ['vidly.pro']],
  ['nekowatch',     ['nekowatch.xyz']],
  ['animecube',     ['animecube.live']],
  ['animelover',    ['animelover.site']],
  ['allwish',       ['megaplay.buzz', 'all-wish.me']],
  ['anisnatch',     ['anisnatch.top']],
  ['kinoger',       ['kinoger.beer']],
  ['hdfilme',       ['hd-filme.lat']],
];

function fetchOnce(url, timeoutMs = 12000) {
  return new Promise((resolve) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.request(url, { method: 'GET', timeout: timeoutMs, headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
      'Accept': 'text/html,*/*',
    } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, loc: res.headers.location || '' });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, err: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 0, err: e.message }));
    req.end();
  });
}

for (const [id, hosts] of PROBES) {
  const out = [];
  for (const h of hosts) {
    try {
      const addrs = await dns.resolve4(h);
      const r = await fetchOnce(`https://${h}/`);
      out.push(`${h} dns=ok(${addrs[0]}) http=${r.status}${r.loc ? ' ->' + r.loc.slice(0, 60) : ''}${r.err ? ' ' + r.err : ''}`);
    } catch (e) {
      out.push(`${h} DNS_FAIL(${e.code || e.message})`);
    }
  }
  console.log(id.padEnd(15), out.join('  |  '));
}
