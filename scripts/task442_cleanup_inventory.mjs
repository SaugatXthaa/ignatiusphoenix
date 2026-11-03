#!/usr/bin/env node
// Task 442 cleanup inventory: classify every tracked file under scripts/ against
// the Task-420 retention doctrine (rules.md §D.24), then reference-check candidates.
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const REPO = '/home/z/my-project/phoenix-analysis';
const tracked = execSync('git ls-files', { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);

const BATTERY = new Set(['task426_translation_unit.mjs','task419_tenies_unit.mjs','task416_size_unit.mjs','task416_vidy_note_unit.mjs','task416_status_truth_unit.mjs','task394_cf_hardening_unit.mjs','task394_egress_closure_unit.mjs','task393_consent_unit.mjs','task398_account_protection_unit.mjs','task404_account_protection.mjs','task408_4k_sources_unit.mjs','task100_unit.mjs','task124_unit.mjs','task141_unit.mjs','task143_unit.mjs','task382_sanitize_unit.mjs','task388_reorder_and_hunt.mjs','task390_unit.mjs','task396_hunt_unit.mjs','task400_activity_panel_unit.mjs','task269_wiring_audit.mjs','task266_unit_subtitles.mjs','task110_boot_verify.mjs','task124_e2e_sync.mjs','task266_e2e_config.mjs']);
const RUNNERS = new Set(['task397_battery.sh','task380_german_sources_battery.sh','task380_stream_e2e.sh','build_formatter_bundle.sh']);
const STANDING = new Set(['task51_verify_all.cjs','task215_source_meta_inventory.cjs']);
const NEW442 = new Set(['task442_blocked_recovery_watch.mjs']);

function classify(file) {
  const base = file.split('/').pop();
  const m = base.match(/^task(\d+)/);
  const num = m ? parseInt(m[1], 10) : null;
  if (BATTERY.has(base)) return 'RETAIN-battery-suite';
  if (RUNNERS.has(base)) return 'RETAIN-runner';
  if (STANDING.has(base)) return 'RETAIN-standing-tool';
  if (NEW442.has(base)) return 'RETAIN-task442';
  if (num !== null && num >= 400) return 'RETAIN-task>=400';
  if (num !== null) return 'CANDIDATE';
  return 'CANDIDATE-nonTask';
}

const scripts = tracked.filter(f => f.startsWith('scripts/'));
const cls = {};
for (const f of scripts) {
  const c = classify(f);
  (cls[c] = cls[c] || []).push(f);
}
for (const c of Object.keys(cls).sort()) {
  console.log(`\n## ${c} (${cls[c].length})`);
  if (c.startsWith('CANDIDATE')) console.log(cls[c].join('\n'));
}

// Non-script tracked files sanity: list top-level dirs distribution
console.log('\n## tracked file distribution (non-scripts)');
const dist = {};
for (const f of tracked.filter(f => !f.startsWith('scripts/'))) {
  const top = f.includes('/') ? f.split('/')[0] : '<root>';
  dist[top] = (dist[top] || 0) + 1;
}
console.log(Object.entries(dist).sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k}: ${v}`).join('\n'));

// Root-level tracked files (potential strays)
console.log('\n## root-level tracked files');
console.log(tracked.filter(f => !f.includes('/')).join('\n'));

// Untracked (excluding ignored) — strays
console.log('\n## untracked non-ignored (strays)');
try {
  const out = execSync('git status --porcelain', { cwd: REPO, encoding: 'utf8' });
  console.log(out.split('\n').filter(l => l.startsWith('??')).join('\n') || '  (none)');
} catch (e) { console.log('  ERR', e.message); }
