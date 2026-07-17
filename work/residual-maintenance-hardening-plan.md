# Residual maintenance hardening plan

Status: approved implementation plan — 2026-07-17

Scope is limited to the two residual findings in
`specs/maintenance-hardening.md` §Residual progress and localization hardening.
No architecture rewrite, warm-up transport redesign, production dependency, or
unrelated cleanup is authorized.

| task | SDD ref | owned files | tests | batch |
| --- | --- | --- | --- | --- |
| Write warm-up RED regressions for one-based pass metadata, pass-start timing at the first note, no advance during positive or zero rest before that note, and cancellation of stale callbacks after stop/restart | Residual §Bug contracts row 1; §Interfaces: Warm-up schedule/start | `tests/audio/warmup-engine.test.ts` | Run `npx vitest run tests/audio/warmup-engine.test.ts`; new cases must fail for missing structured progress | 1-RED |
| Write typed failure/catalog RED regressions for finite pitch-shift capability and playback reasons, complete six-locale capability composition, manual/automatic legend variants, generic unknown failure fallback, and preservation of note/semitone parameters | Residual §Bug contracts row 2; §Interfaces: Capability failures, Playback failures, Reference legend | `tests/audio/pitch-shift.test.ts`, `tests/audio/engine.test.ts`, `tests/app-runtime.test.ts`, `tests/i18n/catalog.test.ts` | Run these four files together; each new acceptance case must fail before implementation | 1-RED |
| Write Practice integration RED regressions: warm-up starts at pass 1, remains on pass 1 during rest/rerender/settings persistence, changes to pass 2 only on its structured start, resets on a fresh run/Practice entry, and all affected non-Korean states contain no Korean app copy while user/musical values remain byte-for-byte unchanged | Residual §Practice pass state; localization regression criterion; AC7–8 | `tests/ui/app.test.ts`, `work/evidence/playwright-media-smoke.spec.mjs` | Run the focused UI tests first; browser case must fail by observing the header remain on pass 1 or leaked Korean | 1-RED |
| Implement pass metadata and a structured warm-up progress callback; issue one pass-start at each first-note timer; invalidate all pending callbacks on stop/restart without changing note/rest timing | Residual §Interfaces: Warm-up schedule/start; edge rules | `src/audio/warmup-engine.ts` | `npx vitest run tests/audio/warmup-engine.test.ts`; then `npm test` before the next batch | 2-GREEN |
| Replace display-ready pitch-shift/playback reasons with finite typed codes; carry the playback reason on the structured runtime event; add exhaustive six-locale formatters for capability composition, playback fallback, and manual/automatic legends; unknown external errors map only to a generic localized state | Residual §Interfaces: Capability failures, Playback failures, Reference legend | `src/audio/pitch-shift.ts`, `src/audio/engine.ts`, `src/app-runtime.ts`, `src/i18n/catalog.ts` | Run `tests/audio/pitch-shift.test.ts`, `tests/audio/engine.test.ts`, `tests/app-runtime.test.ts`, `tests/i18n/catalog.test.ts`; then `npm test` | 2-GREEN |
| Wire structured warm-up progress into Practice, keep an active run's pass/total snapshot stable through rest and rerenders, reset on entry/fresh run, and render the typed capability, playback, and reference states with the active locale; do not inspect or translate arbitrary error text | Residual §Practice pass state; localization interfaces; AC7–8 | `src/main.ts`, `src/ui/app.ts` | Run `tests/ui/app.test.ts`, then `npm test`, `npm run build`, and the focused Playwright warm-up/localization flow | 3-INTEGRATION |
| Perform an adversarial read-only review of the SDD diff and implementation diff, concentrating on timer boundaries, stale callbacks, pass snapshots, raw-string escape paths, and arbitrary external data | Dev Pipeline H4; Residual all clauses | Read-only, no owned files | Reviewer returns `file:line` and trigger-to-failure evidence; any CRITICAL/HIGH or three findings require audit before fixes | 4-REVIEW |
| Independently audit every residual SDD clause against tests and code; classify review findings and sweep zero-rest/stopped-run races plus all six locale variants | Dev Pipeline H5; Residual all clauses; AC7–8 | Read-only, no owned files | Conformance matrix must report no missing/incomplete/deviation/over-build item | 5-AUDIT |
| Fix confirmed findings only in their original ownership sets, rerun affected RED/GREEN checks, then repeat read-only review and audit; stop after three cycles and present options | Dev Pipeline H6 | Original owner files only; no cross-owner edits | Affected focused tests plus full unit/build/browser gates after each cycle | 6-FIX |
| Run release gates and report evidence without extending manual-device claims | Maintenance Verification 3–4; AC6–8 | Read-only unless a confirmed gate defect returns to its owner | `npm test`; `npm run build`; `npm run test:e2e`; `git diff --check`; no open CRITICAL/HIGH; conformance PASS | 7-GATE |

## Dependencies and ownership conflicts

- Batch 2 tasks are parallel-safe: warm-up engine files do not overlap the
  typed failure/catalog files.
- Batch 3 is sequential after both Batch 2 tasks because `src/main.ts` and
  `src/ui/app.ts` consume both finalized interfaces.
- All Practice rendering, pass-state, and composed-message work has one owner;
  splitting `src/ui/app.ts` would create overlapping localization and progress
  edits.
- `src/audio/engine.ts`, `src/app-runtime.ts`, and their failure types stay with
  the typed-failure owner so raw strings cannot survive between independently
  designed interfaces.
- The existing dirty worktree is the baseline. Workers patch their owned files
  in place and must not reset, overwrite, commit, or clean unrelated changes.
