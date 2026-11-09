import { koreanNoteName, type AppLocale } from '../i18n/catalog';

/** How note names are written (redesign §5-2): both Korean and scientific (the default), or only one of them. */
export type NoteNotation = 'both' | 'korean' | 'scientific';

const SCIENTIFIC_PITCH_CLASSES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;

export function isNoteNotation(value: unknown): value is NoteNotation {
  return value === 'both' || value === 'korean' || value === 'scientific';
}

/**
 * Names a MIDI note in the notation a screen uses: a Korean screen follows the setting (the Korean octave
 * and solfège name with the scientific name, the Korean name alone, or "E4"), every other locale shows only
 * the scientific name. A fractional number is rounded to the nearest note; a number that is not finite or rounds outside 0–127 is no note and throws a RangeError.
 */
export function formatNoteName(midi: number, options: { locale: AppLocale; notation: NoteNotation }): string {
  const note = Math.round(midi);
  if (!Number.isFinite(midi) || note < 0 || note > 127) {
    throw new RangeError(`Cannot name MIDI note ${midi}: a note name needs a MIDI number from 0 to 127.`);
  }
  const scientific = `${SCIENTIFIC_PITCH_CLASSES[note % 12]}${Math.floor(note / 12) - 1}`;
  if (options.locale !== 'ko' || options.notation === 'scientific') {
    return scientific;
  }
  const korean = koreanNoteName(note);
  return options.notation === 'korean' ? korean : `${korean} · ${scientific}`;
}
