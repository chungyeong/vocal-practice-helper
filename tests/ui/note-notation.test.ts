import { APP_LOCALES } from '../../src/i18n/catalog';
import { formatNoteName, isNoteNotation, type NoteNotation } from '../../src/ui/note-notation';

// Redesign 2026-11 §5-2: Korean "n옥 계이름" with n = scientific octave − 2, the scientific name, or both as
// "2옥 미 · E4"; only a Korean screen uses the Korean name, every other locale shows the scientific name.
describe('note notation (redesign §5-2)', () => {
  const E4 = 64;
  const C5 = 72;
  const F_SHARP_4 = 66;
  const C2 = 36;

  it.each([
    ['both', E4, '2옥 미 · E4'],
    ['korean', E4, '2옥 미'],
    ['scientific', E4, 'E4'],
    ['both', C5, '3옥 도 · C5'],
    ['korean', C5, '3옥 도'],
    ['both', F_SHARP_4, '2옥 파♯ · F♯4'],
    ['korean', F_SHARP_4, '2옥 파♯'],
    ['scientific', F_SHARP_4, 'F♯4'],
    ['both', C2, '0옥 도 · C2']
  ] as const)('writes %s notation of MIDI %i in Korean as %s', (notation, midi, expected) => {
    expect(formatNoteName(midi, { locale: 'ko', notation })).toBe(expected);
  });

  it('keeps the octave boundary between B3 and C4 (MIDI 59 and 60)', () => {
    expect(formatNoteName(59, { locale: 'ko', notation: 'both' })).toBe('1옥 시 · B3');
    expect(formatNoteName(60, { locale: 'ko', notation: 'both' })).toBe('2옥 도 · C4');
  });

  it('writes octaves below 0옥 with a minus sign', () => {
    // B1 is scientific octave 1, so 1 − 2 = −1.
    expect(formatNoteName(35, { locale: 'ko', notation: 'korean' })).toBe('−1옥 시');
    // MIDI 0 is C-1: −1 − 2 = −3.
    expect(formatNoteName(0, { locale: 'ko', notation: 'both' })).toBe('−3옥 도 · C-1');
  });

  it.each(APP_LOCALES.filter((locale) => locale !== 'ko'))('writes only the scientific name in %s whatever the setting', (locale) => {
    for (const notation of ['both', 'korean', 'scientific'] as const) {
      expect(formatNoteName(E4, { locale, notation })).toBe('E4');
      expect(formatNoteName(F_SHARP_4, { locale, notation })).toBe('F♯4');
    }
  });

  it('rounds a fractional MIDI number to the nearest note', () => {
    expect(formatNoteName(63.6, { locale: 'ko', notation: 'both' })).toBe('2옥 미 · E4');
    expect(formatNoteName(64.4, { locale: 'en', notation: 'both' })).toBe('E4');
  });

  it.each([-1, 128, Number.NaN, Number.POSITIVE_INFINITY, -0.6])('rejects MIDI %s outside 0–127 with a RangeError', (midi) => {
    expect(() => formatNoteName(midi, { locale: 'ko', notation: 'both' })).toThrow(RangeError);
  });

  it('accepts only the three stored notation values', () => {
    for (const value of ['both', 'korean', 'scientific'] satisfies NoteNotation[]) {
      expect(isNoteNotation(value)).toBe(true);
    }
    for (const value of ['Korean', '', null, undefined, 1, 'mixed']) {
      expect(isNoteNotation(value)).toBe(false);
    }
  });
});
