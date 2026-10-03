// Task 165: store-sync path E2E — POST config with max_timeout=15, then
// stream via s<sid> store-only install; verify budget honored + config live.
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const SID = 't165to' + Math.random().toString(16).slice(2, 8);

const cfg = {
  sync_id: SID,
  max_timeout: 15,
  addon_name: 'PhoeniX',
  formatter_name: '{stream.source} · {stream.resolution}',
  sources: 'cinewave,vidfast,4khdhub,framextv,videasy',
};

const t0 = Date.now();
const pr = await fetch(`${PROD}/api/config/${SID}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(cfg), signal: AbortSignal.timeout(30000),
});
console.log(`POST store: ${pr.status} ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const gr = await fetch(`${PROD}/api/config/${SID}`, { signal: AbortSignal.timeout(30000) });
const gj = await gr.json().catch(() => null);
console.log(`GET store: ${gr.status} max_timeout=${gj?.config?.max_timeout ?? gj?.max_timeout ?? '?'} keys=${gj ? Object.keys(gj.config || gj).length : '?'}`);

const t1 = Date.now();
const sr = await fetch(`${PROD}/s${SID}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(115000) });
const sj = await sr.json().catch(() => null);
console.log(`s<sid> stream: ${sr.status} streams=${sj?.streams?.length ?? -1} ${((Date.now() - t1) / 1000).toFixed(1)}s (expect ~15-20s if store budget honored; ~40s if dropped)`);

const t2 = Date.now();
const sr2 = await fetch(`${PROD}/stream/movie/tt0111161.json?sync_id=${SID}`, { signal: AbortSignal.timeout(115000) }).catch(e => null);
if (sr2) {
  const sj2 = await sr2.json().catch(() => null);
  console.log(`query sync_id stream: ${sr2.status} streams=${sj2?.streams?.length ?? -1} ${((Date.now() - t2) / 1000).toFixed(1)}s (legacy query form)`);
} else {
  console.log(`query sync_id stream: failed ${((Date.now() - t2) / 1000).toFixed(1)}s`);
}
