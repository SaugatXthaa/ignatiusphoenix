import { msGet } from './ms_client2.mjs';
const slugs = ['sousou-no-frieren', 'frieren-beyond-journeys-end', 'frieren', 'sousou-no-frieren-season-1', 'frieren-beyond-journeys-end-tv'];
for (const s of slugs) {
  const r = await msGet(`/tv-show/${s}`);
  const ok = r.status === 200 && !r.body.includes('404') && !r.body.includes('Not Found');
  console.log(`/tv-show/${s} → ${r.status} ${ok ? 'len=' + r.body.length : ''}`);
  if (ok && r.body.length > 50000) {
    const t = (r.body.match(/<title>([^<]*)<\/title>/) || [])[1]?.trim();
    console.log('  title:', t?.slice(0, 80));
    require?.raw === undefined && null;
    const fs = await import('fs');
    fs.writeFileSync('/tmp/ms_frieren.html', r.body);
    break;
  }
}
