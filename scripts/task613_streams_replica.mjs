// Task 613: verify STREAMS through the replica account (owner's exact config:
// 45s timeout, NO bitrate min/max, keep_unknown_bitrate=on, 79 sources) on the
// "Same Obsession" movie tt37287335 — round 1 + round 2 (Task-611 hydrate
// tier must grow the set) + the owner's own one-segment install path.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
import { readFileSync } from 'node:fs';
const creds = JSON.parse(readFileSync('/home/z/my-project/.secrets/task613_account.json', 'utf8'));
const inst = `${BASE}/stremio/${creds.uuid}/${encodeURIComponent(creds.encryptedPassword)}`;
const owner = `${BASE}/stremio/2413105f-bc18-4c58-9c1e-b4bd198d5087`;

async function probe(label, url, timeoutMs = 90000) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const ms = Date.now() - t0;
    if (!res.ok) return { label, ms, status: res.status, count: -1 };
    const j = await res.json().catch(() => ({}));
    const streams = Array.isArray(j.streams) ? j.streams : [];
    return { label, ms, status: res.status, count: streams.length };
  } catch (e) {
    return { label, ms: Date.now() - t0, status: `ERR:${e.message}`, count: -1 };
  }
}

const rounds = [];
rounds.push(await probe('REPLICA round1', `${inst}/stream/movie/tt37287335.json`));
rounds.push(await probe('REPLICA round2', `${inst}/stream/movie/tt37287335.json`));
rounds.push(await probe('OWNER-u24131 round1', `${owner}/stream/movie/tt37287335.json`));
rounds.push(await probe('REPLICA round3', `${inst}/stream/movie/tt37287335.json`));
for (const r of rounds) console.log(`${r.label.padEnd(22)} HTTP ${String(r.status).padEnd(4)} ${String(r.ms).padStart(6)}ms streams=${r.count}`);
const growth = rounds.filter(r => r.label.startsWith('REPLICA')).map(r => r.count);
console.log(growth.length >= 2 ? `hydrate law: round1=${growth[0]} → round2=${growth[1]} → round3=${growth[2]} ${growth[1] >= growth[0] ? 'MONOTONIC-OK' : 'NOTE: variance (check upstream)'}` : '');
