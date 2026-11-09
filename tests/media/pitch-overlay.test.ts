import type { DetectedPitch } from '../../src/audio/pitch';
import { localizeAppCopy, targetPitchStatusMessage, type AppLocale } from '../../src/i18n/catalog';
import { drawPitchOverlay } from '../../src/media/pitch-overlay';

const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
// The overlay panel starts 24 px in and writes its axis names 10 px inside it.
const AXIS_LABEL_X = 34;

function createRecordingContext() {
  const texts: string[] = [];
  const axis: string[] = [];
  const context = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    fillRect: () => undefined,
    fillText: (text: string, x: number) => {
      texts.push(text);
      if (x === AXIS_LABEL_X) {
        axis.push(text);
      }
    },
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    stroke: () => undefined,
    arc: () => undefined,
    fill: () => undefined
  };
  return { context: context as unknown as CanvasRenderingContext2D, texts, axis };
}

function pitch(timestampMs: number, note: string, cents = 0): DetectedPitch {
  return { timestampMs, frequencyHz: 0, note, cents, confidence: 0.9, voiced: true };
}

const LOCALES: readonly AppLocale[] = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];

// Redesign §5-2: the overlay burned into a recorded video names notes only in scientific notation, in every locale.
describe('recording pitch overlay axis labels', () => {
  it.each(LOCALES)('labels the resting C4-C5 overlay axis in %s with scientific names only', (locale) => {
    const { context, texts, axis } = createRecordingContext();

    drawPitchOverlay(context, 640, 360, null, [], locale);

    expect(axis).toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
    if (locale !== 'ko') {
      expect(texts.join(' ')).not.toMatch(HANGUL);
    }
  });

  it.each(LOCALES)('keeps scientific names in %s after the overlay viewport moves automatically', (locale) => {
    const { context, texts, axis } = createRecordingContext();
    const samples = [0, 100, 200, 300].map((timestampMs) => pitch(timestampMs, 'C5', 12));

    drawPitchOverlay(context, 640, 360, samples.at(-1) ?? null, samples, locale);

    expect(texts[0]).toBe('C5');
    expect(axis).toEqual(['D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5']);
    expect(texts).toContain('+12 cents');
    if (locale !== 'ko') {
      expect(texts.join(' ')).not.toMatch(HANGUL);
    }
  });
});

describe('recording pitch overlay status (Target-note feedback 2)', () => {
  it.each(LOCALES)('shows the same targeted status as Practice for a frame with a target in %s', (locale) => {
    const { context, texts } = createRecordingContext();
    const latest: DetectedPitch = { ...pitch(0, 'A4', 30), target: { midi: 69, kind: 'estimate' } };

    drawPitchOverlay(context, 640, 360, latest, [latest], locale);

    expect(texts).toContain(targetPitchStatusMessage(locale, { verdict: 'high', targetNote: 'A4', kind: 'estimate' }));
    expect(texts).not.toContain(localizeAppCopy(locale, '조금 높음'));
  });

  it('judges an octave error against the target unfolded on the overlay, like Practice', () => {
    const { context, texts } = createRecordingContext();
    const below: DetectedPitch = { ...pitch(0, 'A3', -20), target: { midi: 69, kind: 'warmup' } };

    drawPitchOverlay(context, 640, 360, below, [below], 'en');

    expect(texts).toContain('Target A4 · low');
    expect(texts).not.toContain('Target A4 · on pitch');

    const above = createRecordingContext();
    const sungAbove: DetectedPitch = { ...pitch(0, 'A5', 0), target: { midi: 69, kind: 'warmup' } };
    drawPitchOverlay(above.context, 640, 360, sungAbove, [sungAbove], 'en');
    expect(above.texts).toContain('Target A4 · high');
  });

  it.each(LOCALES)('never shows the octave notice after more than 0.5 s an octave off in %s', (locale) => {
    const A4 = { midi: 69, kind: 'warmup' } as const;
    for (const [note, verdict, notice] of [['A3', 'low', 'octave-below'], ['A5', 'high', 'octave-above']] as const) {
      const samples: DetectedPitch[] = [];
      for (let timestampMs = 0; timestampMs <= 1_000; timestampMs += 50) {
        samples.push({ ...pitch(timestampMs, note), target: A4 });
      }
      const { context, texts } = createRecordingContext();
      for (let index = 0; index < samples.length; index += 1) {
        drawPitchOverlay(context, 640, 360, samples[index], samples.slice(0, index + 1), locale);
      }

      const plain = targetPitchStatusMessage(locale, { verdict, targetNote: 'A4', kind: 'warmup' });
      expect(texts.filter((text) => text === plain)).toHaveLength(samples.length);
      expect(texts).not.toContain(targetPitchStatusMessage(locale, { verdict, targetNote: 'A4', kind: 'warmup' }, notice));
    }
  });

  it('keeps the nearest-note status for a frame without a target', () => {
    const { context, texts } = createRecordingContext();
    const latest: DetectedPitch = { ...pitch(0, 'A4', 30), target: null };

    drawPitchOverlay(context, 640, 360, latest, [latest], 'en');

    expect(texts).toContain('Slightly sharp');
  });
});

// Redesign §5-3 R1-2: the green and amber Practice curve classes apply to the Practice lane only; the recording
// overlay keeps its one curve colour and width for targeted frames on and off the target.
describe('recording pitch overlay curve', () => {
  const A4 = { midi: 69, kind: 'warmup' } as const;
  const AXIS_LINE = 'rgba(197, 213, 236, 0.28)';

  function createPaintContext() {
    const strokes: { strokeStyle: string; lineWidth: number }[] = [];
    const dots: string[] = [];
    let arcs = 0;
    const context = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      fillRect: () => undefined,
      fillText: () => undefined,
      beginPath: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      arc: () => {
        arcs += 1;
      },
      stroke() {
        if (this.strokeStyle !== AXIS_LINE) {
          strokes.push({ strokeStyle: this.strokeStyle, lineWidth: this.lineWidth });
        }
      },
      fill() {
        if (arcs > dots.length) {
          dots.push(this.fillStyle);
        }
      }
    };
    return { context: context as unknown as CanvasRenderingContext2D, strokes, dots };
  }

  it('draws a targeted line on and off the target in the overlay colour at 3 px', () => {
    const { context, strokes } = createPaintContext();
    const samples = [0, 50, 100, 150, 200, 250, 300].map((timestampMs, index): DetectedPitch => ({ ...pitch(timestampMs, 'A4', index % 2 === 0 ? 0 : 45), target: A4 }));

    drawPitchOverlay(context, 640, 360, samples.at(-1) ?? null, samples, 'ko');

    expect(strokes).toEqual([{ strokeStyle: '#91b8ff', lineWidth: 3 }]);
  });

  it('draws a lone targeted frame as a dot in the overlay colour', () => {
    const { context, dots } = createPaintContext();
    const latest: DetectedPitch = { ...pitch(0, 'A4'), target: A4 };

    drawPitchOverlay(context, 640, 360, latest, [latest], 'ko');

    expect(dots).toEqual(['#91b8ff']);
  });
});
