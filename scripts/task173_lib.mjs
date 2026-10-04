// Task 173 — full chain on fresh titles (got, fingerprint-consistent)
import { got } from '../node_modules/got/dist/source/index.js';
import { solveChallenge } from './task173_solver.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE_HDRS = {
  'user-agent': UA,
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};
const sol = await solveChallenge();

async function mget(url, extra = {}) {
  const r = await got(url, {
    headers: { ...BASE_HDRS, cookie: sol.cookie, ...extra },
    throwHttpErrors: false, followRedirect: true, timeout: { request: 25000 },
  });
  return { status: r.statusCode, body: r.body, headers: r.headers };
}
const decodeSnap = (s) => s.replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');

// ---- slug from TMDB-ish title (caller passes title slug) ----
export async function getEmbeds(slugPath) {
  const mv = await mget('https://multishows.top/' + slugPath);
  const snap = [...mv.body.matchAll(/wire:snapshot="([^"]+)"/g)].map(m => decodeSnap(m[1]));
  const wc = snap.find(s => s.includes('watch-component'));
  if (!wc) return { embeds: [], err: 'no watch-component (len=' + mv.body.length + ')' };
  const j = JSON.parse(wc);
  const groups = j.data.videos?.[0] || [];
  const vids = groups.map(g => (Array.isArray(g) ? g[0] : g)).filter(v => v && v.link);
  return { embeds: vids.map(v => ({ label: v.label, type: v.type, link: v.link })), post: j.data.listing };
}

export async function resolveEmbed(embedUrl, referer = 'https://multishows.top/') {
  const eb = await mget(embedUrl, { referer });
  const b = eb.body;
  const innerIframe = b.match(/<iframe[^>]*src="(https?:\/\/[^"]+)"/)?.[1];
  const innerSource = b.match(/<source[^>]*src="(https?:\/\/[^"]+)"/)?.[1];
  const out = { iframe: innerIframe, source: innerSource };
  if (innerIframe) {
    const gm = innerIframe.match(/gdmirrorbot\.nl\/embed\/([a-z0-9]+)/i);
    const sm = innerIframe.match(/strmup\.to\/([A-Za-z0-9]+)/);
    if (gm) out.gdmirrorbotSid = gm[1];
    if (sm) out.strmupCode = sm[1];
  }
  if (innerSource) {
    const pd = innerSource.match(/pixeldrain\.(?:dev|com)\/api\/file\/([A-Za-z0-9]+)/);
    if (pd) out.pixeldrainId = pd[1];
    out.directSource = innerSource;
  }
  return out;
}

export async function gdmirrorbotData(sid) {
  const ff = await mget('https://filesforever.link/embed/' + sid, { referer: 'https://multishows.top/' });
  const api = await got('https://filesforever.link/embedhelper2.php', {
    method: 'POST', form: { sid, UserFavSite: 'multishows.top', currentDomain: 'multishows.top' },
    headers: { 'user-agent': UA, referer: 'https://filesforever.link/embed/' + sid, origin: 'https://filesforever.link' },
    throwHttpErrors: false, timeout: { request: 20000 },
  });
  try {
    const data = JSON.parse(api.body);
    if (data.mresult) data.hostCodes = JSON.parse(Buffer.from(data.mresult, 'base64').toString('utf8'));
    return data;
  } catch { return { err: 'non-json', body: String(api.body).slice(0, 200) }; }
}

export async function hostProbe(base, code) {
  const out = {};
  for (const ep of ['info', 'video']) {
    try {
      const r = await got(base + '/api/v1/' + ep + '?id=' + code, {
        headers: { 'user-agent': UA, referer: base + '/', accept: 'application/json' },
        throwHttpErrors: false, timeout: { request: 15000 },
      });
      out[ep] = { status: r.statusCode, len: r.body.length, head: String(r.body).slice(0, 100) };
    } catch (e) { out[ep] = { err: e.message.slice(0, 70) }; }
  }
  return out;
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const slug = process.argv[2] || 'movie/frankenstein';
  const { embeds, err } = await getEmbeds(slug);
  console.log('EMBEDS for ' + slug + ':', err || JSON.stringify(embeds, null, 1));
  for (const e of embeds) {
    const r = await resolveEmbed(e.link);
    console.log('\n-> ' + e.label + ' (' + e.type + ') ' + e.link);
    console.log('   ', JSON.stringify(r));
    if (r.gdmirrorbotSid) {
      const gd = await gdmirrorbotData(r.gdmirrorbotSid);
      console.log('    mirrorbot hosts:', JSON.stringify(gd.hostCodes || gd), gd.domain_blocked ? '(DOMAIN BLOCKED)' : '');
      for (const [hk, info] of Object.entries(gd.sources || {})) {
        const code = gd.hostCodes?.[hk];
        const base = (info.siteUrl || '').replace('/#', '').replace(/\/$/, '');
        if (!code || !base) continue;
        const pr = await hostProbe(base, code);
        console.log('    ', info.friendlyName, base, 'code=' + code, JSON.stringify(pr));
      }
    }
  }
}
