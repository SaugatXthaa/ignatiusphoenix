// Task 165/142: prod E2E verification of shipped fixes
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const get = async (url, timeout = 115000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  return { status: r.status, j: await r.json().catch(() => null) };
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 1. DesiFlix Obsession — 4K card
{
  const { status, j } = await get(`${PROD}/stream/movie/tt37287335.json`);
  const df = (j?.streams || []).filter(x => /DesiFlix/i.test(x.name || ''));
  const fourK = df.filter(x => /4K|2160p/.test(x.name || '') || /2160p/.test(x.description || ''));
  console.log(`1. desiflix Obsession: HTTP ${status} desiflix=${df.length} 4K=${fourK.length}`);
  if (df[0]) console.log('   sample:', (df[0].name || '').slice(0, 90));
}

await sleep(6000);
// 2. FrameX Inception — 4K cards
{
  const { j } = await get(`${PROD}/stream/movie/tt1375666.json`);
  const fx = (j?.streams || []).filter(x => /FrameX/i.test(x.name || ''));
  const fourK = fx.filter(x => /4K|2160p/.test(x.name || ''));
  console.log(`2. framextv Inception: framextv=${fx.length} 4K=${fourK.length}`);
  if (fourK[0]) console.log('   sample:', (fourK[0].name || '').slice(0, 90));
}

await sleep(6000);
// 3. MoviesDrive Inception — pixeldrain seekable mirrors
{
  const { j } = await get(`${PROD}/stream/movie/tt1375666.json`);
  const md = (j?.streams || []).filter(x => /MoviesDrive/i.test(x.name || ''));
  const pd = md.filter(x => /pixeldrain/i.test(x.url || ''));
  console.log(`3. moviesdrive Inception: cards=${md.length} pixeldrain-mirrors=${pd.length}`);
  if (pd[0]) console.log('   sample:', (pd[0].name || '').slice(0, 90));
}
