// Task 136 — probe 2: reference support in in()/keep()/remove() + where-mix forms.
import { renderTemplate } from '../src/utils/formatter.cjs';

const vals = {
  'stream.languages': ['English', 'German'],
  'stream.audioTags': ['Atmos', 'DD+'],
  'stream.quality': 'BluRay',
  'user.languages': ['English'],
  'user.audioTags': ['Atmos'],
  'service.id': 'realdebrid',
  'stream.audioTracks': [{ lang: 'English', tag: 'TrueHD', channels: '7.1' }],
};

const probes = [
  // docs examples, verbatim
  "{stream.audioTags::keep({user.audioTags})::join(', ')}",
  "{stream.languages::remove({user.languages})::join(', ')}",
  `{stream.languages::in({user.languages})["⭐"||""]}`,
  `{service.id::in('realdebrid','torbox')["🟩"||"⬜"]}`,
  "{stream.audioTracks::where('lang={user.languages}')::pluck('lang')::languageEmoji::join('')}",
  // mixed literal + reference (docs: "References mix with literals, in both forms")
  "{stream.languages::where('x')}",
  "{stream.audioTracks::where('lang={user.languages}|German')::pluck('lang')::join(',')}",
  `{stream.languages::in('klingon',{user.languages})["Y"||"N"]}`,
];

for (const p of probes) console.log(JSON.stringify(p), '=>', JSON.stringify(renderTemplate(p, vals)));
