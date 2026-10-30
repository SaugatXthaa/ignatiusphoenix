// Task 165: pixeldrain class matrix — which hosts/endpoints 403 from which egress
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IDS = ['negn6f', '9XEEpY9K']; // from the live moviesdrive bridge page

const probe = async (url, range) => {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 9000);
  try {
    const r = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': UA, ...(range ? { Range: range } : {}) },
      signal: ac.signal, redirect: 'follow',
    });
    try { await r.body?.cancel(); } catch {}
    return `${r.status} ct=${(r.headers.get('content-type') || '-').slice(0, 28)} cd=${(r.headers.get('content-disposition') || '-').slice(0, 40)} cr=${r.headers.get('content-range') || '-'} len=${r.headers.get('content-length') || '-'}`;
  } catch (e) {
    return `ERR ${String(e?.message || e).slice(0, 40)}`;
  } finally { clearTimeout(timer); }
};

const bodyProbe = async (url) => {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 9000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-2047' }, signal: ac.signal });
    let b = '';
    const reader = r.body.getReader();
    try { const { value } = await reader.read(); b = Buffer.from(value || []).toString('utf8').slice(0, 200); } catch {}
    try { await reader.cancel(); } catch {}
    return `${r.status} body=${b.replace(/\n/g, ' ').slice(0, 120)}`;
  } catch (e) {
    return `ERR ${String(e?.message || e).slice(0, 40)}`;
  } finally { clearTimeout(timer); }
};

for (const id of IDS) {
  console.log(`\n=== id ${id} ===`);
  console.log('info(dev):   ', await probe(`https://pixeldrain.dev/api/file/${id}/info`));
  console.log('dl(dev):     ', await probe(`https://pixeldrain.dev/api/file/${id}?download`));
  console.log('dl(dev):     ', await probe(`https://pixeldrain.dev/api/file/${id}?download`, 'bytes=0-1023'));
  console.log('dl(com):     ', await probe(`https://pixeldrain.com/api/file/${id}?download`));
  console.log('page(dev):   ', await probe(`https://pixeldrain.dev/u/${id}`));
  console.log('403 body:    ', await bodyProbe(`https://pixeldrain.dev/api/file/${id}?download`));
}
