# Feature Specification: Live provider verification + audit-cf-run2 closeout (Task 443)

**Created**: 2026-11-03 · **Status**: Completed same-session · **Flow**: spec-kit (constitution check applied; small measured scope)

**Input**: User order: "do all the remaining, pending and scheduled task now and complete it."

## Scope (the two remaining inherited items)

1. **GT 429 + AI-translate all-provider verification + keys 实证** — completed WITHOUT raw key material via the deployed surfaces: prod `POST /api/subtitles/test-translation` (the dashboard Test-button machinery) and the owner-default `/subtitles` census path (rules 114/116 — config-less requests inherit the operator's stored config; provider identities read from the addon's own kp telemetry + track refs, never from key bytes).
2. **audit-cf-run2 closeout** — the run's ephemeral artifacts (REPORT.md/findings.json/coverage ledger) died in the sandbox recycle; the authoritative outcomes live in worklog Task 435/436. Closeout = fresh re-verification at the current tip + PERMANENT tracked artifacts under `security-audit/audit-cf-run2/` so no recycle can ever destroy the audit record again.

## Requirements & measured results

- **FR-001** GT keyless AI translation must answer LIVE VALID through prod's own egress → **MEASURED: valid=true, "Hallo Welt.", 1482ms** (today's live-probe 429 is the SANDBOX egress artifact, re-confirmed).
- **FR-002** every keyed provider id (gemini/openai/anthropic/deepl/deepseek/xai/mistral/openrouter/cfworkers/custom) must answer honestly without keys, never crash, never fake-valid → **MEASURED: 10/10 honest "provider not configured (key/URL missing)" verdicts, 0 crashes**.
- **FR-003** the 4 stored subtitle keys must be verified live in-pipeline → **MEASURED (owner-default census)**: `keys=4, cfgSrc=owner-default` active; subdl 16+5, wyzie 10, jimaku 7 (anime) delivered; subsource ran clean (0 on the two probe titles, honest); keyless layer (tsdb/natsuki/granite/subtitlecat) delivering; dual materialized both rounds. Task-436's full 4/4 pipeline proof stands; keyed AI providers activate the moment the owner pastes keys in the dashboard (its Test button is the per-provider live verdict).
- **FR-004** run-1 findings' fixes must still hold at v1.9.234 → **MEASURED: task405_audit_reverify 31/0**.
- **FR-005** run-2 outcomes must be recorded permanently → **security-audit/audit-cf-run2/{REPORT.md, findings.json}** committed (reconstructed from worklog Task 435/436 records + fresh stamps, labeled as such).
- **FR-006** no raw credential may be read, printed or stored by any probe in this task → honored (census/test routes only).

## Success criteria

- **SC-001**: Every remaining inherited item has a measured verdict or a documented honest blocker (none remain open).
- **SC-002**: The audit record survives recycles (tracked in-repo).
- **SC-003**: Regression floor green; deploy verified.
