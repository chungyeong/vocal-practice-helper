# Maintenance Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use
> `superpowers:test-driven-development` for every behavior and the routed
> `dev-pipeline-*` agents for implementation, review, and audit. Steps use
> checkbox syntax for tracking.

**Goal:** Close every confirmed maintenance-hardening defect while preserving
the current dirty worktree and the local-only product boundary.

**Architecture:** Keep the current application structure, but move persistence
atomicity into IndexedDB field-owned transactions, centralize recording cleanup
behind one idempotent failure path, and thread the active locale through DOM
mutation helpers. Service-worker and database upgrades receive explicit
lifecycle handling. Browser and native contract tests prove integration without
claiming physical-device certification.

**Tech Stack:** TypeScript 7, Vitest 4, fake-indexeddb, Playwright 1.61,
IndexedDB, MediaRecorder, service workers, Capacitor 8.

**Dirty-worktree rule:** Do not reset, replace, or commit pre-existing user
changes. Each checkpoint records `git diff --check`, focused tests, and owned
files instead of creating partial commits that would capture unrelated hunks.

---

### Task 1: Service-worker cache rollover

**Files:**
- Modify: `tests/pwa/pwa.test.ts`
- Modify: `public/sw.js`

- [ ] Add a VM-backed worker test that captures `activate` and `fetch` handlers.
  It must assert that activation deletes `vocal-practice-shell-v2`, preserves the
  current cache and `third-party-cache`, and that fetch calls
  `caches.open('vocal-practice-shell-v3').match(request)` rather than global
  `caches.match(request)`.
- [ ] Run `npm test -- tests/pwa/pwa.test.ts` and observe failures because old
  caches are not deleted and global cache lookup is used.
- [ ] Change activation to remove only superseded app-shell caches and change
  fetch to use the opened current cache for lookup and population.
- [ ] Re-run the focused test and `git diff --check`.

### Task 2: IndexedDB lifecycle and atomic template fields

**Files:**
- Modify: `tests/storage/local-store.test.ts`
- Modify: `src/storage/local-store.ts`

- [ ] Add tests proving an opened store closes when a higher database version is
  requested; a blocked v1→v2 open rejects with an actionable error; a late
  success closes its connection; concurrent title and repeat/rest updates both
  survive and each returns the canonical stored template.
- [ ] Run `npm test -- tests/storage/local-store.test.ts` and observe missing
  lifecycle handling and field-owned update APIs.
- [ ] Register `versionchange` on successful connections and make blocked open
  settle once, rejecting visibly and closing any later database result.
- [ ] Add `updateTemplateTitle(id, name, updatedAt)` and
  `updateTemplateRepeatSettings(id, settings, updatedAt)` as read-modify-write
  operations inside `readwrite` transactions. Reject missing templates and
  return the stored result.
- [ ] Re-run the storage suite and `git diff --check`.

### Task 3: Recording capability and failure lifecycle

**Files:**
- Modify: `tests/media/recording.test.ts`
- Modify: `src/media/recording.ts`

- [ ] Add controllable fake streams/tracks, recorder, and sink tests for default
  audio-only selection, unsupported-video fallback before camera permission,
  denied-camera fallback, composition/draft/constructor/start rollback, empty
  draft discard, immediate chunk-write cleanup, partial retention, and racing
  stop idempotency.
- [ ] Run `npm test -- tests/media/recording.test.ts` and confirm each missing
  boundary fails for the expected resource/fallback assertion.
- [ ] Extend recording options with typed fallback and fatal-error callbacks and
  an injectable media support/recorder boundary only as needed by real behavior.
  Select the requested result kind before permissions, centralize cleanup, track
  successful chunks, discard only empty drafts, and make stop/failure share one
  idempotent termination path.
- [ ] Re-run the recording suite and `git diff --check`.

### Task 4: Explicit analysis, title commit, replay reset, and localization

**Files:**
- Modify: `tests/ui/app.test.ts`
- Modify: `tests/i18n/catalog.test.ts`
- Modify: `src/ui/app.ts`
- Modify: `src/i18n/catalog.ts`

- [ ] Replace the auto-analysis test with two assertions: decoded selection does
  not analyze, and one explicit button click analyzes exactly once. Preserve the
  stale-generation and save-disabled-during-analysis cases.
- [ ] Add UI tests proving Enter plus focus loss calls the title persistence port
  once, a rejected commit restores the canonical title, and repeat controls stay
  independently usable.
- [ ] Add a completed-run replay test that records a first range, returns idle,
  starts again, and observes an empty range before the next sample; verify pause
  and resume preserve the range.
- [ ] Add per-locale tests for post-render transport, result status, live pitch,
  warm-up target, practice summary, recording button, and new camera fallback.
- [ ] Run the focused UI/i18n suites and observe the expected RED failures.
- [ ] Remove decode-triggered analysis. Introduce one guarded title commit path.
  Reset pitch state only on an idle→playing new run. Pass `locale` into every
  mutation helper and resolve app-owned strings through the local catalog.
- [ ] Re-run both suites and `git diff --check`.

### Task 5: Runtime integration

**Files:**
- Modify: `src/main.ts`
- Modify only if a focused regression requires it: `tests/app-runtime.test.ts`

- [ ] Wire the practice title callback to title-only persistence and repeat/rest
  callback to repeat-only persistence. Replace `currentTemplate` with each
  canonical returned result and update session repeat settings from that result.
- [ ] Wire recording fallback and fatal callbacks to current-locale messages,
  timer/active-state cleanup, recording-control reset, and recoverable-draft
  refresh.
- [ ] Run storage, recording, UI, app-runtime, recording-lifecycle suites and
  `npm run typecheck`.

### Task 6: Browser, native, and toolchain contracts

**Files:**
- Modify: `work/evidence/playwright-media-smoke.spec.mjs`
- Modify: `playwright.config.ts`
- Delete: `android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java`
- Create: `android/app/src/androidTest/java/com/vocalpractice/helper/ExampleInstrumentedTest.java`
- Modify: `tests/pwa/native-container.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `.nvmrc`
- Modify: `.gitea/workflows/delivery.yml`
- Modify: `tests/ci/delivery-workflow.test.ts`

- [ ] Make Playwright derive the permission origin from the navigated page,
  explicitly select camera mode, assert a `<video>` result, and verify selection
  alone does not analyze before the explicit action.
- [ ] Add native contract tests for the real Java package and application ID,
  then relocate/fix the instrumentation smoke file.
- [ ] Record Node `22` and npm `10.9.8` in `.nvmrc`, `engines`, and
  `packageManager`; regenerate the lockfile exactly once with npm 10.9.8.
- [ ] Add `git diff --check` to the web delivery gate and assert it in the
  workflow test. Do not add device/instrumentation success claims.
- [ ] Run focused delivery/native tests, `npm run test:e2e`, and
  `git diff --check`. Do not run `cap sync`.

### Task 7: H-tier review, audit, and gate

**Files:** read-only first; confirmed fixes return only to the owner above.

- [ ] Run `npm test`, `npm run build`, `npm run test:e2e`, and
  `git diff --check` from fresh commands.
- [ ] Send the approved SDD and full diff to the routed read-only adversarial
  reviewer. Fix only confirmed findings and re-run affected checks.
- [ ] Send SDD, plan, diff, and review report to the independent auditor. Require
  conformance PASS and no open CRITICAL/HIGH finding.
- [ ] Re-review and re-audit changed scope; stop after three fix cycles.
- [ ] Report physical-device media, installed-PWA rollover, and signed native
  release as residual manual gates rather than completed evidence.

## Plan self-review

- Spec coverage: Tasks 1–6 map every clause and acceptance criterion in
  `specs/maintenance-hardening.md`; Task 7 maps the final gate.
- Ownership: Tasks 1–4 are disjoint; Task 5 is sequential because it consumes
  storage, recording, and UI contracts; Task 6 follows integration.
- Placeholder scan: no `TBD`, `TODO`, deferred behavior, or unspecified test
  command remains.
- Type consistency: title and repeat APIs return canonical `PracticeTemplate`;
  recording callbacks are consumed only after Task 3 defines them.
