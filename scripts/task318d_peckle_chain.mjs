// Task 318d — exact Peckle chain with the user's cookie (got-scraping fingerprint)
import { writeFileSync } from 'node:fs';
import { gotScraping } from 'got-scraping';
import { HeaderGenerator } from 'header-generator';
import * as cheerio from 'cheerio';

const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const cookieHeader = `ui=${JWT}`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const hg = new HeaderGenerator({ browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'], locales: ['en-US', 'en'] });
const SHOWBOX_BASE = 'https://showbox.media';
const FEBBOX_BASE = 'https://www.febbox.com';
const out = { at: new Date().toISOString() };

// 1) share_link for Inception (superstream id 4059, type 1=movie)
async function getShareCode(id, type) {
  const url = new URL(`${SHOWBOX_BASE}/index/share_link`);
  url.searchParams.set('id', id); url.searchParams.set('type', type);
  try {
    const res = await gotScraping.get(url.href, { headers: { ...hg.getHeaders({ httpVersion: '2' }), 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: `${SHOWBOX_BASE}/` }, timeout: { request: 12000 }, throwHttpErrors: false });
    const data = JSON.parse(res.body);
    out.shareLink = { status: res.statusCode, code: data.code, link: data.data?.link || null, msg: data.msg };
    if (data.code !== 1 || !data.data?.link) return null;
    return { code: data.data.link.replace(/\/$/, '').split('/').pop() };
  } catch (e) { out.shareLink = { error: e.message }; return null; }
}
const sc = await getShareCode(4059, 1);
console.log('shareLink:', JSON.stringify(out.shareLink));
if (sc) {
  // 2) file_share_list (anonymous)
  const flUrl = `${FEBBOX_BASE}/file/file_share_list?share_key=${sc.code}`;
  const fl = await gotScraping.get(flUrl, { headers: { ...hg.getHeaders({ httpVersion: '2' }), 'User-Agent': UA, Accept: 'application/json', Referer: `${FEBBOX_BASE}/share/${sc.code}` }, timeout: { request: 12000 }, throwHttpErrors: false });
  let files = [];
  try { const j = JSON.parse(fl.body); files = j.data?.file_list || []; out.fileList = { status: fl.statusCode, code: j.code, n: files.length }; }
  catch { out.fileList = { status: fl.statusCode, parse: String(fl.body).slice(0, 80) }; }
  console.log('fileList:', JSON.stringify(out.fileList));
  const vids = files.filter(f => /\.(mkv|mp4|m4v|mov|avi|ts|webm)$/i.test(f.file_name || '') && f.is_dir !== 1);
  vids.sort((a, b) => (b.file_size || 0) - (a.file_size || 0));
  const target = vids[0];
  out.target = target ? { fid: target.fid, name: target.file_name, size: target.file_size } : null;
  console.log('target:', JSON.stringify(out.target));
  if (target) {
    // 3) video_quality_list with cookie + share_key + XHR (Peckle shape)
    const vqUrl = `${FEBBOX_BASE}/console/video_quality_list?fid=${target.fid}&share_key=${sc.code}`;
    const vq = await gotScraping.get(vqUrl, { headers: { ...hg.getHeaders({ httpVersion: '2' }), 'User-Agent': UA, Accept: 'application/json', Cookie: cookieHeader, Referer: `${FEBBOX_BASE}/share/${sc.code}`, 'X-Requested-With': 'XMLHttpRequest' }, timeout: { request: 12000 }, throwHttpErrors: false });
    let j = null; try { j = JSON.parse(vq.body); } catch {}
    out.videoQuality = { status: vq.statusCode, json: !!j, code: j?.code, msg: j?.msg, login: j?.data?.login ?? j?.login, html: j?.html ? `${j.html.length}B html` : undefined, snippet: j ? undefined : String(vq.body).slice(0, 80) };
    console.log('videoQuality:', JSON.stringify(out.videoQuality));
    if (j?.code === 1 && j.html) {
      const $ = cheerio.load(j.html);
      const qualities = [];
      $('div.file_quality').each((_, el) => { qualities.push({ url: String($(el).attr('data-url') || '').slice(0, 100), quality: $(el).attr('data-quality'), size: $(el).find('.size').text().trim() }); });
      out.qualities = qualities;
      console.log('qualities:', JSON.stringify(qualities, null, 1).slice(0, 1200));
      // 4) validate top URL with cookie (Range)
      if (qualities[0]?.url) {
        const rr = await fetch(qualities[0].url, { headers: { 'User-Agent': UA, Cookie: cookieHeader, Range: 'bytes=0-64' }, signal: AbortSignal.timeout(20000) }).catch(e => ({ error: e.message }));
        out.rangeProbe = rr.error ? rr : { status: rr.status, ct: rr.headers?.get('content-type'), cr: rr.headers?.get('content-range') || rr.headers?.get('content-length') };
        const rr2 = await fetch(qualities[0].url, { headers: { 'User-Agent': UA, Range: 'bytes=0-64' }, signal: AbortSignal.timeout(20000) }).catch(e => ({ error: e.message }));
        out.rangeNoCookie = rr2.error ? rr2 : { status: rr2.status };
        console.log('rangeProbe:', JSON.stringify(out.rangeProbe), 'noCookie:', JSON.stringify(out.rangeNoCookie));
      }
    }
  }
}
writeFileSync('/tmp/task318d_peckle_chain.json', JSON.stringify(out, null, 2));
console.log('DONE');
