// Task 226b: reproduce the user's blank-description formatter failure.
// Renders their EXACT saved templates against a real One Piece S1E1 card
// meta (grabbed from a local /debug/source probe) and reports which token
// stays unrendered (the UNRENDERED_TOKEN fallback trigger).
const zlib = require('zlib');
const path = require('path');
process.chdir(path.join(__dirname, '..'));
const formatter = require('../src/utils/formatter.cjs');

// user's saved templates (decoded from their giant URL, exact bytes)
const NAME = "{stream.resolution::=360p[\"🚒 360p LQ\"||\"\"]}\n{stream.resolution::=480p[\"🚒 480p LQ\"||\"\"]}{stream.resolution::=576p[\"🧯 576p SD\"||\"\"]}{stream.resolution::=720p[\"🕯️ 720p HD\"||\"\"]}{stream.resolution::=1080p[\"☄️ 1080p FHD\"||\"\"]}{stream.resolution::=1440p[\"💎 1440p QHD\"||\"\"]}{stream.resolution::=2160p[\"🔥 4K UHD\"||\"\"]}{stream.resolution::exists[\"\"||\"Unknown\"]} • {service.cached::istrue[\"⚡\"||\"🐦‍🔥\"]} ";
const DESC = "{stream.title::exists[\"🎬 {stream.title} \"||\"\"]}{stream.year::exists[\"({stream.year}) \"||\"\"]}{stream.formattedSeasons::exists[\"• {stream.formattedSeasons} \"||\"\"]}{stream.formattedEpisodes::exists[\"» {stream.formattedEpisodes} \"||\"\"]}{stream.formattedEpisodes::exists[\"» {stream.formattedEpisodes} \"||\"\"]}\n{stream.quality::exists[\"📽️ {stream.quality} \"||\"\"]}{stream.encode::exists[\"🎞️ {stream.encode} \"||\"\"]}{stream.visualTags::exists[\"🔅 {stream.visualTags::join(' | ')} \"||\"\"]}{stream.bitDepth::exists[\"📈 {stream.bitDepth} \"||\"\"]}{stream.specialTags::exists[\"✨ {stream.specialTags} \"||\"\"]}\n{stream.audioTags::exists[\"🔈 {stream.audioTags::join(' | ')} \"||\"\"]}{stream.audioChannels::exists[\"🎶 {stream.audioChannels::join(' | ')} \"||\"\"]} {stream.languages::exists[\"🎧❯ {stream.languages::join(' | ')}\"||\"\"]}\n{stream.subtitles::exists[\"📝 Subtitles: {stream.subtitles::join(', ')}\"||\"🫣 No subtitles\"]}\n{stream.size::>0[\"📦 {stream.size::bytes2::replace('GiB','GB')::replace('MiB','MB')} \"||\"\"]}{stream.duration::>0[\"⏱️ {stream.duration::time} \"||\"\"]}{stream.bitrate::exists[\"~ {stream.bitrate::sbitrate::replace('Mbps','ᴹᵇᵖˢ')::replace('Kbps','ᴷᵇᵖˢ')} \"||\"\"]}\n{stream.seadexBest::istrue[\"★  ʙᴇsᴛ  ʀᴇʟᴇᴀsᴇ   \"||\"\"]}{stream.seadex::istrue::and::stream.seadexBest::isfalse[\"★  ᴀʟᴛ  ʀᴇʟᴇᴀsᴇ   \"||\"\"]}{stream.filename::~extended[\"★  ᴇxᴛᴇɴᴅᴇᴅ  ᴠᴇʀsɪᴏɴ   \"||\"\"]}{stream.filename::~director[\"★  ᴅɪʀᴇᴄᴛᴏʀ's  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~dc[\"★   ᴅɪʀᴇᴄᴛᴏʀ's   ᴄᴜᴛ   \"||\"\"]}{stream.filename::~theatrical[\"★  ᴛʜᴇᴀᴛʀɪᴄᴀʟ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~assembly[\"★  ᴀssᴇᴍʙʟʏ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~producers[\"★  ᴘʀᴏᴅᴜᴄᴇʀ's  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~ultimate[\"★  ᴜʟᴛɪᴍᴀᴛᴇ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~alternate[\"★  ᴀʟᴛᴇʀɴᴀᴛɪᴠᴇ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~complete[\"★  ᴄᴏᴍᴘʟᴇᴛᴇ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~special[\"★   sᴘᴇᴄɪᴀʟ   ᴇᴅɪᴛɪᴏɴ   \"||\"\"]}{stream.filename::~anniversary[\"★  ᴀɴɴɪᴠᴇʀsᴀʀʏ  ᴇᴅ.   \"||\"\"]}{stream.filename::~imax[\"★  ɪᴍᴀx  ᴇᴅɪᴛɪᴏɴ   \"||\"\"]}{stream.filename::~remastered[\"★  ʀᴇᴍᴀsᴛᴇʀᴇᴅ   \"||\"\"]}{stream.filename::~restored[\"★   ʀesᴛᴏʀᴇᴅ   ᴄᴜᴛ   \"||\"\"]}{stream.filename::~collectors[\"★  ᴄᴏʟʟᴇᴄᴛᴏʀ's  ᴇᴅ.   \"||\"\"]}{stream.filename::~unrated[\"★  ᴜɴʀᴀᴛᴇᴅ   \"||\"\"]}{stream.filename::~uncensored[\"★  ᴜɴᴄᴇɴsᴏʀᴇᴅ   \"||\"\"]}{stream.filename::~workprint[\"★  ᴡᴏʀᴋᴘʀɪɴᴛ   \"||\"\"]}{stream.filename::~preview[\"★  ᴘʀᴇᴠɪᴇᴡ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~festival[\"★  ғᴇsᴛɪᴠᴀʟ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~tv[\"★  ᴛᴠ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~international[\"★  ɪɴᴛᴇʀɴᴀᴛɪᴏɴᴀʟ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~us[\"★  ᴜ.s.  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~european[\"★  ᴇᴜʀᴏᴘᴇᴀɴ  ᴄᴜᴛ   \"||\"\"]}{stream.filename::~japanese[\"✦  ᴊᴀᴘᴀɴᴇsᴇ  ᴄᴜᴛ   \"||\"\"]}{?🎭 {stream.network}?}{stream.type::=debrid[\"⚡Cloud\"||\"\"]}{stream.type::=usenet[\"📡 USENET\"||\"\"]}\n🛰️ Source {stream.source} {stream.subsource::exists[\"{stream.subsource} \"||\"\"]}";

async function main() {
  // Grab a REAL card meta from the local server's debug probe (watchseries ships fast).
  const r = await fetch('http://localhost:7100/debug/source/watchseries?type=series&id=tmdb%3A37854%3A1%3A1', { signal: AbortSignal.timeout(60000) });
  const j = await r.json();
  const results = j.results || [];
  console.log('probe cards:', results.length);
  if (!results.length) { console.log('no cards to test with'); return; }
  for (const card of results.slice(0, 6)) {
    const meta = card.meta || card;
    const out = formatter.formatStream({
      nameTemplate: NAME,
      descriptionTemplate: DESC,
      meta,
      stream: { name: card.name || 'native', title: card.title || '' },
      addonName: 'PhoeniX',
      config: {},
      requestId: 'tmdb:37854:1:1',
      requestType: 'series',
      requestSeason: 1,
      requestEpisode: 1,
      url: card.url || 'https://example.com/file.mkv',
    });
    console.log('---');
    console.log('meta.source:', meta.source || meta.sourceId, '| filename:', (meta.filename || '').slice(0, 50));
    console.log('NAME out:', JSON.stringify((out.name || '').slice(0, 60)));
    console.log('DESC len:', (out.description || '').length, '| last 60:', JSON.stringify((out.description || '').slice(-60)));
    if (!out.description) {
      // re-render with inlineErrors to surface the unrendered token
      const dbg = formatter.formatStream({
        nameTemplate: NAME, descriptionTemplate: DESC, meta,
        stream: { name: card.name || 'native', title: card.title || '' },
        addonName: 'PhoeniX', config: {}, requestId: 'tmdb:37854:1:1', requestType: 'series',
        requestSeason: 1, requestEpisode: 1, url: card.url || 'https://example.com/file.mkv',
        inlineErrors: true,
      });
      console.log('INLINE desc:', JSON.stringify((dbg.description || '').slice(0, 400)));
    }
  }
}
main().catch(e => { console.error('probe failed:', e.message); process.exit(1); });
