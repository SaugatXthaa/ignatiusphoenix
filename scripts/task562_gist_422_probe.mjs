/* Task 562 — MEASURE the real GitHub gist PATCH semantics before fixing the owner's 422.
 *
 * The owner's report (screenshots 2026-11-14): gist 97ae62e19b71524527e0ce921ee9e4b5
 * exists with ONLY PhoeniX-badges.json (fresh Task-559+ pack gist, no legacy file),
 * the UI shows Live + "Update Gist", but the press answers
 *   "Could not publish: GitHub replied 422 — Validation Failed: [object Object]."
 * The shipped PATCH body (chip/app.js publishGist) is ALWAYS:
 *   files: { 'PhoeniX-badges.json': { content }, 'chip-badges.json': null }
 * i.e. a null DELETE entry for a file the fresh gist does NOT carry.
 *
 * This probe answers, with REAL GitHub replies (never guessed):
 *   A. PATCH a gist with a null delete entry for a file it does NOT have  -> 422?
 *   B. PATCH content-only (no null entry)                                  -> 200?
 *   C. PATCH with a self-rename filename field                             -> 422?
 *   D. PATCH null for a file that DOES exist (the real delete semantics)   -> 200?
 *   E. After the (a) 422 — does a content-only retry land (belt law)?
 *   F. Real pack size: is content SIZE ever the 422? (read the real gist's size header)
 *
 * Safety: the ONLY real-gist touch is a READ-ONLY GET of 97ae62e… (public anyway).
 * Everything else rides a THROWAWAY gist created here and DELETED here, verified 404.
 * The PAT never leaves this process; nothing but statuses/bodies/scopes is printed. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const token = fs.readFileSync(path.join(HERE, '..', '.secrets', 'gh-token'), 'utf8').trim();
const REAL_GIST = '97ae62e19b71524527e0ce921ee9e4b5';
const API = 'https://api.github.com';
const hdr = () => ({
  Authorization: 'Bearer ' + token,
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
  'User-Agent': 'phoenix-task562-probe',
});
const report = (label, r, body) => {
  let j = null; try { j = JSON.parse(body); } catch {}
  const errs = j && j.errors ? ' errors=' + JSON.stringify(j.errors) : '';
  console.log(`  ${label}: HTTP ${r.status}${j && j.message ? ' msg=' + j.message : ''}${errs}`);
  return { status: r.status, json: j };
};
const gh = async (method, url, body) => {
  const r = await fetch(url, { method, headers: hdr(), body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { r, text };
};

console.log('== Task 562 gist 422 probe ==');

// 0. Token identity + scopes (scopes header is not a secret)
{
  const { r, text } = await gh('GET', API + '/user');
  const scopes = r.headers.get('x-oauth-scopes') || '(none exposed — fine-grained token)';
  let login = '?'; try { login = JSON.parse(text).login; } catch {}
  console.log(`token GET /user: HTTP ${r.status} login=${login} scopes=[${scopes}]`);
  if (r.status !== 200) process.exit(1);
}

// 1. READ-ONLY look at the REAL gist (no mutation)
let realSize = 0;
{
  const { r, text } = await gh('GET', `${API}/gists/${REAL_GIST}`);
  if (r.status === 200) {
    const j = JSON.parse(text);
    const files = Object.entries(j.files || {}).map(([k, v]) => `${k}(${v.size}B)`);
    realSize = (j.files && j.files['PhoeniX-badges.json'] && j.files['PhoeniX-badges.json'].size) || 0;
    console.log(`REAL gist ${REAL_GIST}: owner=${j.owner && j.owner.login} files=[${files.join(', ')}] history=${(j.history || []).length}`);
    console.log(`  -> legacy chip-badges.json present: ${Object.prototype.hasOwnProperty.call(j.files || {}, 'chip-badges.json')}`);
  } else {
    console.log(`REAL gist GET: HTTP ${r.status} (read-only; probe continues on the throwaway)`);
  }
}

// 2. Throwaway gist
let tid = null;
{
  const { r, text } = await gh('POST', API + '/gists', {
    description: 'PhoeniX task562 probe — throwaway, deleted by the same run',
    public: true,
    files: { 'PhoeniX-badges.json': { content: '{"probe":true}' } },
  });
  const j = r.status === 201 ? JSON.parse(text) : null;
  tid = j && j.id;
  console.log(`throwaway create: HTTP ${r.status} id=${tid}`);
  if (!tid) { console.log(text.slice(0, 300)); process.exit(1); }
}
const cleanup = async () => {
  if (!tid) return;
  const { r } = await gh('DELETE', `${API}/gists/${tid}`);
  const gone = await fetch(`${API}/gists/${tid}`, { headers: hdr() });
  console.log(`cleanup: DELETE HTTP ${r.status}; GET-after HTTP ${gone.status} (204/200->404 = gone)`);
};
process.on('exit', () => { if (tid) console.log('LEAK CHECK: throwaway ' + tid + ' still referenced at exit — see cleanup line above'); });

try {
  const packContent = realSize > 0 ? JSON.stringify({ probe: 'task562', pad: 'x'.repeat(Math.max(0, Math.min(realSize, 900000))) }) : '{"probe":true}';

  // A. the EXACT shipped shape: content entry + null delete for an ABSENT file
  {
    const { r, text } = await gh('PATCH', `${API}/gists/${tid}`, {
      files: { 'PhoeniX-badges.json': { content: packContent }, 'chip-badges.json': null },
      description: 'PhoeniX Stream Badge pack for Nuvio',
    });
    report('A PATCH content + null-on-ABSENT legacy file (shipped shape)', r, text);
  }
  // B. content-only (no null entry)
  {
    const { r, text } = await gh('PATCH', `${API}/gists/${tid}`, {
      files: { 'PhoeniX-badges.json': { content: packContent } },
      description: 'PhoeniX Stream Badge pack for Nuvio',
    });
    report('B PATCH content-only', r, text);
  }
  // C. self-rename filename field
  {
    const { r, text } = await gh('PATCH', `${API}/gists/${tid}`, {
      files: { 'PhoeniX-badges.json': { filename: 'PhoeniX-badges.json', content: packContent } },
    });
    report('C PATCH content + SELF-RENAME filename', r, text);
  }
  // D. null delete for a file that EXISTS
  {
    const { r, text } = await gh('PATCH', `${API}/gists/${tid}`, { files: { 'probe-extra.json': { content: 'x' } } });
    report('D1 PATCH add second file', r, text);
    const r2 = await gh('PATCH', `${API}/gists/${tid}`, { files: { 'probe-extra.json': null } });
    report('D2 PATCH null on EXISTING file (true delete)', r2.r, r2.text);
  }
  // E. the belt: null-on-absent AGAIN, then content-only retry
  {
    const ra = await gh('PATCH', `${API}/gists/${tid}`, {
      files: { 'PhoeniX-badges.json': { content: packContent }, 'chip-badges.json': null },
    });
    report('E1 PATCH null-on-absent again (repro)', ra.r, ra.text);
    const rb = await gh('PATCH', `${API}/gists/${tid}`, { files: { 'PhoeniX-badges.json': { content: packContent } } });
    report('E2 PATCH content-only right after (belt law)', rb.r, rb.text);
  }
  // F. final GET of the throwaway: what did the surviving content actually land as?
  {
    const { r, text } = await gh('GET', `${API}/gists/${tid}`);
    const j = r.status === 200 ? JSON.parse(text) : null;
    const files = j ? Object.entries(j.files).map(([k, v]) => `${k}(${v.size}B)`) : [];
    console.log(`F throwaway final state: files=[${files.join(', ')}]`);
  }
} finally {
  await cleanup();
}
console.log('== probe done ==');
