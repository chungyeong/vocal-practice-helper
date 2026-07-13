# Manual Reference-Pitch Template Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a student create a local, time-stamped piano-note reference while previewing a song and compare its transposed stepped line with their live pitch.

**Architecture:** Store optional reference events directly on a song template. A pure reference module validates held-note events, and chart helpers project a dashed target line from each live-pitch frame's source-song position. The editor owns note entry at the preview playhead; Practice owns reference display and applies the session's active semitone shift only when that pass begins.

**Tech Stack:** TypeScript, IndexedDB record storage, native HTML audio preview, Web Audio playback position, SVG, Vitest, Playwright.

---

## File ownership and batches

| Batch | Owned production files | Tests | Depends on |
| --- | --- | --- | --- |
| A | `src/practice/reference-pitch.ts`, `src/storage/local-store.ts`, `src/app-runtime.ts` | `tests/practice/reference-pitch.test.ts`, `tests/storage/local-store.test.ts`, `tests/app-runtime.test.ts` | none |
| B | `src/ui/pitch-chart.ts`, `src/ui/app.ts`, `src/styles.css` | `tests/ui/pitch-chart.test.ts`, `tests/ui/app.test.ts` | A types |
| C | `src/audio/engine.ts`, `src/app-runtime.ts`, `src/main.ts` | `tests/audio/engine.test.ts`, `tests/app-runtime.test.ts`, `tests/ui/app.test.ts` | A/B contracts |
| D | `work/evidence/playwright-media-smoke.spec.mjs`, `work/evidence/manual-device-e2e-checklist.md`, `work/evidence/validation.md` | `npm run test:e2e` | A-C |

## Task 1: Define local reference events and persist them

**Files:**
- Create: `src/practice/reference-pitch.ts`
- Modify: `src/storage/local-store.ts`
- Modify: `src/app-runtime.ts`
- Test: `tests/practice/reference-pitch.test.ts`
- Test: `tests/storage/local-store.test.ts`
- Test: `tests/app-runtime.test.ts`

- [x] **Step 1: Write failing held-note and transposition tests.**

```ts
import { heldReferenceMidiAt, normalizeReferencePitchEvents } from '../../src/practice/reference-pitch';

expect(normalizeReferencePitchEvents([
  { timeSec: 4, midi: 69 },
  { timeSec: 1, midi: 67 },
  { timeSec: 4, midi: 71 }
], 10)).toEqual([
  { timeSec: 1, midi: 67 },
  { timeSec: 4, midi: 71 }
]);
expect(heldReferenceMidiAt([{ timeSec: 1, midi: 67 }, { timeSec: 4, midi: 71 }], 3.9, -2)).toBe(65);
expect(heldReferenceMidiAt([{ timeSec: 1, midi: 67 }, { timeSec: 4, midi: 71 }], 4, -2)).toBe(69);
```

- [x] **Step 2: Run the new test and observe RED.**

Run: `npm test -- tests/practice/reference-pitch.test.ts`

Expected: FAIL because the reference module does not exist.

- [x] **Step 3: Implement the pure reference module.**

```ts
export interface ReferencePitchEvent { timeSec: number; midi: number; }

export function normalizeReferencePitchEvents(events: readonly ReferencePitchEvent[], sourceDurationSec: number): ReferencePitchEvent[] {
  const byTime = new Map<number, ReferencePitchEvent>();
  for (const event of events) {
    if (Number.isFinite(event.timeSec) && event.timeSec >= 0 && event.timeSec <= sourceDurationSec && Number.isInteger(event.midi) && event.midi >= 24 && event.midi <= 108) {
      byTime.set(Number(event.timeSec.toFixed(3)), { timeSec: Number(event.timeSec.toFixed(3)), midi: event.midi });
    }
  }
  return [...byTime.values()].sort((left, right) => left.timeSec - right.timeSec);
}

export function heldReferenceMidiAt(events: readonly ReferencePitchEvent[], sourceTimeSec: number | null, semitoneShift: number): number | null {
  if (sourceTimeSec === null) return null;
  let held: ReferencePitchEvent | null = null;
  for (const event of events) {
    if (event.timeSec > sourceTimeSec) break;
    held = event;
  }
  return held ? held.midi + semitoneShift : null;
}
```

- [x] **Step 4: Add the optional template field without changing the IndexedDB object store.**

```ts
export interface PracticeTemplate {
  // existing fields
  referencePitches?: ReferencePitchEvent[];
}
```

`createStartPracticeHandler` initializes `referencePitches: []`. `updatePracticeTemplate` normalizes incoming events against `template.source.durationSec`. Old records remain valid because the property is optional.

- [x] **Step 5: Run focused storage/runtime tests.**

Run: `npm test -- tests/practice/reference-pitch.test.ts tests/storage/local-store.test.ts tests/app-runtime.test.ts`

Expected: PASS; a saved template round-trips its normalized reference events and legacy templates remain readable.

## Task 2: Project a transposed reference line without joining gaps

**Files:**
- Modify: `src/ui/pitch-chart.ts`
- Test: `tests/ui/pitch-chart.test.ts`

- [x] **Step 1: Write a failing chart projection test.**

```ts
expect(projectReferencePitchLine([
  { timestampMs: 0, sourceTimeSec: 1, note: 'C4', cents: 0, voiced: true },
  { timestampMs: 100, sourceTimeSec: null, note: '—', cents: 0, voiced: false },
  { timestampMs: 200, sourceTimeSec: 4, note: 'E4', cents: 0, voiced: true }
], [{ timeSec: 0, midi: 60 }, { timeSec: 3, midi: 64 }], -2, chartOptions).segments).toHaveLength(2);
```

- [x] **Step 2: Run the focused test and observe RED.**

Run: `npm test -- tests/ui/pitch-chart.test.ts`

Expected: FAIL because `projectReferencePitchLine` is missing.

- [x] **Step 3: Implement source-time aligned projection.**

```ts
export interface SourceTimedPitchSample extends PitchChartSample { sourceTimeSec: number | null; }

export function projectReferencePitchLine(samples: readonly SourceTimedPitchSample[], events: readonly ReferencePitchEvent[], semitoneShift: number, options: PitchChartOptions): PitchChartProjection {
  // use each sample timestamp for x, heldReferenceMidiAt(event, sample.sourceTimeSec, semitoneShift) for y
  // start a new segment when sourceTimeSec is null or no event is held
}
```

The target uses exactly the same x-axis timestamp and viewport mapping as the live line. It never analyses the source MP3 or invents a target when no event exists.

- [x] **Step 4: Run focused chart tests.**

Run: `npm test -- tests/ui/pitch-chart.test.ts`

Expected: PASS; the live chart still keeps unvoiced gaps, while reference gaps are based on missing source time or missing reference events.

## Task 3: Add reference-note entry to the source editor

**Files:**
- Modify: `src/ui/app.ts`
- Modify: `src/styles.css`
- Modify: `src/app-runtime.ts`
- Test: `tests/ui/app.test.ts`
- Test: `tests/app-runtime.test.ts`

- [x] **Step 1: Write failing UI tests for entry, replacement, clear, and copy.**

```ts
preview.currentTime = 12.4;
root.querySelector<HTMLButtonElement>('[data-reference-midi="67"]')?.click();
expect(root.querySelector('[data-reference-event="12.4"]')?.textContent).toContain('G4');
expect(root.textContent).toContain('현재 위치에서 건반을 누르면 다음 음까지 기준음으로 유지됩니다.');
root.querySelector<HTMLButtonElement>('[data-action="clear-reference-pitches"]')?.click();
expect(root.querySelector('[data-reference-event]')).toBeNull();
```

- [x] **Step 2: Run the UI test and observe RED.**

Run: `npm test -- tests/ui/app.test.ts`

Expected: FAIL because the editor has no reference piano or reference event state.

- [x] **Step 3: Implement editor-local reference state.**

`LocalPracticeApp` keeps `editingReferencePitches: ReferencePitchEvent[]`. It loads from `editingTemplate.referencePitches`, resets on `new-template`, and includes the state in both `PracticeStartInput` and `PracticeTemplateUpdateInput`.

```ts
if (action === 'add-reference-pitch' && sourcePreview) {
  const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
  const midi = Number(target.closest<HTMLElement>('[data-reference-midi]')?.dataset.referenceMidi);
  editingReferencePitches = normalizeReferencePitchEvents([
    ...editingReferencePitches,
    { timeSec: Number((preview?.currentTime ?? 0).toFixed(1)), midi }
  ], sourcePreview.durationSec);
  render();
}
```

Render a compact octave selector and 12 labelled piano buttons for the selected octave. The user can choose C2 through C6; sharp keys use accessible names such as `C♯4 기준음 추가`. Display saved events as `MM:SS.t · G4` rows with a per-row delete and a clear-all action. The explanatory copy is `현재 위치에서 건반을 누르면 다음 음까지 기준음으로 유지됩니다.`

- [x] **Step 4: Add styles and keyboard affordances.**

Use a `reference-editor` fieldset, native buttons with 44 px targets, existing focus tokens, and no raw colors. Keep the piano entry below the waveform controls, hidden until a local source preview is ready.

- [x] **Step 5: Run focused editor/runtime tests.**

Run: `npm test -- tests/ui/app.test.ts tests/app-runtime.test.ts`

Expected: PASS; current-time note entry is sorted/replaced correctly and both new/save template handlers receive the reference sequence.

## Task 4: Align the reference line to actual practice playback and active key

**Files:**
- Modify: `src/audio/engine.ts`
- Modify: `src/app-runtime.ts`
- Modify: `src/main.ts`
- Modify: `src/ui/app.ts`
- Test: `tests/audio/engine.test.ts`
- Test: `tests/app-runtime.test.ts`
- Test: `tests/ui/app.test.ts`

- [x] **Step 1: Write failing playback-position and active-key tests.**

```ts
expect(engine.playbackPositionSec).toBeCloseTo(43.25);
session.changeSemitone(-2);
onEnded?.();
expect(session.activeSemitoneShift).toBe(-2);
```

- [x] **Step 2: Run focused tests and observe RED.**

Run: `npm test -- tests/audio/engine.test.ts tests/app-runtime.test.ts`

Expected: FAIL because neither active source position nor active shift is exposed.

- [x] **Step 3: Expose only read-only active playback data.**

```ts
get playbackPositionSec(): number | null {
  const active = this.activePlayback;
  if (!active || !this.context) return null;
  return active.segment.startSec + resolvePlaybackOffset({ offsetSec: active.offsetSec, startedAtSec: active.startedAtSec, nowSec: this.context.currentTime, durationSec: active.segment.durationSec });
}

get activeSemitoneShift(): number { return this.currentShift; }
```

`main.ts` passes `audio.playbackPositionSec` into every live pitch frame. On a scheduler `play` event, it updates the UI's active reference shift from `session.activeSemitoneShift`; a queued editor key change does not move the reference early.

- [x] **Step 4: Render reference and explanatory copy in Practice.**

```ts
<g data-reference-curve></g>
<g data-live-curve></g>
<p data-pitch-legend>주황 점선은 기준음, 파란 선은 내 목소리입니다.</p>
```

The reference group is only present when the template has events. Its line is orange, dashed, and behind the blue live curve. When no event is available at the current source time, it has a gap rather than a guessed value.

- [x] **Step 5: Run focused audio/runtime/UI tests.**

Run: `npm test -- tests/audio/engine.test.ts tests/app-runtime.test.ts tests/ui/app.test.ts`

Expected: PASS; reference source time aligns to the active segment, paused playback freezes it, and the dashed line shifts only at the next pass after a queued key change.

## Task 5: Full verification and release evidence

**Files:**
- Modify: `work/evidence/playwright-media-smoke.spec.mjs`
- Modify: `work/evidence/manual-device-e2e-checklist.md`
- Modify: `work/evidence/validation.md`

- [x] **Step 1: Add Playwright coverage for the empty-reference and explanatory-copy states.**

```js
await expect(page.getByText('주황 점선은 기준음, 파란 선은 내 목소리입니다.')).toBeVisible();
await expect(page.locator('[data-reference-curve] path')).toHaveCount(0);
```

The fake-media flow must still complete when a template has no reference events.

- [x] **Step 2: Run all automated gates.**

Run: `npm test && npm run typecheck && npm run build && npm run test:e2e`

Expected: every unit/UI test, production build, and fake-media E2E test passes.

- [x] **Step 3: Update manual evidence without claiming it passed.**

Add an Android/iOS row: create a C4→E4→G4 reference while previewing, verify that `-2` shows B♭3→D4→F4 only after the next loop starts, then verify a reference gap before the first event. Leave the result `Pending` until observed on a physical device.

## Plan self-review

- Spec coverage: Tasks 1-4 cover all six clauses in `Manual reference-pitch templates`, including reference-priority viewport fitting; Task 5 preserves the real-device release gate.
- Placeholder scan: no deferred implementation placeholders or unspecified failure behavior remain.
- Type consistency: `ReferencePitchEvent`, `referencePitches`, `SourceTimedPitchSample`, `playbackPositionSec`, and `activeSemitoneShift` are introduced before their consumers.
