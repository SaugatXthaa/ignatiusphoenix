import { msGet } from './ms_client3.mjs';
import fs from 'fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
for (const [id, label] of [[20006, 'MultiServer-BluRay'], [20007, 'Strmup-BluRay'], [20025, 'MultiServer-WebDL'], [20026, 'Strmup-WebDL'], [22352, '4K-HEVC'], [22353, '4K-DoVi'], [22354, 'Tryl']]) {
  const r = await msGet(`/embed/${id}`, { headers: { accept: '*/*' } });
  const body = r.body;
  const src = (body.match(/<source\s+src="([^"]+)"/) || [])[1];
  const iframe = (body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  const upcoming = body.includes('video will be added soon') || body.includes('Upcoming');
  const sub = (body.match(/<track[^>]*src="([^"]+)"/) || [])[1];
  console.log(`[${id}] ${label}: ${r.status} src=${src ? src.slice(0, 90) : '-'} iframe=${iframe ? iframe.slice(0, 70) : '-'} upcoming=${upcoming} track=${sub ? sub.slice(0, 60) : '-'}`);
  if (r.status === 200 && body.length > 5000) fs.writeFileSync(`/tmp/ms_tb_${id}.html`, body);
  await sleep(1500);
}
