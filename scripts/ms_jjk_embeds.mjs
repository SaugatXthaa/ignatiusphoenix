import { msFetch } from '../src/source/MultiShows.js';
for (const id of [19548, 19955, 19956]) {
  const r = await msFetch(`/embed/${id}`, { headers: { Accept: '*/*' } });
  const src = (r.body.match(/<source\s+src="([^"]+)"/) || [])[1];
  const iframe = (r.body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  console.log(`embed/${id}:`, r.status, 'src:', src ? src.slice(0, 70) : '-', 'iframe:', iframe ? iframe.slice(0, 70) : '-', 'upcoming:', r.body.includes('video will be added soon'));
}
