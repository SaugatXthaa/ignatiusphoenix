// Task 143 — local e2e for /api/formatter-preview Task 143 surface:
// tracks, user lists, config.addonName, inline error markers.
// Boot: auto-starts the addon on :7100 if not running (same as task99b).
import zlib from 'zlib';
import { spawn } from 'child_process';

const BASE = 'http://localhost:7100';
let child = null;
async function ensureServer() {
  try { await (await fetch(`${BASE}/health`)).json(); return; } catch { /* boot */ }
  child = spawn('node', ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, PORT: '7100' }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try { await (await fetch(`${BASE}/health`)).json(); return; } catch { /* wait */ }
  }
  throw new Error('server did not start');
}
await ensureServer();

let pass = 0;
const fails = [];
const ok = (label, good, extra) => { if (good) pass += 1; else { fails.push(`${label}${extra ? ` — ${JSON.stringify(extra).slice(0, 200)}` : ''}`); } };

const post = async (body) => {
  const r = await fetch(`${BASE}/api/formatter-preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
};

// 1. tracks + user lists flow through the endpoint
const r1 = await post({
  name: '{stream.audioTracks::each("{track.lang::languageCode} {track.tag} {track.channels}")::join(\' | \')}',
  description: '{stream.languages::in({user.languages})["⭐"||""]}{stream.uSmallLanguageCodes::join(\' · \')}',
  samples: [{
    label: 'T143',
    meta: {
      height: 2160, bytes: 62500000000, title: 'Movie.2023.2160p.GROUP.mkv',
      countryCodes: ['en', 'fr'],
      audioTracks: [
        { lang: 'English', tag: 'TrueHD', channels: '7.1', default: true },
        { lang: 'French', tag: 'DD+', channels: '5.1', dub: true },
      ],
    },
    stream: { name: 'n', title: 't' },
    url: 'https://cdn.example.com/Movie.2023.2160p.GROUP.mkv',
    requestType: 'movie', requestId: 'tt0000001', addonName: 'PhoeniX',
    user: { languages: ['English'] },
  }],
});
ok('preview ok', r1.ok === true, r1);
const s1 = r1.samples?.[0];
ok('track each renders through the endpoint', s1?.name === 'EN TrueHD 7.1 | FR DD+ 5.1', s1?.name);
ok('user.languages drives ::in({user.languages})', s1?.description.startsWith('⭐'), s1?.description);
ok('uSmallLanguageCodes filtered by user list', s1?.description.endsWith('ᴇɴ'), s1?.description);

// 2. config.addonName + inline markers via the endpoint
const r2 = await post({
  name: '{config.addonName}|{stream.filename::bytes}',
  description: '{stream.audioTracks}',
  samples: [{
    label: 'T143b',
    meta: { height: 1080, bytes: 1, title: 'x.mkv', audioTracks: [{ lang: 'en' }] },
    stream: { name: 'n', title: 't' },
    url: 'https://cdn.example.com/file.mkv',
    requestType: 'movie', requestId: 'tt0000001', addonName: 'PhoeniX',
  }],
});
const s2 = r2.samples?.[0];
ok('config.addonName renders via preview endpoint', s2?.name?.startsWith('PhoeniX|'), s2?.name);
ok('inline wrong-type marker via preview endpoint', s2?.name?.includes('{unknown_string_modifier(bytes)}'), s2?.name);
ok('bare track list marker via preview endpoint', s2?.description === '{unrenderable_list(stream.audioTracks)}', s2?.description);

// 3. scenario-shaped track CSV from the editor (audioTracks via meta only)
const r3 = await post({
  name: '{stream.subtitleTracks::where(\'forced\')::pluck(\'lang\')::languageEmoji::join(\' \')}',
  description: '',
  samples: [{
    label: 'T143c',
    meta: { height: 1080, bytes: 1, title: 'x.mkv', subtitleTracks: [{ lang: 'English', title: 'Forced', forced: true }, { lang: 'Japanese' }] },
    stream: { name: 'n', title: 't' },
    url: 'https://cdn.example.com/file.mkv',
    requestType: 'movie', requestId: 'tt0000001', addonName: 'PhoeniX',
  }],
});
const s3 = r3.samples?.[0];
// Task 142: en renders 🇬🇧 (measured real AIOStreams engine contract —
// their languages.ts maps english to the UK flag), not the old 🇺🇸.
ok('rich subtitleTracks ::where(forced) via endpoint', s3?.name === '🇬🇧', s3?.name);

// 4. real /stream path keeps fail-open (no config → native; broken template never ships)
const seg = (config) => 'z' + zlib.deflateRawSync(JSON.stringify(config)).toString('base64url');
const cfg = { source_4khdhub: 'on', formatter_name: '{stream.filename::bytes} BROKEN' };
const rs = await fetch(`${BASE}/${encodeURIComponent(seg(cfg))}/stream/movie/tt1375666.json`);
const rb = await rs.json();
const cards = rb.streams || [];
ok('real /stream broken template → cards still ship native (fail-open)', cards.length > 0 && cards.every((c) => !String(c.name).includes('unknown_string')), cards[0]?.name);

child?.kill();
console.log(`\ntask143 e2e preview: ${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log(`  FAIL ${f}`);
process.exit(fails.length ? 1 : 0);
