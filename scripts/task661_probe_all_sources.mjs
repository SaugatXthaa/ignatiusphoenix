// Task 661 — down-sources audit, phase 1: production verification of ALL sources.
// Law: verify first, no guessing. One probe per source using a type the source
// actually supports (from /sources.json contentTypes + animeOnly):
//   movie  -> tt1375666  (Inception)
//   series -> tt0944947:1:1 (Game of Thrones S1E1)
//   animeOnly series -> tmdb:209867:1:1 (Frieren S1E1)
// A source that answers 0 cards is re-probed once (alternate supported type or
// the other series title) before being classified DOWN — no single-shot verdicts.
// Read-only: this script never writes code, never changes config.

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const CONC = 7;
const WAIT = 14000;
const TITLES = {
  movie: 'tt1375666',
  series: 'tt0944947:1:1',
  anime: 'tmdb:209867:1:1',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
    return { status: r.status, body };
  } catch (e) {
    return { status: 0, body: { error: String(e && e.message || e) } };
  } finally { clearTimeout(t); }
}

async function probe(sourceId, type, id) {
  const url = `${BASE}/debug/source/${sourceId}?type=${type}&id=${id}&wait=${WAIT}`;
  let { status, body } = await fetchJson(url, 75000);
  if (status === 429) {
    const ra = (body && Number(body.retryAfter)) || 15;
    await sleep(ra * 1000);
    ({ status, body } = await fetchJson(url, 75000));
  }
  const cards = Array.isArray(body && body.results) ? body.results.length
    : Array.isArray(body && body.cards) ? body.cards.length
    : Array.isArray(body && body.streams) ? body.streams.length
    : (body && typeof body.cardCount === 'number' ? body.cardCount : null);
  const logs = (body && Array.isArray(body.logs)) ? body.logs : [];
  const failLogs = logs.filter((l) => /(fail|403|404|429|timeout|timed out|error|NXDOMAIN|ENOTFOUND|ECONNREFUSED|not found|Forbidden|blocked|challenge)/i.test(l)).slice(0, 8);
  return { sourceId, type, id, http: status, cards, durationMs: body && body.durationMs, failLogs };
}

async function main() {
  const { status, body: list } = await fetchJson(`${BASE}/sources.json`, 60000);
  if (status !== 200 || !Array.isArray(list)) {
    console.error('sources.json fetch failed', status);
    process.exit(1);
  }
  console.error(`[audit] ${list.length} sources from /sources.json`);

  const plan = list.map((s) => {
    const types = s.contentTypes || [];
    let type, id;
    if (s.animeOnly && types.includes('series')) { type = 'series'; id = TITLES.anime; }
    else if (types.includes('movie')) { type = 'movie'; id = TITLES.movie; }
    else if (types.includes('series')) { type = 'series'; id = TITLES.series; }
    else { type = 'movie'; id = TITLES.movie; }
    return { id: s.id, label: s.label, contentTypes: types, animeOnly: !!s.animeOnly, probeType: type, probeId: id };
  });

  const results = [];
  let idx = 0;
  async function worker(wid) {
    while (idx < plan.length) {
      const p = plan[idx++];
      const r = await probe(p.id, p.probeType, p.probeId);
      console.error(`[audit ${wid}] ${p.id} ${r.type} -> ${r.cards} cards http=${r.http} ${r.durationMs ?? '?'}ms`);
      if (r.cards === 0 || r.cards === null) {
        // confirm probe: alternate supported type if any, else the other series title
        let t2 = null, id2 = null;
        if (p.contentTypes.includes('series') && p.probeType === 'movie') { t2 = 'series'; id2 = p.animeOnly ? TITLES.anime : TITLES.series; }
        else if (p.contentTypes.includes('movie') && p.probeType === 'series') { t2 = 'movie'; id2 = TITLES.movie; }
        else if (p.probeType === 'series') { t2 = 'series'; id2 = p.animeOnly ? TITLES.series : TITLES.anime; }
        if (t2) {
          await sleep(2000);
          const r2 = await probe(p.id, t2, id2);
          console.error(`[audit ${wid}]   confirm ${p.id} ${r2.type} -> ${r2.cards} cards http=${r2.http} ${r2.durationMs ?? '?'}ms`);
          if (r2.cards > 0) { results.push(r2); continue; }
          if ((r2.failLogs?.length || 0) > (r.failLogs?.length || 0)) Object.assign(r, r2, { sourceId: p.id });
        }
      }
      results.push(r);
    }
  }
  await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i + 1)));

  const up = results.filter((r) => (r.cards || 0) > 0);
  const down = results.filter((r) => (r.cards || 0) === 0);
  const err = results.filter((r) => r.cards === null);
  console.log(`\n=== AUDIT RESULT: ${results.length} probed | UP ${up.length} | DOWN ${down.length} | ERR ${err.length} ===`);
  console.log('\n--- DOWN ---');
  for (const r of down) {
    console.log(`${r.sourceId} [${r.type} ${r.id}] http=${r.http} ${r.durationMs ?? '?'}ms`);
    for (const l of r.failLogs) console.log('   ', l.slice(0, 200));
  }
  console.log('\n--- UP ---');
  for (const r of up) console.log(`${r.sourceId} [${r.type}] -> ${r.cards} cards ${r.durationMs ?? '?'}ms`);
  console.log('\n--- ERR ---');
  for (const r of err) console.log(`${r.sourceId} http=${r.http} ${(r.failLogs[0] || '').slice(0, 150)}`);
  const fs = await import('fs');
  fs.writeFileSync('/tmp/source_audit_1.json', JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
  console.log('\nfull report -> /tmp/source_audit_1.json');
}

main().catch((e) => { console.error(e); process.exit(1); });
