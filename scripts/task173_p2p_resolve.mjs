// Task 173 — full upnshare/streamp2p video resolution via app's own crypto
import { got } from '../node_modules/got/dist/source/index.js';
import { readFileSync } from 'node:fs';

const bundle = readFileSync('/tmp/upns_bundle.js', 'utf8');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const kcStart = bundle.indexOf('function kc()');
const KC_TAIL = '];return kc=function(){return s},kc()}';
const kcEnd = bundle.indexOf(KC_TAIL, kcStart) + KC_TAIL.length;
const kcCode = bundle.slice(kcStart, kcEnd);
const PE_CODE = 'function pe(s,e){return s=s-397,kc()[s]}';
const peStart = bundle.indexOf(PE_CODE);
const rotStart = bundle.indexOf('(function(s,e){const t=pe,i=s();', peStart);
const ROT_TAIL = '}})(kc,260761);';
const rotEnd = bundle.indexOf(ROT_TAIL, rotStart) + ROT_TAIL.length;
const rotCode = bundle.slice(rotStart, rotEnd);
const startMarker = 'let s={currentTime:0}';
const start = bundle.indexOf(startMarker);
const teIdx = bundle.indexOf('const te=async', start);
const ueIdx = bundle.indexOf(',ue=()', teIdx);
const appBody = bundle.slice(start, ueIdx + 1).replace(/,$/, ';');
const wrapper = `
  return (function(){
    ${kcCode}
    ${PE_CODE};
    ${rotCode};
    return function(){
      ${appBody}
      return { Z, J, oe, Y, w, k, H, W, te };
    };
  })()
`;
const makeApi = new Function(wrapper);

export async function resolveP2PHost(base, code, { width = 1280, height = 720, referrer = 'multishows.top' } = {}) {
  const host = new URL(base).host;
  globalThis.window = {
    location: { protocol: 'https:', hash: '#' + code, host, href: base + '/#' + code, origin: 'https://' + host },
    crypto: globalThis.crypto,
    TextEncoder, TextDecoder,
    screen: { width, height },
  };
  const api = makeApi()();
  const get = async (url) => {
    const r = await got(url, {
      headers: { 'user-agent': UA, referer: base + '/', accept: '*/*' },
      throwHttpErrors: false, timeout: { request: 20000 },
    });
    return String(r.body);
  };
  const out = {};
  // info (player settings)
  try {
    const infoRaw = await get(base + '/api/v1/info?id=' + code);
    out.info = JSON.parse(await api.oe(infoRaw.trim()));
  } catch (e) { out.infoErr = e.message.slice(0, 80); }
  // video (streams)
  for (const url of [
    base + '/api/v1/video?id=' + code + '&w=' + width + '&h=' + height + '&r=' + referrer,
    base + '/api/v1/video?id=' + code,
  ]) {
    try {
      const vRaw = await get(url);
      if (vRaw.includes('not found') || vRaw.includes('deleted')) { out.video404 = vRaw.slice(0, 60); continue; }
      out.video = JSON.parse(await api.oe(vRaw.trim()));
      out.videoUrl = url;
      break;
    } catch (e) { out.videoErr = e.message.slice(0, 80); }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const code = process.argv[2] || '6porhv';
  const base = process.argv[3] || 'https://multishows.upns.ink';
  const r = await resolveP2PHost(base, code);
  console.log(JSON.stringify(r, null, 1).slice(0, 3500));
}
