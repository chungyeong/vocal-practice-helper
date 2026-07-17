# Microphone Gate and Live-Pitch Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve the song-editor draft, require a working microphone before Practice appears, and make live-pitch capture and graph rendering stable, diagnosable, and resistant to one-frame octave spikes.

**Architecture:** Add small stateful units for editor drafts and pitch stabilization, then keep browser resource ownership in `LivePitchMonitor` and view-state ownership in `renderApp`. Raw capture level, periodic pitch estimation, temporal stabilization, and chart projection remain separate stages so silence, low-confidence input, and visible pitch cannot be confused.

**Tech Stack:** TypeScript, Web Audio API, Media Capture API, vanilla DOM/SVG, Vitest, Playwright, Vite PWA shell

---

### Task 1: Preserve source-independent editor draft state

**Files:**
- Create: `src/ui/editor-draft.ts`
- Create: `tests/ui/editor-draft.test.ts`
- Modify: `src/ui/app.ts`
- Modify: `tests/ui/app.test.ts`

- [ ] **Step 1: Write failing pure draft tests**

Create `tests/ui/editor-draft.test.ts` with:

```ts
import { createSongEditorDraft, updateSongEditorDraft } from '../../src/ui/editor-draft';

describe('song editor draft', () => {
  it('uses the documented new-template defaults', () => {
    expect(createSongEditorDraft()).toEqual({
      name: '새 노래 연습',
      semitoneShift: 0,
      loopCount: 3,
      restSeconds: 2
    });
  });

  it('seeds a saved template and updates one owned field without replacing the others', () => {
    const draft = createSongEditorDraft({
      name: '후렴',
      semitoneShift: -2,
      loopCount: 5,
      restSeconds: 1.5
    });

    expect(updateSongEditorDraft(draft, { name: '후렴 고음' })).toEqual({
      name: '후렴 고음',
      semitoneShift: -2,
      loopCount: 5,
      restSeconds: 1.5
    });
  });
});
```

- [ ] **Step 2: Run the pure draft test and verify RED**

Run:

```bash
npm test -- tests/ui/editor-draft.test.ts
```

Expected: FAIL because `src/ui/editor-draft.ts` does not exist.

- [ ] **Step 3: Implement the draft value object**

Create `src/ui/editor-draft.ts`:

```ts
export interface SongEditorDraft {
  name: string;
  semitoneShift: number;
  loopCount: number;
  restSeconds: number;
}

export function createSongEditorDraft(seed: Partial<SongEditorDraft> = {}): SongEditorDraft {
  return {
    name: seed.name ?? '새 노래 연습',
    semitoneShift: seed.semitoneShift ?? 0,
    loopCount: seed.loopCount ?? 3,
    restSeconds: seed.restSeconds ?? 2
  };
}

export function updateSongEditorDraft(
  current: SongEditorDraft,
  patch: Partial<SongEditorDraft>
): SongEditorDraft {
  return { ...current, ...patch };
}
```

- [ ] **Step 4: Add the editor rerender regression test**

In `tests/ui/app.test.ts`, add a test that:

```ts
it('preserves source-independent editor values across both source inspection renders', async () => {
  let finishInspect: ((preview: { durationSec: number; waveformPeaks: number[] }) => void) | undefined;
  const onInspectSource = vi.fn(() => new Promise<{ durationSec: number; waveformPeaks: number[] }>((resolve) => {
    finishInspect = resolve;
  }));
  renderApp(root, { onInspectSource });
  root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();

  const name = root.querySelector<HTMLInputElement>('[name="template-name"]')!;
  const loops = root.querySelector<HTMLSelectElement>('[name="loops"]')!;
  const rest = root.querySelector<HTMLSelectElement>('[name="rest"]')!;
  name.value = '내가 정한 이름';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  loops.value = '5';
  loops.dispatchEvent(new Event('change', { bubbles: true }));
  rest.value = '1.5';
  rest.dispatchEvent(new Event('change', { bubbles: true }));
  root.querySelector<HTMLButtonElement>('[data-action="editor-shift-down"]')?.click();

  const source = new File(['audio'], 'song.mp3', { type: 'audio/mpeg' });
  const file = root.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(file, 'files', { value: [source] });
  file.dispatchEvent(new Event('change', { bubbles: true }));

  expect(root.querySelector<HTMLInputElement>('[name="template-name"]')?.value).toBe('내가 정한 이름');
  finishInspect?.({ durationSec: 120, waveformPeaks: [0.2, 0.8] });
  await vi.waitFor(() => expect(root.querySelector('[data-waveform]')).not.toBeNull());
  expect(root.querySelector<HTMLInputElement>('[name="template-name"]')?.value).toBe('내가 정한 이름');
  expect(root.querySelector<HTMLInputElement>('[name="semitone"]')?.value).toBe('-1');
  expect(root.querySelector<HTMLSelectElement>('[name="loops"]')?.value).toBe('5');
  expect(root.querySelector<HTMLSelectElement>('[name="rest"]')?.value).toBe('1.5');
});
```

Add a second replacement test proving segment inputs and reference events are reset while the four draft fields remain.

- [ ] **Step 5: Run the UI regression and verify RED**

Run:

```bash
npm test -- tests/ui/app.test.ts -t "preserves source-independent editor values"
```

Expected: FAIL because the first file-selection render restores `새 노래 연습` and default settings.

- [ ] **Step 6: Wire the explicit draft into `renderApp`**

In `src/ui/app.ts`:

```ts
import {
  createSongEditorDraft,
  updateSongEditorDraft,
  type SongEditorDraft
} from './editor-draft';
```

Add `let editorDraft = createSongEditorDraft();`, reset it in `new-template`,
seed it in `openEditor`, update it from template-name input, loop/rest changes,
and editor key actions, and pass it to `renderView`.

Render these controls from `editorDraft`:

```ts
value="${escapeAttribute(editorDraft.name)}"
${editorKeyStepper(editorDraft.semitoneShift)}
${loopOptions(editorDraft.loopCount)}
${restOptions(editorDraft.restSeconds)}
```

Use the draft snapshot for name/key/repeat/rest in practice-start and
template-update input builders; continue reading source-dependent segment values
from the current source controls.

- [ ] **Step 7: Run editor tests and verify GREEN**

Run:

```bash
npm test -- tests/ui/editor-draft.test.ts tests/ui/app.test.ts -t "draft|source-independent|selected local source"
```

Expected: all selected tests PASS.

- [ ] **Step 8: Commit the editor batch**

```bash
git add src/ui/editor-draft.ts src/ui/app.ts tests/ui/editor-draft.test.ts tests/ui/app.test.ts
git commit -m "fix: preserve editor draft across source selection"
```

### Task 2: Align periodic detection and stabilize large jumps

**Files:**
- Create: `src/audio/pitch-stabilizer.ts`
- Create: `tests/audio/pitch-stabilizer.test.ts`
- Modify: `src/audio/pitch.ts`
- Modify: `tests/audio/live-pitch.test.ts`
- Modify: `tests/audio/pitch.test.ts`

- [ ] **Step 1: Add RED tests for noisy periodic input and non-periodic noise**

In `tests/audio/live-pitch.test.ts`, add deterministic fixtures and assert:

```ts
it('accepts a moderately noisy periodic vocal frame at the voiced confidence contract', () => {
  const estimated = estimatePitchYin(noisyHarmonicWave(220, 48_000, 2_048, 0.3), 48_000);

  expect(estimated).not.toBeNull();
  expect(estimated?.frequencyHz).toBeGreaterThan(210);
  expect(estimated?.frequencyHz).toBeLessThan(235);
  expect(estimated?.confidence).toBeGreaterThanOrEqual(0.8);
});

it('does not fabricate pitch from deterministic non-periodic noise', () => {
  expect(estimatePitchYin(deterministicNoise(2_048, 0.5), 48_000)).toBeNull();
});
```

- [ ] **Step 2: Run the estimator tests and verify RED**

Run:

```bash
npm test -- tests/audio/live-pitch.test.ts
```

Expected: the noisy periodic fixture FAILS because the current YIN threshold is
0.10.

- [ ] **Step 3: Match YIN acceptance to the confidence contract**

In `src/audio/pitch.ts`, introduce:

```ts
export const MIN_SIGNAL_RMS = 0.01;
const YIN_THRESHOLD = 0.15;

export function calculateRms(samples: Float32Array): number {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}
```

Use `calculateRms(samples) < MIN_SIGNAL_RMS` for silence and
`cumulativeMean[lag] < YIN_THRESHOLD` for the periodic estimate. Add optional
`inputLevel?: number` to `DetectedPitch` for legacy stored-recording
compatibility.

- [ ] **Step 4: Add RED stabilizer tests**

Create `tests/audio/pitch-stabilizer.test.ts`:

```ts
import { PitchStabilizer } from '../../src/audio/pitch-stabilizer';

const estimate = (frequencyHz: number) => ({ frequencyHz, confidence: 0.9 });

describe('PitchStabilizer', () => {
  it('turns an isolated octave error into a gap after a stable note', () => {
    const stabilizer = new PitchStabilizer();
    expect(stabilizer.accept(estimate(392))?.frequencyHz).toBe(392);
    expect(stabilizer.accept(estimate(784))).toBeNull();
    expect(stabilizer.accept(estimate(392))?.frequencyHz).toBe(392);
  });

  it('accepts a sustained large leap on the second consistent frame', () => {
    const stabilizer = new PitchStabilizer();
    stabilizer.accept(estimate(392));
    expect(stabilizer.accept(estimate(523.25))).toBeNull();
    expect(stabilizer.accept(estimate(525))?.frequencyHz).toBe(525);
  });
});
```

- [ ] **Step 5: Run stabilizer tests and verify RED**

Run:

```bash
npm test -- tests/audio/pitch-stabilizer.test.ts
```

Expected: FAIL because `PitchStabilizer` does not exist.

- [ ] **Step 6: Implement the two-frame large-jump stabilizer**

Create `src/audio/pitch-stabilizer.ts` with a class that:

```ts
import type { PitchEstimate } from './pitch';

const LARGE_JUMP_SEMITONES = 5;
const CANDIDATE_TOLERANCE_SEMITONES = 1;

const semitoneDistance = (leftHz: number, rightHz: number) =>
  Math.abs(12 * Math.log2(rightHz / leftHz));

export class PitchStabilizer {
  private stable: PitchEstimate | null = null;
  private candidate: PitchEstimate | null = null;

  accept(estimate: PitchEstimate | null): PitchEstimate | null {
    if (!estimate) {
      this.candidate = null;
      return null;
    }
    if (!this.stable || semitoneDistance(this.stable.frequencyHz, estimate.frequencyHz) < LARGE_JUMP_SEMITONES) {
      this.stable = estimate;
      this.candidate = null;
      return estimate;
    }
    if (this.candidate && semitoneDistance(this.candidate.frequencyHz, estimate.frequencyHz) <= CANDIDATE_TOLERANCE_SEMITONES) {
      this.stable = estimate;
      this.candidate = null;
      return estimate;
    }
    this.candidate = estimate;
    return null;
  }

  reset(): void {
    this.stable = null;
    this.candidate = null;
  }
}
```

- [ ] **Step 7: Run pitch tests and verify GREEN**

Run:

```bash
npm test -- tests/audio/live-pitch.test.ts tests/audio/pitch.test.ts tests/audio/pitch-stabilizer.test.ts
```

Expected: all selected tests PASS.

- [ ] **Step 8: Commit the detector batch**

```bash
git add src/audio/pitch.ts src/audio/pitch-stabilizer.ts tests/audio/live-pitch.test.ts tests/audio/pitch.test.ts tests/audio/pitch-stabilizer.test.ts
git commit -m "fix: stabilize noisy live pitch estimates"
```

### Task 3: Make microphone startup transactional and bounded

**Files:**
- Modify: `src/audio/live-pitch-monitor.ts`
- Modify: `tests/audio/live-pitch-monitor.test.ts`

- [ ] **Step 1: Add RED startup and cleanup tests**

Add tests proving:

```ts
it('resumes a suspended audio context before emitting pitch', async () => {
  const resume = vi.fn(async () => { context.state = 'running'; });
  const context = createContext({ state: 'suspended', resume });
  const monitor = createMonitor({ context });

  await monitor.start(vi.fn());

  expect(resume).toHaveBeenCalledOnce();
});

it('stops the acquired track and closes the context when startup fails', async () => {
  const trackStop = vi.fn();
  const context = createContext({ createAnalyser: () => { throw new Error('analyser failed'); } });
  const monitor = createMonitor({ context, trackStop });

  await expect(monitor.start(vi.fn())).rejects.toThrow('analyser failed');
  expect(trackStop).toHaveBeenCalledOnce();
  expect(context.close).toHaveBeenCalledOnce();
});
```

Also assert the exact raw-oriented audio constraints and stale-start cleanup
after `stop()` wins during pending `getUserMedia`. Add:

```ts
it('keeps an already-running monitor instead of reacquiring the microphone', async () => {
  const onPitch = vi.fn();
  const monitor = createMonitor();

  await monitor.start(onPitch);
  await monitor.start(onPitch);

  expect(mediaDevices.getUserMedia).toHaveBeenCalledOnce();
  expect(firstTrack.stop).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run startup tests and verify RED**

Run:

```bash
npm test -- tests/audio/live-pitch-monitor.test.ts -t "suspended|startup fails|stale"
```

Expected: FAIL because the monitor has no context-state handling or
transactional cleanup.

- [ ] **Step 3: Add RED cadence and input-level tests**

Use controlled `now()` and queued animation callbacks:

```ts
expect(received[0]?.inputLevel).toBeGreaterThan(0.01);
nowMs = 40;
callbacks.shift()?.(40);
expect(received).toHaveLength(1);
nowMs = 80;
callbacks.shift()?.(80);
expect(received).toHaveLength(2);
```

Add an audible non-periodic frame assertion with `voiced === false` and
`inputLevel > MIN_SIGNAL_RMS`.

- [ ] **Step 4: Run cadence tests and verify RED**

Run:

```bash
npm test -- tests/audio/live-pitch-monitor.test.ts -t "80 ms|input level"
```

Expected: FAIL because every animation frame currently runs YIN and emitted
samples contain no input level.

- [ ] **Step 5: Implement transactional startup, resume, cadence, and reuse**

In `src/audio/live-pitch-monitor.ts`:

- Extend `AudioContextLike` with optional `state` and `resume`.
- Add a generation counter so `stop()` invalidates pending starts.
- Return from `start()` without reacquiring resources when the monitor is
  already running; update the active callback reference instead.
- Request:

```ts
{
  audio: {
    autoGainControl: false,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false
  },
  video: false
}
```

- Resume a suspended context and reject if it cannot reach `running`.
- Reuse one `Float32Array(FRAME_SIZE)`.
- Run analysis only when `now - lastAnalysisMs >= 80`.
- Calculate `inputLevel`, pass the raw estimate through `PitchStabilizer`, and
  emit either the stabilized pitch or an unvoiced sample with the same level.
- On every failure or stale generation, stop tracks, disconnect nodes, close
  the context, and never schedule another frame.

- [ ] **Step 6: Run monitor and pitch tests and verify GREEN**

Run:

```bash
npm test -- tests/audio/live-pitch-monitor.test.ts tests/audio/live-pitch.test.ts tests/audio/pitch-stabilizer.test.ts
```

Expected: all selected tests PASS.

- [ ] **Step 7: Commit the monitor batch**

```bash
git add src/audio/live-pitch-monitor.ts tests/audio/live-pitch-monitor.test.ts
git commit -m "fix: make live microphone analysis resilient"
```

### Task 4: Render truthful graph points without vertical spikes

**Files:**
- Modify: `src/ui/pitch-chart.ts`
- Modify: `tests/ui/pitch-chart.test.ts`
- Modify: `src/ui/app.ts`
- Modify: `tests/ui/app.test.ts`

- [ ] **Step 1: Add RED projection tests**

In `tests/ui/pitch-chart.test.ts`, add:

```ts
it('starts a new segment across a five-semitone jump', () => {
  const projection = projectPitchWindow([
    sample({ timestampMs: 0, note: 'G4' }),
    sample({ timestampMs: 80, note: 'C5' })
  ], { viewport: createPitchViewport(60), nowMs: 80, windowMs: 1_000 });

  expect(projection.segments.map((segment) => segment.points.length)).toEqual([1, 1]);
});
```

Retain the existing unvoiced-gap behavior.

- [ ] **Step 2: Run projection test and verify RED**

Run:

```bash
npm test -- tests/ui/pitch-chart.test.ts -t "five-semitone"
```

Expected: FAIL with one connected two-point segment.

- [ ] **Step 3: Break chart segments on large adjacent jumps**

In `projectPitchWindow`, compare the current MIDI value with the last point.
When the absolute difference is at least five semitones, push the current
segment and start a new one before adding the new point.

- [ ] **Step 4: Add a RED visible-single-point UI test**

In `tests/ui/app.test.ts`, enter ready Practice, call `setLivePitch` once with a
voiced G4 sample, and assert:

```ts
expect(root.querySelector('[data-live-curve] circle')).not.toBeNull();
```

Also feed voiced G4 then voiced C5 and assert there is no two-point connecting
path.

- [ ] **Step 5: Run the point test and verify RED**

Run:

```bash
npm test -- tests/ui/app.test.ts -t "single voiced|vertical"
```

Expected: FAIL because `pitchPathMarkup` emits only `M x y`.

- [ ] **Step 6: Render one-point segments as circles**

Update `pitchPathMarkup` so a one-point segment returns:

```ts
`<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5" fill="currentColor"/>`
```

Segments of two or more points continue to render as stroked paths.

- [ ] **Step 7: Run chart and UI tests and verify GREEN**

Run:

```bash
npm test -- tests/ui/pitch-chart.test.ts tests/ui/app.test.ts -t "five-semitone|single voiced|vertical"
```

Expected: all selected tests PASS.

- [ ] **Step 8: Commit the chart batch**

```bash
git add src/ui/pitch-chart.ts src/ui/app.ts tests/ui/pitch-chart.test.ts tests/ui/app.test.ts
git commit -m "fix: prevent live pitch graph spikes"
```

### Task 5: Gate Practice on a ready microphone and localize diagnostics

**Files:**
- Modify: `src/ui/app.ts`
- Modify: `src/styles.css`
- Modify: `src/i18n/catalog.ts`
- Modify: `tests/ui/app.test.ts`
- Modify: `tests/i18n/catalog.test.ts`

- [ ] **Step 1: Add RED microphone state-machine tests**

Cover all entry paths with a deferred `onStartPitchMonitor`:

```ts
it('shows only the microphone gate until automatic startup succeeds', async () => {
  let resolveStart: (() => void) | undefined;
  const onStartPitchMonitor = vi.fn(() => new Promise<void>((resolve) => { resolveStart = resolve; }));
  const app = renderApp(root, { onStartPitchMonitor });

  app.navigate('practice');

  expect(onStartPitchMonitor).toHaveBeenCalledOnce();
  expect(root.querySelector('[data-microphone-gate]')).not.toBeNull();
  expect(root.querySelector('[data-action="toggle-playback"]')).toBeNull();
  expect(root.querySelector('[data-action="toggle-recording"]')).toBeNull();
  resolveStart?.();
  await vi.waitFor(() => expect(root.querySelector('[data-live-curve]')).not.toBeNull());
  expect(root.querySelector('[data-action="start-pitch-monitor"]')).toBeNull();
});
```

Add tests for permission denial, generic failure, retry success, duplicate retry
while pending, late completion after leaving Practice, saved-template entry,
new-song entry, and warm-up entry.

- [ ] **Step 2: Run gate tests and verify RED**

Run:

```bash
npm test -- tests/ui/app.test.ts -t "microphone gate|automatic startup|retry"
```

Expected: FAIL because Practice currently renders before permission and requires
the manual pitch button.

- [ ] **Step 3: Implement the Practice microphone state machine**

In `src/ui/app.ts`, replace `microphoneUnavailable` with:

```ts
type PracticeMicrophoneState = 'idle' | 'requesting' | 'ready' | 'denied' | 'failed';
let practiceMicrophoneState: PracticeMicrophoneState = 'idle';
let microphoneAttempt = 0;
```

Add `startPracticeMicrophone()` that:

- increments and captures an attempt token;
- renders `requesting`;
- invokes `onStartPitchMonitor` exactly once;
- changes to `ready`, `denied`, or `failed` only when the attempt is still
  current and the current view is Practice.

Entering Practice calls this helper automatically. Leaving Practice invalidates
the attempt. `retry-microphone` calls it only when no attempt is pending.
Completely remove the `start-pitch-monitor` action and button.

- [ ] **Step 4: Render only the gate before ready**

Add a dedicated gate containing:

```html
<section class="microphone-gate" data-microphone-gate aria-live="polite">
  <p class="kicker">마이크 필수</p>
  <h1>마이크를 연결하고 있습니다</h1>
  <p>피치 분석을 준비한 뒤 연습 화면을 엽니다.</p>
</section>
```

Denied/failed states show an explanation, `data-action="retry-microphone"`, and
the existing leave action. Full Practice markup is rendered only for `ready`.

- [ ] **Step 5: Distinguish silence from audible-undetected input**

Extend `LivePitchView` with optional `inputLevel`. In `updateLivePitch`:

```ts
if (!pitch.voiced) {
  note.textContent = localizeAppCopy(locale, '감지 전');
  status.textContent = localizeAppCopy(
    locale,
    (pitch.inputLevel ?? 0) >= 0.01 ? '음높이 분석 중' : '입력 대기'
  );
  return;
}
```

- [ ] **Step 6: Add complete six-locale copy and tests**

Add translations for the gate headings, descriptions, retry action, and
`음높이 분석 중` to `src/i18n/catalog.ts`. Update locale-matrix tests to prove
every gate state and input status contains no Korean leakage outside Korean.
Remove the obsolete `피치 보기 시작` translations.

- [ ] **Step 7: Run UI and locale tests and verify GREEN**

Run:

```bash
npm test -- tests/ui/app.test.ts tests/i18n/catalog.test.ts
```

Expected: both files PASS with no locale leakage.

- [ ] **Step 8: Commit the gate batch**

```bash
git add src/ui/app.ts src/styles.css src/i18n/catalog.ts tests/ui/app.test.ts tests/i18n/catalog.test.ts
git commit -m "feat: require microphone before practice"
```

### Task 6: Preserve the active monitor through recording and refresh the PWA

**Files:**
- Modify: `src/main.ts`
- Verify: `tests/audio/live-pitch-monitor.test.ts`
- Verify: `tests/practice/recording-lifecycle.test.ts`
- Modify: `public/sw.js`
- Modify: `tests/pwa/pwa.test.ts`
- Modify: `work/evidence/playwright-media-smoke.spec.mjs`

- [ ] **Step 1: Verify the RED monitor-ownership regression from Task 3**

The `keeps an already-running monitor` test from Task 3 is the executable
resource-ownership regression: a redundant startup cannot stop the first track
or reacquire the microphone. Keep the existing lifecycle test proving Practice
exit does stop the monitor.

- [ ] **Step 2: Run ownership tests and verify RED**

Run:

```bash
npm test -- tests/audio/live-pitch-monitor.test.ts -t "already-running"
npm test -- tests/practice/recording-lifecycle.test.ts
```

Expected before Task 3: the already-running assertion FAILS because a second
`start()` stops the first track and reacquires the microphone. Expected after
Task 3: it passes, and the Practice-exit lifecycle test remains green.

- [ ] **Step 3: Remove recording-owned pitch restart**

In `src/main.ts`, delete the `resolveStartedResourceOwnership(
pitchMonitor.start(...))` block from `onToggleRecording`. Keep the monitor
started by Practice entry and keep recording pitch samples fed by the existing
`reportLivePitch` callback. Remove the now-unused import.

- [ ] **Step 4: Add and verify browser acceptance**

Update `work/evidence/playwright-media-smoke.spec.mjs` to assert:

- editor draft values survive a deferred source inspection;
- Practice shows no transport before deferred microphone success;
- successful startup has a live chart and no pitch-start button;
- denied startup shows retry and no playback/record controls;
- a single voiced sample produces a visible point.

Run:

```bash
npm run test:e2e
```

Expected before implementation alignment: at least the old manual-monitor
expectation or new gate assertion FAILS. After alignment: all E2E tests PASS.

- [ ] **Step 5: Add a RED cache-version assertion**

Update `tests/pwa/pwa.test.ts` to expect
`vocal-practice-shell-v7`, preserve v7, and delete v2 through v6.

Run:

```bash
npm test -- tests/pwa/pwa.test.ts
```

Expected: FAIL because `public/sw.js` still uses v6.

- [ ] **Step 6: Bump the shell cache**

Change the first line of `public/sw.js` to:

```js
const CACHE_NAME = 'vocal-practice-shell-v7';
```

- [ ] **Step 7: Run runtime, PWA, and E2E checks**

Run:

```bash
npm test -- tests/practice/recording-lifecycle.test.ts tests/pwa/pwa.test.ts
npm run test:e2e
```

Expected: all selected unit and browser tests PASS.

- [ ] **Step 8: Commit the integration batch**

```bash
git add src/main.ts public/sw.js tests/pwa/pwa.test.ts work/evidence/playwright-media-smoke.spec.mjs
git commit -m "fix: keep live pitch active through recording"
```

### Task 7: H-tier review, audit, and release gates

**Files:**
- Verify: `docs/superpowers/specs/2026-07-17-microphone-gate-and-live-pitch-reliability-design.md`
- Verify: `specs/local-vocal-practice-pwa.md`
- Verify: `specs/practice-reliability-and-ux.md`
- Verify: `specs/release-hardening.md`
- Verify: all implementation and test files changed by Tasks 1–6

- [ ] **Step 1: Run focused regression suites**

```bash
npm test -- \
  tests/ui/editor-draft.test.ts \
  tests/audio/live-pitch.test.ts \
  tests/audio/pitch.test.ts \
  tests/audio/pitch-stabilizer.test.ts \
  tests/audio/live-pitch-monitor.test.ts \
  tests/ui/pitch-chart.test.ts \
  tests/ui/app.test.ts \
  tests/i18n/catalog.test.ts \
  tests/practice/recording-lifecycle.test.ts \
  tests/pwa/pwa.test.ts
```

Expected: every focused test PASS.

- [ ] **Step 2: Run complete production gates**

```bash
npm run build
npm test
npm run test:e2e
git diff --check
```

Expected: build exits 0, all Vitest and Playwright tests pass, and diff check is
empty.

- [ ] **Step 3: Run read-only adversarial review**

Give the approved SDD, this plan, and `git diff 5b9e6bf..HEAD` to
`dev-pipeline-adversarial-reviewer`. Every finding must include file:line and a
trigger-to-failure chain.

- [ ] **Step 4: Run independent conformance audit**

Give the same inputs plus the review report to `dev-pipeline-plan-auditor`.
Require a requirement-to-test-to-code mapping and confirmation or rejection of
every review finding.

- [ ] **Step 5: Fix only confirmed findings and repeat affected gates**

For each confirmed finding, add or adjust a failing regression test first,
observe RED, implement the minimal fix, and rerun the affected focused suite.
Repeat review/audit for changed scope. Stop and report options after three fix
cycles.

- [ ] **Step 6: Verify the deployed production bundle**

Push `main`, build the exact pushed commit, deploy the saved bundle, then verify
desktop and mobile-width Practice entry, permission gate, retry state, draft
retention, continuous pitch graph, isolated spike filtering, and recording
continuity against the deployed URL.

- [ ] **Step 7: Record final evidence**

Update this plan's checkboxes and append exact build, unit, E2E, review, audit,
commit, remote SHA, deployment URL, and remaining real-device risk. Do not
claim real microphone behavior beyond the devices actually tested.
