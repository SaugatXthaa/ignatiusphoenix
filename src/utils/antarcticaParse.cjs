// src/utils/antarcticaParse.cjs — Task 491
//
// CANONICAL Antarctica name-parsing / quality-ranking utilities, ported from
// the owner's UPDATED source package (upload/antarctica-source.zip,
// lib/http-streams/utils/pixeldrain.js — the 2026-11-08 bug-fix & 4K/remux
// revision). One copy shared by src/source/Antarctica.js (ESM, via
// createRequire), antarcticaLibrary.cjs and antarcticaHarvest.cjs so the
// parsing laws can never drift between the lanes.
//
// Verified live during the Task-491 feasibility pass (scripts/task491_*.py):
//   • list API  GET /api/list/{id}        (anonymous, 200)
//   • Cinemeta  /catalog/{type}/top/search={q}.json  (200, metas[])
//
// PORTED LAWS (each traced to the upstream file):
//   • parseQualityFromName        — 2160p/4k/uhd → '2160p' ladder
//   • parseQualityTagsFromName    — Remux / HDR10+ / DV / HDR / Atmos /
//                                   Lossless premium tags for the badge
//   • qualityRank + sortByQuality — 4K/remux-first ordering. Resolution tier
//                                   (2160p=4 … 360p=0.5) + Remux +2 /
//                                   HDR10+|DV +1 / HDR +0.5 + bitrate proxy
//                                   from file size (log scale, capped +1).
//                                   Applied BEFORE any cap slice so premium
//                                   entries always survive truncation.
//   • parseSeasonEpisodeFromName  — THE CRITICAL UPSTREAM FIX: bracketed
//                                   absolute episodes now accept 1–4 digits
//                                   (One Piece is past ep 1100; the old 3-digit
//                                   cap made [1000] files match ANY episode of
//                                   a bound series), year-like numbers
//                                   (1900–2099) are rejected, bare resolution
//                                   numbers are rejected, and the standalone
//                                   "Wano 54 [480p]" suffix form is parsed.
//   • detectLanguagesFromName     — wider map (en/eng sub+dub needles, kdrama
//                                   and indian-language coverage)
//   • isJunkStreamName            — button-label/boilerplate filter
//                                   ("Download 🇯🇵", "Click Here To Download")
//   • formatBytes                 — badge size rendering

const crypto = require('crypto');

const RES_RANK = { '2160p': 4, '1440p': 3.5, '1080p': 3, '720p': 2, '540p': 1.5, '480p': 1, '360p': 0.5 };

function parseQualityFromName(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('2160p') || n.includes('4k') || n.includes('uhd')) return '2160p';
  if (n.includes('1440p')) return '1440p';
  if (n.includes('1080p')) return '1080p';
  if (n.includes('720p')) return '720p';
  if (n.includes('540p')) return '540p';
  if (n.includes('480p')) return '480p';
  if (n.includes('360p')) return '360p';
  return null;
}

function parseQualityTagsFromName(name) {
  const n = String(name || '').toLowerCase();
  const tags = [];
  if (n.includes('remux')) tags.push('Remux');
  if (n.includes('hdr10+') || n.includes('hdr10plus') || n.includes('hdr10 plus')) tags.push('HDR10+');
  if (n.includes('dolby vision') || /\bdv\b/.test(n)) tags.push('DV');
  if (n.includes('hdr') && !tags.some((t) => t.startsWith('HDR'))) tags.push('HDR');
  if (n.includes('atmos')) tags.push('Atmos');
  if (n.includes('truehd') || n.includes('dts-hd') || n.includes('dts:x') || n.includes('dts x') || n.includes('lossless')) tags.push('Lossless');
  return tags;
}

/**
 * Quality ranking for 4K/remux-first output (upstream law, verbatim math):
 * resolution tier + premium tags + bitrate proxy from size. Higher = better.
 */
function qualityRank(file) {
  const quality = file.quality || parseQualityFromName(file.name) || null;
  const tags = parseQualityTagsFromName(file.name || file.quality || '');
  let score = RES_RANK[quality] || 0;
  if (tags.includes('Remux')) score += 2;
  else if (tags.includes('HDR10+') || tags.includes('DV')) score += 1;
  else if (tags.includes('HDR')) score += 0.5;
  const size = Number(file.size) || 0;
  if (size > 0) score += Math.min(1, Math.log10(size / 1e9 + 1) / 2);
  return score;
}

/** Sort files best-quality-first (4K remux → 4K HDR → 1080p …, size via the rank). */
function sortByQuality(files) {
  return (Array.isArray(files) ? files : []).slice().sort((a, b) => qualityRank(b) - qualityRank(a));
}

function detectLanguagesFromName(name) {
  const n = String(name || '').toLowerCase();
  const langs = [];
  const map = [
    ['multi', 'multi'], ['dual', 'multi audio'], ['hindi', 'hindi'], ['tamil', 'tamil'],
    ['telugu', 'telugu'], ['malayalam', 'malayalam'], ['kannada', 'kannada'],
    ['english', 'english'], ['eng sub', 'english'], ['en sub', 'english'],
    ['eng dub', 'english dub'], ['en dub', 'english dub'],
    ['tamilsub', 'tamil'],
    ['japanese', 'japanese'], ['korean', 'korean'], ['spanish', 'spanish'],
    ['french', 'french'], ['german', 'german'], ['italian', 'italian'],
    ['portuguese', 'portuguese'], ['russian', 'russian'], ['arabic', 'arabic'],
    ['chinese', 'chinese'], ['polish', 'polish'], ['vietnamese', 'vietnamese'],
    ['thai', 'thai'], ['indonesian', 'indonesian'], ['malay', 'malay'],
  ];
  for (const [needle, lang] of map) {
    if (n.includes(needle) && !langs.includes(lang)) langs.push(lang);
  }
  return langs;
}

function parseSeasonEpisodeFromName(name) {
  const n = String(name || '');
  let m = n.match(/S(\d{1,2})\s*[.\-_ ]?\s*E(?:P)?(\d{1,3})/i);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = n.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = n.match(/Season\s*(\d{1,2})\s*Episode\s*(\d{1,3})/i);
  if (m) return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
  m = n.match(/\bE(?:P)?(\d{1,3})\b/i);
  if (m) return { season: null, episode: parseInt(m[1], 10) };
  // Task 502 (upstream 2026-11-09 revision): bare "Episodes NN" /
  // "Episode NN" name form — release packs that label files this way parse
  // with no season (the same season:null shape as the bare-EP branch).
  // Deliberate local widening of the upstream regex (\s* → [.\-_ ]*): release
  // names in this ecosystem are dot-separated ("Show.Episodes.5.mkv") and the
  // upstream's whitespace-only form would never match them — the same
  // dot-aware law the S×E branch above already carries.
  m = n.match(/\bEpisodes?[.\-_ ]*(\d{1,3})\b/i);
  if (m) return { season: null, episode: parseInt(m[1], 10) };
  // Bracketed absolute episode numbers — "[One Pace][3-5]", "[1000]",
  // "[1001-1002]". 1–4 digits; year-like numbers (1900–2099) rejected;
  // hash/quality brackets ([2A8F5846], [480p], [En Sub]) can't match (they
  // carry non-digit characters). THE upstream critical fix (anime eps > 99).
  m = n.match(/\[(\d{1,4})(?:-(\d{1,4}))?\]/);
  if (m) {
    const num = parseInt(m[1], 10);
    const looksLikeYear = num >= 1900 && num <= 2099;
    if (num >= 1 && num <= 2999 && !looksLikeYear) {
      return { season: null, episode: num, episodeEnd: m[2] ? parseInt(m[2], 10) : null };
    }
  }
  // Standalone suffix: "Romance Dawn 01 [" / "Ep 12 (" — 2-3 digit number in
  // front of a bracket/paren. Years can't fit \d{2,3}; bare resolution
  // numbers ("BluRay 720 [") are rejected.
  m = n.match(/\s(\d{2,3})\s*(?:\[|\()/);
  if (m && !['360', '480', '540', '720'].includes(m[1])) {
    const ep = parseInt(m[1], 10);
    if (ep >= 1 && ep <= 999) return { season: null, episode: ep };
  }
  return { season: null, episode: null };
}

// Site-button / boilerplate labels some sources emit as stream "names"
// ("Download 🇯🇵", "Click Here To Download [490MB]", …). They carry no release
// information and would pollute the index with unusable titles (upstream
// bug-fix #5: 90 polluted rows had to be repaired).
const JUNK_NAME_RE = /^(?:click\s*here|download|join|telegram|how\s*to\s*download|instant\s*download|watch|read\s*online|report|request)\b/i;

function isJunkStreamName(name) {
  const n = String(name || '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim();
  return n.length < 5 || JUNK_NAME_RE.test(n) || !/[a-z0-9]/i.test(n);
}

function formatBytes(bytes) {
  if (!bytes || Number.isNaN(Number(bytes))) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = Number(bytes);
  let i = 0;
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
  return `${val.toFixed(val >= 100 || i === 0 ? 0 : 1)}${units[i]}`;
}

/** Deterministic primary key for url-based (non-file-id) index records. */
function urlRecordId(url) {
  return 'rs:' + crypto.createHash('md5').update(String(url)).digest('hex').slice(0, 24);
}

// ─── Task 492 (BF4): canonical pixeldrain LIST-REF parse ───
// The updated package's parsePixeldrainUrl law, list-shaped: accepts bare ids,
// pixeldrain.<tld>/l/{id} AND pixeldrain.<tld>/api/list/{id}. The old lanes
// only matched /l/ urls, so an /api/list/{id} env entry passed the WHOLE url
// string as a list id (API 404 — the exact upstream BF4 bug). Returns null
// when the entry is not a list ref (e.g. it is a /u/ or /api/file/ FILE url).
function parsePixeldrainListRef(entry) {
  const raw = String(entry || '').trim();
  if (!raw) return null;
  const m = raw.match(/pixeldrain\.[a-z]+\/(?:l|api\/list)\/([A-Za-z0-9]+)/i);
  if (m) return m[1];
  if (/^[A-Za-z0-9]{4,16}$/.test(raw)) return raw;
  return null;
}

function normalizeTitle(title) {
  if (!title) return '';
  return String(title)
    .toLowerCase()
    .replace(/[''"'']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = {
  RES_RANK,
  parseQualityFromName,
  parseQualityTagsFromName,
  qualityRank,
  sortByQuality,
  detectLanguagesFromName,
  parseSeasonEpisodeFromName,
  isJunkStreamName,
  formatBytes,
  urlRecordId,
  normalizeTitle,
  parsePixeldrainListRef,
};
