// Task 150b: hubcloud worker token semantics — probe consumption vs header gate.
import { resolveHubDrive } from '../src/utils/playtimeResolve.js';

const DL = 'https://hubcloud.ist/drive/1vt1mfxu6h6c1uy';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function grab(url, headers, label) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(8000) });
    let body = '';
    try { if (res.body) { const rd = res.body.getReader(); const { value } = await rd.read(); if (value) body = Buffer.from(value.slice(0, 60)).toString('latin1'); await rd.cancel(); } } catch { }
    console.log(`[${label}] ${res.status} ct=${(res.headers.get('content-type') || '').slice(0, 26)} cr=${(res.headers.get('content-range') || '').slice(0, 22)} magic=${JSON.stringify(body.slice(0, 28))} ${Date.now() - t0}ms`);
    return res.status;
  } catch (e) { console.log(`[${label}] ERR ${e.message} ${Date.now() - t0}ms`); return -1; }
}

// ── Test A: fresh resolve → fetch DIRECTLY (no probe burn) ──
{
  const out = await resolveHubDrive(DL); // NOTE: this internally probes once
  console.log('A1 direct-after-resolver-probe:');
  await grab(out.location, { 'User-Agent': CHROME, Range: 'bytes=0-63' }, 'A1 chrome+range');
}
// ── Test B: brand-new resolve, then fetch with PLAYER-like headers ──
{
  const out = await resolveHubDrive(DL);
  console.log('B player-like fetches on a fresh token:');
  await grab(out.location, { Range: 'bytes=0-63' }, 'B1 no-UA+range');
  await grab(out.location, { 'User-Agent': 'Lavf/60.16.100', Range: 'bytes=0-63' }, 'B2 ffmpeg-UA+range');
  await grab(out.location, { 'User-Agent': CHROME, Range: 'bytes=0-63' }, 'B3 chrome+range');
}
// ── Test C: same token twice back-to-back (re-use semantics) ──
{
  const out = await resolveHubDrive(DL);
  console.log('C token re-use:');
  await grab(out.location, { 'User-Agent': CHROME, Range: 'bytes=0-63' }, 'C1 first');
  await grab(out.location, { 'User-Agent': CHROME, Range: 'bytes=0-63' }, 'C2 second');
}
process.exit(0);
