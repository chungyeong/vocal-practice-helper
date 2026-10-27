import type { DetectedPitch } from '../../src/audio/pitch';
import type { AppLocale } from '../../src/i18n/catalog';
import { drawPitchOverlay } from '../../src/media/pitch-overlay';

const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const AXIS_LABEL = /^\S+ [A-G]-?\d+$/;

// Natural-note names per locale for C, D, E, F, G, A, B, taken from the catalog.
const NATURAL_NAMES: Readonly<Record<AppLocale, readonly string[]>> = {
  ko: ['도', '레', '미', '파', '솔', '라', '시'],
  en: ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
  ja: ['ド', 'レ', 'ミ', 'ファ', 'ソ', 'ラ', 'シ'],
  'zh-CN': ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
  'zh-TW': ['C', 'D', 'E', 'F', 'G', 'A', 'B'],
  es: ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si']
};
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

function expectedAxis(locale: AppLocale, notes: readonly string[]): string[] {
  return notes.map((note) => `${NATURAL_NAMES[locale][LETTERS.indexOf(note[0])]} ${note}`);
}

function createRecordingContext() {
  const texts: string[] = [];
  const context = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    fillRect: () => undefined,
    fillText: (text: string) => {
      texts.push(text);
    },
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    stroke: () => undefined,
    arc: () => undefined,
    fill: () => undefined
  };
  return { context: context as unknown as CanvasRenderingContext2D, texts };
}

function pitch(timestampMs: number, note: string, cents = 0): DetectedPitch {
  return { timestampMs, frequencyHz: 0, note, cents, confidence: 0.9, voiced: true };
}

const LOCALES = Object.keys(NATURAL_NAMES) as AppLocale[];

describe('recording pitch overlay axis labels', () => {
  it.each(LOCALES)('labels the resting C4-C5 overlay axis in %s with letter-octave names', (locale) => {
    const { context, texts } = createRecordingContext();

    drawPitchOverlay(context, 640, 360, null, [], locale);

    expect(texts.filter((text) => AXIS_LABEL.test(text))).toEqual(
      expectedAxis(locale, ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'])
    );
    if (locale !== 'ko') {
      expect(texts.join(' ')).not.toMatch(HANGUL);
    }
  });

  it.each(LOCALES)('keeps %s note names after the overlay viewport moves automatically', (locale) => {
    const { context, texts } = createRecordingContext();
    const samples = [0, 100, 200, 300].map((timestampMs) => pitch(timestampMs, 'C5', 12));

    drawPitchOverlay(context, 640, 360, samples.at(-1) ?? null, samples, locale);

    expect(texts.filter((text) => AXIS_LABEL.test(text))).toEqual(
      expectedAxis(locale, ['D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5'])
    );
    expect(texts).toContain('+12 cents');
    if (locale !== 'ko') {
      expect(texts.join(' ')).not.toMatch(HANGUL);
    }
  });
});
