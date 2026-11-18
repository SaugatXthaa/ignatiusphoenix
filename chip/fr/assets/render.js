/* FR-INTEGRATION (Task 594) — the Stream Badge on-demand renderer.
   The app keeps saved style packs and per-badge designs as small DEFINITIONS and asks this
   page for the rendered PNGs (memory-only data URIs — nothing is stored). The drawing code
   below is the vendored FR code itself: label()/iconImg()/drawBadge() from fr/assets/stylepack.js
   and the quantized-PNG encoder from the same file, byte-identical in behaviour so a saved
   pack re-renders exactly what the studio's Download ZIP would have produced. */
(() => {
'use strict';
const CAT = window.CAT, LB = window.LBL, FRD = window.FRD;
const byId = Object.fromEntries((CAT ? CAT.badges : []).map(b => [b.id, b]));
const $ = s => document.querySelector(s);

/* ---------- labels — verbatim behaviour from stylepack.js ---------- */
function baseLabel(id) {
  const g = LB.b;
  if (g[id]) { const [eb, main, sub, ic] = g[id]; return { eb, main, sub, ic }; }
  if (id.endsWith('-1l') && g[id.slice(0, -3)]) { const b = g[id.slice(0, -3)]; return { eb: '', main: (b[0] ? b[0] + ' ' : '') + b[1], sub: b[2], ic: b[3] }; }
  if (id.endsWith('-code') && g[id.slice(0, -5)]) return { eb: '', main: g[id.slice(0, -5)][1], sub: '', ic: -1 };
  if (id.endsWith('-name') && g[id.slice(0, -5)]) { const b = g[id.slice(0, -5)]; return { eb: '', main: (b[2] || b[1]).toUpperCase(), sub: '', ic: -1 }; }
  return { eb: '', main: (byId[id] ? byId[id].n : id).toUpperCase(), sub: '', ic: -1 };
}
function label(id, OV) {
  const r = baseLabel(id), ov = OV && OV[id];
  if (!ov) return r;
  const x = { ...r };
  if (ov.m !== undefined) { x.main = ov.m; x.eb = ''; }
  if (ov.s !== undefined) x.sub = ov.s;
  if (ov.i === '0') x.ic = -1;
  return x;
}
const iconCache = new Map();
function iconImg(ic, fg, bg) {
  const k = ic + '|' + fg + '|' + bg;
  if (iconCache.has(k)) return iconCache.get(k);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="240" height="240">' + LB.icons[ic].replace(/#fff(fff)?\b/gi, fg).replace(/#000(000)?\b/g, bg) + '</svg>';
  const p = new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  iconCache.set(k, p); return p;
}

/* ---------- drawing — the stylepack drawBadge law ---------- */
async function drawPackBadge(cv, id, L, OV) {
  const lb = label(id, OV), ov = (OV && OV[id]) || {}, one = !L.sl;
  const txt = ((lb.eb ? lb.eb + ' ' : '') + lb.main + (one && lb.sub ? ' ' + lb.sub : '')) || ' ';
  const o = { ...L, txt, sym: '', t2: !one && lb.sub ? lb.sub : '', ic: '', imz: 56 };
  if (ov.k) o.sz = Math.max(8, Math.round(L.sz * ov.k / 100));
  try { await Promise.all([document.fonts.load(`${o.wt} 40px "${o.font}"`, txt), document.fonts.load(`400 40px "${o.font}"`, 'A')]); } catch (e) {}
  const ii = L.ics && lb.ic >= 0 ? await iconImg(lb.ic, L.fg, L.bg1) : null;
  return FRD.draw(cv, o, null, ii, false);
}

/* ---------- PNG encoders — verbatim behaviour from stylepack.js ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })();
const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 };
const chunk = (ty, data) => { const o = new Uint8Array(12 + data.length), dv = new DataView(o.buffer); dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) o[4 + i] = ty.charCodeAt(i); o.set(data, 8); dv.setUint32(8 + data.length, crc32(o.subarray(4, 8 + data.length))); return o };
const QB = 524288, QC = new Uint32Array(QB), QR = new Float32Array(QB), QG = new Float32Array(QB), QBL = new Float32Array(QB), QA = new Float32Array(QB);
async function quantPng(cv) {
  if (typeof CompressionStream === 'undefined') return null;
  const w = cv.width, h = cv.height, px = cv.getContext('2d').getImageData(0, 0, w, h).data, n = w * h, keys = new Int32Array(n), touched = [];
  for (let i = 0; i < n; i++) { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], a = px[i * 4 + 3], k = ((r >> 3) << 14) | ((g >> 3) << 9) | ((b >> 3) << 4) | (a >> 4); keys[i] = k; if (!QC[k]) { touched.push(k) } QC[k]++; QR[k] += r; QG[k] += g; QBL[k] += b; QA[k] += a }
  const ch = (k, c) => c === 0 ? (k >> 14) & 31 : c === 1 ? (k >> 9) & 31 : c === 2 ? (k >> 4) & 31 : ((k & 15) << 1);
  let boxes = [{ k: touched, n: n }];
  while (boxes.length < 256) { let bi = -1, bn = 0; for (let i = 0; i < boxes.length; i++) if (boxes[i].k.length > 1 && boxes[i].n > bn) { bn = boxes[i].n; bi = i } if (bi < 0) break;
    const bx = boxes[bi], ks = bx.k; let best = 0, bv = -1;
    for (let c = 0; c < 4; c++) { let lo = 99, hi = -1; for (let i = 0; i < ks.length; i++) { const x = ch(ks[i], c); if (x < lo) lo = x; if (x > hi) hi = x } const r = (hi - lo) * (c === 3 ? 1.4 : 1); if (r > bv) { bv = r; best = c } }
    ks.sort((a, b) => ch(a, best) - ch(b, best)); let acc = 0, cut = 0; for (; cut < ks.length - 1; cut++) { acc += QC[ks[cut]]; if (acc * 2 >= bx.n) break }
    const A = ks.slice(0, cut + 1), B = ks.slice(cut + 1); if (!B.length) { bx.k = A; bx.n = bx.n; boxes[bi] = bx; break }
    let an = 0; A.forEach(k => an += QC[k]); boxes.splice(bi, 1, { k: A, n: an }, { k: B, n: bx.n - an }) }
  const map = new Map(), pal = new Uint8Array(boxes.length * 3), tr = new Uint8Array(boxes.length);
  boxes.forEach((bx, i) => { let c = 0, r = 0, g = 0, b = 0, a = 0; bx.k.forEach(k => { map.set(k, i); c += QC[k]; r += QR[k]; g += QG[k]; b += QBL[k]; a += QA[k] }); pal[i * 3] = Math.round(r / c); pal[i * 3 + 1] = Math.round(g / c); pal[i * 3 + 2] = Math.round(b / c); const al = Math.round(a / c); tr[i] = al < 6 ? 0 : al > 249 ? 255 : al });
  touched.forEach(k => { QC[k] = 0; QR[k] = 0; QG[k] = 0; QBL[k] = 0; QA[k] = 0 });
  const np = boxes.length, near = (r, g, b, a) => { let bi = 0, bd = 1e9; for (let i = 0; i < np; i++) { const dr = pal[i * 3] - r, dg = pal[i * 3 + 1] - g, db = pal[i * 3 + 2] - b, da = tr[i] - a, d = dr * dr + dg * dg + db * db + da * da * 1.5; if (d < bd) { bd = d; bi = i } } return bi };
  const raw = new Uint8Array(h * (w + 1)); let e0 = new Float32Array((w + 2) * 3), e1 = new Float32Array((w + 2) * 3);
  for (let y = 0; y < h; y++) { const o = y * (w + 1); raw[o] = 0; e1.fill(0);
    for (let x = 0; x < w; x++) { const p = (y * w + x) * 4, a = px[p + 3];
      const ex = e0[(x + 1) * 3], eg = e0[(x + 1) * 3 + 1], eb = e0[(x + 1) * 3 + 2];
      let r = px[p] + ex, g = px[p + 1] + eg, b = px[p + 2] + eb; r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
      const k = ((r & 248) << 11) | ((g & 248) << 6) | ((b & 248) << 1) | (a >> 4); let i = map.get(k); if (i === undefined) { i = near(r, g, b, a); map.set(k, i) }
      raw[o + 1 + x] = i;
      if (a > 8) { const dr = (r - pal[i * 3]) * .5, dg = (g - pal[i * 3 + 1]) * .5, db = (b - pal[i * 3 + 2]) * .5;
        e0[(x + 2) * 3] += dr * 7 / 16; e0[(x + 2) * 3 + 1] += dg * 7 / 16; e0[(x + 2) * 3 + 2] += db * 7 / 16;
        e1[x * 3] += dr * 3 / 16; e1[x * 3 + 1] += dg * 3 / 16; e1[x * 3 + 2] += db * 3 / 16;
        e1[(x + 1) * 3] += dr * 5 / 16; e1[(x + 1) * 3 + 1] += dg * 5 / 16; e1[(x + 1) * 3 + 2] += db * 5 / 16;
        e1[(x + 2) * 3] += dr / 16; e1[(x + 2) * 3 + 1] += dg / 16; e1[(x + 2) * 3 + 2] += db / 16 } }
    const t = e0; e0 = e1; e1 = t }
  const cs = new CompressionStream('deflate'), wr = cs.writable.getWriter(); wr.write(raw); wr.close();
  const z = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const ih = new Uint8Array(13), idv = new DataView(ih.buffer); idv.setUint32(0, w); idv.setUint32(4, h); ih[8] = 8; ih[9] = 3;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('PLTE', pal), chunk('tRNS', tr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length }); return out;
}
const toDataUri = async cv => {
  let data = null;
  try { data = await quantPng(cv) } catch (e) { data = null }
  if (!data) { const bl = await new Promise(r => cv.toBlob(r, 'image/png')); data = new Uint8Array(await bl.arrayBuffer()); if (data.length > 85000) { try { data = (await quantPng(cv)) || data } catch (e) {} } }
  let s = ''; for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192));
  return 'data:image/png;base64,' + btoa(s);
};

/* ---------- the job runner ---------- */
const cv = $('#c'), out = $('#o');
/* the stylepack look() derivation: the stored def carries the RAW form values */
function deriveLook(L) {
  const o = { ...L };
  ['sz', 'ls', 's2', 'tow', 'shs', 'gw', 'bgo', 'bw', 'rd', 'px', 'mg'].forEach(k => o[k] = +o[k] || 0);
  o.sl = o.ln !== '1'; o.ics = o.ics === '1';
  return o;
}
async function runJob(job) {
  if (job.kind === 'pack') {
    const L = deriveLook(job.look || {});
    const r = await drawPackBadge(cv, job.frId, L, job.ov || {});
    let src = cv;
    const h = job.isz === 160 ? 160 : 240;
    if (h < 240) { out.height = h; out.width = Math.max(1, Math.round(cv.width * h / 240)); const c = out.getContext('2d'); c.imageSmoothingQuality = 'high'; c.clearRect(0, 0, out.width, out.height); c.drawImage(cv, 0, 0, out.width, out.height); src = out }
    return toDataUri(src);
  }
  if (job.kind === 'design') {
    const o = { ...(job.opts || {}) };
    ['sz', 'ls', 'bw', 'rd', 'px', 'bgo', 'tow', 's2', 'shs', 'gw', 'imz'].forEach(k => o[k] = +o[k] || 0);
    o.txt = o.txt || ' ';
    let img = null;
    if (job.imgUri) { img = await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = job.imgUri }); }
    try { await Promise.all([document.fonts.load(`${o.wt} 40px "${o.font}"`, o.txt), document.fonts.load(`400 40px "${o.font}"`, o.sym || 'A')]); } catch (e) {}
    FRD.draw(cv, o, img);
    return toDataUri(cv);
  }
  throw new Error('unknown job kind');
}
addEventListener('message', async e => {
  const d = e.data;
  if (!d || d.type !== 'fr-render' || !Array.isArray(d.jobs)) return;
  for (const job of d.jobs) {
    let uri = null, err = null;
    try { uri = await runJob(job) } catch (ex) { err = (ex && ex.message) || 'render failed' }
    try { parent.postMessage({ type: 'fr-render-one', reqId: d.reqId, key: job.key, uri, err }, '*') } catch (x) { /* parent gone */ }
  }
  try { parent.postMessage({ type: 'fr-render-done', reqId: d.reqId }, '*') } catch (x) { /* parent gone */ }
});
try { parent.postMessage({ type: 'fr-render-ready' }, '*') } catch (e) { /* standalone probe */ }
})();
