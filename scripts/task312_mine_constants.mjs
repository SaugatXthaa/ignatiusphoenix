// Task 312 — constants miner: dissect the vendored cinecat engine chunks and
// extract every Tokyo/Kyoto/proxy/key constant with byte context (measured, not guessed).
import fs from 'fs';
import path from 'path';

const DIR = '/home/z/my-project/port-wt/src/nuvio/cinecat-engine';
const OUT_JSON = '/tmp/task312_constants.json';
const OUT_DIGEST = '/tmp/task312_digest.txt';
const OUT_HOSTS = '/tmp/task312_hosts.txt';
const OUT_TOKYO = '/tmp/task312_tokyo_contexts.txt';

const KEYS = [
  'tokyo', 'kyoto', 'barcelona', 'marrakesh', 'seville', 'florence', 'shibuya',
  'atlantic', 'decoy', 'hls.lol', 'maybeoneday', 'x-tk', 'x-ps-sig', 'anilist',
  'workers.dev', 'backend.cinecat', 'bluevelvet', 'zstream', 'hsub',
  'm3u8', 'proxy', '_pk', 'proof', 'mount', 'vidsrc', 'key=',
];

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.js'));
const digest = [];
const hosts = new Set();
const tokyoCtx = [];
const out = {};

for (const f of files) {
  const s = fs.readFileSync(path.join(DIR, f), 'utf8');
  const lower = s.toLowerCase();
  // harvest all URLs
  for (const m of s.matchAll(/https?:\/\/[a-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/gi)) {
    let u = m[0];
    if (u.length > 180) u = u.slice(0, 180);
    try { hosts.add(new URL(u).host); } catch {}
  }
  for (const k of KEYS) {
    const needle = k.toLowerCase();
    let i = -1, hits = 0;
    const contexts = [];
    while ((i = lower.indexOf(needle, i + 1)) !== -1) {
      hits++;
      if (contexts.length < 6) {
        contexts.push(s.slice(Math.max(0, i - 350), i + needle.length + 350));
      }
    }
    if (hits) {
      out[`${f} :: ${k}`] = { hits, contexts };
      digest.push(`${f} :: ${k} = ${hits} hits`);
      if (['tokyo', 'kyoto', 'barcelona', 'marrakesh', 'seville', 'florence', 'x-tk', 'atlantic', 'decoy'].includes(k)) {
        for (const c of contexts) {
          tokyoCtx.push(`\n########## ${f} :: ${k} ##########\n${c}\n`);
        }
      }
    }
  }
}

fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 1));
fs.writeFileSync(OUT_DIGEST, digest.sort().join('\n'));
fs.writeFileSync(OUT_HOSTS, [...hosts].sort().join('\n'));
fs.writeFileSync(OUT_TOKYO, tokyoCtx.join('\n'));
console.log('files:', files.length, 'keys-with-hits:', digest.length, 'hosts:', hosts.size, 'tokyo-contexts:', tokyoCtx.length);
