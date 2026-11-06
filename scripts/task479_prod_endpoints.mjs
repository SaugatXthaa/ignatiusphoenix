// Task 479 — production endpoint sweep AS A USER (anonymous Stremio client view).
// Measures latency + validates response shape for every public endpoint class.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const results = [];
async function probe(name, path, opts = {}, validate = null) {
  const t0 = Date.now();
  let status = 0, ms = 0, body = '', err = null;
  try {
    const r = await fetch(BASE + path, { signal: AbortSignal.timeout(45000), ...opts });
    status = r.status;
    body = await r.text();
    ms = Date.now() - t0;
    const ct = r.headers.get('content-type') || '';
    let ok = true, note = '';
    if (validate) { const v = validate(r, body); ok = v.ok; note = v.note || ''; }
    results.push({ name, path, status, ms, ct, bytes: body.length, ok, note });
  } catch (e) {
    ms = Date.now() - t0;
    results.push({ name, path, status, ms, err: String(e && e.message || e).slice(0, 120), ok: false });
  }
}

// 1. Public manifest (what Stremio shows before configure)
await probe('manifest-public', '/manifest.json', {}, (r, b) => {
  const j = JSON.parse(b);
  const ok = j.id === 'community.phoenix.addon' && Array.isArray(j.config) && j.version.length > 0;
  return { ok, note: `v${j.version} types=${(j.types||[]).join(',')} resources=${(j.resources||[]).map(x=>x.name||x).join(',')}` };
});

// 2. Health
await probe('health', '/health', {}, (r, b) => {
  const j = JSON.parse(b);
  return { ok: j.status === 'ok' && j.sources.length >= 79, note: `sources=${j.sources.length} uptime=${Math.round(j.uptime)}s rss=${Math.round(j.memoryMB.rss)}MB` };
});

// 3. Configure page (HTML document, gzip?)
await probe('configure-html', '/configure', {}, (r, b) => {
  const ok = b.includes('PhoeniX') || b.includes('configur');
  return { ok, note: `enc=${r.headers.get('content-encoding')} cache=${r.headers.get('cache-control')}` };
});

// 4. configure.js payload (the big one — measure transfer)
await probe('configure-js', '/public/configure.js', {}, (r, b) => {
  return { ok: b.length > 500000, note: `bytes=${b.length} enc=${r.headers.get('content-encoding')} cache=${r.headers.get('cache-control')}` };
});

// 5. Stream: movie (tt id) — real user shape
await probe('stream-movie-tt', '/stream/movie/tt0993846.json', {}, (r, b) => {
  const j = JSON.parse(b);
  const streams = j.streams || [];
  return { ok: Array.isArray(streams), note: `cards=${streams.length}` };
});

// 6. Stream: movie (tmdb id)
await probe('stream-movie-tmdb', '/stream/movie/tmdb:27205.json', {}, (r, b) => {
  const j = JSON.parse(b);
  const streams = j.streams || [];
  return { ok: Array.isArray(streams), note: `cards=${streams.length}` };
});

// 7. Stream: series episode
await probe('stream-series', '/stream/series/tt0944947%3A1%3A1.json', {}, (r, b) => {
  const j = JSON.parse(b);
  const streams = j.streams || [];
  return { ok: Array.isArray(streams), note: `cards=${streams.length}` };
});

// 8. Stream: anime (tmdb series)
await probe('stream-anime', '/stream/series/tmdb%3A1399%3A1%3A1.json', {}, (r, b) => {
  const j = JSON.parse(b);
  const streams = j.streams || [];
  return { ok: Array.isArray(streams), note: `cards=${streams.length}` };
});

// 9. Subtitles (keyless layer must ship even without config)
await probe('subtitles-movie', '/subtitles/movie/tt0993846.json', {}, (r, b) => {
  const j = JSON.parse(b);
  const subs = j.subtitles || [];
  return { ok: Array.isArray(subs), note: `tracks=${subs.length}` };
});

// 10. 404 posture for a bad id (must be graceful, not 500)
await probe('stream-badid', '/stream/movie/tt0000000000.json', {}, (r, b) => {
  const ok = r.status === 200 || r.status === 404;
  let n = -1; try { n = (JSON.parse(b).streams || []).length; } catch {}
  return { ok, note: `status=${r.status} cards=${n}` };
});

// 11. manifest with uuid segment (configured manifest)
await probe('manifest-uuid', '/stremio/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/manifest.json', {}, (r, b) => {
  const ok = r.status === 200 || r.status === 404 || r.status === 302;
  return { ok, note: `status=${r.status}` };
});

// 12. security.txt
await probe('security-txt', '/.well-known/security.txt', {}, (r, b) => ({ ok: r.status === 200 && b.includes('Contact:'), note: `status=${r.status}` }));

console.log(JSON.stringify(results, null, 1));
const fails = results.filter(x => !x.ok);
console.log(`\nSUMMARY: ${results.length - fails.length}/${results.length} ok, ${fails.length} fail`);
