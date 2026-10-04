import fs from 'fs';
const html = fs.readFileSync('/tmp/ms_movie_superman.html', 'utf8');
// server / player related markup
for (const pat of ['data-id', 'server', 'embed', 'iframe', 'api', 'ajax', 'axios', 'fetch(', 'videoLink', 'watch', 'player', 'tmdb']) {
  const ms = [...html.matchAll(new RegExp('.{70}' + pat + '.{110}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
  console.log(`=== ${pat} (${ms.length}) ===`);
  [...new Set(ms)].slice(0, 4).forEach(x => console.log(' ', x.slice(0, 165)));
}
