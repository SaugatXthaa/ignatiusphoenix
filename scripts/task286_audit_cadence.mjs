#!/usr/bin/env node
// Task 286 — security-audit CADENCE TRACKER (security-audit/RUNBOOK.md line 15).
// Answers the one-glance question: is a security-audit run DUE?
//
//   node scripts/task286_audit_cadence.cjs [--json]
//
// Rules implemented (RUNBOOK):
//   • quick-profile run due every ~10 task commits touching src/, OR
//   • immediately after ANY change to routing/auth/proxy/upload/account code,
//   • standard-profile run on every manifest major/minor bump.
// The LAST AUDIT commit is located by message marker (SECURITY-AUDIT RUN) on
// the merged history; drift is measured from there to HEAD.
import { execSync } from 'node:child_process';

const REPO = new URL('..', import.meta.url).pathname;
const sh = (c) => execSync(c, { encoding: 'utf8', cwd: REPO }).trim();

let lastAudit = null;
try {
  const h = sh(`git log --all --oneline --grep="SECURITY-AUDIT RUN" -1 --format="%h %ci %s"`);
  lastAudit = h ? h.split(/\s+/)[0] : null;
} catch { /* not a git checkout */ }
if (!lastAudit) { console.log('AUDIT CADENCE: unknown (no audit-marker commit found)'); process.exit(2); }

const srcCommits = Number(sh(`git rev-list --count ${lastAudit}..HEAD -- src/`));
const changed = sh(`git diff --stat ${lastAudit}..HEAD -- src/`).split('\n').filter(Boolean);
const filesTouched = changed.length ? changed.slice(0, -1).map((l) => l.split('|')[0].trim()) : [];
const sensitive = filesTouched.filter((f) => /(index\.js|userStore|auth|proxy|upload|configSync|streamGate|Fetcher|addonConfig)/i.test(f));
const manifest = sh(`git show ${lastAudit}:src/index.js 2>/dev/null | rg -m1 "const VERSION" || true`).match(/'([\d.]+)'/)?.[1] || '';
const headV = sh(`rg -m1 "const VERSION" src/index.js || true`).match(/'([\d.]+)'/)?.[1] || '';
const [mA, miA] = manifest.split('.').map(Number);
const [mB, miB] = headV.split('.').map(Number);
const majorMinorBump = mA !== mB || miA !== miB;

const dueQuick = srcCommits >= 10 || sensitive.length > 0;
const dueStandard = majorMinorBump;
const verdict = dueStandard ? 'STANDARD RUN DUE (manifest major/minor bumped)'
  : dueQuick ? `QUICK RUN DUE (${srcCommits} src commits since ${lastAudit}${sensitive.length ? `; sensitive surfaces: ${sensitive.join(', ')}` : ''})`
  : `OK — ${srcCommits} src commits since last audit (${lastAudit}), no sensitive-surface changes`;

const out = { lastAuditCommit: lastAudit, srcCommitsSince: srcCommits, filesTouched, sensitiveSurfaces: sensitive, versionAtLastAudit: manifest, versionNow: headV, dueQuick, dueStandard, verdict };
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
else console.log(`AUDIT CADENCE: ${verdict}`);
process.exit(dueQuick || dueStandard ? 1 : 0);
