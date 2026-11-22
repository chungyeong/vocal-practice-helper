import { LiveNoteHold, NOTE_CHANGE_MS, NOTE_GAP_MS } from '../../src/practice/live-note-hold';

// Redesign 2026-11 §5-3 "큰 현재 음 붙잡기" (owner feedback 18): the first note shows at once, another note needs
// 0.25 s to replace it, and an unvoiced gap under 0.5 s keeps what is shown.

// Frame times are fractional performance.now() milliseconds; the boundaries must hold from any of these.
const BASES = [0, 1_000.123_456_789, 86_400_000.37, 123_456.789_012_3];

function frames(hold: LiveNoteHold, base: number, list: ReadonlyArray<readonly [number, string | null]>) {
  return list.map(([offsetMs, note]) => hold.observe(base + offsetMs, note));
}

describe('LiveNoteHold', () => {
  it('uses the boundaries of the spec', () => {
    expect(NOTE_CHANGE_MS).toBe(250);
    expect(NOTE_GAP_MS).toBe(500);
  });

  it.each(BASES)('shows the first note at once (base %s)', (base) => {
    const hold = new LiveNoteHold();

    expect(frames(hold, base, [[0, 'C#4']])).toEqual([{ note: 'C#4', holding: false }]);
    expect(hold.current).toBe('C#4');
  });

  it.each(BASES)('replaces the shown note once another has lasted exactly 0.25 s, not before (base %s)', (base) => {
    const hold = new LiveNoteHold();
    const shown = frames(hold, base, [[0, 'C#4'], [100, 'D4'], [200, 'D4'], [349.99, 'D4'], [350, 'D4']]).map((frame) => frame.note);

    expect(shown).toEqual(['C#4', 'C#4', 'C#4', 'C#4', 'D4']);
  });

  it('keeps the shown note while the voice wavers between two notes every frame', () => {
    const hold = new LiveNoteHold();
    const wavering = Array.from({ length: 60 }, (_, index) => [index * 20, index % 2 === 0 ? 'C#4' : 'D4'] as const);

    expect(new Set(frames(hold, 1_000.5, wavering).map((frame) => frame.note))).toEqual(new Set(['C#4']));
  });

  it('counts again from a third note that comes while another is being counted', () => {
    const hold = new LiveNoteHold();
    const shown = frames(hold, 0, [[0, 'C4'], [0.5, 'D4'], [200, 'E4'], [300, 'E4'], [449.99, 'E4'], [450, 'E4']]).map((frame) => frame.note);

    // D4 would have lasted 0.25 s at 250.5 ms, but E4 came at 200 ms and is counted from there.
    expect(shown).toEqual(['C4', 'C4', 'C4', 'C4', 'C4', 'E4']);
  });

  it.each(BASES)('holds the note and the status through an unvoiced gap under 0.5 s, and lets go at 0.5 s (base %s)', (base) => {
    const hold = new LiveNoteHold();

    expect(frames(hold, base, [[0, 'A3'], [100, null], [499.99, null], [500, null]])).toEqual([
      { note: 'A3', holding: false },
      { note: 'A3', holding: true },
      { note: 'A3', holding: true },
      { note: null, holding: false }
    ]);
    expect(hold.current).toBeNull();
  });

  it('measures the gap from the last voiced frame, not the first unvoiced one', () => {
    const hold = new LiveNoteHold();
    const result = frames(hold, 0, [[0, 'A3'], [400, null], [450, 'A3'], [900, null], [949.99, null], [950, null]]);

    expect(result.map((frame) => frame.holding)).toEqual([false, true, false, true, true, false]);
  });

  it('does not let a short unvoiced gap break the count of a new note', () => {
    const hold = new LiveNoteHold();
    const shown = frames(hold, 0, [[0, 'C4'], [10, 'D4'], [100, null], [150, null], [200, 'D4'], [260, 'D4']]).map((frame) => frame.note);

    expect(shown).toEqual(['C4', 'C4', 'C4', 'C4', 'C4', 'D4']);
  });

  it('shows the next note at once after a gap of 0.5 s or more, as a first note', () => {
    const hold = new LiveNoteHold();
    const shown = frames(hold, 0, [[0, 'C4'], [100, null], [700, null], [710, 'G4']]).map((frame) => frame.note);

    expect(shown).toEqual(['C4', 'C4', null, 'G4']);
  });

  it('shows none before any voiced frame, without holding', () => {
    const hold = new LiveNoteHold();

    expect(frames(hold, 0, [[0, null], [10, null]])).toEqual([{ note: null, holding: false }, { note: null, holding: false }]);
  });

  it('forgets the shown note on reset, so the next note shows at once', () => {
    const hold = new LiveNoteHold();
    frames(hold, 0, [[0, 'C4'], [100, 'D4']]);
    hold.reset();

    expect(hold.current).toBeNull();
    expect(frames(hold, 0, [[200, 'D4'], [210, null]])).toEqual([{ note: 'D4', holding: false }, { note: 'D4', holding: true }]);
  });
});
