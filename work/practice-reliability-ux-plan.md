# Practice Reliability and UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make local practice playback, recorded results, export, and pitch
feedback reliable while replacing the editor and Practice controls with a
cross-platform, accessible control surface.

**Architecture:** `LocalPracticeSession` becomes the sole playback lifecycle
owner and emits structured state. Browser and future app-container media/export
differences are behind capability ports. UI consumes explicit playback, source
preview, media-result, and timestamped-pitch state rather than inferring state
from status strings.

**Tech Stack:** TypeScript, Vite, Web Audio, AudioWorklet/OfflineAudioContext,
MediaRecorder, IndexedDB, Web Share, Vitest, Playwright.

---

## File ownership and batches

| Batch | Owned production files | Tests | Depends on |
| --- | --- | --- | --- |
| A | `src/practice/scheduler.ts`, `src/app-runtime.ts`, `src/audio/engine.ts`, `src/main.ts` | scheduler, runtime, engine tests | none |
| B | `src/media/recording.ts`, `src/media/export.ts`, `src/main.ts`, `src/storage/local-store.ts` | media, export, storage tests | A lifecycle contract |
| C | `src/ui/app.ts`, `src/ui/time.ts`, `src/ui/pitch-chart.ts`, `src/styles.css` | UI, time, pitch-chart, styles tests | A/B interfaces |
| D | `playwright.config.ts`, `work/evidence/playwright-media-smoke.spec.mjs`, `work/evidence/manual-device-e2e-checklist.md`, `work/evidence/validation.md` | Playwright and manual evidence | A-C |

No batch may change another batch’s owned production files. `src/main.ts` is
integrated only after the tests for A and B are green, because it wires both
ports.

### Task 1: Define and test playback lifecycle state

**Files:**
- Modify: `src/practice/scheduler.ts`
- Modify: `src/app-runtime.ts`
- Modify: `tests/practice/scheduler.test.ts`
- Modify: `tests/app-runtime.test.ts`

- [ ] **Step 1: Write failing scheduler tests for pause and rest progress.**

```ts
it('freezes a rest countdown and resumes the same next pass', () => {
  vi.useFakeTimers();
  const events: SchedulerEvent[] = [];
  const scheduler = new PracticeScheduler({ loopCount: 2, restSeconds: 2 }, (event) => events.push(event));
  scheduler.start();
  scheduler.completePass();
  vi.advanceTimersByTime(700);
  scheduler.pause();
  vi.advanceTimersByTime(2_000);
  scheduler.resume();
  vi.advanceTimersByTime(1_300);
  expect(events).toContainEqual({ type: 'play', pass: 2 });
});
```

- [ ] **Step 2: Run the focused test and observe RED.**

Run: `npm test -- tests/practice/scheduler.test.ts`

Expected: failure because `pause` and `resume` do not exist.

- [ ] **Step 3: Add scheduler state and 100 ms rest-progress events.**

```ts
export type SchedulerEvent =
  | { type: 'play'; pass: number }
  | { type: 'rest-start'; nextPass: number; remainingMs: number }
  | { type: 'rest-progress'; nextPass: number; remainingMs: number }
  | { type: 'paused' }
  | { type: 'complete' };
```

`pause()` records active-song or rest remaining state and clears timers.
`resume()` restarts the exact pending state. `stop()` clears every callback.

- [ ] **Step 4: Add a runtime regression test for result transition teardown.**

```ts
it('stops source playback and scheduled rest before a result is shown', async () => {
  const audio = { play: vi.fn(async () => undefined), stop: vi.fn() };
  const session = new LocalPracticeSession(audio);
  session.setTemplate(template);
  await session.start();
  session.stop();
  expect(audio.stop).toHaveBeenCalledOnce();
});
```

- [ ] **Step 5: Run focused lifecycle tests.**

Run: `npm test -- tests/practice/scheduler.test.ts tests/app-runtime.test.ts`

Expected: all lifecycle tests pass.

### Task 2: Add reliable preview and offline key-render boundaries

**Files:**
- Modify: `src/audio/engine.ts`
- Modify: `src/audio/pitch-shift.ts`
- Modify: `tests/audio/engine.test.ts`
- Modify: `tests/audio/pitch-shift.test.ts`

- [ ] **Step 1: Write failing tests for preview position and key-render failure.**

```ts
expect(resolvePlaybackSegment({ startSec: 2, endSec: 5, sourceDurationSec: 10 }, 10))
  .toEqual({ startSec: 2, durationSec: 3 });
await expect(renderShiftedSegment({ shift: -2, segment })).rejects.toThrow('key-shift-render-failed');
```

- [ ] **Step 2: Run the focused tests and observe RED.**

Run: `npm test -- tests/audio/engine.test.ts tests/audio/pitch-shift.test.ts`

Expected: failure because no render cache/failure contract exists.

- [ ] **Step 3: Implement a single-shift local render cache.**

```ts
interface PreparedShift { shift: number; segment: PlaybackSegment; buffer: AudioBuffer; }
```

Use an offline render for the resolved segment, reject timeout/non-finite data,
retain one prepared shift, and preserve original-key playback if preparation
fails. Expose preview play/pause/seek progress through a callback; do not add a
second audio graph.

- [ ] **Step 4: Run focused audio tests.**

Run: `npm test -- tests/audio/engine.test.ts tests/audio/pitch-shift.test.ts`

Expected: all focused audio tests pass.

### Task 3: Make recording results playable or honestly recoverable

**Files:**
- Create: `src/media/export.ts`
- Modify: `src/media/recording.ts`
- Modify: `src/storage/local-store.ts`
- Modify: `tests/media/recording.test.ts`
- Create: `tests/media/export.test.ts`

- [ ] **Step 1: Write failing media capability and export-port tests.**

```ts
expect(selectPlayableContainer({
  canRecord: (type) => type === 'video/webm;codecs=vp8,opus',
  canPlay: () => ''
})).toEqual({ mimeType: 'audio/webm;codecs=opus', hasVideo: false, extension: 'webm' });

await exportRecording(recording, sharePort);
expect(sharePort.share).toHaveBeenCalledWith(expect.any(File));
```

- [ ] **Step 2: Run the focused tests and observe RED.**

Run: `npm test -- tests/media/recording.test.ts tests/media/export.test.ts`

Expected: failure because playback compatibility and export ports do not exist.

- [ ] **Step 3: Implement record+play selection and export fallback.**

```ts
export interface LocalExportPort {
  canShareFile(file: File): boolean;
  share(file: File): Promise<void>;
  download(file: File): void;
}
```

Select a video container only when both ports support it. Construct a local
`File`; share it when supported and otherwise use the download port. Preserve
the recording when media verification or export fails.

- [ ] **Step 4: Run focused media tests.**

Run: `npm test -- tests/media/recording.test.ts tests/media/export.test.ts tests/storage/local-store.test.ts`

Expected: all media tests pass.

### Task 4: Build timestamped pitch and chart primitives

**Files:**
- Create: `src/ui/time.ts`
- Create: `src/ui/pitch-chart.ts`
- Modify: `tests/ui/app.test.ts`
- Create: `tests/ui/time.test.ts`
- Create: `tests/ui/pitch-chart.test.ts`

- [ ] **Step 1: Write failing formatting and chart-window tests.**

```ts
expect(formatPracticeTime(65.4)).toBe('01:05.4');
expect(parsePracticeTime('01:05.4')).toBeCloseTo(65.4);
expect(projectPitchWindow(samples, { lowMidi: 48, highMidi: 60 }).gaps).toHaveLength(1);
```

- [ ] **Step 2: Run the focused tests and observe RED.**

Run: `npm test -- tests/ui/time.test.ts tests/ui/pitch-chart.test.ts`

Expected: failure because formatting/parser and chart projection do not exist.

- [ ] **Step 3: Implement pure time and chart helpers.**

```ts
export interface PitchViewport { lowMidi: number; highMidi: number; }
export interface PitchSummary { lowNote: string | null; highNote: string | null; }
```

Keep unvoiced timestamp frames, segment chart paths at gaps, show natural-note
labels and accidental ticks for exactly one octave, and shift octave only after
hysteresis rules are met.

- [ ] **Step 4: Run focused helper tests.**

Run: `npm test -- tests/ui/time.test.ts tests/ui/pitch-chart.test.ts`

Expected: all chart helper tests pass.

### Task 5: Replace editor, practice, and result interaction surfaces

**Files:**
- Modify: `src/ui/app.ts`
- Modify: `src/styles.css`
- Modify: `tests/ui/app.test.ts`
- Modify: `tests/ui/styles.test.ts`

- [ ] **Step 1: Write failing UI tests for the required states.**

```ts
expect(root.getByRole('button', { name: '일시정지' })).not.toBeNull();
expect(root.querySelector('[data-rest-remaining]')?.textContent).toBe('00:01.8');
expect(root.querySelector('[data-waveform-playhead]')).not.toBeNull();
expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();
```

- [ ] **Step 2: Run the focused UI tests and observe RED.**

Run: `npm test -- tests/ui/app.test.ts tests/ui/styles.test.ts`

Expected: failure because the pause, countdown, playhead, and pitch-axis
contracts do not exist.

- [ ] **Step 3: Implement the control-surface components.**

Use native buttons, labelled range inputs, `aria-valuetext` time labels,
`role="status"` for normal playback/rest updates, and `role="alert"` for
media/export errors. Keep keyboard set-point controls and direct time entry as
alternatives to waveform drag/seek. The result view must wait for media
readiness and offer the export-port action with a retained-media error state.

- [ ] **Step 4: Implement token-only light/dark styles and responsive states.**

Use the existing semantic variables. Define default, hover, focus, active,
disabled, pending, error, and paused states. At narrow widths stack secondary
controls without hiding status or chart labels; do not add raw colours outside
the token layer.

- [ ] **Step 5: Run focused UI tests.**

Run: `npm test -- tests/ui/app.test.ts tests/ui/styles.test.ts tests/ui/time.test.ts tests/ui/pitch-chart.test.ts`

Expected: all focused UI tests pass.

### Task 6: Integrate lifecycle, recording, and browser ports

**Files:**
- Modify: `src/main.ts`
- Modify: `tests/app-runtime.test.ts`
- Modify: `tests/ui/app.test.ts`

- [ ] **Step 1: Write failing integration tests for result transition teardown and media errors.**

```ts
await finishRecording();
expect(session.stop).toHaveBeenCalledOnce();
expect(root.textContent).toContain('이 결과는 이 브라우저에서 미리 재생할 수 없습니다.');
```

- [ ] **Step 2: Run the focused integration tests and observe RED.**

Run: `npm test -- tests/app-runtime.test.ts tests/ui/app.test.ts`

Expected: failure because result navigation does not own source teardown or
media readiness state.

- [ ] **Step 3: Wire standard browser ports.**

The web port uses `navigator.canShare`, `navigator.share`, and a Blob download
anchor. A future app container injects the same `LocalExportPort` behavior.
`stopActiveRecording` stops the practice session and warm-up engine before
calling `showRecording`.

- [ ] **Step 4: Run integration tests.**

Run: `npm test -- tests/app-runtime.test.ts tests/ui/app.test.ts tests/media/recording.test.ts tests/media/export.test.ts`

Expected: all integration tests pass.

### Task 7: Browser evidence and UX QA

**Files:**
- Modify: `work/evidence/playwright-media-smoke.spec.mjs`
- Modify: `work/evidence/manual-device-e2e-checklist.md`
- Modify: `work/evidence/validation.md`
- Modify: `playwright.config.ts`

- [ ] **Step 1: Extend Playwright with fake-device result checks.**

```ts
await expect(page.locator('[data-local-media]')).toHaveCount(1);
await expect(page.locator('[data-result-state]')).toHaveAttribute('data-result-state', 'playable');
await expect(page.getByRole('button', { name: '파일로 내보내기' })).toBeVisible();
```

- [ ] **Step 2: Run browser RED and observe failure.**

Run: `npm run test:e2e`

Expected: failure until result media state and export action are exposed.

- [ ] **Step 3: Add screenshot, state, and responsive checks.**

Run Playwright at 320 px and desktop in light/dark for editor, paused practice,
resting practice, result playable, and result error. Verify no horizontal
overflow and that keyboard-visible controls retain names and states.

- [ ] **Step 4: Update manual-device evidence.**

Document Android Chrome, desktop Chrome/Edge, iOS Safari, and app-container
checks for record→play, export/share, pause/resume, key shifts, reduced motion,
and audio-only fallback.

- [ ] **Step 5: Run final automated gates.**

Run: `npm test && npm run typecheck && npm run build && npm run test:e2e`

Expected: zero test failures, successful typecheck/build, and green fake-media
browser flow. Record the actual result in `work/evidence/validation.md`.

## Plan self-review

| SDD requirement | Plan task |
| --- | --- |
| Lifecycle pause/teardown/countdown | 1, 6 |
| Key-shift render gate | 2 |
| Record/play/export truthfulness | 3, 6, 7 |
| Cross-platform ports | 3, 6 |
| Range selection and time format | 2, 4, 5 |
| Pitch chart and recorded review | 4, 5 |
| UX/a11y/responsive QA | 5, 7 |

No production behavior is omitted. Physical-device audio and media checks remain
manual release gates and cannot be represented as passed by CI.
