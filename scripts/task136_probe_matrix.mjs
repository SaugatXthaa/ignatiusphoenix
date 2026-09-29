// Task 136 — pre-matrix probes: pin exact engine behavior before assertions.
import { renderTemplate } from '../src/utils/formatter.cjs';

const vals = {
  'stream.quality': 'BluRay',
  'stream.filename': 'file.mkv',
  'stream.languages': ['English'],
  'user.languages': ['English'],
  'user.subtitles': ['English'],
  'stream.audioTracks': [{ lang: 'English', tag: 'TrueHD', channels: '7.1', forced: false }],
  'stream.subtitleTracks': [{ lang: 'English', title: 'SDH', hearingImpaired: true, forced: false }],
};

const probes = [
  "{stream.audioTracks::where('lang={user.languages}')::pluck('lang')::join(',')}",
  "{stream.audioTracks::where('lang=English')::pluck('lang')::join(',')}",
  "{stream.audioTracks::pluck('lang')::join(',')}",
  `{stream.audioTracks::where('lang')::exists["Y"||"N"]}`,
  `{stream.subtitleTracks::where('hearingImpaired')::exists["CC"||""]}`,
  '{stream.audioTracks::length}',
  '{stream.quality}|{stream.filename::bytes}',
  '{stream.filename::bytes}',
  "{stream.audioTracks::where('lang={user.languages}')::exists[\"M\"||\"N\"]}",
  "{stream.subtitleTracks::where('lang={user.subtitles}','!forced')::exists[\"S\"||\"N\"]}",
];

for (const p of probes) console.log(JSON.stringify(p), '=>', JSON.stringify(renderTemplate(p, vals)));
