// @vitest-environment jsdom

import { readFile } from 'node:fs/promises';
import { URL as NodeURL } from 'node:url';
import { uiFeedbackMessage, type AppLocale } from '../../src/i18n/catalog';
import type { Segment } from '../../src/domain/models';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type RenderAppOptions } from '../../src/ui/app';

// Practice range fine-tune 1-5 on the Practice page, with the handlers the
// wiring provides replaced by test doubles that settle when a test says so.

const KOREAN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
// Node's URL: jsdom's URL is no file URL for readFile, and tests here stub the URL global.
const STYLES_URL = new NodeURL('../../src/styles.css', import.meta.url);
const RANGE_ACTIONS = ['range-start-earlier', 'range-start-later', 'range-end-earlier', 'range-end-later'] as const;
type RangeAction = (typeof RANGE_ACTIONS)[number];
type RangeSaveResult = PracticeTemplate | { template: PracticeTemplate; listRefresh: 'list-refresh-failed' } | 'superseded';

interface PendingRangeSave {
  templateId: string;
  segment: Segment | null;
  resolve(result?: RangeSaveResult): void;
  reject(error: unknown): void;
}

function songTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 30, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
    segment: { startSec: 10, endSec: 20, sourceDurationSec: 30 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function warmupTemplate(): PracticeTemplate {
  return songTemplate({
    id: 'warmup-1',
    name: 'Scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 10, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2 }
  });
}

function segment(startSec: number, endSec: number, sourceDurationSec = 30): Segment {
  return { startSec, endSec, sourceDurationSec };
}

function createRangeSaves() {
  const saves: PendingRangeSave[] = [];
  const onPracticeRangeChange = vi.fn((templateId: string, moved: Segment | null) => new Promise<RangeSaveResult>((resolve, reject) => {
    saves.push({
      templateId,
      segment: moved,
      resolve: (result) => resolve(result ?? songTemplate({ id: templateId, segment: moved, updatedAt: 2 })),
      reject
    });
  }));
  return { saves, onPracticeRangeChange };
}

function rangeButton(root: HTMLElement, action: RangeAction): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  if (!button) {
    throw new Error(`no ${action} control`);
  }
  return button;
}

function rangeValue(root: HTMLElement, edge: 'start' | 'end'): string | null | undefined {
  return root.querySelector(`[data-practice-range-${edge}]`)?.textContent;
}

function rangeMessage(root: HTMLElement): string {
  return root.querySelector('[data-practice-range-message]')?.textContent ?? '';
}

function statusMessage(root: HTMLElement): string {
  return root.querySelector('.practice-message')?.textContent ?? '';
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('Practice range fine-tune on the Practice page', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  function renderApp(options: RenderAppOptions = {}) {
    return renderProductionApp(root, { onStartPitchMonitor: () => undefined, ...options });
  }

  /** Opens the template from Home and waits until Practice shows its controls. */
  async function openPractice(template: PracticeTemplate, options: RenderAppOptions = {}) {
    const onOpenTemplate = vi.fn(async () => template);
    const app = renderApp({ onOpenTemplate, ...options });
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-action="toggle-playback"]')).not.toBeNull());
    return { app, onOpenTemplate };
  }

  async function leaveToHome(): Promise<void> {
    root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="home"]')).not.toBeNull());
  }

  async function reopen(templateId: string): Promise<void> {
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${templateId}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-action="toggle-playback"]')).not.toBeNull());
  }

  describe('controls (clause 1)', () => {
    it('shows the saved range in the Editor time format with four native 0.1 s buttons', async () => {
      await openPractice(songTemplate());

      const group = root.querySelector<HTMLElement>('[data-practice-range]');
      expect(group).not.toBeNull();
      expect(rangeValue(root, 'start')).toBe('00:10.0');
      expect(rangeValue(root, 'end')).toBe('00:20.0');
      for (const action of RANGE_ACTIONS) {
        const button = rangeButton(root, action);
        expect(button.tagName).toBe('BUTTON');
        expect(button.type).toBe('button');
        expect(button.classList.contains('practice-range-button')).toBe(true);
        expect(button.getAttribute('aria-label')).toMatch(/0\.1/);
        expect(button.disabled).toBe(false);
        expect(group?.contains(button)).toBe(true);
      }
    });

    it('starts a song without a saved range from the whole source', async () => {
      await openPractice(songTemplate({ segment: null, source: { ...songTemplate().source, durationSec: 42.34 } }));

      expect(rangeValue(root, 'start')).toBe('00:00.0');
      expect(rangeValue(root, 'end')).toBe('00:42.3');
      expect(rangeButton(root, 'range-start-earlier').disabled).toBe(true);
      expect(rangeButton(root, 'range-end-later').disabled).toBe(true);
      expect(rangeButton(root, 'range-start-later').disabled).toBe(false);
      expect(rangeButton(root, 'range-end-earlier').disabled).toBe(false);
    });

    it('shows no range controls for a warm-up', async () => {
      await openPractice(warmupTemplate());

      expect(root.querySelector('[data-practice-range]')).toBeNull();
      for (const action of RANGE_ACTIONS) {
        expect(root.querySelector(`[data-action="${action}"]`)).toBeNull();
      }
    });

    it.each(['en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('localizes the range controls in %s without Korean or pasted English', async (locale: AppLocale) => {
      await openPractice(songTemplate(), { locale });
      const group = root.querySelector<HTMLElement>('[data-practice-range]');
      const copy = [group?.textContent ?? '', ...RANGE_ACTIONS.map((action) => rangeButton(root, action).getAttribute('aria-label') ?? '')];
      root.remove();
      root = document.createElement('div');
      document.body.append(root);
      await openPractice(songTemplate(), { locale: 'en' });
      const englishGroup = root.querySelector<HTMLElement>('[data-practice-range]');
      const english = [englishGroup?.textContent ?? '', ...RANGE_ACTIONS.map((action) => rangeButton(root, action).getAttribute('aria-label') ?? '')];

      for (const text of copy) {
        expect(text).not.toMatch(KOREAN);
        expect(text.length).toBeGreaterThan(0);
      }
      if (locale !== 'en') {
        copy.forEach((text, index) => expect(text).not.toBe(english[index]));
      }
    });

    it('writes the Korean range controls in Korean', async () => {
      await openPractice(songTemplate(), { locale: 'ko' });

      expect(root.querySelector('[data-practice-range]')?.textContent).toMatch(KOREAN);
      for (const action of RANGE_ACTIONS) {
        expect(rangeButton(root, action).getAttribute('aria-label')).toMatch(KOREAN);
      }
    });

    it('gives the range buttons the 44 px control height in the stylesheet', async () => {
      const css = await readFile(STYLES_URL, 'utf8');

      expect(css).toMatch(/\.practice-range-button\s*\{[^}]*min-block-size:\s*var\(--control-height\)/);
    });
  });

  describe('moves and limits (clause 2)', () => {
    it('moves each edge by 0.1 s and hands the moved range over at once', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange });

      rangeButton(root, 'range-start-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(9.9, 20));
      expect(rangeValue(root, 'start')).toBe('00:09.9');
      rangeButton(root, 'range-end-later').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(9.9, 20.1));
      expect(rangeValue(root, 'end')).toBe('00:20.1');
      rangeButton(root, 'range-start-later').click();
      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(10, 20));
      expect(onPracticeRangeChange).toHaveBeenCalledTimes(4);
    });

    it('reaches exactly 00:11.0 after ten moves of +0.1 s from 00:10.0', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange });

      for (let step = 0; step < 10; step += 1) {
        rangeButton(root, 'range-start-later').click();
      }

      expect(rangeValue(root, 'start')).toBe('00:11.0');
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(11, 20));
    });

    it('moves from the shown value of a stored value off the tenth grid', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate({ segment: segment(12.345, 20) }), { onPracticeRangeChange });
      expect(rangeValue(root, 'start')).toBe('00:12.3');

      rangeButton(root, 'range-start-earlier').click();

      expect(rangeValue(root, 'start')).toBe('00:12.2');
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(12.2, 20));
    });

    it('lets the end reach a source duration that is not a whole tenth and then disables it', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      const source = { ...songTemplate().source, durationSec: 12.34 };
      await openPractice(songTemplate({ source, segment: segment(5, 12.2, 12.34) }), { onPracticeRangeChange });

      rangeButton(root, 'range-end-later').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(5, 12.3, 12.34));
      rangeButton(root, 'range-end-later').click();

      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(5, 12.34, 12.34));
      expect(rangeValue(root, 'end')).toBe('00:12.3');
      expect(rangeButton(root, 'range-end-later').disabled).toBe(true);
      rangeButton(root, 'range-end-later').click();
      expect(onPracticeRangeChange).toHaveBeenCalledTimes(2);
    });

    it('disables the moves that would leave the source or a range under 0.5 s, and a disabled move does nothing', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate({ segment: segment(0, 0.5) }), { onPracticeRangeChange });

      expect(rangeButton(root, 'range-start-earlier').disabled).toBe(true);
      expect(rangeButton(root, 'range-start-later').disabled).toBe(true);
      expect(rangeButton(root, 'range-end-earlier').disabled).toBe(true);
      expect(rangeButton(root, 'range-end-later').disabled).toBe(false);
      rangeButton(root, 'range-start-later').click();
      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).not.toHaveBeenCalled();

      rangeButton(root, 'range-end-later').click();
      expect(rangeButton(root, 'range-start-later').disabled).toBe(false);
      expect(rangeButton(root, 'range-end-earlier').disabled).toBe(false);
    });

    it('starts a move of a song without a saved range from the whole source and stores the whole source as no range', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate({ segment: null }), { onPracticeRangeChange });

      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(0, 29.9));
      expect(rangeValue(root, 'end')).toBe('00:29.9');
      rangeButton(root, 'range-end-later').click();

      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', null);
      expect(rangeValue(root, 'end')).toBe('00:30.0');
      expect(rangeButton(root, 'range-end-later').disabled).toBe(true);
    });

    it('moves focus to the other button of the pair when the focused one becomes disabled', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate({ segment: segment(10, 10.7) }), { onPracticeRangeChange });

      rangeButton(root, 'range-start-later').focus();
      rangeButton(root, 'range-start-later').click();
      expect(document.activeElement).toBe(rangeButton(root, 'range-start-later'));
      rangeButton(root, 'range-start-later').click();

      expect(rangeValue(root, 'start')).toBe('00:10.2');
      expect(rangeButton(root, 'range-start-later').disabled).toBe(true);
      expect(document.activeElement).toBe(rangeButton(root, 'range-start-earlier'));

      // 00:10.2–00:10.8 lets the end move earlier again; a move that disables nothing keeps focus.
      rangeButton(root, 'range-end-later').click();
      rangeButton(root, 'range-end-earlier').focus();
      rangeButton(root, 'range-end-later').click();
      expect(document.activeElement).toBe(rangeButton(root, 'range-end-earlier'));
    });
  });

  describe('the next-pass note (clause 3)', () => {
    it('says the moved range applies from the next pass while playing or paused, and nothing while stopped', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      const { app } = await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });

      rangeButton(root, 'range-end-earlier').click();
      expect(statusMessage(root)).toBe('');

      app.setPlaybackState('playing');
      rangeButton(root, 'range-end-earlier').click();
      expect(statusMessage(root)).toBe(uiFeedbackMessage('en', 'queued-range'));

      app.setPracticeMessage('');
      app.setPlaybackState('paused');
      rangeButton(root, 'range-end-earlier').click();
      expect(statusMessage(root)).toBe(uiFeedbackMessage('en', 'queued-range'));
      expect(rangeMessage(root)).toBe('');
    });
  });

  describe('saves (clause 4)', () => {
    it('withdraws the next-pass note when a failed save reverts the range during playback', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const { app } = await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });
      app.setPlaybackState('playing');
      rangeButton(root, 'range-end-earlier').click();
      expect(statusMessage(root)).toBe(uiFeedbackMessage('en', 'queued-range'));

      saves[0]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(rangeMessage(root)).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
      expect(statusMessage(root)).not.toBe(uiFeedbackMessage('en', 'queued-range'));
      const viewport = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
      if (!viewport) {
        throw new Error('no pitch viewport control');
      }
      viewport.value = viewport.options[1]?.value ?? viewport.value;
      viewport.dispatchEvent(new Event('change', { bubbles: true }));
      expect(statusMessage(root)).not.toBe(uiFeedbackMessage('en', 'queued-range'));
    });

    it('keeps a playback status that already replaced the next-pass note when a failed save reverts', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const { app } = await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });
      app.setPlaybackState('playing');
      rangeButton(root, 'range-end-earlier').click();
      app.setPracticeMessage('Playing pass 2');

      saves[0]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(rangeMessage(root)).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
      expect(statusMessage(root)).toBe('Playing pass 2');
    });

    it('never lists an older range on Home when a title save resolves after a range save', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      let resolveTitle: (template: PracticeTemplate) => void = () => undefined;
      const onPracticeTitleChange = vi.fn(() => new Promise<PracticeTemplate>((resolve) => {
        resolveTitle = resolve;
      }));
      await openPractice(songTemplate(), { onPracticeRangeChange, onPracticeTitleChange, locale: 'en' });
      const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
      if (!title) {
        throw new Error('no practice title');
      }
      title.value = 'Renamed';
      title.dispatchEvent(new Event('change', { bubbles: true }));
      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.resolve(songTemplate({ name: 'Renamed', segment: segment(10, 19.9), updatedAt: 3 }));
      await settle();

      // The title was stored before the range, so its result still holds the earlier range.
      resolveTitle(songTemplate({ name: 'Renamed', updatedAt: 2 }));
      await settle();
      await leaveToHome();

      const row = root.querySelector('[data-template-id="song-1"]')?.textContent ?? '';
      expect(row).toContain('Renamed');
      expect(row).toContain('00:10.0 to 00:19.9');
    });

    it('keeps the pending move of a later visit when a save of the earlier visit succeeds late', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const onOpenTemplate = vi.fn(async () => songTemplate());
      const app = renderApp({ onOpenTemplate, onPracticeRangeChange, locale: 'en' });
      app.setTemplates([songTemplate()]);
      await reopen('song-1');
      rangeButton(root, 'range-end-earlier').click();
      await leaveToHome();
      await reopen('song-1');
      rangeButton(root, 'range-start-later').click();

      saves[0]?.resolve(songTemplate({ segment: segment(10, 19.9) }));
      await settle();

      expect([rangeValue(root, 'start'), rangeValue(root, 'end')]).toEqual(['00:10.1', '00:20.0']);
      expect(rangeMessage(root)).toBe('');
      expect(statusMessage(root)).toBe('');
      // The stale success is not this visit's stored range: a failure here goes back to the range this visit opened with.
      saves[1]?.reject(new Error('quota'));
      await vi.waitFor(() => expect(rangeMessage(root)).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
      expect([rangeValue(root, 'start'), rangeValue(root, 'end')]).toEqual(['00:10.0', '00:20.0']);
    });

    it('keeps the pending move of a later visit when a save of the earlier visit fails late', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const onOpenTemplate = vi.fn(async () => songTemplate());
      const app = renderApp({ onOpenTemplate, onPracticeRangeChange, locale: 'en' });
      app.setTemplates([songTemplate()]);
      await reopen('song-1');
      rangeButton(root, 'range-end-earlier').click();
      await leaveToHome();
      await reopen('song-1');
      rangeButton(root, 'range-start-later').click();

      saves[0]?.reject(new Error('quota'));
      await settle();

      expect([rangeValue(root, 'start'), rangeValue(root, 'end')]).toEqual(['00:10.1', '00:20.0']);
      expect(rangeMessage(root)).toBe('');
      expect(statusMessage(root)).toBe('');
      rangeButton(root, 'range-start-later').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(10.2, 20));
    });

    it('reverts the shown range to the last stored one and says so on its own line when the save fails', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });

      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.reject(new Error('IndexedDB internal detail'));

      await vi.waitFor(() => expect(rangeMessage(root)).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
      expect(rangeValue(root, 'end')).toBe('00:20.0');
      expect(root.textContent).not.toContain('IndexedDB internal detail');
      const line = root.querySelector('[data-practice-range-message]');
      expect(line?.closest('[data-practice-range]')).not.toBeNull();
      expect(line?.classList.contains('practice-message')).toBe(false);

      // The next move from the reverted range starts from the stored end.
      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(10, 19.9));
      expect(rangeMessage(root)).toBe('');
    });

    it('keeps the failure on its line through playback status updates and re-renders', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const { app } = await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });
      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.reject(new Error('quota'));
      const failure = uiFeedbackMessage('en', 'practice-range-save-failed');
      await vi.waitFor(() => expect(rangeMessage(root)).toBe(failure));

      app.setPlaybackState('playing');
      app.setPracticePass(2, 3);
      app.setPracticeMessage('Playing pass 2');
      app.setRestCountdown({ nextPass: 3, remainingMs: 1_000, totalMs: 2_000 });
      app.setPlaybackState('paused');
      expect(rangeMessage(root)).toBe(failure);

      const viewport = root.querySelector<HTMLSelectElement>('[name="pitch-viewport-highest"]');
      if (!viewport) {
        throw new Error('no pitch viewport control');
      }
      viewport.value = viewport.options[1]?.value ?? viewport.value;
      viewport.dispatchEvent(new Event('change', { bubbles: true }));
      expect(rangeMessage(root)).toBe(failure);
      expect(rangeValue(root, 'end')).toBe('00:20.0');
    });

    it('clears the failure when the student leaves Practice', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });
      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.reject(new Error('quota'));
      await vi.waitFor(() => expect(rangeMessage(root)).not.toBe(''));

      await leaveToHome();
      await reopen('song-1');

      expect(rangeMessage(root)).toBe('');
    });

    it('reverts a failed second move to the first move once that one was stored', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });

      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.resolve();
      await settle();
      rangeButton(root, 'range-end-earlier').click();
      saves[1]?.reject(new Error('quota'));

      await vi.waitFor(() => expect(rangeMessage(root)).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
      expect(rangeValue(root, 'end')).toBe('00:19.9');
    });

    it('neither reverts nor reports a move whose failed save a newer pending move superseded', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });

      rangeButton(root, 'range-end-earlier').click();
      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.resolve('superseded');
      await settle();

      expect(rangeValue(root, 'end')).toBe('00:19.8');
      expect(rangeMessage(root)).toBe('');
      saves[1]?.resolve();
      await settle();
      expect(rangeValue(root, 'end')).toBe('00:19.8');
      expect(rangeMessage(root)).toBe('');
    });

    it('keeps showing a newer pending move when an older save succeeds', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange });

      rangeButton(root, 'range-end-earlier').click();
      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.resolve();
      await settle();

      expect(rangeValue(root, 'end')).toBe('00:19.8');
      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(10, 19.7));
    });

    it('says the range was saved but the list was not refreshed, without reverting', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });

      rangeButton(root, 'range-end-earlier').click();
      saves[0]?.resolve({ template: songTemplate({ segment: segment(10, 19.9) }), listRefresh: 'list-refresh-failed' });

      await vi.waitFor(() => expect(rangeMessage(root)).toBe(uiFeedbackMessage('en', 'practice-range-list-stale')));
      expect(rangeValue(root, 'end')).toBe('00:19.9');
      await leaveToHome();
      expect(root.querySelector('[data-template-id="song-1"]')?.textContent).toContain('00:10.0 to 00:19.9');
    });

    it('lists the moved range on Home when its save succeeds after the student left Practice', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      await openPractice(songTemplate(), { onPracticeRangeChange, locale: 'en' });
      rangeButton(root, 'range-end-earlier').click();
      await leaveToHome();
      expect(root.querySelector('[data-template-id="song-1"]')?.textContent).toContain('00:10.0 to 00:20.0');

      saves[0]?.resolve();

      await vi.waitFor(() => expect(root.querySelector('[data-template-id="song-1"]')?.textContent).toContain('00:10.0 to 00:19.9'));
      expect(root.querySelector('.home-message')?.textContent).toBe('');
    });

    it('changes nothing on a later visit of the same template when a save of the earlier visit fails', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const moved = songTemplate({ segment: segment(10, 19.9) });
      const onOpenTemplate = vi.fn(async () => moved);
      const app = renderApp({ onOpenTemplate, onPracticeRangeChange, locale: 'en' });
      app.setTemplates([songTemplate()]);
      await reopen('song-1');
      rangeButton(root, 'range-end-earlier').click();
      rangeButton(root, 'range-end-earlier').click();
      await leaveToHome();
      await reopen('song-1');
      expect(rangeValue(root, 'end')).toBe('00:19.9');

      saves[0]?.resolve('superseded');
      saves[1]?.reject(new Error('quota'));
      await settle();

      expect(rangeValue(root, 'end')).toBe('00:19.9');
      expect(rangeMessage(root)).toBe('');
      expect(statusMessage(root)).toBe('');
    });

    it('changes nothing on another template opened before a save of the previous one fails', async () => {
      const { saves, onPracticeRangeChange } = createRangeSaves();
      const other = songTemplate({ id: 'song-2', name: 'Verse', segment: segment(1, 5) });
      const onOpenTemplate = vi.fn(async (templateId: string) => (templateId === 'song-2' ? other : songTemplate()));
      const app = renderApp({ onOpenTemplate, onPracticeRangeChange, locale: 'en' });
      app.setTemplates([songTemplate(), other]);
      await reopen('song-1');
      rangeButton(root, 'range-end-earlier').click();
      await leaveToHome();
      await reopen('song-2');

      saves[0]?.reject(new Error('quota'));
      await settle();

      expect(rangeValue(root, 'start')).toBe('00:01.0');
      expect(rangeValue(root, 'end')).toBe('00:05.0');
      expect(rangeMessage(root)).toBe('');
    });

    it('keeps the moved range when a title save resolves with the range stored before the move', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      let resolveTitle: (template: PracticeTemplate) => void = () => undefined;
      const onPracticeTitleChange = vi.fn(() => new Promise<PracticeTemplate>((resolve) => {
        resolveTitle = resolve;
      }));
      await openPractice(songTemplate(), { onPracticeRangeChange, onPracticeTitleChange });
      const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
      if (!title) {
        throw new Error('no practice title');
      }
      title.value = 'Renamed';
      title.dispatchEvent(new Event('change', { bubbles: true }));
      rangeButton(root, 'range-end-earlier').click();

      resolveTitle(songTemplate({ name: 'Renamed' }));
      await settle();

      expect(rangeValue(root, 'end')).toBe('00:19.9');
      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(10, 19.8));
    });

    it('keeps the moved range when the repeat settings are saved afterwards', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      const onPracticeRepeatSettingsChange = vi.fn(async ({ loopCount, restSeconds }: { loopCount: number; restSeconds: number }) => songTemplate({ loopCount, restSeconds }));
      await openPractice(songTemplate(), { onPracticeRangeChange, onPracticeRepeatSettingsChange });
      rangeButton(root, 'range-start-later').click();

      const loops = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
      if (!loops) {
        throw new Error('no repeat control');
      }
      loops.value = '5';
      loops.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();

      expect(onPracticeRepeatSettingsChange).toHaveBeenCalledOnce();
      expect(rangeValue(root, 'start')).toBe('00:10.1');
      rangeButton(root, 'range-start-later').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(10.2, 20));
    });

    it('still moves a whole-source song from the whole source after its title was saved', async () => {
      const { onPracticeRangeChange } = createRangeSaves();
      const wholeSong = songTemplate({ segment: null });
      const onPracticeTitleChange = vi.fn(async () => ({ ...wholeSong, name: 'Renamed' }));
      await openPractice(wholeSong, { onPracticeRangeChange, onPracticeTitleChange });
      const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
      if (!title) {
        throw new Error('no practice title');
      }
      title.value = 'Renamed';
      title.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();

      expect(rangeValue(root, 'end')).toBe('00:30.0');
      rangeButton(root, 'range-end-earlier').click();
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', segment(0, 29.9));
    });
  });
});

describe('the same 0.5 s rule in the Editor (Practice range fine-tune 2)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  async function openEditorWithSource(options: RenderAppOptions = {}) {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:range-rule'), revokeObjectURL: vi.fn() });
    const onInspectSource = vi.fn(async () => ({ durationSec: 30, waveformPeaks: [0.1, 0.8, 0.3, 0.6] }));
    renderProductionApp(root, { onInspectSource, locale: 'en', ...options });
    root.querySelector<HTMLButtonElement>('[data-action="new-template"]')?.click();
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [new File(['local audio'], 'song.mp3', { type: 'audio/mpeg' })] });
    input?.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector('[data-source-preview]')).not.toBeNull());
    const start = root.querySelector<HTMLInputElement>('[name="segment-start"]');
    const end = root.querySelector<HTMLInputElement>('[name="segment-end"]');
    const preview = root.querySelector<HTMLAudioElement>('[data-source-preview]');
    if (!start || !end || !preview) {
      throw new Error('the editor range controls are unavailable');
    }
    return { start, end, preview };
  }

  it('previews a range of exactly 0.5 s whose tenths do not subtract exactly, and refuses a shorter one', async () => {
    const { start, end, preview } = await openEditorWithSource();
    const play = vi.spyOn(preview, 'play').mockResolvedValue();
    start.value = '00:00.2';
    end.value = '00:00.7';

    root.querySelector<HTMLButtonElement>('[data-action="preview-segment"]')?.click();

    expect(play).toHaveBeenCalledOnce();
    expect(preview.currentTime).toBeCloseTo(0.2);
    expect(root.querySelector('.form-message')?.textContent).not.toBe(uiFeedbackMessage('en', 'invalid-range'));
    end.value = '0.69';
    root.querySelector<HTMLButtonElement>('[data-action="preview-segment"]')?.click();
    expect(play).toHaveBeenCalledOnce();
    expect(root.querySelector('.form-message')?.textContent).toBe(uiFeedbackMessage('en', 'invalid-range'));
  });

  it('analyzes a range of exactly 0.5 s whose tenths do not subtract exactly', async () => {
    const onAnalyzeReferencePitches = vi.fn(async () => []);
    const { start, end } = await openEditorWithSource({ onAnalyzeReferencePitches });
    start.value = '00:01.8';
    end.value = '00:02.3';

    root.querySelector<HTMLButtonElement>('[data-action="analyze-reference-pitches"]')?.click();

    await vi.waitFor(() => expect(onAnalyzeReferencePitches).toHaveBeenCalledOnce());
    expect(onAnalyzeReferencePitches).toHaveBeenCalledWith(expect.any(Function), expect.any(AbortSignal), { kind: 'segment', startSec: 1.8, endSec: 2.3 });
  });
});
