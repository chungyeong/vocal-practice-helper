import { appSourceCopy, bootstrapFailureCopy, nativeAdCopy, settingsDataCopy, createTranslator, localizedDocumentTitle, localizeAppCopy, microphoneGateCopy, practiceRuntimeMessage, recordingRecoveryMessage, resolveAppLocale, uiFeedbackMessage, warmupDefaultName, newSongName, builtinWarmupName, type AppLocale } from '../../src/i18n/catalog';
import * as catalogModule from '../../src/i18n/catalog';
import { libraryCopy, liveVerdictWords, mrCatalogCopy, onboardingCopy, practiceScreenCopy, practiceTargetStatus, sectionCopy, settingsGroupCopy, youtubeCopy } from '../../src/i18n/catalog';
import type { LiveVerdict } from '../../src/practice/live-verdict';
import { readFileSync } from 'node:fs';

type RecordingOverlayCopy = (
  locale: AppLocale,
  pitch: { note: string; cents: number; voiced: boolean; inputLevel?: number } | null
) => { note: string; status: string };

const recordingOverlayCopy = (catalogModule as unknown as {
  recordingOverlayCopy?: RecordingOverlayCopy;
}).recordingOverlayCopy;

type PitchShiftFailureReason =
  | 'audio-worklet-unavailable'
  | 'insufficient-memory'
  | 'preflight-failed'
  | 'render-failed';
type PlaybackFailureReason = PitchShiftFailureReason | 'source-not-loaded' | 'audio-unavailable' | 'unknown';
type PitchShiftCapabilityMessage = (locale: AppLocale, reason: PitchShiftFailureReason) => string;
type PlaybackFailureMessage = (locale: AppLocale, reason: PlaybackFailureReason) => string;

const pitchShiftCapabilityMessage = (catalogModule as unknown as {
  pitchShiftCapabilityMessage?: PitchShiftCapabilityMessage;
}).pitchShiftCapabilityMessage;
const playbackFailureMessage = (catalogModule as unknown as {
  playbackFailureMessage?: PlaybackFailureMessage;
}).playbackFailureMessage;

type TargetStatus = { verdict: 'on-target' | 'high' | 'low'; targetNote: string; kind: 'warmup' | 'estimate' | 'manual' };
interface TakeSummaryCopyShape {
  title: string;
  shortVoice(seconds: number): string;
  shortTargetedVoice(seconds: number): string;
  noReference: string;
  onTarget(percent: number): string;
  meanDeviation(cents: number): string;
  sectionsTitle: string;
  section(side: 'high' | 'low', start: string, end: string): string;
  noSections: string;
  estimateNote: string;
}
const targetPitchStatusMessage = (catalogModule as unknown as {
  targetPitchStatusMessage?: (locale: AppLocale, status: TargetStatus, octaveNotice?: 'octave-above' | 'octave-below' | null) => string;
}).targetPitchStatusMessage;
const takeSummaryCopy = (catalogModule as unknown as {
  takeSummaryCopy?: (locale: AppLocale) => TakeSummaryCopyShape;
}).takeSummaryCopy;
const targetedOverlayCopy = recordingOverlayCopy as unknown as ((
  locale: AppLocale,
  pitch: { note: string; cents: number; voiced: boolean; inputLevel?: number } | null,
  targetStatus?: TargetStatus | null
) => { note: string; status: string }) | undefined;

describe('local interface translations', () => {
  it('resolves an explicit supported preference before browser languages', () => {
    expect(resolveAppLocale('ja', ['en-US', 'ko-KR'])).toBe('ja');
  });

  it('matches browser languages in order and safely falls back to Korean', () => {
    expect(resolveAppLocale('system', ['es-MX', 'zh-Hant-TW', 'en-US'])).toBe('es');
    expect(resolveAppLocale('system', ['zh-Hant-TW'])).toBe('zh-TW');
    expect(resolveAppLocale('system', ['fr-FR'])).toBe('ko');
  });

  it.each<[AppLocale, string]>([
    ['ko', '설정'],
    ['en', 'Settings'],
    ['ja', '設定'],
    ['zh-CN', '设置'],
    ['zh-TW', '設定'],
    ['es', 'Configuración']
  ])('provides typed settings copy for %s', (locale, expected) => {
    expect(createTranslator(locale).t('navigation.settings')).toBe(expected);
  });

  it('keeps the letter-and-octave music notation unambiguous in every locale', () => {
    expect(createTranslator('ko').noteLabel('C4')).toContain('C4');
    expect(createTranslator('ja').noteLabel('C4')).toContain('C4');
    expect(createTranslator('zh-CN').noteLabel('C4')).toContain('C4');
  });

  it('localizes dynamic Korean count suffixes used by the interface', () => {
    expect(localizeAppCopy('en', '0개')).toBe('0 items');
    expect(localizeAppCopy('ja', '3회')).toBe('3回');
    // One of a unit is singular in English and Spanish (owner feedback 10: the stepper values show it large).
    expect(['1회', '1초', '1개'].map((source) => localizeAppCopy('en', source))).toEqual(['1 repetition', '1 second', '1 item']);
    expect(['1회', '1초', '1개'].map((source) => localizeAppCopy('es', source))).toEqual(['1 repetición', '1 segundo', '1 elemento']);
    expect(['1.5초', '0초', '2회'].map((source) => localizeAppCopy('en', source))).toEqual(['1.5 seconds', '0 seconds', '2 repetitions']);
    expect(localizeAppCopy('ja', '1회')).toBe('1回');
    expect(localizeAppCopy('zh-CN', '5초')).toBe('5 秒');
    expect(localizeAppCopy('es', '2개')).toBe('2 elementos');
  });

  it('drops the source copy and the labels that only the removed editors rendered', () => {
    for (const key of [
      'unitOctave', 'noReferenceNotesYet', 'clearAllAction', 'manualReferenceLegend', 'manualReferenceHint', 'octaveDownAction', 'octaveUpAction',
      'editReferenceGuideAction', 'addReferenceGuideAction', 'referenceGuideOptionalTitle', 'referenceGuideOptionalHint', 'referenceGuideTitle',
      'referenceGuideHint', 'closeAction', 'manualReferenceTitle', 'manualReferenceLaneDescription', 'manualReferenceLaneAria'
    ]) {
      expect(appSourceCopy, key).not.toHaveProperty(key);
    }
    for (const name of ['referencePianoKeyLabel', 'referencePianoKeyboardLabel', 'referenceLegendMessage', 'segmentRangeLabel', 'loopCountLabel', 'warmupIntervalLabel']) {
      expect(catalogModule, name).not.toHaveProperty(name);
    }
  });

  it.each<Exclude<AppLocale, 'ko'>>(['en', 'ja', 'zh-CN', 'zh-TW', 'es'])('localizes the whole-practice pitch-range label for %s', (locale) => {
    expect(localizeAppCopy(locale, '이번 연습 전체 음역')).not.toBe('이번 연습 전체 음역');
  });

  it.each<Exclude<AppLocale, 'ko'>>(['en', 'ja', 'zh-CN', 'zh-TW', 'es'])('localizes the fixed chart-range controls for %s', (locale) => {
    expect(localizeAppCopy(locale, '그래프 높이 고정')).not.toBe('그래프 높이 고정');
    expect(localizeAppCopy(locale, '연습 최고음')).not.toBe('연습 최고음');
    expect(localizeAppCopy(locale, '자동 조절')).not.toBe('자동 조절');
  });

  it.each<[Exclude<AppLocale, 'ko'>, string]>([
    ['en', 'Piano scale'],
    ['ja', 'ピアノスケール'],
    ['zh-CN', '钢琴音阶'],
    ['zh-TW', '鋼琴音階'],
    ['es', 'Escala de piano']
  ])('localizes the piano-scale name for %s', (locale, expectedScale) => {
    expect(localizeAppCopy(locale, '피아노 스케일')).toBe(expectedScale);
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('keeps the canonical product name in the document title for %s', (locale) => {
    expect(localizedDocumentTitle(locale)).toBe('Vocal Drill');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides a complete local-storage bootstrap failure message for %s', (locale) => {
    const copy = bootstrapFailureCopy(locale);

    expect(copy.title).not.toBe('');
    expect(copy.body).not.toBe('');
    expect(copy.retry).not.toBe('');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides complete microphone gate states for %s', (locale) => {
    for (const status of ['requesting', 'denied', 'failed'] as const) {
      const copy = microphoneGateCopy(locale, status);
      expect(copy.stage).not.toBe('');
      expect(copy.kicker).not.toBe('');
      expect(copy.title).not.toBe('');
      expect(copy.description).not.toBe('');
      expect(copy.busy).not.toBe('');
      expect(copy.retry).not.toBe('');
      if (locale !== 'ko') {
        expect(Object.values(copy).join(' ')).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      }
    }
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides a localized retained-recording recovery message for %s', (locale) => {
    expect(recordingRecoveryMessage(locale)).not.toBe('');
  });

  it('formats typed practice runtime status without translating musical or numeric parameters', () => {
    expect(practiceRuntimeMessage('en', 'playing', { pass: 2 })).toBe('Playing pass 2.');
    expect(practiceRuntimeMessage('en', 'preparing-shift', { semitoneShift: -2 })).toContain('−2');
    expect(practiceRuntimeMessage('ja', 'rest', { nextPass: 3 })).toContain('3');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides every typed practice runtime status for %s', (locale) => {
    for (const key of ['playing', 'preparing-shift', 'rest', 'paused', 'interrupted', 'backgrounded', 'complete', 'recording-limit', 'take-armed', 'take-not-saved', 'take-start-too-slow', 'take-write-failed'] as const) {
      const message: unknown = practiceRuntimeMessage(locale, key, { pass: 1, semitoneShift: 0, nextPass: 2 });
      expect(typeof message, `${locale} ${key}`).toBe('string');
      expect(String(message).trim().length, `${locale} ${key}`).toBeGreaterThan(0);
    }
  });

  // Redesign §5-1 R1-1 status line: "키 −2 준비 중 · 다음 반복부터 적용" while a key changed during a pass waits for the next one.
  it.each<[AppLocale, string]>([
    ['ko', '키 −2 준비 중 · 다음 반복부터 적용'],
    ['en', 'Preparing key −2 · applies from the next repeat'],
    ['ja', 'キー−2を準備中 · 次の反復から適用'],
    ['zh-CN', '正在准备 −2 调 · 下一次重复起应用'],
    ['zh-TW', '正在準備 −2 調 · 下一次重複起套用'],
    ['es', 'Preparando tono −2 · próxima repetición']
  ])('says in %s that a queued key is being prepared and applies from the next repeat', (locale, message) => {
    expect(uiFeedbackMessage(locale, 'queued-key', { semitoneShift: -2 })).toBe(message);
  });

  it('formats typed practice feedback', () => {
    expect(uiFeedbackMessage('en', 'queued-key', { semitoneShift: -2 })).toContain('−2');
    expect(uiFeedbackMessage('es', 'recording-generic')).not.toContain('녹음');
    expect(uiFeedbackMessage('en', 'template-open-failed')).not.toBe(uiFeedbackMessage('en', 'source-open-failed'));
  });

  it('provides English copy for every post-render runtime mutation', () => {
    const runtimeCopy = [
      ['일시정지', 'Pause'],
      ['이어 재생', 'Resume'],
      ['재생', 'Play'],
      ['감지 전', 'No pitch'],
      ['입력 대기', 'Listening'],
      ['음높이 분석 중', 'Analysing'],
      ['거의 맞음', 'Nearly in tune'],
      ['조금 높음', 'Slightly sharp'],
      ['조금 낮음', 'Slightly flat'],
      ['대기', 'Waiting'],
      ['녹음 저장', 'Save recording'],
      ['녹음 시작', 'Start recording'],
      ['이 기기에서 재생할 수 있는 결과입니다.', 'This result can be played on this device.'],
      ['공유 시트를 열었습니다.', 'Opened the share sheet.'],
      ['파일 다운로드를 시작했습니다.', 'Started the file download.']
    ] as const;

    expect(runtimeCopy.map(([source]) => localizeAppCopy('en', source))).toEqual(
      runtimeCopy.map(([, translated]) => translated)
    );
  });

  it('keeps the Spanish Practice pitch heading empty-state labels short', () => {
    expect(localizeAppCopy('es', '감지 전')).toBe('Sin tono');
    expect(localizeAppCopy('es', '입력 대기')).toBe('Esperando');
    expect(localizeAppCopy('es', '음높이 분석 중')).toBe('Analizando');
  });

  it('provides typed localized recorded-canvas overlay copy for every pitch state and locale', () => {
    expect(typeof recordingOverlayCopy).toBe('function');
    if (!recordingOverlayCopy) {
      return;
    }
    const expected = {
      ko: ['감지 전', '입력 대기', '음높이 분석 중', '거의 맞음', '조금 높음', '조금 낮음'],
      en: ['No pitch', 'Listening', 'Analysing', 'Nearly in tune', 'Slightly sharp', 'Slightly flat'],
      ja: ['未検出', '入力待ち', 'ピッチを分析中', 'ほぼ合っています', '少し高め', '少し低め'],
      'zh-CN': ['尚未检测', '等待输入', '正在分析音高', '音准接近', '稍高', '稍低'],
      'zh-TW': ['尚未偵測', '等待輸入', '正在分析音高', '音準接近', '稍高', '稍低'],
      es: ['Sin tono', 'Esperando', 'Analizando', 'Casi afinado', 'Un poco alto', 'Un poco bajo']
    } satisfies Record<AppLocale, readonly [string, string, string, string, string, string]>;

    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const [notDetected, waiting, analysing, inTune, sharp, flat] = expected[locale];
      expect(recordingOverlayCopy(locale, null)).toEqual({ note: notDetected, status: waiting });
      expect(recordingOverlayCopy(locale, { note: '—', cents: 0, voiced: false, inputLevel: 0.1 }))
        .toEqual({ note: notDetected, status: analysing });
      expect(recordingOverlayCopy(locale, { note: 'A4', cents: 5, voiced: true })).toEqual({ note: 'A4', status: inTune });
      expect(recordingOverlayCopy(locale, { note: 'F#4', cents: 18, voiced: true })).toEqual({ note: 'F#4', status: sharp });
      expect(recordingOverlayCopy(locale, { note: 'Bb3', cents: -18, voiced: true })).toEqual({ note: 'Bb3', status: flat });
    }
  });

  it('matches the pitch heading copy the Practice layout e2e measures with what the app shows', () => {
    // tests/i18n/pitch-heading-copy.json feeds the pitch heading fit e2e (Practice feedback and recorded review 14).
    const shared = JSON.parse(readFileSync('tests/i18n/pitch-heading-copy.json', 'utf8')) as {
      notes: string[];
      locales: Record<AppLocale, Record<'notDetected' | 'waitingForInput' | 'analysingPitch' | 'nearlyInTune' | 'slightlySharp' | 'slightlyFlat' | 'target' | 'estimate' | 'onTarget' | 'high' | 'low' | 'octaveAbove' | 'octaveBelow', string>>;
    };
    const runtimeKeys = {
      notDetected: '감지 전',
      waitingForInput: '입력 대기',
      analysingPitch: '음높이 분석 중',
      nearlyInTune: '거의 맞음',
      slightlySharp: '조금 높음',
      slightlyFlat: '조금 낮음'
    } as const;
    const verdicts = { 'on-target': 'onTarget', high: 'high', low: 'low' } as const;

    expect(Object.keys(shared.locales).sort()).toEqual(['en', 'es', 'ja', 'ko', 'zh-CN', 'zh-TW']);
    expect(shared.notes.length).toBeGreaterThan(0);
    for (const [locale, copy] of Object.entries(shared.locales) as [AppLocale, (typeof shared.locales)[AppLocale]][]) {
      for (const [field, source] of Object.entries(runtimeKeys) as [keyof typeof runtimeKeys, string][]) {
        expect(localizeAppCopy(locale, source), `${locale} ${field}`).toBe(copy[field]);
      }
      for (const targetNote of shared.notes) {
        for (const [kind, label] of [['warmup', copy.target], ['estimate', copy.estimate]] as const) {
          for (const [verdict, field] of Object.entries(verdicts) as [TargetStatus['verdict'], (typeof verdicts)[TargetStatus['verdict']]][]) {
            expect(targetPitchStatusMessage?.(locale, { verdict, targetNote, kind })).toBe(`${label} ${targetNote} · ${copy[field]}`);
          }
          // The octave notice is a status the heading shows too (Target-note feedback 2).
          expect(targetPitchStatusMessage?.(locale, { verdict: 'high', targetNote, kind }, 'octave-above')).toBe(`${label} ${targetNote} · ${copy.octaveAbove}`);
          expect(targetPitchStatusMessage?.(locale, { verdict: 'low', targetNote, kind }, 'octave-below')).toBe(`${label} ${targetNote} · ${copy.octaveBelow}`);
        }
      }
    }
  });

  it('words the estimate badge the pitch heading fit e2e places beside the note like the estimate label it measures', () => {
    // The e2e puts a badge of the shared `estimate` text in the heading's first row (redesign §5-1 R1-1).
    const shared = JSON.parse(readFileSync('tests/i18n/pitch-heading-copy.json', 'utf8')) as { locales: Record<AppLocale, { estimate: string }> };

    for (const [locale, copy] of Object.entries(shared.locales) as [AppLocale, { estimate: string }][]) {
      expect(practiceScreenCopy(locale).estimateBadge, locale).toBe(copy.estimate);
    }
  });

  it('provides typed English feedback for camera and recording fallbacks', () => {
    const feedback = uiFeedbackMessage as (locale: AppLocale, key: string) => string;

    expect([
      feedback('en', 'recording-video-unsupported'),
      feedback('en', 'recording-camera-denied'),
      feedback('en', 'recording-write-failed')
    ]).toEqual([
      'Video recording is unavailable. Continuing with audio only.',
      'Camera access was unavailable. Continuing with audio only.',
      'Recording stopped because local saving failed. Any saved portion remains on this device.'
    ]);
  });

  it('provides typed English feedback for repeat-settings persistence failures', () => {
    const feedback = uiFeedbackMessage as (locale: AppLocale, key: string) => string;

    expect(feedback('en', 'repeat-settings-save-failed')).toBe('Could not save repeat settings. Try again.');
  });

  it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('provides every typed practice feedback fallback for %s', (locale) => {
    const feedback = uiFeedbackMessage as (selectedLocale: AppLocale, key: string, params?: { semitoneShift?: number }) => string;

    for (const key of [
      'microphone-recording', 'recording-generic', 'source-open-failed', 'template-open-failed',
      'playback-start-failed', 'leave-recording-failed', 'queued-key',
      'template-delete-failed', 'recording-recover-failed', 'recording-discard-failed',
      'repeat-settings-save-failed'
    ] as const) {
      expect(feedback(locale, key, { semitoneShift: -2 })).toEqual(expect.any(String));
      expect(feedback(locale, key, { semitoneShift: -2 }).length).toBeGreaterThan(0);
    }
  });

  describe('failure visibility copy (Failure visibility 1-4, warm-up contract 9)', () => {
    const NEW_FEEDBACK_KEYS = [
      'template-delete-list-stale',
      'recording-discard-list-stale',
      'recovery-list-failed',
      'settings-theme-save-failed',
      'settings-language-save-failed',
      'settings-ad-consent-save-failed',
      'settings-calibration-save-failed',
      'recording-storage-low',
      'template-source-missing',
      'recording-delete-missing',
      'source-too-large',
      'source-too-long',
      'segment-times-required',
      'segment-outside-source',
      'segment-too-short',
      'recording-format-unsupported',
      'recording-open-missing',
      'recording-open-unreadable',
      'recording-open-failed'
    ] as const;
    const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
    const feedback = uiFeedbackMessage as (locale: AppLocale, key: string) => string;

    it.each(NEW_FEEDBACK_KEYS)('writes %s in Korean for ko and without Hangul or pasted English elsewhere', (key) => {
      const english = feedback('en', key);
      expect(feedback('ko', key)).toMatch(KOREAN);
      expect(english.length).toBeGreaterThan(0);
      expect(english).not.toMatch(KOREAN);
      for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
        const localized = feedback(locale, key);
        expect(localized.length).toBeGreaterThan(0);
        expect(localized).not.toMatch(KOREAN);
        expect(localized).not.toBe(english);
      }
    });

    // Bootstrap reloads the templates, so a stale list is fixed by opening the app again (Failure visibility 3).
    it.each([
      ['template-delete-list-stale', {
        ko: '연습을 삭제했지만 목록을 새로 고치지 못했습니다. 앱을 다시 열면 목록이 업데이트됩니다.',
        en: 'The practice was deleted, but the list could not be refreshed. It updates when you open the app again.',
        ja: '練習は削除しましたが、一覧を更新できませんでした。アプリを開き直すと一覧が更新されます。',
        'zh-CN': '练习已删除，但无法刷新列表。重新打开应用后列表会更新。',
        'zh-TW': '練習已刪除，但無法重新整理清單。重新開啟應用程式後清單會更新。',
        es: 'La práctica se eliminó, pero no se pudo actualizar la lista. Se actualizará cuando vuelvas a abrir la aplicación.'
      }]
    ] as const)('says %s updates when the app is opened again', (key, expected) => {
      for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
        expect(feedback(locale, key)).toBe(expected[locale]);
      }
    });

    // Each open failure tells the student what to do next (truthfulness 6).
    it.each([
      ['recording-open-missing', 'This recording could not be found. It may have been deleted in another tab, so it was removed from the list.'],
      ['recording-open-unreadable', 'This recording cannot be played on this device. You can delete it from the list.'],
      ['recording-open-failed', 'Could not open the recording. Try again.']
    ] as const)('writes the actionable English copy of %s', (key, expected) => {
      expect(feedback('en', key)).toBe(expected);
    });

    // All ten pairs of the five saved-recording open copies differ in every locale.
    it.each<AppLocale>(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'])('tells the saved-recording open states apart in %s', (locale) => {
      const copy = settingsDataCopy(locale);
      const copies = [
        copy.recordingOpenAction,
        copy.recordingOpening,
        ...(['recording-open-missing', 'recording-open-unreadable', 'recording-open-failed'] as const).map((key) => feedback(locale, key))
      ];
      for (const [index, first] of copies.entries()) {
        for (const second of copies.slice(index + 1)) {
          expect(first).not.toBe(second);
        }
      }
    });

    it('writes the saved-recording Open action and its busy state in every locale', () => {
      for (const field of ['recordingOpenAction', 'recordingOpening'] as const) {
        const english = settingsDataCopy('en')[field];
        expect(settingsDataCopy('ko')[field]).toMatch(KOREAN);
        expect(english.length).toBeGreaterThan(0);
        expect(english).not.toMatch(KOREAN);
        for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
          expect(settingsDataCopy(locale)[field].length).toBeGreaterThan(0);
          expect(settingsDataCopy(locale)[field]).not.toMatch(KOREAN);
          expect(settingsDataCopy(locale)[field]).not.toBe(english);
        }
      }
    });

    // Privacy policy page: Settings links to it next to the open-source notices link.
    it.each([
      ['ko', '개인정보처리방침'],
      ['en', 'Privacy policy'],
      ['ja', 'プライバシーポリシー'],
      ['zh-CN', '隐私政策'],
      ['zh-TW', '隱私權政策'],
      ['es', 'Política de privacidad']
    ] as const)('names the Settings privacy policy link in %s', (locale, expected) => {
      const label = settingsDataCopy(locale).privacyPolicyLinkLabel;

      expect(label).toBe(expected);
      expect(label).not.toBe(settingsDataCopy(locale).noticesLinkLabel);
      if (locale === 'ko') {
        expect(label).toMatch(KOREAN);
      } else {
        expect(label).not.toMatch(KOREAN);
      }
    });

    // The type allows any step; a step the scale builder never produces still gets locale words.
    it.each([
      ['en', 'Piano scale · C3–C4 · by steps of 6 · ascending'],
      ['es', 'Escala de piano · C3–C4 · por intervalos de 6 · ascendente']
    ] as const)('names an unnamed step in %s words', (locale, expected) => {
      expect(warmupDefaultName(locale, { startNote: 'C3', highestNote: 'C4', stepDegrees: 6, direction: 'up' })).toBe(expected);
    });

  });

  it('formats every finite pitch-shift capability reason as a complete six-locale explanation', () => {
    expect(typeof pitchShiftCapabilityMessage).toBe('function');
    if (!pitchShiftCapabilityMessage) {
      return;
    }
    const originalKeyMarkers: Record<AppLocale, string> = {
      ko: '원키',
      en: 'original key',
      ja: '原キー',
      'zh-CN': '原调',
      'zh-TW': '原調',
      es: 'tono original'
    };
    const reasons: PitchShiftFailureReason[] = [
      'audio-worklet-unavailable',
      'insufficient-memory',
      'preflight-failed',
      'render-failed'
    ];

    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const messages = reasons.map((reason) => pitchShiftCapabilityMessage(locale, reason));
      expect(new Set(messages).size).toBe(reasons.length);
      expect(messages.every((message) => message.toLocaleLowerCase().includes(originalKeyMarkers[locale].toLocaleLowerCase()))).toBe(true);
      if (locale !== 'ko') {
        expect(messages.join(' ')).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      }
    }
  });

  it('formats typed playback failures and keeps unknown failures on a generic localized fallback', () => {
    expect(typeof playbackFailureMessage).toBe('function');
    if (!playbackFailureMessage) {
      return;
    }

    expect(playbackFailureMessage('en', 'render-failed')).not.toBe(playbackFailureMessage('en', 'source-not-loaded'));
    expect(playbackFailureMessage('en', 'unknown')).toBe('Could not start source playback.');
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(playbackFailureMessage(locale, 'unknown')).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      expect(playbackFailureMessage(locale, 'unknown')).not.toContain('vendor secret 42');
    }
  });

  it('keeps the Spanish template-deletion body a continuation of the leading template name', () => {
    const body = appSourceCopy.deleteTemplateBody;
    // The dialog renders `<name> ${body}`, so every translation must read as a
    // continuation of the template name rather than a standalone sentence.
    expect(localizeAppCopy('es', body)).toBe(
      'y su archivo de canción guardados en este dispositivo se eliminarán. Las grabaciones de esta canción también se eliminan.'
    );
    expect(localizeAppCopy('en', body)).toMatch(/^template and/);
  });

  // Redesign 2026-11 §6 R3-1 저장소: deleting a song deletes its recordings, and the confirmation says so in six languages.
  it('says in the template-deletion confirmation, in every locale, that the recordings of the song are deleted with it', () => {
    expect(appSourceCopy.deleteTemplateBody).toBe('템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.');
    expect(appSourceCopy.deleteTemplateBody).not.toContain('녹음 결과는 삭제하지 않습니다');
    const english = localizeAppCopy('en', appSourceCopy.deleteTemplateBody);
    expect(english).toMatch(/recordings of this song are deleted too/i);
    expect(english).not.toMatch(/kept/i);
    expect(localizeAppCopy('ja', appSourceCopy.deleteTemplateBody)).toContain('この曲の録音・録画も一緒に削除されます');
    expect(localizeAppCopy('zh-CN', appSourceCopy.deleteTemplateBody)).toContain('这首歌的录音/录像也会一并删除');
    expect(localizeAppCopy('zh-TW', appSourceCopy.deleteTemplateBody)).toContain('這首歌的錄音/錄影也會一併刪除');
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(localizeAppCopy(locale, appSourceCopy.deleteTemplateBody), locale).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
    }
  });

  it('provides a real system-interruption runtime message in every locale', () => {
    const locales: readonly AppLocale[] = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
    const messages = locales.map((locale) => practiceRuntimeMessage(locale, 'interrupted'));

    expect(messages.every((message) => message.trim() !== '')).toBe(true);
    expect(messages[0]).toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
    for (const [index, locale] of locales.entries()) {
      if (locale !== 'ko') {
        expect(messages[index]).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      }
      expect(messages[index]).not.toBe(practiceRuntimeMessage(locale, 'paused'));
    }
    const english = practiceRuntimeMessage('en', 'interrupted');
    for (const locale of ['ko', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(practiceRuntimeMessage(locale, 'interrupted')).not.toBe(english);
    }
    expect(practiceRuntimeMessage('zh-CN', 'interrupted')).not.toBe(practiceRuntimeMessage('zh-TW', 'interrupted'));
  });

  it('says in every locale that playback paused because the app went to the background (Playback lifecycle 13)', () => {
    expect(Object.fromEntries((['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const).map((locale) => [locale, practiceRuntimeMessage(locale, 'backgrounded')]))).toEqual({
      ko: '앱이 백그라운드로 전환되어 재생을 일시정지했습니다.',
      en: 'Playback paused because the app went to the background.',
      ja: 'アプリがバックグラウンドに移ったため、再生を一時停止しました。',
      'zh-CN': '应用已转到后台，播放已暂停。',
      'zh-TW': '應用程式已移至背景，播放已暫停。',
      es: 'La reproducción se pausó porque la aplicación pasó a segundo plano.'
    });
  });

  it('explains an audio output that cannot start as its own typed playback failure in every locale', () => {
    expect(typeof playbackFailureMessage).toBe('function');
    if (!playbackFailureMessage) {
      return;
    }
    const locales: readonly AppLocale[] = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'];
    const english = playbackFailureMessage('en', 'audio-unavailable');

    for (const locale of locales) {
      const message = playbackFailureMessage(locale, 'audio-unavailable');
      expect(message).not.toBe('');
      expect(message).not.toBe(playbackFailureMessage(locale, 'unknown'));
      expect(message).not.toBe(playbackFailureMessage(locale, 'render-failed'));
      if (locale !== 'ko') {
        expect(message).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
      }
      if (locale !== 'en') {
        expect(message).not.toBe(english);
      }
    }
  });

  describe('target-note feedback and take summary copy (Target-note feedback 2-4, Localized interface contract 3)', () => {
    const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const satisfies readonly AppLocale[];
    const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
    const VERDICTS = ['on-target', 'high', 'low'] as const;

    function status(verdict: TargetStatus['verdict'], kind: TargetStatus['kind'] = 'warmup', targetNote = 'A4'): TargetStatus {
      return { verdict, targetNote, kind };
    }

    it('words the targeted status in English, naming the target and labelling an estimate', () => {
      expect(typeof targetPitchStatusMessage).toBe('function');
      expect(VERDICTS.map((verdict) => targetPitchStatusMessage?.('en', status(verdict)))).toEqual([
        'Target A4 · on pitch',
        'Target A4 · high',
        'Target A4 · low'
      ]);
      expect(targetPitchStatusMessage?.('en', status('high', 'estimate', 'C♯4'))).toBe('Estimated reference C♯4 · high');
      expect(targetPitchStatusMessage?.('ko', status('on-target'))).toBe('목표 A4 · 맞음');
      expect(targetPitchStatusMessage?.('ko', status('low', 'estimate'))).toBe('추정 기준 A4 · 낮음');
    });

    it.each(LOCALES)('names the target note and tells on target, high and low apart in %s, labelling only an estimate as one', (locale) => {
      const message = (verdict: TargetStatus['verdict'], kind: TargetStatus['kind'] = 'warmup') => targetPitchStatusMessage?.(locale, status(verdict, kind)) ?? '';
      const english = (verdict: TargetStatus['verdict'], kind: TargetStatus['kind'] = 'warmup') => targetPitchStatusMessage?.('en', status(verdict, kind)) ?? '';

      for (const verdict of VERDICTS) {
        for (const kind of ['warmup', 'estimate', 'manual'] as const) {
          expect(message(verdict, kind)).toContain('A4');
          if (locale === 'ko') {
            expect(message(verdict, kind)).toMatch(HANGUL);
          } else {
            expect(message(verdict, kind)).not.toMatch(HANGUL);
          }
          if (locale !== 'en') {
            expect(message(verdict, kind)).not.toBe(english(verdict, kind));
          }
        }
        expect(message(verdict, 'estimate')).not.toBe(message(verdict, 'warmup'));
        expect(message(verdict, 'manual')).toBe(message(verdict, 'warmup'));
      }
      expect(new Set(VERDICTS.map((verdict) => message(verdict))).size).toBe(3);
      for (const nearest of ['거의 맞음', '조금 높음', '조금 낮음']) {
        expect(VERDICTS.map((verdict) => message(verdict))).not.toContain(localizeAppCopy(locale, nearest));
      }
    });

    it('words the octave notice in place of high or low in all six locales', () => {
      const expected: Record<AppLocale, readonly [string, string]> = {
        ko: ['목표 A4 · 한 옥타브 위로 부르고 있어요', '목표 A4 · 한 옥타브 아래로 부르고 있어요'],
        en: ['Target A4 · an octave high', 'Target A4 · an octave low'],
        ja: ['目標 A4 · 1オクターブ上で歌っています', '目標 A4 · 1オクターブ下で歌っています'],
        'zh-CN': ['目标 A4 · 唱高了一个八度', '目标 A4 · 唱低了一个八度'],
        'zh-TW': ['目標 A4 · 唱高了一個八度', '目標 A4 · 唱低了一個八度'],
        es: ['Objetivo A4 · una octava arriba', 'Objetivo A4 · una octava abajo']
      };

      for (const locale of LOCALES) {
        expect([
          targetPitchStatusMessage?.(locale, status('high'), 'octave-above'),
          targetPitchStatusMessage?.(locale, status('low'), 'octave-below')
        ], locale).toEqual(expected[locale]);
        expect(targetPitchStatusMessage?.(locale, status('high'), null)).toBe(targetPitchStatusMessage?.(locale, status('high')));
      }
      expect(targetPitchStatusMessage?.('ko', status('low', 'estimate'), 'octave-below')).toBe('추정 기준 A4 · 한 옥타브 아래로 부르고 있어요');
    });

    it.each(LOCALES)('shows the targeted status on the recording overlay in %s, and the nearest-note status without one', (locale) => {
      const pitch = { note: 'A4', cents: 30, voiced: true };

      expect(targetedOverlayCopy?.(locale, pitch, status('high'))).toEqual({ note: 'A4', status: targetPitchStatusMessage?.(locale, status('high')) });
      expect(targetedOverlayCopy?.(locale, pitch, null)).toEqual({ note: 'A4', status: localizeAppCopy(locale, '조금 높음') });
      expect(targetedOverlayCopy?.(locale, pitch)).toEqual({ note: 'A4', status: localizeAppCopy(locale, '조금 높음') });
      expect(targetedOverlayCopy?.(locale, { note: '—', cents: 0, voiced: false }, status('high')))
        .toEqual({ note: localizeAppCopy(locale, '감지 전'), status: localizeAppCopy(locale, '입력 대기') });
    });

    it('words the Korean reasons as the SDD gives them and never says "cannot be summarized"', () => {
      const copy = takeSummaryCopy?.('ko');
      expect(copy?.shortVoice(0.6)).toBe('목소리가 잡힌 시간이 짧았어요(0.6초). 이어폰을 끼고 마이크에 가까이 다시 해 볼까요?');
      expect(copy?.shortTargetedVoice(0.6)).toBe('기준선이 있는 부분에서 목소리가 잡힌 시간이 짧았어요(0.6초). 이어폰을 끼고 마이크에 가까이 다시 해 볼까요?');
      expect(copy?.noReference).toBe('기준선이 없어 음 높이는 요약하지 않았어요');
      for (const locale of LOCALES) {
        const all = JSON.stringify(takeSummaryCopy?.(locale).shortVoice(0.6)) + takeSummaryCopy?.(locale).noReference;
        expect(all).not.toContain('요약할 수 없습니다');
      }
    });

    it('words the English take summary with its numbers and the estimate caveat', () => {
      expect(typeof takeSummaryCopy).toBe('function');
      const copy = takeSummaryCopy?.('en');
      expect(copy?.title).toBe('Take summary');
      expect(copy?.shortVoice(0.6)).toBe('Your voice was picked up for only a short time (0.6 s). Put earphones in, move closer to the microphone and try again?');
      expect(copy?.shortTargetedVoice(0.4)).toBe('Your voice was picked up for only a short time where the song has a reference line (0.4 s). Put earphones in, move closer to the microphone and try again?');
      expect(copy?.noReference).toBe('This song has no reference line, so the pitch was not summarized.');
      expect(copy?.onTarget(87)).toBe('Within ±25 cents of the target: 87%');
      expect(copy?.meanDeviation(12)).toBe('Average deviation: 12 cents');
      expect(copy?.section('high', '0:12', '0:13')).toBe('0:12–0:13 high');
      expect(copy?.section('low', '1:02', '1:05')).toBe('1:02–1:05 low');
      expect(copy?.estimateNote).toBe('Measured against an automatic estimate of the song, not an exact grade.');
    });

    it.each(LOCALES)('writes every take summary line in %s with its numbers kept and without pasted English', (locale) => {
      const copy = takeSummaryCopy?.(locale);
      const english = takeSummaryCopy?.('en');
      if (!copy || !english) {
        throw new Error('takeSummaryCopy is missing');
      }
      const lines = {
        title: copy.title,
        shortVoice: copy.shortVoice(0.6),
        shortTargetedVoice: copy.shortTargetedVoice(0.4),
        noReference: copy.noReference,
        onTarget: copy.onTarget(87),
        meanDeviation: copy.meanDeviation(12),
        sectionsTitle: copy.sectionsTitle,
        high: copy.section('high', '0:12', '0:13'),
        low: copy.section('low', '0:12', '0:13'),
        noSections: copy.noSections,
        estimateNote: copy.estimateNote
      };
      const englishLines = {
        title: english.title,
        shortVoice: english.shortVoice(0.6),
        shortTargetedVoice: english.shortTargetedVoice(0.4),
        noReference: english.noReference,
        onTarget: english.onTarget(87),
        meanDeviation: english.meanDeviation(12),
        sectionsTitle: english.sectionsTitle,
        high: english.section('high', '0:12', '0:13'),
        low: english.section('low', '0:12', '0:13'),
        noSections: english.noSections,
        estimateNote: english.estimateNote
      };

      expect(lines.onTarget).toContain('87');
      expect(lines.meanDeviation).toContain('12');
      expect(lines.shortVoice).toMatch(locale === 'es' ? /0,6/ : /0\.6/);
      expect(lines.shortTargetedVoice).toMatch(locale === 'es' ? /0,4/ : /0\.4/);
      expect(lines.shortVoice).not.toBe(lines.shortTargetedVoice);
      expect(lines.high).toContain('0:12');
      expect(lines.high).toContain('0:13');
      expect(lines.high).not.toBe(lines.low);
      for (const [field, line] of Object.entries(lines)) {
        expect(line.length, field).toBeGreaterThan(0);
        if (locale === 'ko') {
          expect(line, field).toMatch(HANGUL);
        } else {
          expect(line, field).not.toMatch(HANGUL);
        }
        if (locale !== 'en') {
          expect(line, field).not.toBe(englishLines[field as keyof typeof englishLines]);
        }
      }
    });
  });
});

describe('practice range fine-tune copy (Practice range fine-tune 1, 3, 4)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const feedback = uiFeedbackMessage as (locale: AppLocale, key: string) => string;
  const SOURCE_KEYS = [
    'practiceRangeLegend',
    'practiceRangeStartLabel',
    'practiceRangeEndLabel',
    'rangeStartEarlierAction',
    'rangeStartLaterAction',
    'rangeEndEarlierAction',
    'rangeEndLaterAction',
    'rangeEarlierStep',
    'rangeLaterStep'
  ] as const;

  it.each(['queued-range', 'practice-range-save-failed', 'practice-range-list-stale'])('words the %s feedback in every locale', (key) => {
    const english = feedback('en', key);
    expect(feedback('ko', key)).toMatch(KOREAN);
    expect(english.length).toBeGreaterThan(0);
    expect(english).not.toMatch(KOREAN);
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(feedback(locale, key).length).toBeGreaterThan(0);
      expect(feedback(locale, key)).not.toMatch(KOREAN);
      expect(feedback(locale, key)).not.toBe(english);
    }
  });

  it('keeps the range save failure apart from the next-pass note and the stale-list notice', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const copies = ['queued-range', 'practice-range-save-failed', 'practice-range-list-stale'].map((key) => feedback(locale, key));
      expect(new Set(copies).size).toBe(3);
    }
  });

  it.each(SOURCE_KEYS)('translates the %s control copy in every non-Korean locale without pasting English', (key) => {
    const source = (appSourceCopy as Record<string, string>)[key] ?? '';
    expect(source).toMatch(KOREAN);
    const english = localizeAppCopy('en', source);
    expect(english).not.toMatch(KOREAN);
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const translated = localizeAppCopy(locale, source);
      expect(translated).not.toMatch(KOREAN);
      expect(translated).not.toBe(english);
    }
  });
});

// Redesign 2026-11 §5-3 "R1-2 구현 기준": the Practice verdict pill names the target in every step, words
// the four steps the same way in all six languages and labels an automatic-analysis estimate as one.
describe('the Practice live verdict copy', () => {
  const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const satisfies readonly AppLocale[];
  const VERDICTS = {
    on: { step: 'on', direction: null },
    slightlyHigh: { step: 'slightly', direction: 'high' },
    slightlyLow: { step: 'slightly', direction: 'low' },
    semitoneHigh: { step: 'semitone', direction: 'high' },
    semitoneLow: { step: 'semitone', direction: 'low' },
    otherHigh: { step: 'other', direction: 'high' },
    otherLow: { step: 'other', direction: 'low' }
  } as const satisfies Record<string, LiveVerdict>;
  const WORDS: Record<AppLocale, [string, string, string, string, string, string]> = {
    ko: ['맞아요', '살짝 높아요', '살짝 낮아요', '반음쯤 높아요', '반음쯤 낮아요', '다른 음이에요'],
    en: ['on pitch', 'a bit high', 'a bit low', 'quite high', 'quite low', 'other note'],
    ja: ['合っています', '少し高いです', '少し低いです', '半音ほど高いです', '半音ほど低いです', '違う音です'],
    'zh-CN': ['准确', '略高', '略低', '高了约半音', '低了约半音', '是另一个音'],
    'zh-TW': ['準確', '略高', '略低', '高了約半音', '低了約半音', '是另一個音'],
    es: ['afinado', 'algo alto', 'algo bajo', 'muy alto', 'muy bajo', 'otra nota']
  };

  it.each(LOCALES)('words the four steps in %s, "other" without its direction', (locale) => {
    const [on, slightlyHigh, slightlyLow, semitoneHigh, semitoneLow, other] = WORDS[locale];

    expect(liveVerdictWords(locale, VERDICTS.on)).toBe(on);
    expect(liveVerdictWords(locale, VERDICTS.slightlyHigh)).toBe(slightlyHigh);
    expect(liveVerdictWords(locale, VERDICTS.slightlyLow)).toBe(slightlyLow);
    expect(liveVerdictWords(locale, VERDICTS.semitoneHigh)).toBe(semitoneHigh);
    expect(liveVerdictWords(locale, VERDICTS.semitoneLow)).toBe(semitoneLow);
    expect(liveVerdictWords(locale, VERDICTS.otherHigh)).toBe(other);
    expect(liveVerdictWords(locale, VERDICTS.otherLow)).toBe(other);
    expect(new Set(WORDS[locale]).size).toBe(6);
  });

  it('says the target alone before a verdict, and the target with the step after one', () => {
    const status = (verdict: LiveVerdict | null) => practiceTargetStatus('ko', { targetName: '2옥 레 · D4', estimate: false, verdict, octave: null });

    expect(status(null)).toBe('목표 2옥 레 · D4');
    expect(status(VERDICTS.slightlyHigh)).toBe('목표 2옥 레 · D4 · 살짝 높아요');
    expect(status(VERDICTS.otherLow)).toBe('목표 2옥 레 · D4 · 다른 음이에요');
  });

  it.each(LOCALES)('labels an estimate as the estimated reference in %s, in place of the target label', (locale) => {
    const [estimateLabel, targetLabel] = {
      ko: ['추정 기준', '목표'], en: ['Estimated reference', 'Target'], ja: ['推定基準', '目標'],
      'zh-CN': ['估计参考', '目标'], 'zh-TW': ['估計參考', '目標'], es: ['Referencia estimada', 'Objetivo']
    }[locale];
    const [on] = WORDS[locale];

    expect(practiceTargetStatus(locale, { targetName: 'D4', estimate: true, verdict: VERDICTS.on, octave: null })).toBe(`${estimateLabel} D4 · ${on}`);
    expect(practiceTargetStatus(locale, { targetName: 'D4', estimate: true, verdict: null, octave: null })).toBe(`${estimateLabel} D4`);
    expect(practiceTargetStatus(locale, { targetName: 'D4', estimate: false, verdict: VERDICTS.on, octave: null })).toBe(`${targetLabel} D4 · ${on}`);
  });

  it('shows the octave notice in place of the verdict', () => {
    expect(practiceTargetStatus('ko', { targetName: '2옥 레 · D4', estimate: false, verdict: VERDICTS.otherLow, octave: 'octave-below' }))
      .toBe('목표 2옥 레 · D4 · 한 옥타브 아래로 부르고 있어요');
    expect(practiceTargetStatus('en', { targetName: 'D4', estimate: true, verdict: null, octave: 'octave-above' }))
      .toBe('Estimated reference D4 · an octave high');
  });

  it('never uses the nearest-semitone words of a frame without a target', () => {
    const nearest = ['거의 맞음', '조금 높음', '조금 낮음'];

    for (const verdict of Object.values(VERDICTS)) {
      expect(nearest).not.toContain(liveVerdictWords('ko', verdict));
    }
  });

  it('matches the verdict words the pitch heading fit e2e measures (tests/i18n/pitch-heading-copy.json)', () => {
    const shared = JSON.parse(readFileSync('tests/i18n/pitch-heading-copy.json', 'utf8')) as {
      locales: Record<AppLocale, Record<string, string>>;
    };
    const fields = ['verdictOn', 'verdictSlightlyHigh', 'verdictSlightlyLow', 'verdictSemitoneHigh', 'verdictSemitoneLow', 'verdictOther'];

    for (const locale of LOCALES) {
      expect(fields.map((field) => shared.locales[locale][field]), locale).toEqual(WORDS[locale]);
    }
  });
});

// Native app ads (Android, Google AdMob) 5: the ad choice sheet after the first practice (redesign §4 R1-5 S12),
// the Android Settings labels and the privacy options button, in all six app languages.
describe('native app ad copy', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const FIELDS = [
    'sheetTitle',
    'sheetFreeBody',
    'sheetChoiceBody',
    'sheetChangeLater',
    'choiceGroupLabel',
    'personalisedOption',
    'nonPersonalisedOption',
    'settingsLegend',
    'settingsHint',
    'privacyOptionsAction'
  ] as const;

  it('writes every field in Korean for ko and without Hangul or pasted English elsewhere', () => {
    const english = nativeAdCopy('en');
    for (const field of FIELDS) {
      expect(nativeAdCopy('ko')[field], field).toMatch(KOREAN);
      expect(english[field].length, field).toBeGreaterThan(0);
      expect(english[field], field).not.toMatch(KOREAN);
      for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
        expect(nativeAdCopy(locale)[field].length, `${locale} ${field}`).toBeGreaterThan(0);
        expect(nativeAdCopy(locale)[field], `${locale} ${field}`).not.toMatch(KOREAN);
        expect(nativeAdCopy(locale)[field], `${locale} ${field}`).not.toBe(english[field]);
      }
    }
  });

  it.each(LOCALES)('names Google AdMob in the choice sheet and tells the two choices apart in %s', (locale) => {
    const copy = nativeAdCopy(locale);

    expect(copy.sheetChoiceBody).toContain('Google AdMob');
    expect(copy.settingsHint).toContain('Google AdMob');
    expect(copy.personalisedOption).not.toBe(copy.nonPersonalisedOption);
    expect(copy.privacyOptionsAction).not.toBe(settingsDataCopy(locale).privacyPolicyLinkLabel);
  });

  // Native app ads 5: the choice sheet says, in each language, that practice media stays on the device
  // and that Google AdMob may process device data.
  it.each([
    ['ko', '이 기기에만 저장됩니다', '기기 데이터를 처리할 수 있습니다'],
    ['en', 'stay on this device', 'may process device data'],
    ['ja', 'このデバイスにのみ保存されます', 'デバイスデータを処理することがあります'],
    ['zh-CN', '只保存在此设备上', '可能会处理广告 ID 等设备数据'],
    ['zh-TW', '只會儲存在這部裝置上', '可能會處理廣告 ID 等裝置資料'],
    ['es', 'se quedan en este dispositivo', 'puede tratar datos del dispositivo']
  ] as const)('says in the %s choice sheet that media stays on the device and AdMob may process device data', (locale, onDevice, deviceData) => {
    const body = nativeAdCopy(locale).sheetChoiceBody;

    expect(body).toContain(onDevice);
    expect(body).toContain(deviceData);
  });

  it('labels the choices as personalised and non-personalised ads in English', () => {
    expect(nativeAdCopy('en').personalisedOption).toBe('Personalised ads');
    expect(nativeAdCopy('en').nonPersonalisedOption).toBe('Non-personalised ads');
  });

  // Redesign 2026-11 §4 R1-5: the sheet's Korean wording, and the banner is only on Home (no longer in Settings).
  it('writes the sheet with the Korean wording of the SDD and names the Settings group it can be changed in', () => {
    const copy = nativeAdCopy('ko');
    expect(copy.sheetTitle).toBe('첫 연습을 마쳤어요');
    expect(copy.sheetChangeLater).toBe('설정 → 광고·개인정보에서 언제든 바꿀 수 있어요');
    expect(copy.sheetFreeBody).toContain('홈 화면 아래 배너');
    expect(copy.sheetFreeBody).toContain('연습 화면에는 광고가 없어요');
    expect(copy.settingsHint).toContain('홈 화면 하단에만');
    for (const locale of LOCALES) {
      expect(nativeAdCopy(locale).sheetChangeLater, locale).toContain(settingsGroupCopy(locale).privacy);
    }
  });

  it.each(LOCALES)('names Home in the sheet and the Settings ad hint as the Home tab does in %s', (locale) => {
    const home = libraryCopy(locale).homeTab;
    expect(nativeAdCopy(locale).sheetFreeBody).toContain(home);
    expect(nativeAdCopy(locale).settingsHint).toContain(home);
  });

  it.each([
    ['ko', '홈과 설정'],
    ['en', 'Home and Settings'],
    ['ja', 'ホームと設定'],
    ['zh-CN', '主页和设置'],
    ['zh-TW', '首頁和設定'],
    ['es', 'Inicio y Configuración']
  ] as const)('no longer says in %s that the banner shows on Home and Settings', (locale, homeAndSettings) => {
    expect(nativeAdCopy(locale).settingsHint).not.toContain(homeAndSettings);
  });
});

// Redesign 2026-11 §4 R1-5: onboarding (S1), the Settings groups (S11) and the generic settings save failure, in all
// six languages, with the Korean wording the SDD names.
describe('onboarding and Settings group copy (redesign §4 R1-5)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const OTHER_LOCALES = ['ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const TEXT_FIELDS = ['skip', 'valueTitle', 'next', 'microphoneTitle', 'earphoneGuide', 'allowMicrophone', 'later', 'startTitle', 'microphoneDenied', 'homeOption'] as const;
  const GROUP_FIELDS = ['general', 'audio', 'privacy', 'data', 'about', 'earphoneGuideAction', 'recordingCountUnknown'] as const;

  it('writes the onboarding steps with the Korean wording of the SDD', () => {
    const copy = onboardingCopy('ko');
    expect(copy.valueTitle).toBe('내 음정을 보면서 연습해요');
    expect(copy.valueLines).toHaveLength(2);
    expect(copy.microphoneReasons).toHaveLength(2);
    expect(copy.skip).toBe('건너뛰기');
    expect(copy.next).toBe('다음');
    expect(copy.allowMicrophone).toBe('마이크 허용');
    expect(copy.later).toBe('나중에');
    expect(copy.homeOption).toBe('홈으로');
    expect(copy.microphoneDenied).toBe('연습 화면에서 다시 허용할 수 있어요');
    expect(copy.earphoneGuide).toContain('이어폰');
  });

  it('writes every onboarding text in each language without Hangul or pasted English', () => {
    const english = onboardingCopy('en');
    for (const field of TEXT_FIELDS) {
      expect(onboardingCopy('ko')[field], field).toMatch(KOREAN);
      expect(english[field], field).not.toMatch(KOREAN);
      for (const locale of OTHER_LOCALES) {
        expect(onboardingCopy(locale)[field], `${locale} ${field}`).not.toMatch(KOREAN);
        expect(onboardingCopy(locale)[field], `${locale} ${field}`).not.toBe(english[field]);
      }
    }
    for (const locale of ['en', ...OTHER_LOCALES] as const) {
      const copy = onboardingCopy(locale);
      expect(copy.valueLines, locale).toHaveLength(2);
      expect(copy.microphoneReasons, locale).toHaveLength(2);
      expect([...copy.valueLines, ...copy.microphoneReasons].join(' '), locale).not.toMatch(KOREAN);
    }
  });

  // Redesign 2026-11 §7 R2-2 문구: the onboarding ③ YouTube item's line.
  it('writes the YouTube item line of step 3 as the SDD does in Korean, and in every language', () => {
    expect(onboardingCopy('ko').youtubeOptionNote).toBe('YouTube에서 복사한 링크로 연습해요');
    const english = onboardingCopy('en').youtubeOptionNote;
    expect(english).not.toMatch(KOREAN);
    for (const locale of OTHER_LOCALES) {
      expect(onboardingCopy(locale).youtubeOptionNote, locale).not.toMatch(KOREAN);
      expect(onboardingCopy(locale).youtubeOptionNote, locale).not.toBe(english);
      expect(onboardingCopy(locale).youtubeOptionNote.trim(), locale).not.toBe('');
    }
  });

  it('names the Settings groups as the SDD does in Korean, and in every language', () => {
    const copy = settingsGroupCopy('ko');
    expect([copy.general, copy.audio, copy.privacy, copy.data, copy.about]).toEqual(['일반', '오디오', '광고·개인정보', '데이터', '정보']);
    expect(copy.earphoneGuideAction).toBe('이어폰 안내 다시 보기');
    const english = settingsGroupCopy('en');
    for (const field of GROUP_FIELDS) {
      expect(english[field], field).not.toMatch(KOREAN);
      for (const locale of OTHER_LOCALES) {
        expect(settingsGroupCopy(locale)[field], `${locale} ${field}`).not.toMatch(KOREAN);
        // Spanish writes "General" and "Audio" as English does.
        if (locale !== 'es') {
          expect(settingsGroupCopy(locale)[field], `${locale} ${field}`).not.toBe(english[field]);
        }
      }
    }
    expect(settingsGroupCopy('es').privacy).not.toBe(english.privacy);
  });

  it('writes no empty onboarding, ad choice sheet or Settings group text in any language', () => {
    const LOCALES = ['ko', 'en', ...OTHER_LOCALES] as const;
    for (const locale of LOCALES) {
      const onboarding = onboardingCopy(locale);
      const groups = settingsGroupCopy(locale);
      const texts: Array<[string, string]> = [
        ...TEXT_FIELDS.map((field): [string, string] => [`onboarding ${field}`, onboarding[field]]),
        ...[...onboarding.valueLines, ...onboarding.microphoneReasons].map((line, index): [string, string] => [`onboarding line ${index}`, line]),
        ['onboarding progressLabel', onboarding.progressLabel(1, 3)],
        ...GROUP_FIELDS.map((field): [string, string] => [`group ${field}`, groups[field]]),
        ['group recordingCount', groups.recordingCount(2)],
        ...(['sheetTitle', 'sheetFreeBody', 'sheetChoiceBody', 'sheetChangeLater', 'choiceGroupLabel', 'personalisedOption', 'nonPersonalisedOption'] as const)
          .map((field): [string, string] => [`ad choice ${field}`, nativeAdCopy(locale)[field]])
      ];
      for (const [name, text] of texts) {
        expect(text.trim().length, `${locale} ${name}`).toBeGreaterThan(0);
      }
    }
  });

  it('counts recordings with the plural forms of English and Spanish', () => {
    expect([0, 1, 2].map((count) => settingsGroupCopy('en').recordingCount(count))).toEqual(['0 recordings', '1 recording', '2 recordings']);
    expect([1, 5].map((count) => settingsGroupCopy('es').recordingCount(count))).toEqual(['1 grabación', '5 grabaciones']);
    expect(settingsGroupCopy('ko').recordingCount(3)).toBe('녹음·녹화 3개');
  });

  it('says a settings save failed in the wording of the SDD', () => {
    expect(uiFeedbackMessage('ko', 'settings-save-failed')).toBe('설정을 저장하지 못했어요');
    for (const locale of ['en', ...OTHER_LOCALES] as const) {
      expect(uiFeedbackMessage(locale, 'settings-save-failed'), locale).not.toMatch(KOREAN);
    }
  });
});

// Redesign 2026-11 §5-5 "R1-3 구현 기준": the copy of the A/B row, the saved sections in S4b, the resume row and the
// save failures, in all six languages, with the Korean wording the SDD names.
describe('saved section and resume copy (redesign §5-5 R1-3)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const OTHER_LOCALES = ['ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const FEEDBACK_KEYS = ['section-too-short', 'section-save-failed', 'key-save-failed', 'tempo-save-failed', 'last-practice-save-failed', 'last-practice-read-failed'] as const;
  const FIELDS = ['tapStartLabel', 'tapEndLabel', 'chipsLabel', 'unsavedRange', 'nameLabel', 'memoLabel', 'deleteAction', 'deleteConfirm', 'tapHint', 'saveAction', 'limitReached', 'resumeLabel', 'wholeSong'] as const;
  const feedback = uiFeedbackMessage as (locale: AppLocale, key: string) => string;

  it.each(FEEDBACK_KEYS)('words the %s feedback in every locale without Hangul or pasted English outside Korean', (key) => {
    const english = feedback('en', key);
    expect(feedback('ko', key)).toMatch(KOREAN);
    expect(english.length).toBeGreaterThan(0);
    expect(english).not.toMatch(KOREAN);
    for (const locale of OTHER_LOCALES) {
      expect(feedback(locale, key).length, locale).toBeGreaterThan(0);
      expect(feedback(locale, key), locale).not.toMatch(KOREAN);
      expect(feedback(locale, key), locale).not.toBe(english);
    }
  });

  it('keeps the six save failures and the A/B notice apart from each other in every locale', () => {
    for (const locale of ['ko', 'en', ...OTHER_LOCALES] as const) {
      expect(new Set(FEEDBACK_KEYS.map((key) => feedback(locale, key))).size, locale).toBe(FEEDBACK_KEYS.length);
    }
  });

  it('uses the Korean wording of the SDD', () => {
    expect(feedback('ko', 'section-too-short')).toBe('구간은 0.5초 이상이어야 해요');
    expect(feedback('ko', 'section-save-failed')).toBe('구간을 저장하지 못했어요');
    expect(feedback('ko', 'last-practice-save-failed')).toBe('이어서 연습 정보를 저장하지 못했어요');
    expect(feedback('ko', 'last-practice-read-failed')).toBe('이어서 연습 정보를 읽지 못했어요');
    const copy = sectionCopy('ko');
    expect(copy.limitReached).toBe('구간은 20개까지 저장할 수 있어요');
    expect(copy.unsavedRange).toBe('저장 안 된 구간');
    expect(copy.deleteConfirm).toBe('지울까요?');
    expect(copy.tapHint).toBe('재생 중에 A·B를 눌러도 바로 지정돼요');
    expect(copy.resumeLabel).toBe('이어서 연습');
    expect(copy.wholeSong).toBe('곡 전체');
    expect(copy.defaultName(3)).toBe('구간 3');
    expect(copy.length('17.0')).toBe('17.0초');
  });

  it('writes every section field in Korean for ko and without Hangul or pasted English elsewhere', () => {
    const english = sectionCopy('en');
    for (const field of FIELDS) {
      expect(sectionCopy('ko')[field], field).toMatch(KOREAN);
      expect(english[field].length, field).toBeGreaterThan(0);
      expect(english[field], field).not.toMatch(KOREAN);
      for (const locale of OTHER_LOCALES) {
        expect(sectionCopy(locale)[field].length, `${locale} ${field}`).toBeGreaterThan(0);
        expect(sectionCopy(locale)[field], `${locale} ${field}`).not.toMatch(KOREAN);
        expect(sectionCopy(locale)[field], `${locale} ${field}`).not.toBe(english[field]);
      }
    }
  });

  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('numbers the default section name and writes the length with its number in %s', (locale) => {
    const copy = sectionCopy(locale);
    expect(copy.defaultName(7)).toContain('7');
    expect(copy.defaultName(7)).not.toBe(copy.defaultName(8));
    expect(copy.length('2.5')).toContain('2.5');
    if (locale !== 'ko') {
      expect(copy.defaultName(7)).not.toMatch(KOREAN);
      expect(copy.length('2.5')).not.toMatch(KOREAN);
    }
  });

  it('names the default section with the word the range sheet uses for a section in each locale', () => {
    for (const locale of ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      expect(sectionCopy(locale).defaultName(1), locale).toContain(practiceScreenCopy(locale).rangeSheetTitle);
    }
  });
});

// Redesign 2026-11 §4 "R1-4 구현 기준": the failure lines and the progress of the automatic reference and the recent
// practice time, and the names a song added from a file and the built-in warm-up get, in all six languages.
describe('automatic reference, recent practice time and library name copy (redesign §4 R1-4)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const OTHER_LOCALES = ['ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const FAILURE_KEYS = ['last-practiced-save-failed', 'reference-save-failed', 'reference-analysis-failed'] as const;
  const feedback = uiFeedbackMessage as (locale: AppLocale, key: string, parameters?: { percent?: number }) => string;

  it.each(FAILURE_KEYS)('words the %s failure in every locale without Hangul or pasted English outside Korean', (key) => {
    const english = feedback('en', key);
    expect(feedback('ko', key)).toMatch(KOREAN);
    expect(english.length).toBeGreaterThan(0);
    expect(english).not.toMatch(KOREAN);
    for (const locale of OTHER_LOCALES) {
      expect(feedback(locale, key).length, locale).toBeGreaterThan(0);
      expect(feedback(locale, key), locale).not.toMatch(KOREAN);
      expect(feedback(locale, key), locale).not.toBe(english);
    }
  });

  it('keeps the new failures apart from each other and from the last practice failure in every locale', () => {
    for (const locale of LOCALES) {
      const texts = [...FAILURE_KEYS, 'last-practice-save-failed'].map((key) => feedback(locale, key));
      expect(new Set(texts).size, locale).toBe(texts.length);
    }
  });

  it('uses the Korean wording of the SDD', () => {
    expect(feedback('ko', 'last-practiced-save-failed')).toBe('최근 연습 시각을 저장하지 못했어요');
    expect(feedback('ko', 'reference-save-failed')).toBe('기준을 저장하지 못했어요');
    expect(feedback('ko', 'reference-analysis-failed')).toBe('기준을 만들지 못했어요');
    expect(feedback('ko', 'reference-analysis-progress', { percent: 42 })).toBe('기준 만드는 중 42%');
    expect(newSongName('ko')).toBe('새 곡');
    expect(builtinWarmupName('ko')).toBe('기본 목 풀기');
  });

  it.each(LOCALES)('writes the analysis progress with its whole percent in %s', (locale) => {
    const at7 = feedback(locale, 'reference-analysis-progress', { percent: 7 });
    expect(at7).toContain('7%');
    expect(at7).not.toBe(feedback(locale, 'reference-analysis-progress', { percent: 8 }));
    if (locale !== 'ko') {
      expect(at7).not.toMatch(KOREAN);
    }
    if (locale !== 'en') {
      expect(at7).not.toBe(feedback('en', 'reference-analysis-progress', { percent: 7 }));
    }
  });

  it('names a new song and the built-in warm-up in every locale without Hangul or pasted English outside Korean', () => {
    for (const name of [newSongName, builtinWarmupName]) {
      expect(name('ko')).toMatch(KOREAN);
      expect(name('en')).not.toMatch(KOREAN);
      for (const locale of OTHER_LOCALES) {
        expect(name(locale).length, locale).toBeGreaterThan(0);
        expect(name(locale), locale).not.toMatch(KOREAN);
        expect(name(locale), locale).not.toBe(name('en'));
      }
    }
    for (const locale of LOCALES) {
      expect(newSongName(locale), locale).not.toBe(builtinWarmupName(locale));
    }
  });
});

describe('Home, My songs, add song and free sing copy (redesign §4 R1-4)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const OTHER_LOCALES = ['ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const feedback = uiFeedbackMessage as (locale: AppLocale, key: string) => string;
  const KOREAN_FEEDBACK: Record<string, string> = {
    'take-list-failed': '테이크 목록을 불러오지 못했어요',
    'song-add-list-stale': '곡을 추가했지만 목록을 새로 고치지 못했어요',
    'song-rename-failed': '이름을 바꾸지 못했어요',
    'song-rename-list-stale': '이름을 바꿨지만 목록을 새로 고치지 못했어요',
    'range-open-save-failed': '구간을 저장하지 못해 열지 않았어요',
    'song-preparing': '곡 준비 중…'
  };

  it('writes the Korean failure and busy lines of the new screens as the specification words them', () => {
    for (const [key, text] of Object.entries(KOREAN_FEEDBACK)) {
      expect(feedback('ko', key), key).toBe(text);
    }
  });

  it('translates them in every other locale without Hangul or pasted English', () => {
    for (const key of Object.keys(KOREAN_FEEDBACK)) {
      expect(feedback('en', key), key).not.toMatch(KOREAN);
      for (const locale of OTHER_LOCALES) {
        expect(feedback(locale, key).length, `${locale} ${key}`).toBeGreaterThan(0);
        expect(feedback(locale, key), `${locale} ${key}`).not.toMatch(KOREAN);
        expect(feedback(locale, key), `${locale} ${key}`).not.toBe(feedback('en', key));
      }
    }
  });

  it('names a take without a song as free sing and a take of a deleted song as a deleted song', () => {
    expect(settingsDataCopy('ko').recordingFreeSingName).toBe('그냥 불러 보기');
    expect(settingsDataCopy('ko').recordingNameFallback).toBe('삭제된 곡');
    for (const locale of ['en', ...OTHER_LOCALES] as const) {
      expect(settingsDataCopy(locale).recordingFreeSingName, locale).not.toMatch(KOREAN);
      expect(settingsDataCopy(locale).recordingNameFallback, locale).not.toMatch(KOREAN);
    }
  });
});

// Redesign 2026-11 §7 R2-2 문구: the Android add-song sheet's open of the copied link and its empty clipboard notice.
describe('Android clipboard copy of the add-song sheet (redesign §7 R2-2)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const OTHER_LOCALES = ['ja', 'zh-CN', 'zh-TW', 'es'] as const;

  it('writes the copied link open and its notice as the SDD does in Korean', () => {
    expect(youtubeCopy('ko').openCopiedText).toBe('복사한 링크로 열기');
    expect(youtubeCopy('ko').noCopiedText).toBe('복사한 링크가 없어요');
  });

  it.each(['openCopiedText', 'noCopiedText'] as const)('writes %s in each language without Hangul or pasted English', (field) => {
    const english = youtubeCopy('en')[field];
    expect(english).not.toMatch(KOREAN);
    expect(english).not.toBe(youtubeCopy('en').openCopied);
    for (const locale of OTHER_LOCALES) {
      expect(youtubeCopy(locale)[field], locale).not.toMatch(KOREAN);
      expect(youtubeCopy(locale)[field], locale).not.toBe(english);
      expect(youtubeCopy(locale)[field].trim(), locale).not.toBe('');
      // The copied link is no copied video: the web build's one-tap open keeps its own words.
      expect(youtubeCopy(locale)[field], locale).not.toBe(youtubeCopy(locale).openCopied);
    }
  });

  // No language borrows another's line: Spanish is no Japanese, Traditional Chinese no Simplified Chinese.
  it.each([
    ['openCopiedText', (locale: AppLocale) => youtubeCopy(locale).openCopiedText],
    ['noCopiedText', (locale: AppLocale) => youtubeCopy(locale).noCopiedText],
    ['youtubeOptionNote', (locale: AppLocale) => onboardingCopy(locale).youtubeOptionNote]
  ] as const)('writes %s differently in each of the six languages', (_field, line) => {
    const lines = (['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const).map((locale) => line(locale));
    expect(new Set(lines).size).toBe(6);
  });
});

// Redesign 2026-11 §7 R2-3 문구: the popular-song MR list of the add-song sheet.
describe('popular-song MR list copy (redesign §7 R2-3)', () => {
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const FIELDS = ['entry', 'back', 'searchLabel', 'loading', 'loadFailed', 'retry', 'noMatch', 'hintAndroid', 'hintWeb'] as const;

  it('writes the Korean lines as the SDD does', () => {
    const copy = mrCatalogCopy('ko');

    expect(copy.entry).toBe('인기곡 MR에서 고르기');
    expect(copy.back).toBe('← 링크로 추가');
    expect(copy.loading).toBe('목록을 불러오는 중…');
    expect(copy.loadFailed).toBe('목록을 불러오지 못했어요');
    expect(copy.retry).toBe('다시 시도');
    expect(copy.noMatch).toBe('찾는 곡이 없어요');
    expect(copy.hintAndroid).toBe('YouTube에서 고른 영상을 공유 → Vocal Drill로 보내면 바로 열려요');
    expect(copy.hintWeb).toBe('YouTube에서 영상 링크를 복사해 붙여넣으세요');
  });

  it.each(FIELDS)('writes %s in every language, with no Hangul outside Korean', (field) => {
    for (const locale of LOCALES) {
      expect(mrCatalogCopy(locale)[field].trim(), locale).not.toBe('');
      if (locale !== 'ko') {
        expect(mrCatalogCopy(locale)[field], locale).not.toMatch(KOREAN);
      }
    }
  });

  // The pairs of languages that may write a field the same, as "field:first:second"; none now. A line left in another
  // language's words is told by it, and a pair that is the same on purpose is named here.
  const ALLOWED_SAME = new Set<string>();

  it.each(FIELDS)('writes %s differently in every pair of the six languages, except the pairs named as allowed', (field) => {
    const same: string[] = [];
    LOCALES.forEach((first, index) => {
      LOCALES.slice(index + 1).forEach((second) => {
        if (mrCatalogCopy(first)[field] === mrCatalogCopy(second)[field] && !ALLOWED_SAME.has(`${field}:${first}:${second}`)) {
          same.push(`${first} and ${second}`);
        }
      });
    });

    expect(same).toEqual([]);
  });

  it('keeps the back line pointing back and the two hints as full sentences or instructions of the share and the paste', () => {
    for (const locale of LOCALES) {
      expect(mrCatalogCopy(locale).back, locale).toMatch(/^←/);
      expect(mrCatalogCopy(locale).hintAndroid, locale).not.toBe(mrCatalogCopy(locale).hintWeb);
    }
  });
});

// Redesign 2026-11 §6 "R3-1 개정: 녹음 모드": the record mode's status lines, the take lines, the switch's label and its
// two button names, in six languages, each short enough for one line at 320 px (checked by the layout e2e).
describe('the record mode copy (R3-1 amendment)', () => {
  const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const satisfies readonly AppLocale[];
  const NON_KOREAN = ['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;
  const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
  const LINES = ['take-recording', 'record-on-idle', 'take-armed', 'take-not-saved', 'take-start-too-slow', 'take-write-failed'] as const;

  it('words the status lines as the SDD says in Korean and in every other language without Korean left in', () => {
    expect(practiceRuntimeMessage('ko', 'take-recording')).toBe('녹음 중');
    expect(practiceRuntimeMessage('ko', 'record-on-idle')).toBe('재생하면 A부터 녹음해요');
    expect(practiceRuntimeMessage('ko', 'take-armed')).toBe('다음 반복을 녹음해요');
    expect(practiceRuntimeMessage('ko', 'take-not-saved')).toBe('끝까지 부르지 않아 저장하지 않았어요');
    expect(practiceRuntimeMessage('ko', 'take-start-too-slow')).toBe('녹음을 시작하지 못해 저장하지 않았어요');
    expect(practiceRuntimeMessage('ko', 'take-write-failed')).toBe('녹음을 저장하지 못했어요');
    for (const key of LINES) {
      const english = practiceRuntimeMessage('en', key);
      for (const locale of NON_KOREAN) {
        const message = practiceRuntimeMessage(locale, key);
        expect(message, `${locale} ${key}`).not.toMatch(KOREAN);
        expect(message.trim(), `${locale} ${key}`).not.toBe('');
        if (locale !== 'en') {
          expect(message, `${locale} ${key}`).not.toBe(english);
        }
      }
    }
    for (const locale of LOCALES) {
      const lines = [...LINES, 'recording-limit' as const].map((key) => practiceRuntimeMessage(locale, key));
      expect(new Set(lines).size, locale).toBe(lines.length);
    }
  });

  it('labels the switched-on record button apart from its other labels in every locale', () => {
    expect(practiceScreenCopy('ko').recordOnLabel).toBe('녹음 켬');
    const english = practiceScreenCopy('en').recordOnLabel;
    expect(english).not.toMatch(KOREAN);
    for (const locale of NON_KOREAN) {
      const value = practiceScreenCopy(locale).recordOnLabel;
      expect(value.trim(), locale).not.toBe('');
      expect(value, locale).not.toMatch(KOREAN);
      if (locale !== 'en') {
        expect(value, locale).not.toBe(english);
      }
    }
    for (const locale of LOCALES) {
      expect(practiceScreenCopy(locale).recordOnLabel, locale).not.toBe(practiceScreenCopy(locale).recordLabel);
      expect(practiceScreenCopy(locale).recordOnLabel, locale).not.toBe(practiceScreenCopy(locale).recordingLabel);
    }
  });

  it.each(['turnRecordingOnAction', 'turnRecordingOffAction'] as const)('translates the %s button name in every non-Korean locale without pasting English', (key) => {
    const source = appSourceCopy[key];
    expect(appSourceCopy.turnRecordingOnAction).toBe('녹음 켜기');
    expect(appSourceCopy.turnRecordingOffAction).toBe('녹음 끄기');
    const english = localizeAppCopy('en', source);
    expect(english).not.toMatch(KOREAN);
    for (const locale of ['ja', 'zh-CN', 'zh-TW', 'es'] as const) {
      const translated = localizeAppCopy(locale, source);
      expect(translated, locale).not.toMatch(KOREAN);
      expect(translated, locale).not.toBe(english);
    }
  });

  it('names turning the mode on, turning it off and starting a free recording differently in every locale', () => {
    for (const locale of LOCALES) {
      const names = [appSourceCopy.turnRecordingOnAction, appSourceCopy.turnRecordingOffAction, appSourceCopy.startRecordingAction].map((name) => localizeAppCopy(locale, name));
      expect(new Set(names).size, locale).toBe(3);
    }
  });

  it('has no copy left for the whole-song switch, which is gone', () => {
    const copy = practiceScreenCopy('ko') as unknown as Record<string, unknown>;
    expect(copy.advancedLegend).toBeUndefined();
    expect(copy.wholeSongRecordingLegend).toBeUndefined();
    expect(Object.keys(appSourceCopy)).not.toContain('cancelTakeArmAction');
  });
});

// Redesign 2026-11 §6 "녹음·녹화 문구 개정" (owner feedback 11): a recording with the camera on is "녹화" (ja 録画,
// zh-CN 录像, zh-TW 錄影); a sound-only one stays "녹음". English and Spanish say one word for both.
describe('the video recording wording (owner feedback 11)', () => {
  const LOCALES = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const satisfies readonly AppLocale[];
  const CHANGING = ['ko', 'ja', 'zh-CN', 'zh-TW'] as const;
  const SHARED = ['en', 'es'] as const;
  const AUDIO_WORD: Record<(typeof CHANGING)[number], string> = { ko: '녹음', ja: '録音', 'zh-CN': '录音', 'zh-TW': '錄音' };
  const VIDEO_WORD: Record<(typeof CHANGING)[number], string> = { ko: '녹화', ja: '録画', 'zh-CN': '录像', 'zh-TW': '錄影' };
  const KEYS = ['recording-limit', 'take-armed', 'take-recording', 'record-on-idle', 'take-start-too-slow', 'take-write-failed'] as const;

  it('words the status lines and the not-saved lines of a video recording in Korean', () => {
    const video = (key: (typeof KEYS)[number]) => practiceRuntimeMessage('ko', key, { video: true });
    expect(video('take-armed')).toBe('다음 반복을 녹화해요');
    expect(video('take-recording')).toBe('녹화 중');
    expect(video('record-on-idle')).toBe('재생하면 A부터 녹화해요');
    expect(video('take-start-too-slow')).toBe('녹화를 시작하지 못해 저장하지 않았어요');
    expect(video('take-write-failed')).toBe('녹화를 저장하지 못했어요');
    expect(video('recording-limit')).toBe('최대 10분에 도달해 녹화를 저장합니다.');
  });

  it('words the lines of a video recording in Japanese and Chinese', () => {
    expect(practiceRuntimeMessage('ja', 'take-armed', { video: true })).toBe('次の反復を録画します');
    expect(practiceRuntimeMessage('ja', 'take-recording', { video: true })).toBe('録画中');
    expect(practiceRuntimeMessage('ja', 'record-on-idle', { video: true })).toBe('再生するとAから録画します');
    expect(practiceRuntimeMessage('ja', 'take-start-too-slow', { video: true })).toBe('録画が始まらず、保存しませんでした');
    expect(practiceRuntimeMessage('ja', 'take-write-failed', { video: true })).toBe('録画を保存できませんでした');
    expect(practiceRuntimeMessage('ja', 'recording-limit', { video: true })).toBe('10分の上限に達したため、録画を保存します。');
    expect(practiceRuntimeMessage('zh-CN', 'take-recording', { video: true })).toBe('正在录像');
    expect(practiceRuntimeMessage('zh-CN', 'record-on-idle', { video: true })).toBe('播放后从A开始录像');
    expect(practiceRuntimeMessage('zh-CN', 'take-start-too-slow', { video: true })).toBe('录像没有开始，所以没有保存');
    expect(practiceRuntimeMessage('zh-CN', 'take-write-failed', { video: true })).toBe('保存失败，这次录像没有保存');
    expect(practiceRuntimeMessage('zh-CN', 'recording-limit', { video: true })).toBe('已达到 10 分钟上限，正在保存录像。');
    expect(practiceRuntimeMessage('zh-TW', 'take-recording', { video: true })).toBe('正在錄影');
    expect(practiceRuntimeMessage('zh-TW', 'record-on-idle', { video: true })).toBe('播放後從A開始錄影');
    expect(practiceRuntimeMessage('zh-TW', 'take-start-too-slow', { video: true })).toBe('錄影沒有開始，所以沒有儲存');
    expect(practiceRuntimeMessage('zh-TW', 'take-write-failed', { video: true })).toBe('儲存失敗，這次錄影沒有儲存');
    expect(practiceRuntimeMessage('zh-TW', 'recording-limit', { video: true })).toBe('已達 10 分鐘上限，正在儲存錄影。');
  });

  it('keeps no sound-only word in a video line and no video word in a sound-only line', () => {
    for (const locale of CHANGING) {
      for (const key of KEYS) {
        expect(practiceRuntimeMessage(locale, key, { video: true }), `${locale} ${key} video`).not.toContain(AUDIO_WORD[locale]);
        expect(practiceRuntimeMessage(locale, key), `${locale} ${key} audio`).not.toContain(VIDEO_WORD[locale]);
        expect(practiceRuntimeMessage(locale, key, { video: false }), `${locale} ${key} explicit audio`).toBe(practiceRuntimeMessage(locale, key));
      }
    }
  });

  it('keeps the audio lines as they were', () => {
    expect(practiceRuntimeMessage('ko', 'take-recording')).toBe('녹음 중');
    expect(practiceRuntimeMessage('ja', 'take-recording')).toBe('録音中');
    expect(practiceRuntimeMessage('zh-CN', 'take-recording')).toBe('正在录音');
    expect(practiceRuntimeMessage('zh-TW', 'take-recording')).toBe('正在錄音');
  });

  it('says the same in English and Spanish for both kinds', () => {
    for (const locale of SHARED) {
      for (const key of KEYS) {
        expect(practiceRuntimeMessage(locale, key, { video: true }), `${locale} ${key}`).toBe(practiceRuntimeMessage(locale, key));
      }
    }
  });

  it('labels the record button of a video recording in every language, one short line like the sound-only label', () => {
    const labels = (locale: AppLocale) => {
      const copy = practiceScreenCopy(locale);
      return [copy.recordVideoLabel, copy.recordingVideoLabel, copy.recordOnVideoLabel];
    };
    expect(labels('ko')).toEqual(['녹화', '녹화 중', '녹화 켬']);
    expect(labels('ja')).toEqual(['録画', '録画中', '録画オン']);
    expect(labels('zh-CN')).toEqual(['录像', '录像中', '录像已开']);
    expect(labels('zh-TW')).toEqual(['錄影', '錄影中', '錄影已開']);
    for (const locale of SHARED) {
      const copy = practiceScreenCopy(locale);
      expect(labels(locale)).toEqual([copy.recordLabel, copy.recordingLabel, copy.recordOnLabel]);
    }
    for (const locale of LOCALES) {
      const copy = practiceScreenCopy(locale);
      const audio = [copy.recordLabel, copy.recordingLabel, copy.recordOnLabel];
      labels(locale).forEach((label, index) => {
        expect(label, `${locale} ${index}`).not.toMatch(/\n/);
        expect(label.length, `${locale} ${index}`).toBeLessThanOrEqual(audio[index].length);
      });
    }
  });

  it('keeps the sound-only labels', () => {
    expect([practiceScreenCopy('ko').recordLabel, practiceScreenCopy('ko').recordingLabel, practiceScreenCopy('ko').recordOnLabel]).toEqual(['녹음', '녹음 중', '녹음 켬']);
    expect(practiceScreenCopy('ja').recordLabel).toBe('録音');
    expect(practiceScreenCopy('zh-CN').recordLabel).toBe('录音');
    expect(practiceScreenCopy('zh-TW').recordLabel).toBe('錄音');
  });

  it('names the record button of a video recording in every language', () => {
    const names = [
      ['turnRecordingOnVideoAction', '녹화 켜기', 'Turn recording on', 'turnRecordingOnAction'],
      ['turnRecordingOffVideoAction', '녹화 끄기', 'Turn recording off', 'turnRecordingOffAction'],
      ['startRecordingVideoAction', '녹화 시작', 'Start recording', 'startRecordingAction'],
      ['saveRecordingVideoAction', '녹화 저장', 'Save recording', 'saveRecordingAction']
    ] as const;
    const spoken: Record<string, Record<(typeof CHANGING)[number], string>> = {
      turnRecordingOnVideoAction: { ko: '녹화 켜기', ja: '録画をオンにする', 'zh-CN': '开启录像', 'zh-TW': '開啟錄影' },
      turnRecordingOffVideoAction: { ko: '녹화 끄기', ja: '録画をオフにする', 'zh-CN': '关闭录像', 'zh-TW': '關閉錄影' },
      startRecordingVideoAction: { ko: '녹화 시작', ja: '録画開始', 'zh-CN': '开始录像', 'zh-TW': '開始錄影' },
      saveRecordingVideoAction: { ko: '녹화 저장', ja: '録画を保存', 'zh-CN': '保存录像', 'zh-TW': '儲存錄影' }
    };
    for (const [key, korean, english, audioKey] of names) {
      expect(appSourceCopy[key]).toBe(korean);
      for (const locale of CHANGING) {
        expect(localizeAppCopy(locale, appSourceCopy[key]), `${locale} ${key}`).toBe(spoken[key][locale]);
      }
      for (const locale of SHARED) {
        expect(localizeAppCopy(locale, appSourceCopy[key]), `${locale} ${key}`).toBe(localizeAppCopy(locale, appSourceCopy[audioKey]));
      }
      expect(localizeAppCopy('en', appSourceCopy[key])).toBe(english);
    }
    expect(appSourceCopy.turnRecordingOnAction).toBe('녹음 켜기');
    expect(appSourceCopy.saveRecordingAction).toBe('녹음 저장');
  });

  it('names the saved kind, the video\'s screen-reader name and the one-recording delete window as a video recording', () => {
    expect(settingsDataCopy('ko').recordingVideoLabel).toBe('영상 녹화');
    expect(settingsDataCopy('ja').recordingVideoLabel).toBe('動画録画');
    expect(settingsDataCopy('zh-CN').recordingVideoLabel).toBe('视频录像');
    expect(settingsDataCopy('zh-TW').recordingVideoLabel).toBe('影片錄影');
    expect(settingsDataCopy('en').recordingVideoLabel).toBe('Video recording');
    expect(settingsDataCopy('es').recordingVideoLabel).toBe('Grabación de vídeo');
    expect(settingsDataCopy('ko').recordingAudioLabel).toBe('오디오 녹음');

    expect(appSourceCopy.localVideoRecordingAria).toBe('로컬 비디오 녹화');
    expect(localizeAppCopy('ja', appSourceCopy.localVideoRecordingAria)).toBe('ローカル動画録画');
    expect(localizeAppCopy('zh-CN', appSourceCopy.localVideoRecordingAria)).toBe('本地视频录像');
    expect(localizeAppCopy('zh-TW', appSourceCopy.localVideoRecordingAria)).toBe('本機影片錄影');
    expect(localizeAppCopy('en', appSourceCopy.localVideoRecordingAria)).toBe('Local video recording');
    expect(localizeAppCopy('es', appSourceCopy.localVideoRecordingAria)).toBe('Grabación de vídeo local');
    expect(appSourceCopy.localAudioRecordingAria).toBe('로컬 오디오 녹음');

    expect(settingsDataCopy('ko').recordingVideoDeleteDialogTitle).toBe('이 녹화를 삭제할까요?');
    expect(settingsDataCopy('ko').recordingVideoDeleteDialogBody).toBe('이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.');
    expect(settingsDataCopy('ja').recordingVideoDeleteDialogTitle).toBe('この録画を削除しますか？');
    expect(settingsDataCopy('ja').recordingVideoDeleteDialogBody).toBe('この録画とピッチ記録はこのデバイスから削除され、元に戻せません。');
    expect(settingsDataCopy('zh-CN').recordingVideoDeleteDialogTitle).toBe('要删除此录像吗？');
    expect(settingsDataCopy('zh-CN').recordingVideoDeleteDialogBody).toBe('此录像及其音高记录将从此设备中删除，且无法恢复。');
    expect(settingsDataCopy('zh-TW').recordingVideoDeleteDialogTitle).toBe('要刪除此錄影嗎？');
    expect(settingsDataCopy('zh-TW').recordingVideoDeleteDialogBody).toBe('此錄影及其音高記錄將從此裝置中刪除，且無法復原。');
    for (const locale of SHARED) {
      expect(settingsDataCopy(locale).recordingVideoDeleteDialogTitle).toBe(settingsDataCopy(locale).recordingDeleteDialogTitle);
      expect(settingsDataCopy(locale).recordingVideoDeleteDialogBody).toBe(settingsDataCopy(locale).recordingDeleteDialogBody);
    }
    expect(settingsDataCopy('ko').recordingDeleteDialogTitle).toBe('이 녹음을 삭제할까요?');

    const result = [
      ['deleteVideoRecordingKicker', '로컬 녹화 삭제', { ja: 'ローカル録画の削除', 'zh-CN': '删除本地录像', 'zh-TW': '刪除本機錄影' }],
      ['deleteVideoRecordingTitle', '녹화 결과를 삭제할까요?', { ja: '録画結果を削除しますか？', 'zh-CN': '要删除录像结果吗？', 'zh-TW': '要刪除錄影結果嗎？' }],
      ['deleteVideoRecordingBody', '이 녹화와 피치 기록은 이 기기에서 삭제되며 되돌릴 수 없습니다.', { ja: 'この録画とピッチ記録はこのデバイスから削除され、元に戻せません。', 'zh-CN': '此录像及其音高记录将从此设备中删除，且无法恢复。', 'zh-TW': '此錄影及其音高記錄將從此裝置中刪除，且無法復原。' }]
    ] as const;
    const audioOf = { deleteVideoRecordingKicker: 'deleteLocalRecordingKicker', deleteVideoRecordingTitle: 'deleteRecordingTitle', deleteVideoRecordingBody: 'deleteRecordingBody' } as const;
    for (const [key, korean, translations] of result) {
      expect(appSourceCopy[key]).toBe(korean);
      for (const locale of ['ja', 'zh-CN', 'zh-TW'] as const) {
        expect(localizeAppCopy(locale, appSourceCopy[key]), `${locale} ${key}`).toBe(translations[locale]);
      }
      for (const locale of SHARED) {
        expect(localizeAppCopy(locale, appSourceCopy[key]), `${locale} ${key}`).toBe(localizeAppCopy(locale, appSourceCopy[audioOf[key]]));
      }
    }
    expect(appSourceCopy.deleteRecordingTitle).toBe('녹음 결과를 삭제할까요?');
  });

  it('words the failed delete of one video recording as a 녹화 in the four languages, and keeps English and Spanish', () => {
    expect(settingsDataCopy('ko').recordingVideoDeleteFailed).toBe('녹화를 삭제하지 못했습니다. 다시 시도하세요.');
    expect(settingsDataCopy('ja').recordingVideoDeleteFailed).toBe('録画を削除できませんでした。もう一度お試しください。');
    expect(settingsDataCopy('zh-CN').recordingVideoDeleteFailed).toBe('无法删除录像，请重试。');
    expect(settingsDataCopy('zh-TW').recordingVideoDeleteFailed).toBe('無法刪除錄影，請再試一次。');
    for (const locale of SHARED) {
      expect(settingsDataCopy(locale).recordingVideoDeleteFailed).toBe(settingsDataCopy(locale).recordingDeleteFailed);
    }
    expect(settingsDataCopy('ko').recordingDeleteFailed).toBe('녹음을 삭제하지 못했습니다. 다시 시도하세요.');
    expect(settingsDataCopy('ja').recordingDeleteFailed).toBe('録音を削除できませんでした。もう一度お試しください。');
  });

  it('tells a video recording that could not be opened as a video recording, and a sound-only one as before', () => {
    const keys = ['recording-open-missing', 'recording-open-unreadable', 'recording-open-failed'] as const;
    const expected = {
      ko: ['이 녹화를 찾을 수 없습니다. 다른 탭에서 삭제되었을 수 있어 목록에서 뺐습니다.', '이 녹화는 이 기기에서 재생할 수 없습니다. 목록에서 삭제할 수 있습니다.', '녹화를 열지 못했습니다. 다시 시도하세요.'],
      ja: ['この録画が見つかりません。別のタブで削除された可能性があるため、一覧から外しました。', 'この録画はこのデバイスでは再生できません。一覧から削除できます。', '録画を開けませんでした。もう一度お試しください。'],
      'zh-CN': ['找不到此录像。它可能已在其他标签页中删除，因此已从列表中移除。', '此录像无法在此设备上播放。你可以从列表中删除它。', '无法打开录像。请重试。'],
      'zh-TW': ['找不到此錄影。它可能已在其他分頁中刪除，因此已從清單中移除。', '此錄影無法在此裝置上播放。你可以從清單中刪除它。', '無法開啟錄影。請再試一次。']
    } as const;
    for (const locale of CHANGING) {
      keys.forEach((key, index) => {
        expect(uiFeedbackMessage(locale, key, { video: true }), `${locale} ${key}`).toBe(expected[locale][index]);
        expect(uiFeedbackMessage(locale, key), `${locale} ${key} audio`).toContain(AUDIO_WORD[locale]);
        expect(uiFeedbackMessage(locale, key, { video: false }), `${locale} ${key} audio`).toBe(uiFeedbackMessage(locale, key));
      });
    }
    for (const locale of SHARED) {
      for (const key of keys) {
        expect(uiFeedbackMessage(locale, key, { video: true }), `${locale} ${key}`).toBe(uiFeedbackMessage(locale, key));
      }
    }
  });

  // Owner decision 2026-11-25: the words that cover both kinds are "녹음·녹화" (ja 録音・録画, zh-CN 录音/录像,
  // zh-TW 錄音/錄影); English and Spanish already have one word for both.
  it('says 녹음·녹화 where the saved recordings of both kinds are meant, in every language that has two words', () => {
    const expected = {
      ko: {
        recordingsTitle: '저장된 녹음·녹화',
        recordingsDescription: '확정한 녹음·녹화는 이 기기에만 저장됩니다. 필요 없는 녹음·녹화는 여기에서 삭제하세요.',
        recordingsEmpty: '저장된 녹음·녹화가 없습니다.',
        recordingsLoadFailed: '저장된 녹음·녹화 목록을 불러오지 못했습니다.',
        deleteAllDescription: '저장한 템플릿, 원곡 파일, 녹음·녹화, 설정을 이 기기에서 모두 지웁니다.',
        deleteAllDialogBody: '저장한 템플릿, 원곡 파일, 녹음·녹화, 설정이 모두 삭제되며 되돌릴 수 없습니다. 삭제 후 앱이 초기 상태로 다시 시작됩니다.',
        contactDescription: '문제나 제안이 있으면 이메일로 보내주세요. 녹음·녹화나 파일은 자동으로 첨부되지 않습니다.'
      },
      ja: {
        recordingsTitle: '保存した録音・録画',
        recordingsDescription: '確定した録音・録画はこのデバイスにのみ保存されます。不要な録音・録画はここで削除してください。',
        recordingsEmpty: '保存した録音・録画はありません。',
        recordingsLoadFailed: '保存した録音・録画の一覧を読み込めませんでした。',
        deleteAllDescription: '保存したテンプレート、原曲ファイル、録音・録画、設定をこのデバイスからすべて消去します。',
        deleteAllDialogBody: '保存したテンプレート、原曲ファイル、録音・録画、設定がすべて削除され、元に戻せません。削除後、アプリは初期状態で再起動します。',
        contactDescription: '問題や提案はメールでお送りください。録音・録画やファイルが自動で添付されることはありません。'
      },
      'zh-CN': {
        recordingsTitle: '已保存的录音/录像',
        recordingsDescription: '确认保存的录音/录像仅存储在此设备中。可以在这里删除不需要的录音/录像。',
        recordingsEmpty: '没有已保存的录音/录像。',
        recordingsLoadFailed: '无法加载已保存的录音/录像列表。',
        deleteAllDescription: '将从此设备中清除所有已保存的模板、原曲文件、录音/录像和设置。',
        deleteAllDialogBody: '所有已保存的模板、原曲文件、录音/录像和设置都将被删除，且无法恢复。删除后应用将以初始状态重新启动。',
        contactDescription: '如有问题或建议，请通过电子邮件发送。录音/录像和文件不会被自动附加。'
      },
      'zh-TW': {
        recordingsTitle: '已儲存的錄音/錄影',
        recordingsDescription: '確認儲存的錄音/錄影僅保存在此裝置中。可以在這裡刪除不需要的錄音/錄影。',
        recordingsEmpty: '沒有已儲存的錄音/錄影。',
        recordingsLoadFailed: '無法載入已儲存的錄音/錄影清單。',
        deleteAllDescription: '將從此裝置中清除所有已儲存的範本、原曲檔案、錄音/錄影與設定。',
        deleteAllDialogBody: '所有已儲存的範本、原曲檔案、錄音/錄影與設定都將被刪除，且無法復原。刪除後 App 將以初始狀態重新啟動。',
        contactDescription: '如有問題或建議，請透過電子郵件寄送。錄音/錄影和檔案不會被自動附加。'
      }
    } as const;
    for (const locale of CHANGING) {
      for (const [key, text] of Object.entries(expected[locale])) {
        expect(settingsDataCopy(locale)[key as keyof (typeof expected)['ko']], `${locale} ${key}`).toBe(text);
      }
    }
  });

  it('keeps English and Spanish as they were where one word covers both kinds', () => {
    expect(settingsDataCopy('en').recordingsTitle).toBe('Saved recordings');
    expect(settingsDataCopy('en').recordingsEmpty).toBe('There are no saved recordings.');
    expect(settingsDataCopy('es').recordingsTitle).toBe('Grabaciones guardadas');
    expect(settingsDataCopy('es').deleteAllDescription).toContain('grabaciones');
    expect(catalogModule.historyCopy('en').empty).toBe('No takes recorded yet');
    expect(catalogModule.historyCopy('es').empty).toBe('Aún no hay tomas grabadas');
    expect(settingsGroupCopy('en').recordingCount(2)).toBe('2 recordings');
    expect(localizeAppCopy('en', appSourceCopy.recordingModeLegend)).toBe('Recording mode');
    expect(localizeAppCopy('es', appSourceCopy.recordingModeLegend)).toBe('Modo de grabación');
  });

  it('keeps the kind each saved row names for itself', () => {
    expect(settingsDataCopy('ko').recordingVideoLabel).toBe('영상 녹화');
    expect(settingsDataCopy('ko').recordingAudioLabel).toBe('오디오 녹음');
  });

  it('says 녹음·녹화 in the ad choice, the first screen, the local processing hint, the count line and the history empty state', () => {
    expect(nativeAdCopy('ko').sheetChoiceBody).toContain('연습 녹음·녹화와 곡 파일은 이 기기에만 저장됩니다');
    expect(nativeAdCopy('ja').sheetChoiceBody).toContain('練習の録音・録画と曲のファイル');
    expect(nativeAdCopy('zh-CN').sheetChoiceBody).toContain('练习录音/录像和歌曲文件');
    expect(nativeAdCopy('zh-TW').sheetChoiceBody).toContain('練習錄音/錄影和歌曲檔案');
    expect(nativeAdCopy('en').sheetChoiceBody).toContain('practice recordings');
    expect(nativeAdCopy('es').sheetChoiceBody).toContain('grabaciones de práctica');

    expect(appSourceCopy.launchPrivacy).toBe('원곡, 목소리, 녹음·녹화는 이 기기 밖으로 전송하지 않습니다.');
    expect(localizeAppCopy('ja', appSourceCopy.launchPrivacy)).toBe('原曲、声、録音・録画がこのデバイス外へ送信されることはありません。');
    expect(localizeAppCopy('zh-CN', appSourceCopy.launchPrivacy)).toBe('原曲、你的声音和录音/录像不会被发送到此设备之外。');
    expect(localizeAppCopy('zh-TW', appSourceCopy.launchPrivacy)).toBe('原曲、你的聲音和錄音/錄影不會傳送到這台裝置以外。');
    expect(localizeAppCopy('en', appSourceCopy.launchPrivacy)).toBe('Source audio, your voice, and recordings never leave this device.');
    expect(localizeAppCopy('es', appSourceCopy.launchPrivacy)).toBe('La canción, tu voz y las grabaciones nunca salen de este dispositivo.');

    expect(appSourceCopy.localProcessingHint).toBe('업로드한 원곡, 녹음·녹화, 피치 기록은 이 기기의 저장 공간에만 남습니다.');
    expect(localizeAppCopy('ja', appSourceCopy.localProcessingHint)).toBe('アップロードした原曲、録音・録画、ピッチ記録はこのデバイスの保存領域にのみ残ります。');
    expect(localizeAppCopy('zh-CN', appSourceCopy.localProcessingHint)).toBe('上传的原曲、录音/录像和音高记录仅保留在此设备的存储空间中。');
    expect(localizeAppCopy('zh-TW', appSourceCopy.localProcessingHint)).toBe('上傳的原曲、錄音/錄影與音高記錄僅保留在此裝置的儲存空間中。');
    expect(localizeAppCopy('en', appSourceCopy.localProcessingHint)).toBe('Uploaded source audio, recordings, and pitch history stay only in this device’s storage.');

    expect(settingsGroupCopy('ko').recordingCount(3)).toBe('녹음·녹화 3개');
    expect(settingsGroupCopy('ko').recordingCountUnknown).toBe('녹음·녹화 —');
    expect(settingsGroupCopy('ja').recordingCount(3)).toBe('録音・録画 3件');
    expect(settingsGroupCopy('zh-CN').recordingCount(3)).toBe('3 条录音/录像');
    expect(settingsGroupCopy('zh-TW').recordingCount(3)).toBe('3 筆錄音/錄影');

    expect(catalogModule.historyCopy('ko').empty).toBe('아직 녹음·녹화한 테이크가 없어요');
    expect(catalogModule.historyCopy('ja').empty).toBe('まだ録音・録画したテイクがありません');
    expect(catalogModule.historyCopy('zh-CN').empty).toBe('还没有录音/录像记录');
    expect(catalogModule.historyCopy('zh-TW').empty).toBe('還沒有錄音/錄影記錄');
  });

  it('names the recording mode 녹음·녹화 방식 in the four languages with two words, in one line of similar length', () => {
    expect(appSourceCopy.recordingModeLegend).toBe('녹음·녹화 방식');
    expect(localizeAppCopy('ja', appSourceCopy.recordingModeLegend)).toBe('録音・録画方式');
    expect(localizeAppCopy('zh-CN', appSourceCopy.recordingModeLegend)).toBe('录音/录像方式');
    expect(localizeAppCopy('zh-TW', appSourceCopy.recordingModeLegend)).toBe('錄音/錄影方式');
    for (const locale of CHANGING) {
      expect(localizeAppCopy(locale, appSourceCopy.recordingModeLegend), locale).not.toMatch(/\n/);
    }
  });

  // Owner decision 2026-11-25, second round: every place that names the recordings of both kinds.
  it('says 녹음·녹화 in the delete body of a song, the interrupted recordings and the recovery messages', () => {
    expect(appSourceCopy.deleteTemplateBody).toBe('템플릿과 이 기기에 저장된 원곡 파일이 삭제됩니다. 이 곡의 녹음·녹화도 함께 삭제됩니다.');
    expect(localizeAppCopy('ja', appSourceCopy.deleteTemplateBody)).toContain('この曲の録音・録画も一緒に削除されます');
    expect(localizeAppCopy('zh-CN', appSourceCopy.deleteTemplateBody)).toContain('这首歌的录音/录像也会一并删除');
    expect(localizeAppCopy('zh-TW', appSourceCopy.deleteTemplateBody)).toContain('這首歌的錄音/錄影也會一併刪除');
    expect(localizeAppCopy('en', appSourceCopy.deleteTemplateBody)).toContain('Recordings of this song are deleted too.');
    expect(localizeAppCopy('es', appSourceCopy.deleteTemplateBody)).toContain('Las grabaciones de esta canción también se eliminan.');

    expect(appSourceCopy.interruptedRecordings).toBe('중단된 녹음·녹화');
    expect(appSourceCopy.recoveryIntro).toBe('녹음·녹화가 정상 종료되지 않았습니다. 남아 있는 부분을 먼저 확인하거나 직접 삭제할 수 있습니다.');
    expect(localizeAppCopy('ja', appSourceCopy.interruptedRecordings)).toBe('中断された録音・録画');
    expect(localizeAppCopy('zh-CN', appSourceCopy.interruptedRecordings)).toBe('中断的录音/录像');
    expect(localizeAppCopy('zh-TW', appSourceCopy.interruptedRecordings)).toBe('中斷的錄音/錄影');
    expect(localizeAppCopy('ja', appSourceCopy.recoveryIntro)).toBe('録音・録画が正常に終了しませんでした。残っている部分を先に確認するか、直接削除できます。');
    expect(localizeAppCopy('zh-CN', appSourceCopy.recoveryIntro)).toBe('录音/录像未正常结束。你可以先查看剩余部分，或直接删除。');
    expect(localizeAppCopy('zh-TW', appSourceCopy.recoveryIntro)).toBe('錄音/錄影未正常結束。你可以先查看剩餘部分，或直接刪除。');
    expect(localizeAppCopy('en', appSourceCopy.interruptedRecordings)).toBe('Interrupted recordings');
    expect(localizeAppCopy('es', appSourceCopy.interruptedRecordings)).toBe('Grabaciones interrumpidas');

    const expected = {
      ko: {
        'recording-recover-failed': '중단된 녹음·녹화를 복구할 수 없습니다.',
        'recording-discard-failed': '중단된 녹음·녹화를 삭제할 수 없습니다.',
        'recording-discard-list-stale': '중단된 녹음·녹화를 삭제했지만 목록을 새로 고치지 못했습니다. 잠시 후 다시 열어 보세요.',
        'recovery-list-failed': '중단된 녹음·녹화 목록을 불러오지 못했습니다. 녹음·녹화는 이 기기에 그대로 있으니 연습 노트를 다시 열어 보세요.',
        'recording-generic': '녹음·녹화 권한 또는 이 기기의 로컬 저장 공간을 확인하세요.',
        'recording-storage-low': '녹음·녹화를 시작하려면 이 기기에 200MB 이상의 여유 공간이 필요합니다.',
        'recording-delete-missing': '삭제할 녹음·녹화를 찾을 수 없습니다. 녹음·녹화 목록을 다시 확인해 주세요.'
      },
      ja: {
        'recording-recover-failed': '中断された録音・録画を復元できません。',
        'recording-discard-failed': '中断された録音・録画を削除できません。',
        'recording-discard-list-stale': '中断された録音・録画は削除しましたが、一覧を更新できませんでした。しばらくしてから開き直してください。',
        'recovery-list-failed': '中断された録音・録画の一覧を読み込めませんでした。録音・録画はこのデバイスに残っています。練習ノートを開き直してください。',
        'recording-generic': '録音・録画権限またはこのデバイスのローカルストレージを確認してください。',
        'recording-storage-low': '録音・録画を開始するには、このデバイスに200MB以上の空き容量が必要です。',
        'recording-delete-missing': '削除する録音・録画が見つかりません。録音・録画一覧をもう一度確認してください。'
      },
      'zh-CN': {
        'recording-recover-failed': '无法恢复中断的录音/录像。',
        'recording-discard-failed': '无法删除中断的录音/录像。',
        'recording-discard-list-stale': '中断的录音/录像已删除，但无法刷新列表。请稍后重新打开。',
        'recovery-list-failed': '无法加载中断的录音/录像列表。录音/录像仍保留在此设备上，请重新打开练习笔记。',
        'recording-generic': '请检查录音/录像权限或此设备的本地存储空间。',
        'recording-storage-low': '开始录音/录像需要此设备至少有 200MB 可用空间。',
        'recording-delete-missing': '找不到要删除的录音/录像。请再次检查录音/录像列表。'
      },
      'zh-TW': {
        'recording-recover-failed': '無法復原中斷的錄音/錄影。',
        'recording-discard-failed': '無法刪除中斷的錄音/錄影。',
        'recording-discard-list-stale': '中斷的錄音/錄影已刪除，但無法重新整理清單。請稍後再開啟。',
        'recovery-list-failed': '無法載入中斷的錄音/錄影清單。錄音/錄影仍保留在此裝置上，請重新開啟練習筆記。',
        'recording-generic': '請檢查錄音/錄影權限或此裝置的本機儲存空間。',
        'recording-storage-low': '開始錄音/錄影需要此裝置至少有 200MB 可用空間。',
        'recording-delete-missing': '找不到要刪除的錄音/錄影。請再次檢查錄音/錄影清單。'
      }
    } as const;
    for (const locale of CHANGING) {
      for (const [key, text] of Object.entries(expected[locale])) {
        expect(uiFeedbackMessage(locale, key as keyof (typeof expected)['ko']), `${locale} ${key}`).toBe(text);
      }
    }
    expect(recordingRecoveryMessage('ko')).toBe('녹음·녹화를 저장하지 못했지만 가능한 부분은 중단된 녹음·녹화로 보관했습니다. 연습 노트에서 복구할 수 있습니다.');
    expect(recordingRecoveryMessage('ja')).toBe('録音・録画を保存できませんでしたが、利用可能な部分は中断された録音・録画として保持されています。練習ノートから復元できます。');
    expect(recordingRecoveryMessage('zh-CN')).toBe('无法保存录音/录像，但可用部分已作为中断录音/录像保留。你可以在练习笔记中恢复它。');
    expect(recordingRecoveryMessage('zh-TW')).toBe('無法儲存錄音/錄影，但可用部分已保留為中斷的錄音/錄影。你可以在練習筆記中復原它。');
    expect(uiFeedbackMessage('en', 'recording-delete-missing')).toBe('The recording to delete could not be found. Check the recording list again.');
  });

  it('says 녹음·녹화 in the export-unavailable line and keeps English and Spanish', () => {
    expect(appSourceCopy.exportUnavailable).toBe('이 기기에서 결과 파일을 내보낼 수 없습니다. 녹음·녹화는 이 기기에 그대로 남아 있습니다.');
    expect(localizeAppCopy('ja', appSourceCopy.exportUnavailable)).toBe('このデバイスでは結果ファイルを書き出せません。録音・録画はこのデバイスに残ります。');
    expect(localizeAppCopy('zh-CN', appSourceCopy.exportUnavailable)).toBe('此设备无法导出结果文件，录音/录像仍保留在此设备中。');
    expect(localizeAppCopy('zh-TW', appSourceCopy.exportUnavailable)).toBe('此裝置無法匯出結果檔案，錄音/錄影仍保留在此裝置中。');
    expect(localizeAppCopy('en', appSourceCopy.exportUnavailable)).toContain('The recording remains on this device.');
    expect(localizeAppCopy('es', appSourceCopy.exportUnavailable)).toContain('La grabación permanece en este dispositivo.');
  });

  it('says 录音/录像 and 錄音/錄影 for the takes of My songs and the History count, where those languages say recording', () => {
    expect(libraryCopy('zh-CN').takeCount(2)).toBe('2 条录音/录像');
    expect(libraryCopy('zh-CN').takeCountUnknown).toBe('— 条录音/录像');
    expect(libraryCopy('zh-CN').takesTitle).toBe('录音/录像');
    expect(libraryCopy('zh-CN').noTakes).toBe('还没有录音/录像');
    expect(libraryCopy('zh-TW').takeCount(2)).toBe('2 條錄音/錄影');
    expect(libraryCopy('zh-TW').takeCountUnknown).toBe('— 條錄音/錄影');
    expect(libraryCopy('zh-TW').takesTitle).toBe('錄音/錄影');
    expect(libraryCopy('zh-TW').noTakes).toBe('還沒有錄音/錄影');
    expect(uiFeedbackMessage('zh-CN', 'take-list-failed')).toBe('无法加载录音/录像列表');
    expect(uiFeedbackMessage('zh-TW', 'take-list-failed')).toBe('無法載入錄音/錄影清單');
    expect(catalogModule.historyCopy('zh-CN').title(3)).toBe('记录 · 3 条录音/录像');
    expect(catalogModule.historyCopy('zh-TW').title(3)).toBe('記錄 · 3 筆錄音/錄影');
    // Korean and Japanese name a take as one, and English and Spanish with one word: none of these changes.
    expect(libraryCopy('ko').takeCount(2)).toBe('테이크 2개');
    expect(libraryCopy('ja').takeCount(2)).toBe('テイク2件');
    expect(libraryCopy('en').takeCount(2)).toBe('2 takes');
    expect(libraryCopy('es').takeCount(2)).toBe('2 tomas');
  });

  it('titles the share sheet of a recording through the catalog, for both kinds', () => {
    expect(catalogModule.recordingShareTitle('ko')).toBe('보컬 연습 녹음·녹화');
    expect(catalogModule.recordingShareTitle('ja')).toBe('ボーカル練習の録音・録画');
    expect(catalogModule.recordingShareTitle('zh-CN')).toBe('声乐练习录音/录像');
    expect(catalogModule.recordingShareTitle('zh-TW')).toBe('聲樂練習錄音/錄影');
    expect(catalogModule.recordingShareTitle('en')).toBe('Vocal practice recording');
    expect(catalogModule.recordingShareTitle('es')).toBe('Grabación de práctica vocal');
  });

  it('says no sound-only word alone where both kinds are meant', () => {
    for (const locale of CHANGING) {
      const collective = [
        settingsDataCopy(locale).recordingsTitle,
        settingsDataCopy(locale).recordingsEmpty,
        settingsDataCopy(locale).deleteAllDescription,
        settingsGroupCopy(locale).recordingCount(1),
        catalogModule.historyCopy(locale).empty
      ];
      for (const text of collective) {
        expect(text, `${locale} ${text}`).toContain(AUDIO_WORD[locale]);
        expect(text, `${locale} ${text}`).toContain(VIDEO_WORD[locale]);
      }
    }
  });
});
