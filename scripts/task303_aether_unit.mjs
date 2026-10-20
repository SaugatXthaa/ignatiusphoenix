// Task 303 unit battery — Aether source (Fem API mapping/subs + 2Peckle-chain
// playable cards). Pins: token ladder (config > env incl. the singular
// FEBBOX_COOKIE), mapping leg, playable chain (share_link → file list →
// season walk → quality rows → cards), fem subtitle pipeline (truncated langs,
// dedup, priority, /subfix), honest zeros, pure-helper shape pins.
import assert from 'node:assert/strict';

const mod = await import('/home/z/my-project/phoenix-analysis/src/source/Aether.js');
const { Aether, __aetherTestHooks, __aetherInternals } = mod;

// ---------- fetch stub (fem legs + module API + validation probes) ----------
let calls = [];
let fetchPlan = () => ({ status: 404, json: {} });
let modulePlan = () => ({ code: 0, msg: 'stub: module API off' });
let validationStatus = 200;       // gate 1: probed WITH the session cookie
let validationDirectStatus = 200; // gate 2: same url probed cookie-less (transport class)
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  const isModule = u.host.endsWith('shegu.net') && u.pathname.includes('api_client');
  const isValidation = opts.headers && opts.headers.Range === 'bytes=0-64';
  calls.push({ host: u.host, path: u.pathname, ui: u.searchParams.get('ui'), headers: opts.headers || {}, kind: isModule ? 'module' : isValidation ? 'validation' : 'fem' });
  const plan = fetchPlan(u);
  if (plan.throw) { const e = new Error('fetch failed'); e.cause = { code: plan.throw }; throw e; }
  const body = isModule ? modulePlan() : plan.json;
  const gateStatus = isValidation ? (opts.headers.Cookie ? validationStatus : validationDirectStatus) : (plan.status ?? 200);
  const status = isModule ? 200 : gateStatus;
  return {
    ok: status >= 200 && status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
};

// ---------- chain transport stub (showbox/febbox legs) ----------
let chainCalls = [];
const realChainGet = __aetherTestHooks.chainTransport.get.bind(__aetherTestHooks.chainTransport);
let chainPlan = () => ({ status: 404, text: '{}' });
__aetherTestHooks.chainTransport.get = async (url, headers = {}, timeoutMs) => {
  const u = new URL(url);
  chainCalls.push({ host: u.host, path: u.pathname, id: u.searchParams.get('id'), fid: u.searchParams.get('fid'), headers });
  const plan = chainPlan(u);
  return { status: plan.status ?? 200, text: typeof plan.text === 'function' ? plan.text(u) : (plan.text ?? '{}') };
};

const logs = [];
const realLog = console.log;
console.log = (...a) => { const s = a.join(' '); if (s.startsWith('[aether]')) logs.push(s); else realLog(...a); };

function resetAll() {
  calls = []; chainCalls = []; logs.length = 0;
  fetchPlan = () => ({ status: 404, json: {} });
  chainPlan = () => ({ status: 404, text: '{}' });
  modulePlan = () => ({ code: 0, msg: 'stub: module API off' });
  validationStatus = 200;
  validationDirectStatus = 200;
}

const ctx = (cfg, hostUrl) => ({ addonConfig: cfg ?? {}, ...(hostUrl ? { hostUrl } : {}) });

// ---------- canned shapes ----------
const ROWS_HTML = (rows) => rows.map((r) => `<div class="file_quality" data-url="${r.url}" data-quality="${r.q}"><span class="size">${r.size ?? ''}</span></div>`).join('');
const CHAIN_ROWS = [
  { q: 'ORG', url: 'https://usa7-as11.shegu.net/vip/p1/org_movie/8/4/9/49959/movie.49959.2024.original.2235648.mkv?KEY1=A&KEY2=1792533', size: '18.2 GB' },
  { q: '4K', url: 'https://hls.shegu.net/9937486.m3u8?sign=4k&t=1', size: '9.6 GB' },
  { q: '1080p', url: 'https://hls.shegu.net/9937486.m3u8?sign=1080&t=1', size: '3.5 GB' },
];
const SHARE_FILE = { fid: 555, file_name: 'movie.49959.2024.original.2235648.mkv', file_size: 19574313451 };
const FEM_SUBS = [
  { lang: 'engli', file_path: 'https://images.febbox.com/en.srt' },
  { lang: 'germa', file_path: 'https://images.febbox.com/de.srt' },
  { lang: 'spani', file_path: 'https://images.febbox.com/es.srt' },
];

function planMovieChain() {
  chainPlan = (u) => {
    if (u.pathname === '/index/share_link') return { text: JSON.stringify({ code: 1, data: { link: 'https://showbox.media/share/abc123' } }) };
    if (u.pathname === '/file/file_share_list' && !u.searchParams.get('parent_id')) return { text: JSON.stringify({ code: 1, data: { file_list: [SHARE_FILE] } }) };
    if (u.pathname === '/console/video_quality_list') return { text: JSON.stringify({ code: 1, html: ROWS_HTML(CHAIN_ROWS) }) };
    return { status: 404, text: '{}' };
  };
}

let pass = 0, fail = 0;
async function t(name, fn) {
  resetAll();
  try { await fn(); pass++; realLog(`ok ${pass} - ${name}`); }
  catch (e) { fail++; realLog(`NOK ${fail} - ${name}: ${e.message}`); }
}

const mk = () => new Aether({ json: async () => ({}), text: async () => '' });
const clearEnv = () => { delete process.env.FEBBOX_COOKIES; delete process.env.FEBBOX_COOKIE; delete process.env.FEBBOX_API_KEY; delete process.env.FEBBOX_JWT; };

// ---------- 1: no token → honest zero + guidance ----------
await t('no token → honest zero with guidance log', async () => {
  clearEnv();
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 49959, title: 'Dune: Part Two' } } } : { json: {} };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 0);
  assert.ok(logs.some((l) => l.includes('mapping tmdb:693134')), 'mapping leg ran');
  assert.ok(logs.some((l) => l.includes('no febbox token')), 'guidance logged');
  assert.ok(calls.every((c) => c.path.startsWith('/info/')), 'only anonymous legs before token');
  assert.equal(chainCalls.length, 0, 'chain never started without token');
});

// ---------- 2: config token beats env ----------
await t('config token beats env token (ui= stripped)', async () => {
  process.env.FEBBOX_COOKIES = 'ui=envtok,ui=second';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } } : { json: { sources: [], subtitles: FEM_SUBS } };
  planMovieChain();
  await mk().handleInternal(ctx({ febboxUiToken: 'cfgtok' }), 'movie', { id: '27205' });
  const vq = chainCalls.find((c) => c.path === '/console/video_quality_list');
  assert.ok(vq, 'chain reached video_quality_list');
  assert.equal(vq.headers.Cookie, 'ui=cfgtok', 'config token in the chain cookie');
  const fem = calls.find((c) => c.path.startsWith('/movie/'));
  assert.equal(fem.ui, 'cfgtok', 'config token in the fem call');
  clearEnv();
});

// ---------- 3: env token fallback (plural) ----------
await t('env token fallback (FEBBOX_COOKIES first of list)', async () => {
  process.env.FEBBOX_COOKIES = 'ui=envtok1,ui=second';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } } : { json: { sources: [], subtitles: [] } };
  planMovieChain();
  await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  const vq = chainCalls.find((c) => c.path === '/console/video_quality_list');
  assert.ok(vq && vq.headers.Cookie === 'ui=envtok1', 'env token used in chain');
  clearEnv();
});

// ---------- 4: singular FEBBOX_COOKIE (prod's name) ----------
await t('FEBBOX_COOKIE singular env fallback', async () => {
  process.env.FEBBOX_COOKIE = 'ui=singulartok';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } } : { json: { sources: [], subtitles: FEM_SUBS } };
  planMovieChain();
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 3, 'cards from chain');
  const vq = chainCalls.find((c) => c.path === '/console/video_quality_list');
  assert.equal(vq.headers.Cookie, 'ui=singulartok', 'singular env token used');
  clearEnv();
});

// ---------- 5: full chain movie — 4K first, bytes, subs attached ----------
await t('chain movie: 4K ranks first, bytes/codec parsed, fem subs on every card', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 49959 } } } : { json: { sources: [], subtitles: FEM_SUBS } };
  planMovieChain();
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 3);
  assert.equal(r[0].meta.height, 2160, '4K first');
  assert.ok(r[0].meta.title.includes('4K'), '4K label');
  assert.equal(r[1].meta.height, 1080, '1080 second tier');
  assert.ok(Math.abs(r[0].meta.bytes - 9.6 * 1024 ** 3) < 1024, 'row size parsed');
  assert.ok(Math.abs(r[2].meta.bytes - 18.2 * 1024 ** 3) < 1024, 'ORG size parsed');
  assert.equal(r[2].meta.title.includes('Original'), true, 'ORG → Original (bare name)');
  assert.equal(r[2].format, 'mp4', 'ORG mkv → mp4');
  assert.equal(r[2].meta.height, undefined, 'bare ORG name carries no height');
  for (const c of r) {
    assert.equal(c.meta.subtitles.length, 3, 'fem subs attached');
    assert.equal(c.meta.subtitles[0].lang, 'en');
    assert.ok(c.meta.sourceId === 'aether', 'source label');
  }
  clearEnv();
});

// ---------- 6: TV path — season folder walk + SxxEyy ----------
await t('chain TV: season folder walk, episode match, SxxEyy title, fem /tv path', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  chainPlan = (u) => {
    if (u.pathname === '/index/share_link') return { text: JSON.stringify({ code: 1, data: { link: 'https://showbox.media/share/s123' } }) };
    if (u.pathname === '/file/file_share_list' && !u.searchParams.get('parent_id')) {
      return { text: JSON.stringify({ code: 1, data: { file_list: [{ fid: 900, file_name: 'Season 1', is_dir: 1 }] } }) };
    }
    if (u.pathname === '/file/file_share_list' && u.searchParams.get('parent_id') === '900') {
      return { text: JSON.stringify({ code: 1, data: { file_list: [
        { fid: 901, file_name: 'Solo.Leveling.S01E01.JAPANESE.1080p.WEB-DL.x264.mkv', file_size: 1400000000 },
        { fid: 902, file_name: 'Solo.Leveling.S01E02.1080p.mkv', file_size: 1400000000 },
      ] } }) };
    }
    if (u.pathname === '/console/video_quality_list') return { text: JSON.stringify({ code: 1, html: ROWS_HTML([{ q: '1080p', url: 'https://hls.shegu.net/ep1.m3u8?sign=x', size: '1.3 GB' }]) }) };
    return { status: 404, text: '{}' };
  };
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 21264 } } } : { json: { sources: [], subtitles: [] } };
  const r = await mk().handleInternal(ctx(), 'series', { id: '127532', season: 1, episode: 1 });
  assert.equal(r.length, 1, 'one episode card');
  assert.ok(r[0].meta.title.includes('S01E01'), 'SxxEyy in title');
  assert.ok(chainCalls.some((c) => c.fid === '901'), 'E01 file picked');
  const femTv = calls.find((c) => c.path.startsWith('/tv/'));
  assert.ok(femTv && femTv.path === '/tv/127532-1-1', 'fem tv path shape');
  assert.ok(r[0].meta.countryCodes.includes('ja'), 'japanese file token → ja');
  clearEnv();
});

// ---------- 7: bare episode naming in season folder ----------
await t('bare episode names (E01.mkv) matched inside season folder', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  chainPlan = (u) => {
    if (u.pathname === '/index/share_link') return { text: JSON.stringify({ code: 1, data: { link: 'https://showbox.media/share/s9' } }) };
    if (u.pathname === '/file/file_share_list' && !u.searchParams.get('parent_id')) {
      return { text: JSON.stringify({ code: 1, data: { file_list: [{ fid: 700, file_name: 'Season 2', is_dir: 1 }] } }) };
    }
    if (u.pathname === '/file/file_share_list' && u.searchParams.get('parent_id') === '700') {
      return { text: JSON.stringify({ code: 1, data: { file_list: [
        { fid: 701, file_name: 'E01.mkv', file_size: 900 },
        { fid: 702, file_name: 'E02.mkv', file_size: 900 },
      ] } }) };
    }
    if (u.pathname === '/console/video_quality_list') return { text: JSON.stringify({ code: 1, html: ROWS_HTML([{ q: '720p', url: 'https://hls.shegu.net/e1.m3u8?sign=y', size: '700 MB' }]) }) };
    return { status: 404, text: '{}' };
  };
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 300 } } } : { json: {} };
  const r = await mk().handleInternal(ctx(), 'series', { id: 999, season: 2, episode: 1 });
  assert.equal(r.length, 1);
  assert.ok(chainCalls.some((c) => c.fid === '701'), 'E01 matched bare');
  clearEnv();
});

// ---------- 8: chain fails → honest zero with logs ----------
await t('share chain fails → honest zero with leg logs', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } } : { json: { sources: [], subtitles: [] } };
  chainPlan = () => ({ status: 404, text: '{}' });
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  assert.ok(logs.some((l) => l.includes('share_link returned no code') || l.includes('honest')), 'share failure logged');
  clearEnv();
});

// ---------- 9: no mapping → chain skipped ----------
await t('no superstream mapping → chain skipped, honest zero', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = () => ({ json: {} });
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  assert.ok(logs.some((l) => l.includes('no superstream mapping')), 'skip logged');
  assert.equal(chainCalls.length, 0, 'chain skipped');
  clearEnv();
});

// ---------- 10: .mom health-marking on fem legs ----------
await t('.mom ENOTFOUND → health-marked, .cx keeps serving subs', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => {
    if (u.host === 'fembox.aether.mom') return { throw: 'ENOTFOUND' };
    if (u.pathname.startsWith('/info/')) return { json: { tmdb: {}, superstream: { id: 4059 } } };
    if (u.pathname.startsWith('/movie/')) return { status: 500, json: {} };
    return { json: { sources: [], subtitles: FEM_SUBS } };
  };
  planMovieChain();
  await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.ok(calls.some((c) => c.host === 'fembox.aether.mom'), 'mom tried');
  assert.ok(logs.some((l) => l.includes('fembox.aether.mom') && l.includes('ENOTFOUND')), 'mom failure logged');
  clearEnv();
});

// ---------- 11: cap at 12 ----------
await t('card cap at 12', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  const many = Array.from({ length: 20 }, (_, i) => ({ q: '720p', url: `https://hls.shegu.net/${i}.m3u8?sign=${i}`, size: '1 GB' }));
  chainPlan = (u) => {
    if (u.pathname === '/index/share_link') return { text: JSON.stringify({ code: 1, data: { link: 'https://showbox.media/share/cap' } }) };
    if (u.pathname === '/file/file_share_list') return { text: JSON.stringify({ code: 1, data: { file_list: [SHARE_FILE] } }) };
    if (u.pathname === '/console/video_quality_list') return { text: JSON.stringify({ code: 1, html: ROWS_HTML(many) }) };
    return { status: 404, text: '{}' };
  };
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 1 } } } : { json: {} };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 12);
  clearEnv();
});

// ---------- 12: non-http row refused ----------
await t('non-http quality row refused honestly', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  chainPlan = (u) => {
    if (u.pathname === '/index/share_link') return { text: JSON.stringify({ code: 1, data: { link: 'https://showbox.media/share/x1' } }) };
    if (u.pathname === '/file/file_share_list') return { text: JSON.stringify({ code: 1, data: { file_list: [SHARE_FILE] } }) };
    if (u.pathname === '/console/video_quality_list') return { text: JSON.stringify({ code: 1, html: ROWS_HTML([{ q: '4K', url: 'ftp://bad/x.mkv' }, { q: '4K', url: 'not a url' }]) }) };
    return { status: 404, text: '{}' };
  };
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 1 } } } : { json: {} };
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 0);
  clearEnv();
});

// ---------- 13: subfix wrap + priority + dedup (fem subs leg) ----------
await t('fem subs: truncated langs resolve, /subfix wrap, priority, dedup, cap 16', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  const subs = [];
  for (let i = 0; i < 10; i++) subs.push({ lang: 'engli', file_path: `https://images.febbox.com/en${i}.srt` });
  for (const [lang, u] of [['germa', 'https://images.febbox.com/g.srt'], ['spani', 'https://images.febbox.com/es.srt'], ['russi', 'https://images.febbox.com/ru.srt'], ['frenc', 'https://images.febbox.com/fr.srt'], ['kling', 'https://images.febbox.com/x.srt']]) subs.push({ lang, file_path: u });
  subs.push({ lang: 'en', url: 'https://images.febbox.com/dup.srt' });
  chainPlan = (u) => {
    if (u.pathname === '/index/share_link') return { text: JSON.stringify({ code: 1, data: { link: 'https://showbox.media/share/s7' } }) };
    if (u.pathname === '/file/file_share_list') return { text: JSON.stringify({ code: 1, data: { file_list: [SHARE_FILE] } }) };
    if (u.pathname === '/console/video_quality_list') return { text: JSON.stringify({ code: 1, html: ROWS_HTML([{ q: '4K', url: 'https://hls.shegu.net/a.m3u8?sign=a' }]) }) };
    return { status: 404, text: '{}' };
  };
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 1 } } } : { json: { sources: [], subtitles: subs } };
  const r = await mk().handleInternal(ctx({}, 'https://ignatiusphoenix.onrender.com'), 'movie', { id: '27205' });
  assert.equal(r.length, 1);
  const tracks = r[0].meta.subtitles;
  assert.equal(tracks[0].lang, 'en', 'en first');
  assert.equal(tracks[0].label, 'English');
  assert.ok(tracks[0].url.startsWith('https://ignatiusphoenix.onrender.com/subfix?url='), 'subfix-wrapped');
  const langs = tracks.map((s) => s.lang);
  assert.equal(new Set(langs).size, langs.length, 'dedup by lang');
  assert.ok(langs.includes('de') && langs.includes('ru') && langs.includes('fr') && langs.includes('kling'), 'truncated + unknown resolved');
  assert.ok(tracks.length <= 16, 'cap 16');
  clearEnv();
});

// ---------- 14: junk fem token → subs empty, chain still delivers ----------
await t('junk fem token (empty subs) does not kill chain cards', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 1 } } } : { json: { sources: [], subtitles: [] } };
  planMovieChain();
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 3, 'chain cards intact');
  assert.ok(!r[0].meta.subtitles, 'no sub key when zero tracks');
  clearEnv();
});

// ---------- 15: pure helper pins ----------
await t('internals: parseHeight/parseSize/matchEpisode/resolveFemLang pins', async () => {
  const { parseHeight, parseSizeBytes, matchEpisodeFile, resolveFemLang } = __aetherInternals;
  assert.equal(parseHeight('4K'), 2160);
  assert.equal(parseHeight('1080p'), 1080);
  assert.equal(parseHeight('ORG'), undefined);
  assert.equal(parseSizeBytes('18.2 GB'), 18.2 * 1024 ** 3);
  assert.equal(parseSizeBytes(123456), 123456);
  assert.equal(parseSizeBytes('nonsense'), undefined);
  assert.ok(matchEpisodeFile('Show.S01E01.mkv', 1, 1));
  assert.ok(matchEpisodeFile('E01.mkv', 2, 1));
  assert.ok(!matchEpisodeFile('Show.S01E02.mkv', 1, 1));
  assert.ok(!matchEpisodeFile('E01.mkv', 2, 2));
  assert.equal(resolveFemLang('engli'), 'en');
  assert.equal(resolveFemLang('germa'), 'de');
  assert.equal(resolveFemLang('spani'), 'es');
  assert.equal(resolveFemLang('en-US'), 'en');
  assert.equal(resolveFemLang('kling'), 'kling');
  assert.equal(resolveFemLang(''), null);
});

// ---------- 16: addonConfig normalization admits febbox_ui_token ----------
{
  resetAll();
  const { createRequire } = await import('node:module');
  const req = createRequire('/home/z/my-project/phoenix-analysis/package.json');
  const ac = req('/home/z/my-project/phoenix-analysis/src/utils/addonConfig.cjs');
  const fnName = Object.keys(ac).find((k) => /normalize/i.test(k));
  const normalize = ac[fnName] ?? ac.default?.normalizeConfig ?? ac.default;
  const cfg = (typeof normalize === 'function')
    ? normalize({ febbox_ui_token: '  ui=abc123  ', source_aether: 'on' }, new Set(['aether']))
    : null;
  if (cfg) {
    if (String(cfg.febboxUiToken) === 'ui=abc123' && cfg.hasAny) { pass++; realLog(`ok ${pass} - addonConfig admits febbox_ui_token (trimmed)`); }
    else { fail++; realLog(`NOK - addonConfig febbox_ui_token: got ${JSON.stringify(cfg.febboxUiToken)}`); }
  } else { fail++; realLog('NOK - addonConfig normalize not located'); }
}

// ---------- 17: module API leg — app-class qualities → validated cards ----------
await t('module API leg: qualities → cards; gate2=200 → ALL cards measured direct (no headers)', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 49959 } } } : { json: { sources: [], subtitles: FEM_SUBS } };
  modulePlan = () => ({ code: 1, data: { list: [
    { real_quality: '4K', path: 'https://hls.shegu.net/99.m3u8?sign=mod4k&t=1', size_str: '9.6 GB', file_name: 'Dune.2160p.WEB-DL.HEVC.mkv' },
    { real_quality: 'ORG', path: 'https://usa7-as11.shegu.net/vip/p1/org_movie/x/movie.original.mkv?KEY1=A&KEY2=1', size_str: '18.2 GB', file_name: 'movie.original.mkv' },
  ] } });
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 2, 'both module cards validated through');
  assert.equal(r[0].meta.height, 2160, '4K first');
  assert.ok(!r[0].requestHeaders, 'hls card ships direct (gate 2 = 200)');
  assert.ok(!r[1].requestHeaders, 'ORG card ALSO ships direct when cookie-less probe passes — transport is measured, not format-assumed');
  assert.ok(r[1].meta.title.includes('Original'), 'ORG labeled');
  assert.ok(logs.some((l) => l.includes('module API: 2 qualities')), 'module leg logged');
  assert.ok(logs.some((l) => l.includes('validation: 2 → 2 playable cards (2 direct, 0 cookie-proxied)')), 'validation pass logged with transport split');
  clearEnv();
});

// ---------- 17b: transport classification — cookie-gated HLS rides /proxy ----------
await t('transport classified per measurement: cookie-gated HLS (gate2 403) rides requestHeaders → /proxy', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 49959 } } } : { json: {} };
  modulePlan = () => ({ code: 1, data: { list: [
    { real_quality: '4K', path: 'https://hls.shegu.net/gated.m3u8?sign=x', size_str: '9.6 GB', file_name: 'Dune.2160p.WEB-DL.HEVC.mkv' },
    { real_quality: 'ORG', path: 'https://usa7-as11.shegu.net/vip/p1/org_movie/x/movie.original.mkv?KEY1=A&KEY2=1', size_str: '18.2 GB', file_name: 'movie.original.mkv' },
  ] } });
  validationStatus = 200; // alive WITH the cookie (gate 1)
  validationDirectStatus = 403; // cookie-less denied — the 2026-10-21 re-lock class ('KEY7 and KEY8 are required')
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 2, 'gated cards kept — the cookie probe passed');
  assert.ok(r[0].requestHeaders && r[0].requestHeaders.Cookie === 'ui=t', 'gated HLS card rides the cookie for /proxy when cookie-less 403s');
  assert.ok(r[1].requestHeaders && r[1].requestHeaders.Cookie === 'ui=t', 'gated ORG card rides the cookie too — any format, per measurement');
  assert.ok(logs.some((l) => l.includes('(0 direct, 2 cookie-proxied)')), 'transport split logged');
  clearEnv();
});

// ---------- 18: validation drops 403s ----------
await t('validation drops 403 cards honestly', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 49959 } } } : { json: {} };
  modulePlan = () => ({ code: 1, data: { list: [
    { real_quality: '4K', path: 'https://hls.shegu.net/dead.m3u8?sign=x', size_str: '9 GB' },
    { real_quality: '1080p', path: 'https://hls.shegu.net/alive.m3u8?sign=y', size_str: '3 GB' },
  ] } });
  validationStatus = 403;
  const r = await mk().handleInternal(ctx(), 'movie', { id: '693134' });
  assert.equal(r.length, 0, 'all 403 → honest zero');
  assert.ok(logs.some((l) => l.includes('validation: 2 → 0')), 'validation drop logged');
  clearEnv();
});

// ---------- 19: module API failure → falls to share chain ----------
await t('module API gate message → falls to the share chain', async () => {
  process.env.FEBBOX_COOKIE = 'ui=t';
  fetchPlan = (u) => u.pathname.startsWith('/info/') ? { json: { tmdb: {}, superstream: { id: 4059 } } } : { json: {} };
  modulePlan = () => ({ code: 0, msg: 'Please upgrade the app to the latest version.' });
  planMovieChain();
  const r = await mk().handleInternal(ctx(), 'movie', { id: '27205' });
  assert.equal(r.length, 3, 'chain delivered after module gate');
  assert.ok(logs.some((l) => l.includes('module API: "Please upgrade')), 'gate message logged');
  clearEnv();
});

// ---------- 20: extractor passthrough keeps requestHeaders at result level ----------
await t('Aether extractor re-exposes requestHeaders (proxyHeaders wiring)', async () => {
  const { Aether: AetherExtractor } = await import('/home/z/my-project/phoenix-analysis/src/extractor/Aether.js');
  const ex = new AetherExtractor({ json: async () => ({}) }, console);
  const url = new URL('https://hls.shegu.net/1.m3u8?sign=a');
  const out = await ex.extractInternal({}, url, { sourceId: 'aether', requestHeaders: { Cookie: 'ui=tok' }, subtitles: [{ lang: 'en', url: 'x' }] });
  assert.equal(out.length, 1);
  assert.equal(out[0].requestHeaders.Cookie, 'ui=tok', 'requestHeaders at result level');
  assert.equal(out[0].format, 'hls');
  assert.equal(out[0].meta.sourceId, 'aether');
  assert.ok(out[0].meta.subtitles.length === 1, 'meta intact');
});

realLog(`\ntask303_aether_unit FINAL: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
