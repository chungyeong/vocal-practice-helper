import { BUILTIN_WARMUP_ID, builtinWarmupTemplate, createWarmupTemplate, reviseWarmupTemplate, warmupEditorValues } from '../../src/practice/warmup-template';
import type { PracticeTemplate } from '../../src/storage/local-store';

const KOREAN_PATTERN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

describe('local warm-up template', () => {
  it('creates a reusable piano-scale template with its full range and pattern settings', () => {
    const template = createWarmupTemplate(
      { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2 } as never,
      { locale: 'ko', createId: () => 'warmup-1', now: () => 100 }
    );

    expect(template).toMatchObject({
      id: 'warmup-1',
      type: 'warmup',
      source: { blobKey: null, mimeType: 'application/x-vocal-warmup' },
      loopCount: 3,
      restSeconds: 2,
      warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 3 }
    });
  });

  it('rejects an out-of-range warm-up root or rest duration', () => {
    expect(() => createWarmupTemplate({ kind: 'scale', startNote: 'C3', highestNote: 'C2', stepDegrees: 2, direction: 'up', bpm: 80, passes: 1, restSeconds: 2 } as never, { locale: 'ko' })).toThrow(
      '최고음은 시작음보다 높아야 합니다.'
    );
    expect(() => createWarmupTemplate({ kind: 'major-scale', root: 'C4', bpm: 80, passes: 1, restSeconds: 2.3 }, { locale: 'ko' })).toThrow(
      '휴식 시간은 0초에서 10초 사이의 0.5초 단위여야 합니다.'
    );
  });

  it('keeps the Korean generated name in ko', () => {
    const template = createWarmupTemplate(
      { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 3, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2 },
      { locale: 'ko' }
    );

    expect(template.name).toBe('피아노 스케일 · C3–C4 · 3도 · 왕복');
  });

  it.each([
    ['en', 'Piano scale · C♯3–C4 · by octaves · descending'],
    ['ja', 'ピアノスケール · C♯3–C4 · 8度 · 下行'],
    ['zh-CN', '钢琴音阶 · C♯3–C4 · 8度 · 下行'],
    ['zh-TW', '鋼琴音階 · C♯3–C4 · 8度 · 下行'],
    ['es', 'Escala de piano · C♯3–C4 · por octavas · descendente']
  ] as const)('composes the generated name in %s without Hangul', (locale, expected) => {
    const template = createWarmupTemplate(
      { kind: 'scale', startNote: 'C#3', highestNote: 'C4', stepDegrees: 8, direction: 'down', bpm: 80, passes: 1, restSeconds: 0 },
      { locale }
    );

    expect(template.name).toBe(expected);
    expect(template.name).not.toMatch(KOREAN_PATTERN);
  });

  describe('generated names in every non-Korean locale (Piano scale warm-up contract 9)', () => {
    // Catalog literals per locale: the scale word, the step words and the direction words.
    const NAME_WORDS = {
      en: {
        scale: 'Piano scale',
        step: { 2: 'by 2nds', 3: 'by 3rds', 4: 'by 4ths', 5: 'by 5ths', 8: 'by octaves' },
        direction: { up: 'ascending', down: 'descending', 'up-down': 'up and down' }
      },
      ja: {
        scale: 'ピアノスケール',
        step: { 2: '2度', 3: '3度', 4: '4度', 5: '5度', 8: '8度' },
        direction: { up: '上行', down: '下行', 'up-down': '往復' }
      },
      'zh-CN': {
        scale: '钢琴音阶',
        step: { 2: '2度', 3: '3度', 4: '4度', 5: '5度', 8: '8度' },
        direction: { up: '上行', down: '下行', 'up-down': '往返' }
      },
      'zh-TW': {
        scale: '鋼琴音階',
        step: { 2: '2度', 3: '3度', 4: '4度', 5: '5度', 8: '8度' },
        direction: { up: '上行', down: '下行', 'up-down': '往返' }
      },
      es: {
        scale: 'Escala de piano',
        step: { 2: 'por segundas', 3: 'por terceras', 4: 'por cuartas', 5: 'por quintas', 8: 'por octavas' },
        direction: { up: 'ascendente', down: 'descendente', 'up-down': 'ida y vuelta' }
      }
    } as const;
    const ENGLISH_WORDS = /\b(piano scale|scale|by|ascending|descending|up|and|down|2nds|3rds|4ths|5ths|octaves|steps|of)\b/i;
    const STEPS = [2, 3, 4, 5, 8] as const;
    const DIRECTIONS = ['up', 'down', 'up-down'] as const;
    const CASES = (Object.keys(NAME_WORDS) as Array<keyof typeof NAME_WORDS>).flatMap((locale) =>
      STEPS.flatMap((step) => DIRECTIONS.map((direction) => [locale, step, direction] as const))
    );

    it.each(CASES)('composes the %s name for step %i %s in that locale', (locale, step, direction) => {
      const words = NAME_WORDS[locale];
      const template = createWarmupTemplate(
        { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: step, direction, bpm: 80, passes: 1, restSeconds: 0 },
        { locale }
      );

      expect(template.name).toBe(`${words.scale} · C3–C4 · ${words.step[step]} · ${words.direction[direction]}`);
      expect(template.name).not.toMatch(KOREAN_PATTERN);
      if (locale !== 'en') {
        expect(template.name).not.toMatch(ENGLISH_WORDS);
      }
      if (locale === 'ja' || locale === 'zh-CN' || locale === 'zh-TW') {
        expect(template.name.replace('C3–C4', '')).not.toMatch(/[A-Za-z]/);
      }
    });
  });

  it('accepts 1 to 20 passes as the repeat count', () => {
    const template = createWarmupTemplate(
      { kind: 'scale', startNote: 'C3', highestNote: 'D3', stepDegrees: 2, direction: 'up', bpm: 60, passes: 20, restSeconds: 1 },
      { locale: 'en' }
    );

    expect(template.loopCount).toBe(20);
    expect(template.warmup?.passes).toBe(20);
    expect(template.source.durationSec).toBe(2 * 20 + 19);
  });

  it('revises a warm-up in place with its id and creation time', () => {
    const existing = createWarmupTemplate(
      { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 3, restSeconds: 2, name: 'Mine' },
      { locale: 'en', createId: () => 'w1', now: () => 10 }
    );

    const revised = reviseWarmupTemplate(
      existing,
      { kind: 'scale', startNote: 'D3', highestNote: 'D4', stepDegrees: 3, direction: 'up-down', bpm: 90, passes: 5, restSeconds: 1, name: 'Mine' },
      { locale: 'en', now: () => 20 }
    );

    expect(revised).toMatchObject({
      id: 'w1',
      name: 'Mine',
      createdAt: 10,
      updatedAt: 20,
      loopCount: 5,
      restSeconds: 1,
      warmup: { kind: 'scale', startNote: 'D3', highestNote: 'D4', stepDegrees: 3, direction: 'up-down', bpm: 90, passes: 5 }
    });
  });

  it('reads editor values from a stored scale, using the actual pass count', () => {
    const stored = createWarmupTemplate(
      { kind: 'scale', startNote: 'F#3', highestNote: 'G#4', stepDegrees: 5, direction: 'down', bpm: 115, passes: 3, restSeconds: 4.5, name: 'Sharp' },
      { locale: 'en' }
    );
    const template: PracticeTemplate = { ...stored, loopCount: 11 };

    expect(warmupEditorValues(template)).toEqual({
      kind: 'scale', startNote: 'F♯3', highestNote: 'G♯4', stepDegrees: 5, direction: 'down', bpm: 115, passes: 11, restSeconds: 4.5, name: 'Sharp'
    });
  });

  it('reads a legacy lip-trill warm-up as the one-octave up-and-down scale', () => {
    const legacy = {
      ...createWarmupTemplate({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2, restSeconds: 2 }, { locale: 'en' }),
      name: 'Old trill',
      warmup: { kind: 'lip-trill', root: 'A3', bpm: 65, passes: 2 }
    } satisfies PracticeTemplate;

    expect(warmupEditorValues(legacy)).toEqual({
      kind: 'scale', startNote: 'A3', highestNote: 'A4', stepDegrees: 2, direction: 'up-down', bpm: 65, passes: 2, restSeconds: 2, name: 'Old trill'
    });
  });

  // Redesign 2026-11 §4 "R1-4 구현 기준" (목 풀기 시작): one built-in warm-up with a fixed id.
  describe('built-in warm-up', () => {
    it('is the warm-up editor default under the fixed id, created at the given time', () => {
      const template = builtinWarmupTemplate(1_000, '기본 목 풀기');

      expect(BUILTIN_WARMUP_ID).toBe('builtin-warmup');
      expect(template).toEqual(createWarmupTemplate(
        { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3, restSeconds: 2, name: '기본 목 풀기' },
        { locale: 'ko', createId: () => 'builtin-warmup', now: () => 1_000 }
      ));
      expect(template).toMatchObject({
        id: 'builtin-warmup',
        name: '기본 목 풀기',
        type: 'warmup',
        loopCount: 3,
        restSeconds: 2,
        warmup: { kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3 },
        createdAt: 1_000,
        updatedAt: 1_000
      });
    });

    it('stores the name it is given in any locale', () => {
      expect(builtinWarmupTemplate(5, 'Basic warm-up').name).toBe('Basic warm-up');
      expect(builtinWarmupTemplate(5, 'Calentamiento básico')).toMatchObject({ id: 'builtin-warmup', createdAt: 5, updatedAt: 5 });
    });
  });
});
