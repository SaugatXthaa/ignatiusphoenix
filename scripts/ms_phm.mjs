import { createRequire } from 'module';
const provider = createRequire('/home/z/my-project/phoenix-analysis/src/nuvio/')('./multishows.cjs');
const t0 = Date.now();
const s = await provider.getStreams(JSON.stringify({ name: 'Project Hail Mary', year: '2026' }), 'movie', null, null);
console.log(`provider returned ${s.length} stream(s) in ${Date.now() - t0}ms`);
for (const x of s.slice(0, 6)) console.log(`- [${x.quality}] ${x.name} | audio:${(x.audioTracks||[]).join(',')} | subs:${(x.subtitles||[]).length}`);
