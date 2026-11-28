// @vitest-environment jsdom

import { renderApp as renderProductionApp } from '../../src/ui/app';
import type { PracticeTemplate } from '../../src/storage/local-store';

const KOREAN_PATTERN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const NON_KOREAN_LOCALES = ['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const;

type TemplateOverrides = Partial<PracticeTemplate> & { tempoRate?: number };

function createTemplate(overrides: TemplateOverrides = {}): PracticeTemplate {
  return {
    id: 'template-1',
    name: '후렴 고음 반복',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'template-1:source' },
    segment: { startSec: 95, endSec: 112, sourceDurationSec: 180 },
    semitoneShift: -2,
    loopCount: 5,
    restSeconds: 1.5,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function renderApp(
  root: HTMLElement,
  options: Parameters<typeof renderProductionApp>[1] = {}
) {
  return renderProductionApp(root, {
    onStartPitchMonitor: () => undefined,
    ...options
  });
}

function tempoButton(root: HTMLElement, action: 'tempo-down' | 'tempo-up'): HTMLButtonElement | null {
  return root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
}

function practiceTempoText(root: HTMLElement): string | null | undefined {
  return root.querySelector<HTMLOutputElement>('[data-practice-tempo]')?.textContent;
}

function expectNoKoreanWithin(element: HTMLElement): void {
  expect(element.textContent ?? '').not.toMatch(KOREAN_PATTERN);
  const labelled = [element, ...Array.from(element.querySelectorAll<HTMLElement>('[aria-label], [placeholder], [title]'))];
  for (const node of labelled) {
    for (const attribute of ['aria-label', 'placeholder', 'title']) {
      expect(node.getAttribute(attribute) ?? '').not.toMatch(KOREAN_PATTERN);
    }
  }
}

describe('slow practice tempo controls', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  it('renders a separate percent tempo stepper at 100% with the upper bound disabled', () => {
    const app = renderApp(root);
    app.navigate('practice');

    const stepper = root.querySelector<HTMLElement>('.practice-tempo-stepper');
    expect(stepper).not.toBeNull();
    if (!stepper) {
      return;
    }
    expect(stepper.getAttribute('role')).toBe('group');
    expect(practiceTempoText(root)).toBe('100%');
    expect(tempoButton(root, 'tempo-up')?.disabled).toBe(true);
    expect(tempoButton(root, 'tempo-down')?.disabled).toBe(false);

    // The tempo control is a separate control from the key stepper and is not
    // advertised as a key change (B1/B2).
    expect(root.querySelector('.practice-key-stepper')).not.toBeNull();
    expect(stepper.querySelector('[data-action="shift-down"]')).toBeNull();
    expect(stepper.querySelector('[data-action="shift-up"]')).toBeNull();
    expect(stepper.textContent).toContain('속도');
    expect(`${stepper.textContent ?? ''} ${stepper.getAttribute('aria-label') ?? ''}`).not.toMatch(/반음|키/);
  });

  it('steps the tempo in 5-percentage-point increments and reports the requested rate', () => {
    const onTempoRateChange = vi.fn();
    const app = renderApp(root, { onTempoRateChange } as Parameters<typeof renderApp>[1] & { onTempoRateChange: typeof onTempoRateChange });
    app.navigate('practice');

    tempoButton(root, 'tempo-down')?.click();
    expect(practiceTempoText(root)).toBe('95%');
    expect(onTempoRateChange).toHaveBeenLastCalledWith(0.95);
    // A change while stopped applies immediately, so no queue message appears (B3).
    expect(root.querySelector('.practice-message')?.textContent).toBe('');

    tempoButton(root, 'tempo-down')?.click();
    expect(practiceTempoText(root)).toBe('90%');
    expect(onTempoRateChange).toHaveBeenLastCalledWith(0.9);

    tempoButton(root, 'tempo-up')?.click();
    expect(practiceTempoText(root)).toBe('95%');
    expect(onTempoRateChange).toHaveBeenLastCalledWith(0.95);
  });

  it('disables the stepper at the 50% lower bound and never leaves the 50–100% range', () => {
    const onTempoRateChange = vi.fn();
    const app = renderApp(root, { onTempoRateChange } as Parameters<typeof renderApp>[1] & { onTempoRateChange: typeof onTempoRateChange });
    app.navigate('practice');

    for (let step = 0; step < 10; step += 1) {
      tempoButton(root, 'tempo-down')?.click();
    }

    expect(practiceTempoText(root)).toBe('50%');
    expect(tempoButton(root, 'tempo-down')?.disabled).toBe(true);
    expect(tempoButton(root, 'tempo-up')?.disabled).toBe(false);
    expect(onTempoRateChange).toHaveBeenCalledTimes(10);
    expect(onTempoRateChange).toHaveBeenLastCalledWith(0.5);

    // A click on the disabled lower bound must not move past 50%.
    tempoButton(root, 'tempo-down')?.click();
    expect(practiceTempoText(root)).toBe('50%');
    expect(onTempoRateChange).toHaveBeenCalledTimes(10);
  });

  it('queues a tempo change made during playback for the next repeat', async () => {
    const app = renderApp(root, { onTogglePlayback: async () => 'playing' } as Parameters<typeof renderApp>[1] & { onTogglePlayback: () => Promise<'playing'> });
    app.navigate('practice');
    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.textContent).toBe('일시정지'));

    tempoButton(root, 'tempo-down')?.click();

    expect(practiceTempoText(root)).toBe('95%');
    const message = root.querySelector('.practice-message')?.textContent ?? '';
    expect(message).toContain('95%');
    expect(message).toContain('다음 반복에 적용');
  });

  it('keeps normal playback available but disables tempo controls like key controls when the device lacks capability', () => {
    const app = renderApp(root, { pitchShiftEnabled: false, pitchShiftReason: 'insufficient-memory' });
    app.navigate('practice');

    expect(tempoButton(root, 'tempo-down')?.disabled).toBe(true);
    expect(tempoButton(root, 'tempo-up')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-down"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
  });

  it('demotes the display to the original tempo and disables the stepper after a failed render', () => {
    const app = renderApp(root);
    app.navigate('practice');
    tempoButton(root, 'tempo-down')?.click();
    tempoButton(root, 'tempo-down')?.click();
    expect(practiceTempoText(root)).toBe('90%');

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });

    expect(tempoButton(root, 'tempo-down')?.disabled).toBe(true);
    expect(tempoButton(root, 'tempo-up')?.disabled).toBe(true);
    expect(practiceTempoText(root)).toBe('100%');
    expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
  });

  it('demotes the display to the original key too after a failed render, without saving the key', async () => {
    const saved = createTemplate({ semitoneShift: 2, tempoRate: 0.8 });
    const onSemitoneSet = vi.fn();
    const onResetSemitone = vi.fn();
    const app = renderApp(root, { onOpenTemplate: async () => saved, onSemitoneSet, onResetSemitone });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('후렴 고음 반복'));
    expect(root.querySelector('[data-practice-key]')?.textContent).toBe('+2 반음');
    expect(practiceTempoText(root)).toBe('80%');

    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });

    expect(root.querySelector('[data-practice-key]')?.textContent).toBe('원키');
    expect(practiceTempoText(root)).toBe('100%');
    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-action="shift-down"]')?.disabled).toBe(true);
    // A demotion of this visit: the key stored with the song stays.
    expect(onSemitoneSet).not.toHaveBeenCalled();
    expect(onResetSemitone).not.toHaveBeenCalled();
  });

  it('keeps the shown key when the shifts are unavailable for another reason than a failed render', async () => {
    const saved = createTemplate({ semitoneShift: 2 });
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);
    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('후렴 고음 반복'));

    app.setPitchShiftCapability({ enabled: false, reason: 'audio-worklet-unavailable', standardPlaybackEnabled: true });

    expect(root.querySelector('[data-practice-key]')?.textContent).toBe('+2 반음');
  });

  it('shows the saved tempo when opening a practice template', async () => {
    const saved = createTemplate({ tempoRate: 0.8 });
    const app = renderApp(root, { onOpenTemplate: async () => saved });
    app.setTemplates([saved]);

    root.querySelector<HTMLButtonElement>('[data-template-id="template-1"]')?.click();

    await vi.waitFor(() => expect(root.querySelector('[data-practice-title]')?.textContent).toBe('후렴 고음 반복'));
    expect(practiceTempoText(root)).toBe('80%');
    expect(tempoButton(root, 'tempo-down')?.disabled).toBe(false);
    expect(tempoButton(root, 'tempo-up')?.disabled).toBe(false);
  });

  it.each(NON_KOREAN_LOCALES)('renders the practice tempo controls through the catalog without Korean leakage for %s', (locale) => {
    const app = renderApp(root, { locale, languagePreference: locale } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');

    const stepper = root.querySelector<HTMLElement>('.practice-tempo-stepper');
    expect(stepper).not.toBeNull();
    if (!stepper) {
      return;
    }
    expect(practiceTempoText(root)).toBe('100%');
    const tempoGroupLabel = stepper.getAttribute('aria-label') ?? '';
    expect(tempoGroupLabel).not.toBe('');
    expect(tempoGroupLabel).not.toBe(root.querySelector('.practice-key-stepper')?.getAttribute('aria-label') ?? '');
    expectNoKoreanWithin(stepper);
  });

  it.each(NON_KOREAN_LOCALES)('localizes the queued tempo message for %s', async (locale) => {
    const app = renderApp(root, {
      locale,
      languagePreference: locale,
      onTogglePlayback: async () => 'playing'
    } as Parameters<typeof renderApp>[1]);
    app.navigate('practice');
    root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.dataset.playbackState).toBe('playing'));

    tempoButton(root, 'tempo-down')?.click();

    const message = root.querySelector('.practice-message')?.textContent ?? '';
    expect(message).not.toBe('');
    expect(message).toContain('95%');
    expect(message).not.toMatch(KOREAN_PATTERN);
  });
});
