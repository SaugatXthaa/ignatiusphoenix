#!/usr/bin/env node
// Task 226b: render the user's exact templates on PROD against REAL prod
// cards (via /api/formatter-preview with samples from /debug/source) to find
// the token that blanks the description there.
const NAME = "{stream.resolution::=360p[\"🚒 360p LQ\"||\"\"]}\n{stream.resolution::=480p[\"🚒 480p LQ\"||\"\"]}{stream.resolution::=576p[\"🧯 576p SD\"||\"\"]}{stream.resolution::=720p[\"🕯️ 720p HD\"||\"\"]}{stream.resolution::=1080p[\"☄️ 1080p FHD\"||\"\"]}{stream.resolution::=1440p[\"💎 1440p QHD\"||\"\"]}{stream.resolution::=2160p[\"🔥 4K UHD\"||\"\"]}{stream.resolution::exists[\"\"||\"Unknown\"]} • {service.cached::istrue[\"⚡\"||\"🐦‍🔥\"]} ";
const DESC = "{stream.title::exists[\"🎬 {stream.title} \"||\"\"]}{stream.year::exists[\"({stream.year}) \"||\"\"]}{stream.formattedSeasons::exists[\"• {stream.formattedSeasons} \"||\"\"]}{stream.formattedEpisodes::exists[\"» {stream.formattedEpisodes} \"||\"\"]}\n{stream.quality::exists[\"📽️ {stream.quality} \"||\"\"]}{stream.encode::exists[\"🎞️ {stream.encode} \"||\"\"]}{stream.visualTags::exists[\"🔅 {stream.visualTags::join(' | ')} \"||\"\"]}{stream.bitDepth::exists[\"📈 {stream.bitDepth} \"||\"\"]}{stream.specialTags::exists[\"✨ {stream.specialTags} \"||\"\"]}\n{stream.audioTags::exists[\"🔈 {stream.audioTags::join(' | ')} \"||\"\"]}{stream.audioChannels::exists[\"🎶 {stream.audioChannels::join(' | ')} \"||\"\"]} {stream.languages::exists[\"🎧❯ {stream.languages::join(' | ')}\"||\"\"]}\n{stream.subtitles::exists[\"📝 Subtitles: {stream.subtitles::join(', ')}\"||\"🫣 No subtitles\"]}\n{stream.size::>0[\"📦 {stream.size::bytes2::replace('GiB','GB')::replace('MiB','MB')} \"||\"\"]}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{stream.bitrate::exists[\"~ {stream.bitrate::sbitrate::replace('Mbps','ᴹᵇᵖˢ')::replace('Kbps','ᴷᵇᵖˢ')} \"||\"\"]}\n{stream.seadexBest::istrue[\"★  ʙᴇsᴛ  ʀᴇʟᴇᴀsᴇ   \"||\"\"]}{stream.seadex::istrue::and::stream.seadexBest::isfalse[\"★  ᴀʟᴛ  ʀᴇʟᴇᴀsᴇ   \"||\"\"]}{stream.filename::~extended[\"★  ᴇxᴛᴇɴᴅᴇᴅ  ᴠᴇʀsɪᴏɴ   \"||\"\"]}{stream.filename::~director[\"★  ᴅɪʀᴇᴄᴛᴏʀ's  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~dc[\"★   ᴅɪʀᴇᴄᴛᴏʀ's   ᴄᴜᴛ   \"||\"\"]}{stream.filename::~theatrical[\"★  ᴛʜᴇᴀᴛʀɪᴄᴀʟ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~assembly[\"★  ᴀssᴇᴍʙʟʏ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~producers[\"★  ᴘʀᴏᴅᴜᴄᴇʀ's  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~ultimate[\"★  ᴜʟᴛɪᴍᴀᴛᴇ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~alternate[\"★  ᴀʟᴛᴇʀɴᴀᴛɪᴠᴇ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~complete[\"★  ᴄᴏᴍᴘʟᴇᴛᴇ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~special[\"★   sᴘᴇᴄɪᴀʟ   ᴇᴅɪᴛɪᴏɴ   \"||\"\"]}{stream.filename::~anniversary[\"★  ᴀɴɴɪᴠᴇʀsᴀʀʏ  ᴇᴅ.   \"||\"\"]}{stream.filename::~imax[\"★  ɪᴍᴀx  ᴇᴅɪᴛɪᴏɴ   \"||\"\"]}{stream.filename::~remastered[\"★  ʀᴇᴍᴀsᴛᴇʀᴇᴅ   \"||\"\"]}{stream.filename::~restored[\"★   ʀesᴛᴏʀᴇᴅ   ᴄᴜᴛ   \"||\"\"]}{stream.filename::~collectors[\"★  ᴄᴏʟʟᴇᴄᴛᴏʀ's  ᴇᴅ.   \"||\"\"]}{stream.filename::~unrated[\"★  ᴜɴʀᴀᴛᴇᴅ   \"||\"\"]}{stream.filename::~uncensored[\"★  ᴜɴᴄᴇɴsᴏʀᴇᴅ   \"||\"\"]}{stream.filename::~workprint[\"★  ᴡᴏʀᴋᴘʀɪɴᴛ   \"||\"\"]}{stream.filename::~preview[\"★  ᴘʀᴇᴠɪᴇᴡ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~festival[\"★  ғᴇsᴛɪᴠᴀʟ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~tv[\"★  ᴛᴠ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~international[\"★  ɪɴᴛᴇʀɴᴀᴛɪᴏɴᴀʟ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~us[\"★  ᴜ.s.  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~european[\"★  ᴇᴜʀᴏᴘᴇᴀɴ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~japanese[\"✦  ᴊᴀᴘᴀɴᴇsᴇ  ᴄᴜᴛ   \"||\"\"]}{?🎭 {stream.network}?}{stream.type::=debrid[\"⚡Cloud\"||\"\"]}{stream.type::=usenet[\"📡 USENET\"||\"\"]}\n🛰️ Source {stream.source} {stream.subsource::exists[\"{stream.subsource} \"||\"\"]}";

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const sources = ['watchseries', 'vidsrcsbs', 'vixsrc', 'necro', 'animeflix', 'anibd', 'hdhub4uv2', 'nikastream'];

const samples = [];
for (const id of sources) {
  try {
    const r = await fetch(`${PROD}/debug/source/${id}?type=series&id=${encodeURIComponent('tmdb:37854:1:1')}`, { signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    for (const card of (j.results || []).slice(0, 2)) {
      samples.push({
        label: id,
        url: card.url || 'https://card.example/stream',
        meta: card.meta || {},
        stream: { name: card.name || 'native', title: card.title || '' },
      });
    }
  } catch (e) { console.error(id, 'probe fail:', String(e).slice(0, 80)); }
}
console.log('samples collected:', samples.length);
if (!samples.length) process.exit(1);

const pr = await fetch(`${PROD}/api/formatter-preview`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: NAME, description: DESC, samples }),
  signal: AbortSignal.timeout(30000),
});
const pj = await pr.json();
console.log('preview ok:', pj.ok, '| samples rendered:', (pj.samples || []).length);
for (const s of (pj.samples || [])) {
  console.log('---', s.label);
  console.log('  name:', JSON.stringify((s.name || '').slice(0, 50)));
  console.log('  desc len:', (s.description || '').length);
  console.log('  desc tail:', JSON.stringify((s.description || '').slice(-80)));
  if (s.error) console.log('  ERROR:', s.error);
}
