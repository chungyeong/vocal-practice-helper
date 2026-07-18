# E2E microphone-gate hang — LR-1 diagnosis record

Date: 2026-07-18
Commit under test: 29f86a9 (main) and worktree branch `claude/uncommitted-branches-list-4c594c`
SDD: `specs/launch-readiness.md` LR-1

## Symptom

Local `npm run test:e2e` on macOS failed 10/16. Every failure showed the same
page state: the app stuck on the microphone gate ("마이크를 연결하고 있습니다 /
연결 중…", `requesting` state) until the 30 s test timeout. The 6 tests that do
not require the microphone monitor (320 px viewport, locale switching, editor
draft) passed. Fake-media flags (`--use-fake-ui-for-media-stream`,
`--use-fake-device-for-media-stream`, `playwright.config.ts:16-18`) were active.
This machine has a physical microphone (`system_profiler` confirmed), so the
"no audio input device" hypothesis was rejected.

## Verdict: environment (not an app regression, not a test defect)

Root cause: macOS TCC (privacy) microphone authorization. When Playwright's
`chrome-headless-shell` calls `getUserMedia`, Chromium's audio service touches
the CoreAudio input path even with fake-device flags, and `coreaudiod`/`tccd`
evaluate `kTCCServiceMicrophone` for the *responsible process* — the terminal's
parent app (`com.anthropic.claude-code`). At failure time that permission was
**undetermined**, and a headless browser cannot present the system prompt, so
authorization never completes. `getUserMedia` neither resolves nor rejects
(a rejection would have shown the app's `denied`/`failed` UI), and the gate
(`src/ui/app.ts` `runPracticeMicrophoneAttempt` →
`src/audio/live-pitch-monitor.ts` `getUserMedia` await) waits forever.

## Evidence

1. Preserved Playwright trace (copy extracted to scratchpad `trace1/`): last
   action `evaluateExpression "() => window.__completeMicrophoneRequest()"`
   with no `after` event — real `getUserMedia` pending > 26 s. Page snapshot
   shows the `requesting` gate (not `denied`/`failed`). Trace wallTime
   2026-07-18 12:42:07.
2. macOS unified log 12:42:07.646 `tccd`: `AUTHREQ` msgID=623.2005,
   `service=kTCCServiceMicrophone`, accessing=`headless_shell`
   (chromium_headless_shell-1228), responsible/subject=
   `com.anthropic.claude-code` → `AUTHREQ_RESULT authValue=1` (undetermined),
   `authReason=0` (no stored decision). No real authorization grant occurred in
   the 12:42–12:43 failure window.
3. 15:49:27.632 `tccd`: `Publishing TCCDEvent: type=Create,
   service=kTCCServiceMicrophone, identifier=com.anthropic.claude-code` —
   permission record created (allowed).
4. Re-query after grant (16:02–16:03), msgID=623.2062/2064/2067/2069 →
   `authValue=2` (allowed), `authReason=2` (user set).
5. Reproduction after grant: diagnostic spec showed `getUserMedia` resolves
   immediately (`tracks=audio:Fake Default Audio Input:live`), permission
   state `prompt`, `AudioContext` initially `running`. Failing tests `:83` and
   `:155` re-ran 2/2 green; `:83 --repeat-each=5` (5 parallel workers) 5/5
   green — same code, same commit.
6. Full-suite confirmation on the launch-readiness worktree (all LR changes
   applied): `npm run test:e2e` → **16 passed (15.5 s)**, exit 0
   (2026-07-18, after the TCC grant).

Note: `playwright.config.ts` uses a single spec file without `fullyParallel`,
so the original failing run was one sequential worker — the parallel-contention
hypothesis is also excluded.

## Actions

- No code change required for LR-1 (gate behavior under a never-settling
  `getUserMedia` is an environment condition; an optional watchdog timeout in
  the microphone gate is tracked as post-launch hardening, out of LR scope).
- Prevention: before running media e2e on macOS, verify the terminal's parent
  app has Microphone permission **allowed** (System Settings → Privacy &
  Security → Microphone). The dangerous state is *undetermined*, which hangs
  headless runs; *denied* fails fast with visible UI.
- Launch checklist: confirm `npm run test:e2e` 16/16 green on the official
  Linux CI runner (`vocal-drill-ci`, `.gitea/workflows/delivery.yml` web job)
  for the release commit — recorded in
  `work/evidence/manual-device-e2e-checklist.md`.
