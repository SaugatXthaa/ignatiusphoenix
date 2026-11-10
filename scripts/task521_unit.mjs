// Task 521 — the resolution-tier config unit battery (verification-only).
// Exercises normalizeConfig (src/utils/addonConfig.cjs) for the FIVE NEW tiers
// (576p / 240p / 144p / Unknown) and every backward-compat law:
//   - 576p inherits the 480p toggle when absent (576 rode the 480 tier before)
//   - 240p/144p are OFF when absent (heights <360 had no tier before — dropped
//     whenever a whitelist was active, so absent=off is byte-identical legacy)
//   - res_unknown absent = legacy fail-open (unknownHeights null = always keep)
//   - res_unknown present = explicit keep/drop
//   - caps: <src>_unknown key admitted; <src>_480 caps mirror to <src>_576 when
//     res_576 is absent; the pre-1440p <src>_1080→_1440 mirror keeps working
import { normalizeConfig } from '../src/utils/addonConfig.cjs';

let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (cond, m) => (cond ? ok(m) : bad(m));
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── legacy install: no new keys at all ──
{
  const c = normalizeConfig({ res_2160: 'on', res_1080: 'on', res_480: 'on', res_360: 'off' });
  assert(eq(c.heights, [2160, 1440, 1080, 576, 480]), `legacy: 1440 inherits 1080, 576 inherits 480 → heights ${JSON.stringify(c.heights)}`);
  assert(c.unknownHeights === null, 'legacy: unknownHeights null (fail-open keep stays)');
  assert(c.hasAny === true, 'legacy: hasAny');
  const c2 = normalizeConfig({ res_1080: 'on', res_480: 'off' });
  assert(!c2.heights.includes(576), 'legacy 480=off: 576 inherits OFF (dropped exactly like before)');
  const c3 = normalizeConfig({ res_1080: 'on', res_480: 'off', res_360: 'on' });
  assert(eq(c3.heights, [1440, 1080, 360]), 'legacy: 240/144 absent → OFF (h<360 dropped whenever a whitelist was active — same)');
}

// ── new-style installs: every tier explicit ──
{
  const all = normalizeConfig({
    res_2160: 'on', res_1440: 'on', res_1080: 'on', res_720: 'on', res_576: 'on',
    res_480: 'on', res_360: 'on', res_240: 'on', res_144: 'on', res_unknown: 'on',
  });
  assert(eq(all.heights, [2160, 1440, 1080, 720, 576, 480, 360, 240, 144]), `all tiers on → ${JSON.stringify(all.heights)}`);
  assert(all.unknownHeights === 'keep', 'Unknown on → keep');
  const unknownOnly = normalizeConfig({
    res_2160: 'off', res_1440: 'off', res_1080: 'off', res_720: 'off', res_576: 'off',
    res_480: 'off', res_360: 'off', res_240: 'off', res_144: 'off', res_unknown: 'on',
  });
  assert(eq(unknownOnly.heights, []), 'Unknown-only: numeric whitelist empty');
  assert(unknownOnly.unknownHeights === 'keep', 'Unknown-only: unknowns kept');
  const unknownOff = normalizeConfig({ res_1080: 'on', res_unknown: 'off' });
  assert(unknownOff.unknownHeights === 'drop', 'Unknown explicitly off → drop');
  assert(eq(unknownOff.heights, [1440, 1080]), 'Unknown off does not touch the numeric tiers');
  // res_* numeric keys only accept the string forms ('on'/'1'/'true') — a boolean true is NOT
  // on, and the new NUMERIC tiers behave EXACTLY like the existing ones (res_1080 precedent).
  // res_unknown rides the r19 on() law (boolean true = on, the SAFE direction — a hand-crafted
  // payload can never make unknowns silently disappear).
  const boolCfg = normalizeConfig({ res_1080: true, res_576: true, res_unknown: true });
  assert(!boolCfg.heights.includes(1080) && !boolCfg.heights.includes(576), 'boolean true is not "on" for numeric res keys — new tiers match the existing res_1080 law exactly');
  assert(boolCfg.unknownHeights === 'keep', 'boolean res_unknown rides the r19 on() law (true = keep, the safe direction)');
}

// ── per-source caps: new tiers + legacy mirrors ──
{
  const c = normalizeConfig({ quality_limit_moviesdrivev2_2160: 2, quality_limit_moviesdrivev2_unknown: 0, quality_limit_nexa_576: 1 });
  assert(c.qualityCaps?.moviesdrivev2_2160 === 2 && c.qualityCaps?.moviesdrivev2_unknown === 0, `caps: 2160 + the NEW unknown key admitted (${JSON.stringify(c.qualityCaps)})`);
  assert(c.qualityCaps?.nexa_576 === 1, 'caps: the 576 tier key admitted');
  // legacy mirror: res_576 absent → every <src>_480 cap mirrors onto <src>_576
  const legacy = normalizeConfig({ quality_limit_srcx_480: 1 });
  assert(legacy.qualityCaps?.srcx_576 === 1, 'legacy cap mirror: <src>_480 → <src>_576 (576 rode the 480 tier)');
  // legacy mirror still honors an explicit res_576 key (no mirroring)
  const newish = normalizeConfig({ res_576: 'on', quality_limit_srcx_480: 1 });
  assert(newish.qualityCaps?.srcx_480 === 1 && newish.qualityCaps?.srcx_576 === undefined, 'explicit res_576 → NO 480→576 cap mirror (independent per-tier caps)');
  // the pre-1440p mirror keeps working
  const qhd = normalizeConfig({ quality_limit_srcx_1080: 3 });
  assert(qhd.qualityCaps?.srcx_1440 === 3, 'pre-1440p cap mirror intact (<src>_1080 → <src>_1440)');
  // garbage caps still rejected
  const junk = normalizeConfig({ quality_limit_srcx_999: 5, quality_limit_srcx_bogus: 2 });
  assert(!junk.qualityCaps, 'junk cap keys rejected');
}

// ── the resolver-side UNKNOWN semantics live in StreamResolver's filter — the unit here
//    proves the CONFIG layer feeds it the right shape; the real-browser battery +
//    production verification prove the filter end-to-end.
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL TASK-521 UNIT CHECKS GREEN');
process.exit(fails ? 1 : 0);
