# Practice Chart High Note Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the selected practice high note the exact chart top and add Korean vocal-range notation to Korean fixed-height controls.

**Architecture:** Keep viewport mathematics in `src/ui/pitch-chart.ts` and locale-aware presentation in `src/ui/app.ts`. Reuse the existing MIDI list and scientific `midiToNote` function; add only a private Korean natural-note formatter in the UI layer.

**Tech Stack:** TypeScript, vanilla HTML/CSS rendering, Vitest, Playwright

---

### Task 1: Lock the exact fixed viewport

**Files:**
- Modify: `tests/ui/pitch-chart.test.ts`
- Modify: `src/ui/pitch-chart.ts`

- [x] **Step 1: Write the failing viewport test**

Replace the existing two-natural-note-headroom expectation with:

```ts
it('places the selected practice high note at the fixed chart top', () => {
  const viewport = createFixedPitchViewport(72);

  expect(viewport).toEqual({ lowMidi: 60, highMidi: 72 });
  expect(pitchAxisLabels(viewport).map((label) => label.note))
    .toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
});
```

- [x] **Step 2: Run the test to verify RED**

Run:

```bash
npm test -- tests/ui/pitch-chart.test.ts -t "selected practice high note"
```

Expected: FAIL because C5 still produces `{ lowMidi: 64, highMidi: 76 }`.

- [x] **Step 3: Implement the exact-top viewport**

Change `createFixedPitchViewport` to:

```ts
export function createFixedPitchViewport(highestMidi: number): PitchViewport {
  const chartTopMidi = naturalMidiAtOrBelow(highestMidi);
  return { lowMidi: chartTopMidi - 12, highMidi: chartTopMidi };
}
```

- [x] **Step 4: Run the focused test to verify GREEN**

Run:

```bash
npm test -- tests/ui/pitch-chart.test.ts
```

Expected: all pitch-chart tests pass.

### Task 2: Lock Korean and non-Korean control copy

**Files:**
- Modify: `tests/ui/app.test.ts`
- Modify: `src/ui/app.ts`

- [x] **Step 1: Write failing Korean UI assertions**

Update the fixed-height practice test after selecting MIDI 72:

```ts
expect(highest.selectedOptions[0]?.textContent).toBe('C5 (3옥 도)');
expect(root.textContent).toContain('그래프 상단 C5 (3옥 도)에 고정됩니다.');
expect(root.querySelector('[data-pitch-octave-label="C4"]')).not.toBeNull();
expect(root.querySelector('[data-pitch-octave-label="C5"]')).not.toBeNull();
expect(root.querySelector('[data-pitch-octave-label="E5"]')).toBeNull();
```

- [x] **Step 2: Write a failing non-Korean UI assertion**

Add:

```ts
it('keeps scientific-only high-note labels outside Korean', () => {
  const app = renderApp(root, { locale: 'en' });
  app.navigate('practice');

  const highest = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
  expect(Array.from(highest?.options ?? []).find((option) => option.value === '72')?.textContent).toBe('C5');
});
```

- [x] **Step 3: Run the tests to verify RED**

Run:

```bash
npm test -- tests/ui/app.test.ts -t "high note|high-note labels"
```

Expected: FAIL because Korean options show only `C5` and the status still reports E5.

- [x] **Step 4: Add locale-aware natural-note formatting**

In `src/ui/app.ts`, pass `locale` into the controls:

```ts
${pitchViewportControlsMarkup(fixedPitchHighestMidi, pitchViewport, locale)}
```

Use this private formatter:

```ts
const KOREAN_NATURAL_NOTE_NAMES: Partial<Record<number, string>> = {
  0: '도', 2: '레', 4: '미', 5: '파', 7: '솔', 9: '라', 11: '시'
};

function practiceHighNoteLabel(midi: number, locale: AppLocale): string {
  const scientific = midiToNote(midi);
  if (locale !== 'ko') {
    return scientific;
  }
  const syllable = KOREAN_NATURAL_NOTE_NAMES[((midi % 12) + 12) % 12];
  return syllable ? `${scientific} (${Math.floor(midi / 12) - 3}옥 ${syllable})` : scientific;
}
```

Update both the selected option and fixed status to use `practiceHighNoteLabel`.

- [x] **Step 5: Run focused tests to verify GREEN**

Run:

```bash
npm test -- tests/ui/pitch-chart.test.ts tests/ui/app.test.ts
```

Expected: both files pass.

### Task 3: Verify the complete change

**Files:**
- Verify: `specs/practice-reliability-and-ux.md`
- Verify: `docs/superpowers/specs/2026-07-17-practice-chart-high-note-design.md`
- Verify: `src/ui/pitch-chart.ts`
- Verify: `src/ui/app.ts`
- Verify: `tests/ui/pitch-chart.test.ts`
- Verify: `tests/ui/app.test.ts`

- [x] **Step 1: Review the diff against the M-tier mini-spec**

Confirm:

```text
C5 fixed viewport = C4–C5
Korean option/status = C5 (3옥 도)
Non-Korean option = C5
Automatic viewport behavior unchanged
No template persistence added
```

- [x] **Step 2: Run the production and regression gates**

Run:

```bash
npm run build
npm test
npm run test:e2e
git diff --check
```

Expected: build exits 0, all Vitest and Playwright tests pass, and diff check is empty.

Execution evidence:

```text
npm run build: PASS
npm test: 401 passed
npm run test:e2e: 12 passed
git diff --check: PASS
mobile and desktop render inspection: C5 option, status, and chart top visible
```

- [x] **Step 3: Commit the implementation**

```bash
git add src/ui/pitch-chart.ts src/ui/app.ts tests/ui/pitch-chart.test.ts tests/ui/app.test.ts docs/superpowers/plans/2026-07-17-practice-chart-high-note.md
git commit -m "fix: use selected high note as chart top"
```
