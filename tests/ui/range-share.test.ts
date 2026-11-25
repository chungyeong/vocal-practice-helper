// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { shareCopy } from '../../src/i18n/catalog';
import type { DetectedPitch } from '../../src/audio/pitch';
import type { RangeCardInput } from '../../src/share/range-card';
import type { ShareOutcome, ShareRequest } from '../../src/share/share-port';
import type { PracticeTemplate } from '../../src/storage/local-store';

// redesign-2026-11.md §6 "공유 개정" (공통 S1, 음역 카드): the share button of the range test result S10, the card made when the
// result opens, the press, the states, the outcomes and leaving.
const SONG_ID = 'song-1';
const REFERENCE = [
  { timeSec: 10, midi: 60, origin: 'manual' as const },
  { timeSec: 15, midi: 72, origin: 'manual' as const }
];
const LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function template(): PracticeTemplate {
  return {
    id: SONG_ID,
    name: 'My song',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: { startSec: 10, endSec: 20, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    referencePitches: REFERENCE,
    sections: [],
    createdAt: 1,
    updatedAt: 1
  };
}

function pitch(timestampMs: number, midi: number, voiced = true): DetectedPitch {
  return { timestampMs, frequencyHz: 440, note: `${LABELS[midi % 12]}${Math.floor(midi / 12) - 1}`, cents: 0, confidence: 0.9, voiced };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function requestNamed(name: string): ShareRequest {
  return { file: new Blob([name], { type: 'image/png' }), fileName: `${name}.png`, mimeType: 'image/png', text: `text of ${name}`, title: 'Vocal Drill' };
}

interface Start {
  onPitch: (pitch: DetectedPitch) => void;
  resolve: () => void;
}

interface Prepare {
  input: RangeCardInput;
  result: Deferred<ShareRequest>;
}

interface Share {
  request: ShareRequest;
  signal: AbortSignal;
  result: Deferred<ShareOutcome>;
}

describe('the share button of the range test result (redesign §6 공유 개정)', () => {
  const copy = shareCopy('ko');
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let starts: Start[] = [];
  let prepares: Prepare[] = [];
  let shares: Share[] = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });

  afterEach(async () => {
    apps.forEach((app) => app.destroy());
    apps = [];
    starts = [];
    prepares = [];
    shares = [];
    root.remove();
    vi.unstubAllGlobals();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  });

  const control = <T extends Element = HTMLButtonElement>(selector: string) => {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`nothing matches ${selector}`);
    }
    return element;
  };
  const shareButton = () => root.querySelector<HTMLButtonElement>('[data-action="range-share"]');
  const status = () => root.querySelector('[data-range-share-status]');
  const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
  const view = () => root.querySelector('[data-view]')?.getAttribute('data-view');
  const phase = () => root.querySelector('[data-range-test]')?.getAttribute('data-range-phase');

  const sing = (midi: number, from: number, to: number) => {
    for (let at = from; at <= to; at += 10) {
      starts[starts.length - 1].onPitch(pitch(at, midi));
    }
  };

  /** The fakes: a card that is made when `resolve` is called on its prepare, and a share that ends when its outcome is set. */
  const fakes = (): RenderAppOptions => ({
    onPrepareRangeShare: vi.fn((input: RangeCardInput) => {
      const result = deferred<ShareRequest>();
      prepares.push({ input, result });
      return result.promise;
    }),
    onShareRange: vi.fn((request: ShareRequest, signal: AbortSignal) => {
      const result = deferred<ShareOutcome>();
      shares.push({ request, signal, result });
      return result.promise;
    })
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, {
      locale: 'ko',
      languagePreference: 'ko',
      onStartPitchMonitor: () => undefined,
      onStartRangeMonitor: (onPitch) => new Promise<void>((resolve) => {
        starts.push({ onPitch, resolve: () => resolve() });
      }),
      onStopRangeMonitor: () => undefined,
      ...options
    });
    apps.push(app);
    return app;
  }

  /** Stage 1 on G3 and stage 2 on G4 with A4 sung after it, and the result. */
  async function measure() {
    starts[starts.length - 1].resolve();
    await vi.waitFor(() => expect(phase()).toBe('listening'));
    sing(55, 0, 1_100);
    control('[data-action="range-done"]').click();
    sing(67, 5_000, 6_100);
    sing(69, 7_000, 7_600);
    control('[data-action="range-done"]').click();
    await vi.waitFor(() => expect(phase()).toBe('result'));
  }

  async function openResult(options: RenderAppOptions = fakes()): Promise<LocalPracticeApp> {
    const app = mount(options);
    control('[data-action="open-settings"]').click();
    control('[data-action="open-range-test"]').click();
    await measure();
    return app;
  }

  /** The result a second time: closed to Settings, opened and measured again. */
  async function measureAgain() {
    control('[data-action="close-range-test"].button-wide').click();
    expect(view()).toBe('settings');
    control('[data-action="open-range-test"]').click();
    await measure();
  }

  const settle = () => new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  describe('the button', () => {
    it('is on the result only, as the secondary wide button between nothing and "닫기"', async () => {
      mount(fakes());
      control('[data-action="open-settings"]').click();
      control('[data-action="open-range-test"]').click();
      starts[0].resolve();
      await vi.waitFor(() => expect(phase()).toBe('listening'));
      expect(shareButton()).toBeNull();
      sing(55, 0, 1_100);
      control('[data-action="range-done"]').click();
      expect(shareButton()).toBeNull();
      sing(67, 5_000, 6_100);
      control('[data-action="range-done"]').click();
      await vi.waitFor(() => expect(phase()).toBe('result'));

      const button = control('[data-action="range-share"]');
      expect(button.textContent).toBe(copy.shareAction);
      expect(button.disabled).toBe(false);
      expect(button.classList.contains('button-secondary')).toBe(true);
      expect(button.classList.contains('button-wide')).toBe(true);
      const footer = [...control('.range-footer').children].map((child) => child.getAttribute('data-action'));
      expect(footer).toEqual(['range-share', 'close-range-test']);
    });

    it('sits below the button for the recommended key and above "닫기"', async () => {
      const app = mount({ ...fakes(), onOpenTemplate: async () => template(), onLeavePractice: async () => true });
      app.setTemplates([template()]);
      control(`[data-action="open-template"][data-template-id="${SONG_ID}"]`).click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
      control('[data-action="open-practice-settings"]').click();
      control('[data-key-chip]').click();
      await vi.waitFor(() => expect(view()).toBe('range-test'));
      await measure();

      expect(control('[data-range-recommend]')).not.toBeNull();
      const footer = [...control('.range-footer').children].map((child) => child.getAttribute('data-action'));
      expect(footer).toEqual(['range-apply-key', 'range-share', 'close-range-test']);
    });

    it('is not there, and nothing is made in advance, when the app has no share', async () => {
      const onPrepareRangeShare = vi.fn(async () => requestNamed('card'));
      await openResult({ onPrepareRangeShare });

      expect(shareButton()).toBeNull();
      expect(status()).toBeNull();
      expect(onPrepareRangeShare).not.toHaveBeenCalled();
      expect([...control('.range-footer').children].map((child) => child.getAttribute('data-action'))).toEqual(['close-range-test']);
    });
  });

  describe('the card made in advance', () => {
    it('is asked for once when the result opens, with the locale and notation of the app and the saved range', async () => {
      const options = fakes();
      const app = await openResult({ ...options, locale: 'en', languagePreference: 'en', noteNotation: 'scientific' });

      expect(options.onPrepareRangeShare).toHaveBeenCalledTimes(1);
      expect(prepares[0].input).toEqual({ test: expect.objectContaining({ comfortLow: 55, comfortHigh: 67, strainHigh: 69 }), locale: 'en', notation: 'scientific' });
      expect(text(shareButton())).toBe(shareCopy('en').shareAction);

      app.setLanguagePreference('en');
      await settle();
      expect(options.onPrepareRangeShare).toHaveBeenCalledTimes(1);
    });

    it('is asked for again by a new result, and not before it', async () => {
      const options = fakes();
      await openResult(options);
      expect(prepares).toHaveLength(1);

      await measureAgain();

      expect(prepares).toHaveLength(2);
      expect(options.onPrepareRangeShare).toHaveBeenCalledTimes(2);
    });

    it('keeps a failed make quiet: no message, and the button stays on', async () => {
      await openResult();
      prepares[0].result.reject(new Error('canvas failed'));
      await settle();

      expect(text(status())).toBe('');
      expect(shareButton()?.disabled).toBe(false);
      expect(text(shareButton())).toBe(copy.shareAction);
      expect(shares).toHaveLength(0);
    });
  });

  describe('the press', () => {
    it('shares at once when the card is ready, in the same call as the press', async () => {
      const options = fakes();
      await openResult(options);
      const card = requestNamed('ready');
      prepares[0].result.resolve(card);
      await settle();

      shareButton()?.click();

      expect(options.onShareRange).toHaveBeenCalledTimes(1);
      expect(shares[0].request).toBe(card);
      expect(shares[0].signal.aborted).toBe(false);
      expect(shareButton()?.disabled).toBe(true);
    });

    it('shows "준비 중…" with the button off while the card is not ready, and shares when it is', async () => {
      const options = fakes();
      await openResult(options);

      shareButton()?.click();

      expect(shareButton()?.disabled).toBe(true);
      expect(text(shareButton())).toBe(copy.preparing);
      expect(options.onShareRange).not.toHaveBeenCalled();
      const card = requestNamed('late');
      prepares[0].result.resolve(card);
      await vi.waitFor(() => expect(options.onShareRange).toHaveBeenCalledTimes(1));
      expect(shares[0].request).toBe(card);
      expect(shareButton()?.disabled).toBe(true);

      shares[0].result.resolve('shared');
      await vi.waitFor(() => expect(shareButton()?.disabled).toBe(false));
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('shares once when the button is pressed twice in the same tick, with the card ready or not', async () => {
      const options = fakes();
      await openResult(options);
      shareButton()?.click();
      shareButton()?.click();
      expect(prepares).toHaveLength(1);
      prepares[0].result.resolve(requestNamed('one'));
      await vi.waitFor(() => expect(options.onShareRange).toHaveBeenCalledTimes(1));
      await settle();
      expect(options.onShareRange).toHaveBeenCalledTimes(1);
      shares[0].result.resolve('shared');
      await vi.waitFor(() => expect(shareButton()?.disabled).toBe(false));

      // Two presses that both reach the app before the button is drawn off: a second control with the same action.
      const second = document.createElement('button');
      second.dataset.action = 'range-share';
      control('.range-footer').append(second);
      second.click();
      second.click();
      expect(options.onShareRange).toHaveBeenCalledTimes(2);
    });

    it('keeps "준비 중…" and the button off when the screen is drawn again', async () => {
      const app = await openResult();
      shareButton()?.click();
      const before = shareButton();

      app.setLanguagePreference('ko');

      expect(shareButton()).not.toBe(before);
      expect(shareButton()?.disabled).toBe(true);
      expect(text(shareButton())).toBe(copy.preparing);
      prepares[0].result.resolve(requestNamed('card'));
      await vi.waitFor(() => expect(shares).toHaveLength(1));
      app.setLanguagePreference('ko');
      expect(shareButton()?.disabled).toBe(true);
      expect(text(shareButton())).toBe(copy.preparing);
    });

    it('makes the card again when the first make failed, and shares it', async () => {
      const options = fakes();
      await openResult(options);
      prepares[0].result.reject(new Error('canvas failed'));
      await settle();
      expect(text(status())).toBe('');

      shareButton()?.click();

      expect(prepares).toHaveLength(2);
      expect(text(shareButton())).toBe(copy.preparing);
      expect(shareButton()?.disabled).toBe(true);
      const card = requestNamed('second');
      prepares[1].result.resolve(card);
      await vi.waitFor(() => expect(options.onShareRange).toHaveBeenCalledTimes(1));
      expect(shares[0].request).toBe(card);
    });

    it('says the share failed when the card cannot be made on the press either, and shares nothing', async () => {
      const options = fakes();
      await openResult(options);
      prepares[0].result.reject(new Error('canvas failed'));
      await settle();

      shareButton()?.click();
      prepares[1].result.reject(new Error('canvas failed again'));

      await vi.waitFor(() => expect(text(status())).toBe(copy.failed));
      expect(options.onShareRange).not.toHaveBeenCalled();
      expect(shareButton()?.disabled).toBe(false);
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('makes the card once more when it fails while the press waits for it, and shares the second', async () => {
      const options = fakes();
      await openResult(options);
      shareButton()?.click();

      prepares[0].result.reject(new Error('canvas failed'));
      await vi.waitFor(() => expect(prepares).toHaveLength(2));

      expect(text(status())).toBe('');
      expect(text(shareButton())).toBe(copy.preparing);
      expect(shareButton()?.disabled).toBe(true);
      const card = requestNamed('second');
      prepares[1].result.resolve(card);
      await vi.waitFor(() => expect(options.onShareRange).toHaveBeenCalledTimes(1));
      expect(shares[0].request).toBe(card);
      expect(prepares).toHaveLength(2);
    });

    it('says the share failed when the card fails again on the second make of a press that waited, and makes no third', async () => {
      const options = fakes();
      await openResult(options);
      shareButton()?.click();

      prepares[0].result.reject(new Error('canvas failed'));
      await vi.waitFor(() => expect(prepares).toHaveLength(2));
      prepares[1].result.reject(new Error('canvas failed again'));

      await vi.waitFor(() => expect(text(status())).toBe(copy.failed));
      expect(prepares).toHaveLength(2);
      expect(options.onShareRange).not.toHaveBeenCalled();
      expect(shareButton()?.disabled).toBe(false);
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('does not use a card that ended late from an earlier opening of the result', async () => {
      const options = fakes();
      await openResult(options);
      await measureAgain();
      expect(prepares).toHaveLength(2);
      const current = requestNamed('current');
      prepares[1].result.resolve(current);
      await settle();
      prepares[0].result.resolve(requestNamed('stale'));
      await settle();

      shareButton()?.click();

      expect(options.onShareRange).toHaveBeenCalledTimes(1);
      expect(shares[0].request).toBe(current);
    });

    it('waits for the card of the new result, not the stale one, when pressed before either ended', async () => {
      const options = fakes();
      await openResult(options);
      await measureAgain();
      shareButton()?.click();

      prepares[0].result.resolve(requestNamed('stale'));
      await settle();
      expect(options.onShareRange).not.toHaveBeenCalled();
      expect(text(shareButton())).toBe(copy.preparing);

      const current = requestNamed('current');
      prepares[1].result.resolve(current);
      await vi.waitFor(() => expect(options.onShareRange).toHaveBeenCalledTimes(1));
      expect(shares[0].request).toBe(current);
    });
  });

  describe('the outcome', () => {
    async function pressAndEnd(end: (share: Share) => void) {
      await openResult();
      prepares[0].result.resolve(requestNamed('card'));
      await settle();
      shareButton()?.click();
      end(shares[0]);
      await vi.waitFor(() => expect(shareButton()?.disabled).toBe(false));
    }

    it('shows nothing when the share sheet was closed', async () => {
      await pressAndEnd((share) => share.result.resolve('cancelled'));

      expect(text(status())).toBe('');
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('shows nothing when it was shared', async () => {
      await pressAndEnd((share) => share.result.resolve('shared'));

      expect(text(status())).toBe('');
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('says the image was saved when it was downloaded, on a status line of the result', async () => {
      await pressAndEnd((share) => share.result.resolve('downloaded'));

      expect(text(status())).toBe(copy.savedImage);
      expect(status()?.getAttribute('role')).toBe('status');
      expect(status()?.closest('.range-body')).not.toBeNull();
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('says the share failed when it threw', async () => {
      await pressAndEnd((share) => share.result.reject(new Error('Filesystem failed: /data/user/0/secret')));

      expect(text(status())).toBe(copy.failed);
      expect(root.textContent).not.toContain('secret');
      expect(text(shareButton())).toBe(copy.shareAction);
    });

    it('takes the message away when the button is pressed again, and the card made is used again', async () => {
      const options = fakes();
      await openResult(options);
      prepares[0].result.resolve(requestNamed('card'));
      await settle();
      shareButton()?.click();
      shares[0].result.reject(new Error('failed'));
      await vi.waitFor(() => expect(text(status())).toBe(copy.failed));

      shareButton()?.click();

      expect(text(status())).toBe('');
      expect(options.onShareRange).toHaveBeenCalledTimes(2);
      expect(prepares).toHaveLength(1);
    });

    it('has the status line in the result also when it says nothing, so that the screen keeps its height', async () => {
      await openResult();

      expect(status()).not.toBeNull();
      expect(status()?.getAttribute('role')).toBe('status');
      expect(text(status())).toBe('');
    });
  });

  describe('leaving', () => {
    it('shares nothing and says nothing when "닫기" is pressed while the card is being made', async () => {
      const options = fakes();
      await openResult(options);
      shareButton()?.click();

      control('[data-action="close-range-test"].button-wide').click();
      expect(view()).toBe('settings');
      prepares[0].result.resolve(requestNamed('late'));
      await settle();

      expect(options.onShareRange).not.toHaveBeenCalled();
      expect(root.querySelector('[data-range-share-status]')).toBeNull();
      expect(root.textContent).not.toContain(copy.failed);
    });

    it('aborts the share that is open when the result is closed, and shows no message of its end', async () => {
      await openResult();
      prepares[0].result.resolve(requestNamed('card'));
      await settle();
      shareButton()?.click();
      expect(shares[0].signal.aborted).toBe(false);

      control('[data-action="close-range-test"]').click();

      expect(shares[0].signal.aborted).toBe(true);
      shares[0].result.reject(new Error('aborted'));
      await settle();
      expect(root.textContent).not.toContain(copy.failed);
      expect(root.textContent).not.toContain(copy.savedImage);
    });

    it('aborts the share when the app goes back with the system back, and a later result is not shown on the next one', async () => {
      const app = await openResult();
      prepares[0].result.resolve(requestNamed('card'));
      await settle();
      shareButton()?.click();

      expect(app.handleBack()).toBe('handled');

      expect(shares[0].signal.aborted).toBe(true);
      await measureAgainFromSettings();
      shares[0].result.resolve('downloaded');
      await settle();
      expect(text(status())).toBe('');
      expect(shareButton()?.disabled).toBe(false);
    });

    async function measureAgainFromSettings() {
      expect(view()).toBe('settings');
      control('[data-action="open-range-test"]').click();
      await measure();
    }
  });
});
