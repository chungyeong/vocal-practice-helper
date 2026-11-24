// @vitest-environment jsdom

import { renderApp as renderProductionApp, type LivePitchView, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { playbackFailureMessage, uiFeedbackMessage } from '../../src/i18n/catalog';
import type { Segment } from '../../src/domain/models';
import type { PracticeTemplate } from '../../src/storage/local-store';
import type { ReferencePitchEvent } from '../../src/practice/reference-pitch';

// Redesign 2026-11 §5-1 "R1-1 구현 기준" and §5-2: the practice screen is a top line, the media area, the
// pitch lane with its overlays, one status line and the transport; every note it shows follows the notation.

const REFERENCE: ReferencePitchEvent[] = [
  { timeSec: 30, midi: 64, origin: 'manual' },
  { timeSec: 31, midi: 67, origin: 'manual' },
  { timeSec: 32, midi: null, origin: 'manual' }
];

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: {
      name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source',
      waveformPeaks: [0.2, 0.9, 0.4, 0.6]
    },
    segment: { startSec: 30, endSec: 60, sourceDurationSec: 120 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function createWarmup(): PracticeTemplate {
  return createTemplate({
    id: 'warmup-1',
    name: 'Scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 3 }
  });
}

function voiced(timestampMs: number, note: string, sourceTimeSec: number | null = null, extra: Partial<LivePitchView> = {}): LivePitchView {
  return { timestampMs, sourceTimeSec, note, cents: 0, confidence: 0.95, voiced: true, inputLevel: 0.2, ...extra };
}

describe('the practice screen (redesign §5-1 R1-1)', () => {
  let root: HTMLDivElement;
  // Every app a test renders; each is destroyed after the test, so a window event reaches only the next test's app.
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    // A tab switch shows the new tab from its top; jsdom has no scrolling.
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
  });

  function renderApp(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, ...options });
    apps.push(app);
    return app;
  }

  async function openPractice(template: PracticeTemplate, options: RenderAppOptions = {}): Promise<LocalPracticeApp> {
    const app = renderApp({ onOpenTemplate: async () => template, ...options });
    app.setTemplates([template]);
    // A song opens from Home's recent songs, a warm-up made earlier from My songs (redesign §4 R1-4).
    if (template.type === 'warmup') {
      root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
    }
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return app;
  }

  const lane = () => root.querySelector<HTMLElement>('[data-practice-lane]');
  const text = (selector: string) => root.querySelector(selector)?.textContent ?? null;

  it('stacks the top line, media area, lane, status line and transport in that order', async () => {
    await openPractice(createTemplate());

    const screen = root.querySelector<HTMLElement>('[data-practice-screen]');
    const regions = Array.from(screen?.children ?? []).map((child) => {
      if (child.matches('.practice-header')) return 'header';
      if (child.matches('[data-practice-media]')) return 'media';
      if (child.matches('[data-practice-lane]')) return 'lane';
      if (child.matches('.practice-message')) return 'status';
      if (child.matches('[data-practice-failure]')) return 'failure';
      if (child.matches('[data-practice-transport]')) return 'transport';
      return child.tagName.toLowerCase();
    });
    // Redesign §5-5 R1-3: the save failures have their own line next to the status line, hidden while empty.
    expect(regions).toEqual(['header', 'media', 'lane', 'status', 'failure', 'transport']);
    expect(root.querySelector<HTMLElement>('[data-practice-failure]')?.hidden).toBe(true);
  });

  it('shows an end-practice back button and the song name on the top line', async () => {
    await openPractice(createTemplate({ name: 'Chorus take' }));

    const header = root.querySelector<HTMLElement>('.practice-header');
    const back = header?.querySelector<HTMLButtonElement>('[data-action="open-library"]');
    expect(back?.getAttribute('aria-label')).toBe('연습 끝내기');
    expect(header?.querySelector('[data-practice-title]')?.textContent).toBe('Chorus take');
    // The name is edited in S4a, not on the top line.
    expect(header?.querySelector('input')).toBeNull();
  });

  it('removes the old panels: settings summary, legend, pitch-window note, and keeps the range summary and capability in S4a', async () => {
    await openPractice(createTemplate({ referencePitches: REFERENCE }), { pitchShiftEnabled: false, pitchShiftReason: 'insufficient-memory' });

    expect(root.querySelector('[data-practice-settings]')).toBeNull();
    expect(root.querySelector('[data-pitch-legend]')).toBeNull();
    expect(root.querySelector('[data-pitch-window]')).toBeNull();
    const sheet = root.querySelector<HTMLElement>('[data-sheet="practice-settings"]');
    expect(sheet?.querySelector('[data-pitch-low]')).not.toBeNull();
    expect(sheet?.querySelector('[data-pitch-high]')).not.toBeNull();
    expect(sheet?.querySelector('.capability-message')).not.toBeNull();
  });

  describe('media area', () => {
    it('draws the stored waveform from its peaks with the range window over it', async () => {
      await openPractice(createTemplate());

      const media = root.querySelector<HTMLElement>('[data-practice-media]');
      expect(media?.querySelectorAll('[data-practice-waveform] [data-waveform-peak]')).toHaveLength(4);
      const windowBox = media?.querySelector<HTMLElement>('[data-practice-range-window]');
      expect(windowBox?.style.left).toBe('25%');
      expect(windowBox?.style.width).toBe('25%');
    });

    it('shows only the range bar for a song without waveform peaks', async () => {
      const template = createTemplate();
      await openPractice({ ...template, source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' } });

      const media = root.querySelector<HTMLElement>('[data-practice-media]');
      expect(media?.querySelector('[data-practice-waveform]')).toBeNull();
      expect(media?.querySelector('[data-practice-range-window]')).not.toBeNull();
      expect(media?.querySelector('[data-practice-playhead]')).not.toBeNull();
    });

    it('moves the playhead with the source time and keeps it while paused or resting', async () => {
      const app = await openPractice(createTemplate());
      const playhead = () => root.querySelector<HTMLElement>('[data-practice-playhead]')?.style.left;

      app.setLivePitch(voiced(1_000, 'E4', 60));
      expect(playhead()).toBe('50%');
      app.setLivePitch(voiced(1_100, 'E4', 90));
      expect(playhead()).toBe('75%');

      app.setPlaybackState('paused');
      app.setLivePitch(voiced(1_200, 'E4', 90));
      expect(playhead()).toBe('75%');

      app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
      app.setLivePitch(voiced(1_300, 'E4', null));
      expect(playhead()).toBe('75%');
    });

    it('shows the warm-up pass and the current target note instead of a waveform', async () => {
      const app = await openPractice(createWarmup());
      app.setPracticePass(2, 3);
      app.setWarmupTargetNote('E4');

      const media = root.querySelector<HTMLElement>('[data-practice-media]');
      expect(media?.querySelector('[data-practice-waveform]')).toBeNull();
      expect(media?.querySelector('.practice-stage')?.textContent).toBe('2/3회');
      expect(media?.querySelector('[data-target-note]')?.textContent).toBe('2옥 미 · E4');
    });
  });

  describe('lane', () => {
    it('puts the big note and the verdict inside the lane, above the chart', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }));
      app.setLivePitch(voiced(1_000, 'E4', 30.5, { target: { midi: 64, kind: 'manual' } }));

      const heading = lane()?.firstElementChild;
      expect(heading?.querySelector('[data-live-note]')?.textContent).toBe('2옥 미 · E4');
      expect(heading?.querySelector('[data-live-status]')?.textContent).toContain('2옥 미 · E4');
      expect(heading?.compareDocumentPosition(lane()?.querySelector('svg') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('shows the estimated-reference badge in the lane only for an analysed reference that is shown', async () => {
      const analysed = REFERENCE.map((event) => ({ ...event, origin: 'analysis' as const }));
      const app = await openPractice(createTemplate({ referencePitches: analysed }));

      expect(lane()?.querySelector('[data-reference-estimate-badge]')?.textContent).toBe('추정 기준');
      app.setShowReference(false);
      expect(lane()?.querySelector('[data-reference-estimate-badge]')).toBeNull();
    });

    it('shows no estimated badge for a manual reference', async () => {
      await openPractice(createTemplate({ referencePitches: REFERENCE }));

      expect(lane()?.querySelector('[data-reference-estimate-badge]')).toBeNull();
    });

    it('shows the microphone gate inside the lane with the transport visible but play and record disabled', async () => {
      let finishMicrophone: () => void = () => undefined;
      await openPractice(createTemplate(), {
        onStartPitchMonitor: () => new Promise<void>((resolve) => {
          finishMicrophone = resolve;
        })
      });

      expect(lane()?.querySelector('[data-microphone-gate]')).not.toBeNull();
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(true);
      expect(root.querySelector<HTMLButtonElement>('[data-action="open-practice-settings"]')?.disabled).toBe(false);

      finishMicrophone();
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(false);
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(false);
    });

    it('keeps play and record disabled while the microphone is denied', async () => {
      await openPractice(createTemplate(), {
        onStartPitchMonitor: () => Promise.reject(new DOMException('denied', 'NotAllowedError'))
      });

      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate] [data-action="retry-microphone"]')).not.toBeNull());
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-playback"]')?.disabled).toBe(true);
      expect(root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.disabled).toBe(true);
    });

    it('keeps record disabled when the microphone fails while a recording start is still settling', async () => {
      const pending: { failMicrophone?: (error: unknown) => void; settleRecording?: (active: boolean) => void } = {};
      await openPractice(createTemplate(), {
        onStartPitchMonitor: (onFailure) => {
          pending.failMicrophone = onFailure;
          return Promise.resolve();
        },
        onToggleRecording: () => new Promise<boolean>((resolve) => {
          pending.settleRecording = resolve;
        })
      });
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      const record = () => root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
      record()?.click();
      root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();
      expect(pending.settleRecording).toBeDefined();

      pending.failMicrophone?.(new Error('microphone track ended'));
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).not.toBeNull());
      pending.settleRecording?.(false);
      // The settled start runs its handlers in later microtasks; a macrotask runs after all of them.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(record()?.disabled).toBe(true);
    });

    // A recording starts only with the microphone ready: the headphones check closes once it is no longer ready.
    it('closes the headphones check and starts no recording when the microphone fails while it is open', async () => {
      const pending: { failMicrophone?: (error: unknown) => void } = {};
      const onToggleRecording = vi.fn(async () => true);
      await openPractice(createTemplate(), {
        onStartPitchMonitor: (onFailure) => {
          pending.failMicrophone = onFailure;
          return Promise.resolve();
        },
        onToggleRecording
      });
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]')?.click();
      expect(root.querySelector('[data-action="confirm-start-recording"]')).not.toBeNull();

      pending.failMicrophone?.(new Error('microphone track ended'));
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).not.toBeNull());

      expect(root.querySelector('[data-action="confirm-start-recording"]')).toBeNull();
      expect(onToggleRecording).not.toHaveBeenCalled();
    });

    // Stopping and saving a running recording never waits for the microphone.
    it('keeps the record button usable to save a running recording after the microphone failed', async () => {
      const pending: { failMicrophone?: (error: unknown) => void; settleRecording?: (active: boolean) => void } = {};
      const onToggleRecording = vi.fn(() => new Promise<boolean>((resolve) => {
        pending.settleRecording = resolve;
      }));
      await openPractice(createTemplate(), {
        onStartPitchMonitor: (onFailure) => {
          pending.failMicrophone = onFailure;
          return Promise.resolve();
        },
        onToggleRecording
      });
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      const record = () => root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
      record()?.click();
      root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();
      pending.settleRecording?.(true);
      await vi.waitFor(() => expect(record()?.dataset.recordingActive).toBe('true'));

      pending.failMicrophone?.(new Error('microphone track ended'));
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).not.toBeNull());
      expect(record()?.dataset.recordingActive).toBe('true');
      expect(record()?.disabled).toBe(false);

      record()?.click();
      expect(onToggleRecording).toHaveBeenCalledTimes(2);
      pending.settleRecording?.(false);
      // The settled stop runs its handlers in later microtasks; a macrotask runs after all of them.
      await new Promise((resolve) => setTimeout(resolve, 0));
      // Saved: a new recording waits for the microphone again.
      expect(record()?.dataset.recordingActive).toBe('false');
      expect(record()?.disabled).toBe(true);
    });

    it('locks the record button again when a recording ends by itself after the microphone failed', async () => {
      const pending: { failMicrophone?: (error: unknown) => void } = {};
      const app = await openPractice(createTemplate(), {
        onStartPitchMonitor: (onFailure) => {
          pending.failMicrophone = onFailure;
          return Promise.resolve();
        }
      });
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      const record = () => root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
      app.setRecordingActive(true);
      pending.failMicrophone?.(new Error('microphone track ended'));
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).not.toBeNull());
      expect(record()?.disabled).toBe(false);

      // The session saved the recording at its length limit.
      app.setRecordingActive(false);

      expect(record()?.disabled).toBe(true);
    });

    it('keeps the record button usable when a recording start settles running after the microphone failed', async () => {
      const pending: { failMicrophone?: (error: unknown) => void; settleRecording?: (active: boolean) => void } = {};
      await openPractice(createTemplate(), {
        onStartPitchMonitor: (onFailure) => {
          pending.failMicrophone = onFailure;
          return Promise.resolve();
        },
        onToggleRecording: () => new Promise<boolean>((resolve) => {
          pending.settleRecording = resolve;
        })
      });
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).toBeNull());
      const record = () => root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');
      record()?.click();
      root.querySelector<HTMLButtonElement>('[data-action="confirm-start-recording"]')?.click();

      pending.failMicrophone?.(new Error('microphone track ended'));
      await vi.waitFor(() => expect(root.querySelector('[data-microphone-gate]')).not.toBeNull());
      pending.settleRecording?.(true);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(record()?.dataset.recordingActive).toBe('true');
      expect(record()?.disabled).toBe(false);
    });
  });

  it('shows practice messages and failures on the status line below the lane', async () => {
    const app = await openPractice(createTemplate());

    app.setPracticeMessage('키 −2반음 준비 중');
    expect(text('.practice-message')).toBe('키 −2반음 준비 중');
    app.setPlaybackFailure('audio-unavailable');
    expect(text('.practice-message')).toBe(playbackFailureMessage('ko', 'audio-unavailable'));
    expect(lane()?.nextElementSibling?.matches('.practice-message')).toBe(true);
  });

  describe('transport', () => {
    it('shows the range and the repetition on the section button and follows the pass', async () => {
      const app = await openPractice(createTemplate());
      const section = () => root.querySelector<HTMLButtonElement>('[data-practice-transport] [data-action="open-range-sheet"]');

      expect(section()?.querySelector('[data-transport-range]')?.textContent).toBe('0:30.0–1:00.0');
      expect(section()?.querySelector('.practice-stage')?.textContent).toBe('1/3회');
      app.setPracticePass(2, 3);
      expect(section()?.querySelector('.practice-stage')?.textContent).toBe('2/3회');
    });

    it('has no section button for a warm-up', async () => {
      await openPractice(createWarmup());

      expect(root.querySelector('[data-action="open-range-sheet"]')).toBeNull();
      expect(root.querySelector('[data-practice-transport] [data-action="toggle-playback"]')).not.toBeNull();
      expect(root.querySelector('[data-practice-transport] [data-action="toggle-recording"]')).not.toBeNull();
      expect(root.querySelector('[data-practice-transport] [data-action="open-practice-settings"]')).not.toBeNull();
    });

    it('marks the record button while a recording runs', async () => {
      const app = await openPractice(createTemplate());
      const record = () => root.querySelector<HTMLButtonElement>('[data-action="toggle-recording"]');

      expect(record()?.dataset.recordingActive).toBe('false');
      // A song's button turns the record mode on (redesign §6 "R3-1 개정: 녹음 모드").
      expect(record()?.getAttribute('aria-label')).toBe('녹음 켜기');
      app.setRecordingActive(true);
      expect(record()?.dataset.recordingActive).toBe('true');
      expect(record()?.getAttribute('aria-label')).toBe('녹음 저장');
      expect(record()?.querySelector('.transport-label')?.textContent).toBe('녹음 중');
    });
  });

  describe('rest display', () => {
    it('shows the repetition, the seconds left and the first reference note of the next pass in the lane centre', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }));
      app.setRestCountdown({ nextPass: 2, remainingMs: 2_400, totalMs: 3_000 });

      const rest = lane()?.querySelector<HTMLElement>('[data-rest-countdown]');
      expect(rest?.hidden).toBe(false);
      expect(rest?.querySelector('[data-rest-label]')?.textContent).toBe('2/3회 · 다음 시작까지 3');
      expect(rest?.querySelector('[data-rest-first-note]')?.textContent).toBe('2옥 미 · E4');

      app.setRestCountdown({ nextPass: 2, remainingMs: 800, totalMs: 3_000 });
      expect(rest?.querySelector('[data-rest-label]')?.textContent).toBe('2/3회 · 다음 시작까지 1');
      app.setRestCountdown(null);
      expect(lane()?.querySelector<HTMLElement>('[data-rest-countdown]')?.hidden).toBe(true);
    });

    it('omits the first note without a reference or with the reference hidden', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }));
      app.setShowReference(false);
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
      expect(lane()?.querySelector<HTMLElement>('[data-rest-first-note]')?.hidden).toBe(true);
      root.remove();

      root = document.createElement('div');
      document.body.append(root);
      // A tab switch shows the new tab from its top; jsdom has no scrolling.
      vi.stubGlobal('scrollTo', vi.fn());
      const plain = await openPractice(createTemplate());
      plain.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
      expect(lane()?.querySelector<HTMLElement>('[data-rest-first-note]')?.hidden).toBe(true);
    });

    it('shows the first target note of the next warm-up pass', async () => {
      const app = await openPractice(createWarmup());
      app.setRestCountdown({ nextPass: 3, remainingMs: 1_200, totalMs: 2_000, firstNote: 'D3' });

      expect(lane()?.querySelector('[data-rest-label]')?.textContent).toBe('3/3회 · 다음 시작까지 2');
      expect(lane()?.querySelector('[data-rest-first-note]')?.textContent).toBe('1옥 레 · D3');
    });

    // Redesign §5-1 R1-1 (amended 2026-11-09): a song names the first reference note from the range start of the
    // next pass, in the key that pass plays at, not the note playing now or the key the ended pass played at.
    it('names the first reference note from the next range start in the key the next pass plays at', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 30.2, midi: 64, origin: 'manual' },
        { timeSec: 31, midi: 67, origin: 'manual' },
        { timeSec: 32, midi: null, origin: 'manual' }
      ];
      const app = await openPractice(createTemplate({ referencePitches: reference, semitoneShift: 2 }), { onSemitoneChange: vi.fn() });
      app.setPlaybackState('playing');
      app.setReferenceSemitoneShift(2, 1);
      // The pass is past its first note: G4 at +2 (A4) plays now.
      app.setLivePitch(voiced(1_000, 'A4', 31.5));

      app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
      // E4 at +2.
      expect(text('[data-rest-first-note]')).toBe('2옥 파♯ · F♯4');

      // A key raised during the pass applies from the next one: E4 at +3.
      root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
      expect(text('[data-rest-first-note]')).toBe('2옥 솔 · G4');
    });

    it('names the first reference note after a range start moved during the pass', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 30, midi: 60, origin: 'manual' },
        { timeSec: 30.15, midi: null, origin: 'manual' },
        { timeSec: 30.3, midi: 64, origin: 'manual' },
        { timeSec: 32, midi: null, origin: 'manual' }
      ];
      const template = createTemplate({ referencePitches: reference });
      const app = await openPractice(template, { onPracticeRangeChange: async (_id, segment) => ({ ...template, segment }) });
      app.setPlaybackState('playing');
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
      expect(text('[data-rest-first-note]')).toBe('2옥 도 · C4');

      // The next pass starts at 0:30.2, in the gap before E4.
      root.querySelector<HTMLButtonElement>('[data-action="range-start-later"]')?.click();
      root.querySelector<HTMLButtonElement>('[data-action="range-start-later"]')?.click();
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
      expect(text('[data-rest-first-note]')).toBe('2옥 미 · E4');
    });

    // A paused rest gets no countdown updates; a key or range change still names the note the next pass starts with.
    it('names the new first note of a paused rest when the key or the range changes', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 30, midi: 60, origin: 'manual' },
        { timeSec: 30.04, midi: null, origin: 'manual' },
        { timeSec: 30.06, midi: 64, origin: 'manual' },
        { timeSec: 32, midi: null, origin: 'manual' }
      ];
      const template = createTemplate({ referencePitches: reference });
      const app = await openPractice(template, {
        onSemitoneChange: vi.fn(),
        onResetSemitone: vi.fn(),
        onPracticeRangeChange: async (_id, segment) => ({ ...template, segment })
      });
      app.setPlaybackState('playing');
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
      app.setPlaybackState('paused');
      expect(text('[data-rest-first-note]')).toBe('2옥 도 · C4');

      root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
      expect(text('[data-rest-first-note]')).toBe('2옥 도♯ · C♯4');
      root.querySelector<HTMLButtonElement>('[data-action="reset-key"]')?.click();
      expect(text('[data-rest-first-note]')).toBe('2옥 도 · C4');
      // The next pass starts at 0:30.1, where E4 is held.
      root.querySelector<HTMLButtonElement>('[data-action="range-start-later"]')?.click();
      expect(text('[data-rest-first-note]')).toBe('2옥 미 · E4');
    });

    it('names the first note of the stored range again when a range save fails in a paused rest', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 30, midi: 60, origin: 'manual' },
        { timeSec: 30.04, midi: null, origin: 'manual' },
        { timeSec: 30.06, midi: 64, origin: 'manual' },
        { timeSec: 32, midi: null, origin: 'manual' }
      ];
      const pending: { failSave?: (error: unknown) => void } = {};
      const app = await openPractice(createTemplate({ referencePitches: reference }), {
        onPracticeRangeChange: () => new Promise<never>((_resolve, reject) => {
          pending.failSave = reject;
        })
      });
      app.setPlaybackState('playing');
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
      app.setPlaybackState('paused');
      root.querySelector<HTMLButtonElement>('[data-action="range-start-later"]')?.click();
      expect(text('[data-rest-first-note]')).toBe('2옥 미 · E4');

      pending.failSave?.(new Error('storage full'));
      await vi.waitFor(() => expect(text('[data-rest-first-note]')).toBe('2옥 도 · C4'));
    });

    // An automatic analysis places its first note 48 ms after the start it analysed, so nothing is held at 0:00.
    it('names the first analysed note of a song practised from 0:00', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 0.048, midi: 57, origin: 'analysis', confidence: 0.9 },
        { timeSec: 0.096, midi: 57, origin: 'analysis', confidence: 0.9 }
      ];
      const app = await openPractice(createTemplate({ referencePitches: reference, segment: null }));
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });

      expect(lane()?.querySelector<HTMLElement>('[data-rest-first-note]')?.hidden).toBe(false);
      expect(text('[data-rest-first-note]')).toBe('1옥 라 · A3');
    });

    it('omits the first note when the next range holds no reference note', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 10, midi: 60, origin: 'manual' },
        { timeSec: 12, midi: null, origin: 'manual' },
        { timeSec: 61, midi: 64, origin: 'manual' }
      ];
      const app = await openPractice(createTemplate({ referencePitches: reference }));
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });

      expect(lane()?.querySelector<HTMLElement>('[data-rest-first-note]')?.hidden).toBe(true);
    });
  });

  describe('lane future window', () => {
    const blocks = () => Array.from(root.querySelectorAll<SVGRectElement>('[data-reference-blocks] [data-reference-block]'));
    const blockMidis = () => blocks().map((block) => Number(block.dataset.midi));
    const plot = () => {
      const tick = root.querySelector<SVGLineElement>('[data-pitch-semitone-tick]');
      const left = Number(tick?.getAttribute('x1'));
      return { left, width: Number(tick?.getAttribute('x2')) - left };
    };

    it('draws the now line at two thirds of the lane width', async () => {
      await openPractice(createTemplate({ referencePitches: REFERENCE }));
      const now = Number(root.querySelector('[data-lane-now]')?.getAttribute('x1'));

      expect((now - plot().left) / plot().width).toBeCloseTo(2 / 3, 3);
    });

    it('draws the upcoming reference notes as blocks right of the now line, following the applied key only', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }), { onSemitoneChange: vi.fn() });
      app.setLivePitch(voiced(1_000, 'E4', 30.5));
      const now = Number(root.querySelector('[data-lane-now]')?.getAttribute('x1'));

      expect(blockMidis()).toEqual([64, 67]);
      expect(Number(blocks()[0]?.getAttribute('x'))).toBeCloseTo(now, 3);

      // A queued key does not move the blocks; the applied one does.
      app.setPlaybackState('playing');
      root.querySelector<HTMLButtonElement>('[data-action="shift-up"]')?.click();
      app.setLivePitch(voiced(1_100, 'E4', 30.6));
      expect(blockMidis()).toEqual([64, 67]);
      app.setReferenceSemitoneShift(1, 1);
      app.setLivePitch(voiced(1_200, 'E4', 30.7));
      expect(blockMidis()).toEqual([65, 68]);
    });

    // Redesign §5-1 R1-1 (amended 2026-11-09): the blocks stop at the range end of the pass that plays now; a range
    // moved during the pass applies from the next one.
    it('stops the blocks at the range end of the pass that plays and follows a moved end from the next pass', async () => {
      const reference: ReferencePitchEvent[] = [
        { timeSec: 58, midi: 60, origin: 'manual' },
        { timeSec: 59, midi: 62, origin: 'manual' },
        { timeSec: 60, midi: 64, origin: 'manual' },
        { timeSec: 60.5, midi: 65, origin: 'manual' },
        { timeSec: 62, midi: null, origin: 'manual' }
      ];
      const template = createTemplate({ referencePitches: reference });
      const app = await openPractice(template, { onPracticeRangeChange: async (_id, segment) => ({ ...template, segment }) });
      app.setPlaybackState('playing');
      app.setReferenceSemitoneShift(0, 1);
      app.setLivePitch(voiced(1_000, 'C4', 58.5));
      const now = Number(root.querySelector('[data-lane-now]')?.getAttribute('x1'));
      const futureWidth = plot().left + plot().width - now;

      expect(blockMidis()).toEqual([60, 62]);
      // The range ends 1.5 s of source after the now line; the lane shows 3 s at 1 s of source per second.
      const last = blocks().at(-1);
      expect(Number(last?.getAttribute('x')) + Number(last?.getAttribute('width'))).toBeCloseTo(now + futureWidth / 2, 1);

      for (let move = 0; move < 10; move += 1) {
        root.querySelector<HTMLButtonElement>('[data-action="range-end-later"]')?.click();
      }
      expect(text('[data-practice-range-end]')).toBe('01:01.0');
      app.setLivePitch(voiced(1_100, 'C4', 58.6));
      expect(blockMidis()).toEqual([60, 62]);

      app.setReferenceSemitoneShift(0, 1);
      app.setLivePitch(voiced(1_200, 'C4', 58.6));
      expect(blockMidis()).toEqual([60, 62, 64, 65]);
    });

    it('keeps the blocks at the applied tempo while a tempo change waits for the next pass', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }), { onTempoRateChange: vi.fn() });
      app.setPlaybackState('playing');
      app.setLivePitch(voiced(1_000, 'E4', 30.5));
      const now = Number(root.querySelector('[data-lane-now]')?.getAttribute('x1'));
      const futureWidth = plot().left + plot().width - now;
      // E4 holds 0.5 s of source after the now line; the lane shows 3 s at 1 s of source per second.
      expect(Number(blocks()[0]?.getAttribute('width'))).toBeCloseTo(futureWidth / 6, 1);

      root.querySelector<HTMLButtonElement>('[data-action="tempo-down"]')?.click();
      expect(text('[data-practice-tempo]')).toBe('95%');
      app.setLivePitch(voiced(1_100, 'E4', 30.5));
      expect(Number(blocks()[0]?.getAttribute('width'))).toBeCloseTo(futureWidth / 6, 1);

      app.setReferenceSemitoneShift(0, 0.95);
      app.setLivePitch(voiced(1_200, 'E4', 30.5));
      expect(Number(blocks()[0]?.getAttribute('width'))).toBeCloseTo(futureWidth / 6 / 0.95, 1);
    });

    it('stretches the blocks at the applied tempo', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }));
      app.setLivePitch(voiced(1_000, 'E4', 30.5));
      const fullTempoWidth = Number(blocks()[0]?.getAttribute('width'));

      app.setReferenceSemitoneShift(0, 0.5);
      app.setLivePitch(voiced(1_100, 'E4', 30.5));
      expect(Number(blocks()[0]?.getAttribute('width'))).toBeCloseTo(fullTempoWidth * 2, 3);
    });

    it('draws neither blocks nor the reference line with the reference hidden', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }));
      app.setShowReference(false);
      app.setLivePitch(voiced(1_000, 'E4', 30.5));

      expect(blocks()).toHaveLength(0);
      expect(root.querySelector('[data-reference-curve] path')).toBeNull();
    });
  });

  describe('note notation on the practice screen (redesign §5-2)', () => {
    async function showEveryNote(app: LocalPracticeApp) {
      app.setLivePitch(voiced(1_000, 'E4', 30.5, { target: { midi: 64, kind: 'manual' } }));
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
    }

    function practiceText(): string {
      return root.querySelector('[data-view="practice"]')?.textContent ?? '';
    }

    it('writes every note in Korean both notation by default', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }));
      await showEveryNote(app);

      expect(text('[data-live-note]')).toBe('2옥 미 · E4');
      expect(text('[data-live-status]')).toContain('2옥 미 · E4');
      expect(text('[data-rest-first-note]')).toBe('2옥 미 · E4');
      expect(text('[data-pitch-low]')).toBe('2옥 미 · E4');
      expect(text('[data-pitch-octave-label="C4"]')).toBe('2옥 도 · C4');
      // The practice high note output writes a fixed note in the same notation: step from automatic to C5 and back below it.
      const highest = () => text('[data-pitch-viewport-highest]') ?? '';
      expect(highest()).toBe('자동');
      const noteNames: string[] = [];
      const press = (action: string) => {
        root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click();
        noteNames.push(highest());
      };
      press('viewport-highest-up');
      for (let presses = 0; presses < 30 && highest() !== '3옥 도 · C5'; presses += 1) {
        const aboveC5 = Number(/(\d)옥/.exec(highest())?.[1]) >= 4 || /^3옥 [레미파솔라시]/.test(highest());
        press(aboveC5 ? 'viewport-highest-down' : 'viewport-highest-up');
      }
      expect(highest()).toBe('3옥 도 · C5');
      expect(noteNames.every((name) => /^\d옥 \S+ · [A-G]\d$/.test(name))).toBe(true);
    });

    it('follows a notation set while practising', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }), { noteNotation: 'korean' });
      await showEveryNote(app);

      expect(text('[data-live-note]')).toBe('2옥 미');
      expect(practiceText()).not.toMatch(/[A-G]♯?-?\d/);

      app.setNoteNotation('scientific');
      await showEveryNote(app);
      expect(text('[data-live-note]')).toBe('E4');
      expect(text('[data-rest-first-note]')).toBe('E4');
      expect(text('[data-pitch-octave-label="C4"]')).toBe('C4');
      expect(practiceText()).not.toContain('옥');
    });

    it('never mixes notations in Spanish: only scientific names whatever the setting', async () => {
      const app = await openPractice(createTemplate({ referencePitches: REFERENCE }), { locale: 'es', languagePreference: 'es', noteNotation: 'korean' });
      await showEveryNote(app);

      expect(text('[data-live-note]')).toBe('E4');
      expect(text('[data-rest-first-note]')).toBe('E4');
      expect(practiceText()).not.toMatch(/[ㄱ-ㅎㅏ-ㅣ가-힣]/);
    });

    it('writes the warm-up target in the notation', async () => {
      const app = await openPractice(createWarmup(), { noteNotation: 'korean' });
      app.setWarmupTargetNote('C3');

      expect(text('[data-target-note]')).toBe('1옥 도');
    });
  });
});

// Redesign 2026-11 §5-5 "R1-3 구현 기준": the media area's A/B row sets the range edges at the engine's play
// position while the song sounds, and its handles drag the edges; both move the current range through the
// common range rules, and a refusal or a failed save shows on the practice failure line.
describe('the media area A/B taps and range handles (redesign §5-5 R1-3)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  // The engine's source position the app reads at a tap; null while nothing sounds.
  let position: number | null = 40;

  interface PendingRangeSave {
    segment: Segment | null;
    resolve(): void;
    reject(error: unknown): void;
  }

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    // A tab switch shows the new tab from its top; jsdom has no scrolling.
    vi.stubGlobal('scrollTo', vi.fn());
    position = 40;
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.useRealTimers();
  });

  async function openSong(template: PracticeTemplate = createTemplate(), options: RenderAppOptions = {}) {
    const saves: PendingRangeSave[] = [];
    const onPracticeRangeChange = vi.fn((templateId: string, segment: Segment | null) => new Promise<PracticeTemplate>((resolve, reject) => {
      saves.push({ segment, resolve: () => resolve(createTemplate({ id: templateId, segment })), reject });
    }));
    const app = renderProductionApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      onOpenTemplate: async () => template,
      onPracticeRangeChange,
      playbackSourceSec: () => position,
      ...options
    });
    apps.push(app);
    app.setTemplates([template]);
    // A song opens from Home's recent songs, a warm-up made earlier from My songs (redesign §4 R1-4).
    if (template.type === 'warmup') {
      root.querySelector<HTMLButtonElement>('[data-action="open-my-songs"]')?.click();
    }
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return { app, saves, onPracticeRangeChange };
  }

  const abButton = (edge: 'start' | 'end') => {
    const button = root.querySelector<HTMLButtonElement>(`[data-practice-media] [data-action="tap-range-${edge}"]`);
    if (!button) {
      throw new Error(`no ${edge} tap button`);
    }
    return button;
  };
  const failureLine = () => {
    const line = root.querySelector<HTMLElement>('[data-practice-failure]');
    if (!line) {
      throw new Error('no practice failure line');
    }
    return line;
  };
  const windowBox = () => root.querySelector<HTMLElement>('[data-practice-range-window]');
  const handle = (edge: 'start' | 'end') => {
    const element = root.querySelector<HTMLElement>(`[data-practice-media] [data-range-handle="${edge}"]`);
    if (!element) {
      throw new Error(`no ${edge} handle`);
    }
    return element;
  };
  const rect = (left: number, width: number, top = 0, height = 44): DOMRect => ({
    left, width, top, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({})
  } as DOMRect);
  /** Lays the range track out at 240 px from x = 0, so a pixel is 0.5 s of the 120 s song. */
  function layOutTrack(handles?: { start: [number, number]; end: [number, number] }) {
    const track = root.querySelector<HTMLElement>('[data-practice-range-track]');
    if (!track) {
      throw new Error('no range track');
    }
    track.getBoundingClientRect = () => rect(0, 240);
    if (handles) {
      handle('start').getBoundingClientRect = () => rect(handles.start[0], handles.start[1] - handles.start[0]);
      handle('end').getBoundingClientRect = () => rect(handles.end[0], handles.end[1] - handles.end[0]);
    }
  }
  function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'lostpointercapture', clientX: number, pointerId = 1, init: PointerEventInit = {}) {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 22, pointerId, isPrimary: true, ...init }));
  }
  const frame = (app: LocalPracticeApp, timestampMs: number) => app.setLivePitch(voiced(timestampMs, 'E4', position));

  describe('the A/B row', () => {
    it('puts an A and a B button of at least the control height under the range bar, labelled with the current edges', async () => {
      await openSong();

      const media = root.querySelector<HTMLElement>('[data-practice-media]');
      const track = media?.querySelector('[data-practice-range-track]');
      const row = abButton('start').parentElement;
      expect(track?.compareDocumentPosition(row as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(abButton('start').textContent).toBe('A 0:30.0');
      expect(abButton('end').textContent).toBe('B 1:00.0');
      expect(abButton('start').getAttribute('aria-label')).not.toBe('');
      expect(abButton('start').getAttribute('aria-label')).not.toBe(abButton('end').getAttribute('aria-label'));
    });

    it('enables A and B only while the song sounds: not stopped, paused, resting or waiting for a render', async () => {
      const { app } = await openSong();
      expect([abButton('start').disabled, abButton('end').disabled]).toEqual([true, true]);

      app.setPlaybackState('playing');
      expect([abButton('start').disabled, abButton('end').disabled]).toEqual([false, false]);

      app.setRestCountdown({ nextPass: 2, remainingMs: 1_500, totalMs: 2_000 });
      expect(abButton('start').disabled).toBe(true);
      app.setRestCountdown(null);
      expect(abButton('start').disabled).toBe(false);

      // A render wait: the session plays, but the engine reports no position; the next frame shows it.
      position = null;
      frame(app, 1_000);
      expect(abButton('start').disabled).toBe(true);
      position = 41;
      frame(app, 1_100);
      expect(abButton('start').disabled).toBe(false);

      app.setPlaybackState('paused');
      expect(abButton('start').disabled).toBe(true);
      app.setPlaybackState('playing');
      app.setPlaybackState('idle');
      expect(abButton('end').disabled).toBe(true);
    });

    it('sets the start at the play position rounded to 0.1 s, saves it, says it applies next pass and relabels A', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      app.setPlaybackState('playing');
      position = 40.04;

      abButton('start').click();

      expect(onPracticeRangeChange).toHaveBeenCalledOnce();
      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 40, endSec: 60, sourceDurationSec: 120 });
      expect(abButton('start').textContent).toBe('A 0:40.0');
      expect(root.querySelector('.practice-message')?.textContent).toBe(uiFeedbackMessage('en', 'queued-range'));
      expect(root.querySelector('[data-transport-range]')?.textContent).toBe('0:40.0–1:00.0');
    });

    it('rounds the play position to whole milliseconds before tenths, so 41.1496 s sets 41.2 s', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      app.setPlaybackState('playing');
      position = 41.1496;

      abButton('start').click();

      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 41.2, endSec: 60, sourceDurationSec: 120 });
    });

    it('sets the end with B and stores the whole song as no range', async () => {
      const { app, onPracticeRangeChange } = await openSong(createTemplate({ segment: { startSec: 0, endSec: 60, sourceDurationSec: 120 } }));
      app.setPlaybackState('playing');
      position = 119.98;

      abButton('end').click();

      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', null);
      expect(abButton('end').textContent).toBe('B 2:00.0');
    });

    it('moves the end to the song end when an A tap leaves less than 0.5 s before the end', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      app.setPlaybackState('playing');
      position = 59.8;

      abButton('start').click();

      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 59.8, endSec: 120, sourceDurationSec: 120 });
    });

    it('refuses a B tap that leaves less than 0.5 s and says so on the failure line, also with the sheet closed', async () => {
      const { app, onPracticeRangeChange } = await openSong(createTemplate(), { locale: 'ko', languagePreference: 'ko' });
      app.setPlaybackState('playing');
      position = 30.3;

      abButton('end').click();

      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      expect(failureLine().hidden).toBe(false);
      expect(failureLine().textContent).toBe('구간은 0.5초 이상이어야 해요');
      expect(failureLine().closest('[data-sheet]')).toBeNull();
      expect(root.querySelector<HTMLElement>('[data-sheet-layer="range"]')?.hidden).toBe(true);
      // A status update never writes over it.
      app.setPracticeMessage('Playing pass 2', true);
      expect(failureLine().textContent).toBe('구간은 0.5초 이상이어야 해요');
    });

    it('takes the 0.5 s notice off the failure line once the student changes the range', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      app.setPlaybackState('playing');
      position = 30.3;
      abButton('end').click();
      expect(failureLine().hidden).toBe(false);

      position = 45;
      abButton('start').click();

      expect(onPracticeRangeChange).toHaveBeenCalledOnce();
      expect(failureLine().hidden).toBe(true);
      expect(failureLine().textContent).toBe('');
    });

    it('does nothing for a tap the app handles while the engine reports no position, even if the button looked enabled', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      app.setPlaybackState('playing');
      expect(abButton('start').disabled).toBe(false);

      position = null;
      abButton('start').click();
      app.setRestCountdown({ nextPass: 2, remainingMs: 1_000, totalMs: 2_000 });
      abButton('end').dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      expect(abButton('start').textContent).toBe('A 0:30.0');
    });

    it('relabels A and B after a nudge and after a failed save reverts the range', async () => {
      const { app, saves } = await openSong();
      app.setPlaybackState('playing');
      position = 45;
      abButton('start').click();
      expect(abButton('start').textContent).toBe('A 0:45.0');

      saves[0]?.reject(new Error('quota'));
      await vi.waitFor(() => expect(abButton('start').textContent).toBe('A 0:30.0'));
      expect(failureLine().textContent).toBe(uiFeedbackMessage('en', 'practice-range-save-failed'));

      root.querySelector<HTMLButtonElement>('[data-action="range-end-earlier"]')?.click();
      expect(abButton('end').textContent).toBe('B 0:59.9');
    });
  });

  describe('the range handles', () => {
    it('places a start and an end handle at the range edges as shares of the song', async () => {
      await openSong();

      expect(handle('start').style.getPropertyValue('--handle-at')).toBe('25%');
      expect(handle('end').style.getPropertyValue('--handle-at')).toBe('50%');
      expect(handle('start').closest('.practice-media-track')).toBeNull();
    });

    it('previews the dragged end while it moves and saves it once, rounded to 0.1 s, when released', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120);
      pointer(handle('end'), 'pointermove', 130);
      pointer(handle('end'), 'pointermove', 140.3);
      expect(windowBox()?.style.width).toBe('33.458%');
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      pointer(handle('end'), 'pointerup', 140.3);

      expect(onPracticeRangeChange).toHaveBeenCalledOnce();
      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 30, endSec: 70.2, sourceDurationSec: 120 });
      expect(abButton('end').textContent).toBe('B 1:10.2');
      expect(handle('end').style.getPropertyValue('--handle-at')).toBe('58.5%');
    });

    it('drags while the song is stopped and keeps the start at least 0.5 s before the end', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('start'), 'pointerdown', 60);
      pointer(handle('start'), 'pointermove', 200);
      pointer(handle('start'), 'pointerup', 200);

      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 59.5, endSec: 60, sourceDurationSec: 120 });
    });

    it('stores the start limit 0.5 s before an end of 0.7 s as exactly 0.2 s', async () => {
      const { onPracticeRangeChange } = await openSong(createTemplate({ segment: { startSec: 0, endSec: 0.7, sourceDurationSec: 120 } }));
      layOutTrack();

      pointer(handle('start'), 'pointerdown', 0);
      pointer(handle('start'), 'pointermove', 200);
      pointer(handle('start'), 'pointerup', 200);

      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 0.2, endSec: 0.7, sourceDurationSec: 120 });
    });

    it('goes back to the range it started from when the drag is cancelled, and saves nothing', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120);
      pointer(handle('end'), 'pointermove', 160);
      expect(windowBox()?.style.width).toBe('41.667%');
      pointer(handle('end'), 'pointercancel', 160);

      expect(windowBox()?.style.width).toBe('25%');
      expect(handle('end').style.getPropertyValue('--handle-at')).toBe('50%');
      pointer(handle('end'), 'pointerup', 160);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('ignores the moves of another pointer and saves nothing for a release where it was pressed', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120, 1);
      pointer(handle('end'), 'pointermove', 160, 2);
      expect(windowBox()?.style.width).toBe('25%');
      pointer(handle('end'), 'pointerup', 120, 1);

      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('grabs the handle nearer to the press where the two hit areas overlap', async () => {
      const short = createTemplate({ segment: { startSec: 30, endSec: 33, sourceDurationSec: 120 } });
      const { onPracticeRangeChange } = await openSong(short);
      // The start edge is at 60 px and the end edge at 66 px; each hit area is 44 px wide around its edge.
      layOutTrack({ start: [38, 82], end: [44, 88] });

      // A press at 65 px (32.5 s) on the start handle, which is on top, is nearer to the end.
      pointer(handle('start'), 'pointerdown', 65);
      pointer(handle('start'), 'pointermove', 69);
      pointer(handle('start'), 'pointerup', 69);
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', { startSec: 30, endSec: 35, sourceDurationSec: 120 });

      // A press at 63 px (31.5 s) on the end handle is nearer to the start (now 30 s against 35 s).
      pointer(handle('end'), 'pointerdown', 63);
      pointer(handle('end'), 'pointermove', 61);
      pointer(handle('end'), 'pointerup', 61);
      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', { startSec: 29, endSec: 35, sourceDurationSec: 120 });
    });

    it('keeps the preview of a drag when a failed save reverts the range, and commits it against the reverted range', async () => {
      const { saves, onPracticeRangeChange } = await openSong();
      layOutTrack();
      root.querySelector<HTMLButtonElement>('[data-action="range-end-earlier"]')?.click();

      pointer(handle('start'), 'pointerdown', 60);
      pointer(handle('start'), 'pointermove', 80);
      saves[0]?.reject(new Error('quota'));
      await vi.waitFor(() => expect(failureLine().hidden).toBe(false));
      expect(windowBox()?.style.left).toBe('33.333%');
      pointer(handle('start'), 'pointerup', 80);

      expect(onPracticeRangeChange).toHaveBeenLastCalledWith('song-1', { startSec: 40, endSec: 60, sourceDurationSec: 120 });
    });

    it('drags while the song plays, keeps the preview through pitch frames and saves once, for the next pass', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      app.setPlaybackState('playing');
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120);
      pointer(handle('end'), 'pointermove', 140.3);
      frame(app, 1_000);
      frame(app, 1_100);
      expect(windowBox()?.style.width).toBe('33.458%');
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      pointer(handle('end'), 'pointerup', 140.3);

      expect(onPracticeRangeChange).toHaveBeenCalledOnce();
      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 30, endSec: 70.2, sourceDurationSec: 120 });
      expect(root.querySelector('.practice-message')?.textContent).toBe(uiFeedbackMessage('en', 'queued-range'));
    });

    it('ends a drag whose pointer capture is lost, going back without saving, and saves nothing for a later press', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120);
      pointer(handle('end'), 'pointermove', 160);
      pointer(handle('end'), 'lostpointercapture', 160);

      expect(windowBox()?.style.width).toBe('25%');
      expect(abButton('end').textContent).toBe('B 1:00.0');
      pointer(root, 'pointerdown', 200);
      pointer(root, 'pointerup', 200);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    // jsdom has no pointer capture; these tests give the handles one that records the element and the pointer.
    function withPointerCapture(capture: (element: HTMLElement, pointerId: number) => void, run: () => Promise<void>) {
      Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
        configurable: true,
        writable: true,
        value(this: HTMLElement, pointerId: number) { capture(this, pointerId); }
      });
      return run().finally(() => {
        Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture');
      });
    }

    it('keeps a drag across a redraw of the screen, drawing its preview, and saves it once on release', async () => {
      const { app, onPracticeRangeChange } = await openSong();
      layOutTrack();
      const dragged = handle('end');

      pointer(dragged, 'pointerdown', 120);
      pointer(dragged, 'pointermove', 160);
      app.setNoteNotation('korean');
      expect(handle('end')).not.toBe(dragged);
      expect(windowBox()?.style.width).toBe('41.667%');
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
      layOutTrack();
      pointer(handle('end'), 'pointermove', 170);
      pointer(handle('end'), 'pointerup', 170);

      expect(onPracticeRangeChange).toHaveBeenCalledOnce();
      expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 30, endSec: 85, sourceDurationSec: 120 });
    });

    it('gives the pointer of a drag to the new handle after a redraw, so the old handle losing it ends nothing', async () => {
      const captures: Array<[HTMLElement, number]> = [];
      await withPointerCapture((element, pointerId) => captures.push([element, pointerId]), async () => {
        const { app, onPracticeRangeChange } = await openSong();
        layOutTrack();
        const dragged = handle('end');

        pointer(dragged, 'pointerdown', 120, 7);
        pointer(dragged, 'pointermove', 160, 7);
        app.setNoteNotation('korean');
        pointer(dragged, 'lostpointercapture', 160, 7);

        expect(captures).toEqual([[dragged, 7], [handle('end'), 7]]);
        expect(windowBox()?.style.width).toBe('41.667%');
        pointer(handle('end'), 'pointerup', 160, 7);
        expect(onPracticeRangeChange).toHaveBeenCalledOnce();
        expect(onPracticeRangeChange).toHaveBeenCalledWith('song-1', { startSec: 30, endSec: 80, sourceDurationSec: 120 });
      });
    });

    it('ends a drag without saving when the new handle cannot take its pointer after a redraw', async () => {
      // The browser no longer has the pointer, as after a release the page never saw.
      let captureRefused = false;
      await withPointerCapture(() => {
        if (captureRefused) {
          throw new DOMException('No active pointer with the given id is found.', 'NotFoundError');
        }
      }, async () => {
        const { app, onPracticeRangeChange } = await openSong();
        layOutTrack();

        pointer(handle('end'), 'pointerdown', 120);
        pointer(handle('end'), 'pointermove', 160);
        captureRefused = true;
        app.setNoteNotation('korean');

        expect(windowBox()?.style.width).toBe('25%');
        pointer(handle('end'), 'pointermove', 170);
        pointer(handle('end'), 'pointerup', 170);
        expect(onPracticeRangeChange).not.toHaveBeenCalled();
      });
    });

    it('ends a drag without saving when Practice is left during it', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120);
      pointer(handle('end'), 'pointermove', 160);
      root.querySelector<HTMLButtonElement>('[data-action="open-library"]')?.click();
      await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).toBeNull());
      pointer(root, 'pointerup', 170);

      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('ends a mouse drag when a move arrives with no button pressed, a release the page never saw', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120, 1, { pointerType: 'mouse', buttons: 1 });
      pointer(handle('end'), 'pointermove', 160, 1, { pointerType: 'mouse', buttons: 1 });
      expect(windowBox()?.style.width).toBe('41.667%');
      pointer(root, 'pointermove', 180, 1, { pointerType: 'mouse', buttons: 0 });

      expect(windowBox()?.style.width).toBe('25%');
      pointer(root, 'pointerdown', 200, 1, { pointerType: 'mouse', buttons: 1 });
      pointer(root, 'pointerup', 200, 1, { pointerType: 'mouse', buttons: 0 });
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('ends a drag when its pointer is pressed again elsewhere, and saves nothing for that press', async () => {
      const { onPracticeRangeChange } = await openSong();
      layOutTrack();

      pointer(handle('end'), 'pointerdown', 120);
      pointer(handle('end'), 'pointermove', 160);
      pointer(root, 'pointerdown', 200);

      expect(windowBox()?.style.width).toBe('25%');
      pointer(root, 'pointerup', 200);
      expect(onPracticeRangeChange).not.toHaveBeenCalled();
    });

    it('lets the handles take no touch scrolling and gives them a 44 px hit area that stays inside the media area', async () => {
      const { readFile } = await import('node:fs/promises');
      // Node's URL: jsdom's URL is no file URL for readFile.
      const { URL: NodeURL } = await import('node:url');
      const css = await readFile(new NodeURL('../../src/styles.css', import.meta.url), 'utf8');
      const rule = /\.practice-range-handle\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';

      expect(rule).toMatch(/touch-action:\s*none/);
      expect(rule).toMatch(/inline-size:\s*2\.75rem/);
      expect(rule).toMatch(/block-size:\s*2\.75rem/);
      expect(rule).toMatch(/clamp\(/);
    });
  });
});

// Redesign 2026-11 §7 "R2-1 구현 기준": a YouTube song's Practice has the player's place in its media area, a range bar
// without a waveform once the length is known, S4a without a key or a reference to make again, the panel of a video
// that cannot play, and a player the app keeps across every render of the page.
describe('the practice screen of a YouTube song (redesign §7 R2-1)', () => {
  const VIDEO = 'dQw4w9WgXcQ';
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
  });

  function youtubeSong(overrides: Partial<PracticeTemplate> = {}, source: { title?: string; durationSec?: number } = {}): PracticeTemplate {
    return {
      id: 'yt-1',
      name: 'Song Title',
      type: 'song',
      source: { kind: 'youtube', videoId: VIDEO, title: source.title ?? 'Song Title (Official MV)', durationSec: source.durationSec ?? 0, blobKey: null },
      segment: null,
      semitoneShift: 0,
      tempoRate: 1,
      loopCount: 3,
      restSeconds: 2,
      referencePitches: [],
      createdAt: 1,
      updatedAt: 1,
      ...overrides
    };
  }

  async function openYouTube(template: PracticeTemplate, options: RenderAppOptions = {}) {
    const mounts: Array<{ host: HTMLElement; videoId: string; title: string }> = [];
    const onYouTubePlayerUnmount = vi.fn();
    const app = renderProductionApp(root, {
      locale: 'en',
      languagePreference: 'en',
      onStartPitchMonitor: () => undefined,
      onOpenTemplate: async () => template,
      onYouTubePlayerMount: (host, videoId, title) => {
        // The adapter puts its iframe in the host, as the real one does.
        const iframe = document.createElement('iframe');
        iframe.dataset.youtubePlayer = '';
        host.replaceChildren(iframe);
        mounts.push({ host, videoId, title });
      },
      onYouTubePlayerUnmount,
      ...options
    });
    apps.push(app);
    app.setTemplates([template]);
    root.querySelector<HTMLButtonElement>(`[data-action="open-template"][data-template-id="${template.id}"]`)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());
    return { app, mounts, onYouTubePlayerUnmount };
  }

  const host = () => root.querySelector<HTMLElement>('[data-youtube-player-host]');
  const iframe = () => root.querySelector<HTMLIFrameElement>('[data-youtube-player-host] iframe');
  const element = <T extends Element = HTMLElement>(selector: string) => {
    const found = root.querySelector<T>(selector);
    if (!found) {
      throw new Error(`${selector} is not rendered`);
    }
    return found;
  };

  it('lays the player once over the media area, without a waveform, and hints that playing lets a range be chosen', async () => {
    const { mounts } = await openYouTube(youtubeSong());

    expect(mounts).toHaveLength(1);
    expect(mounts[0]).toMatchObject({ videoId: VIDEO, title: 'YouTube player' });
    // The host lies beside the page, never inside the markup a render replaces.
    expect(host()?.parentElement).toBe(root);
    expect(element('[data-view="practice"]').contains(host())).toBe(false);
    expect(element('[data-view="practice"]').hasAttribute('data-youtube-player')).toBe(true);
    const media = element('[data-practice-media]');
    expect(media.querySelector('[data-youtube-slot]')).not.toBeNull();
    expect(media.querySelector('[data-practice-waveform]')).toBeNull();
    // Until the player told the length only the whole song plays: no range bar, A/B or range sheet.
    expect(media.querySelector('[data-youtube-range-hint]')?.textContent).toBe('Play it to choose a section.');
    expect(media.querySelector('[data-practice-range-track]')).toBeNull();
    expect(root.querySelector('[data-action="tap-range-start"]')).toBeNull();
    expect(root.querySelector('[data-sheet="range"]')).toBeNull();
    expect(element<HTMLButtonElement>('[data-action="open-range-sheet"]').disabled).toBe(true);
    // Only the lane scrolls on a short screen.
    expect(element('[data-practice-lane-scroll]').querySelector('[data-practice-lane]')).not.toBeNull();
  });

  it('offers the range once the player told the length, and shows a read title in place of the placeholder', async () => {
    const song = youtubeSong({ name: 'YouTube video' }, { title: '' });
    const { app, mounts } = await openYouTube(song);
    const shownHost = host();

    app.updatePracticeSong({ ...song, name: 'Read Title', source: { kind: 'youtube', videoId: VIDEO, title: 'Read Title', durationSec: 200, blobKey: null } });

    expect(element('[data-practice-title]').textContent).toBe('Read Title');
    expect(root.querySelector('[data-youtube-range-hint]')).toBeNull();
    expect(root.querySelector('[data-practice-range-track]')).not.toBeNull();
    expect(root.querySelector('[data-action="tap-range-start"]')).not.toBeNull();
    expect(root.querySelector('[data-sheet="range"]')).not.toBeNull();
    expect(element('[data-transport-range]').textContent).toBe('0:00.0–3:20.0');
    // The redraw keeps the player.
    expect(host()).toBe(shownHost);
    expect(mounts).toHaveLength(1);
  });

  it('keeps the same player iframe through a microphone result, an S4a change, a new run and a playback failure', async () => {
    let microphoneReady: () => void = () => undefined;
    const { app, mounts, onYouTubePlayerUnmount } = await openYouTube(youtubeSong({}, { durationSec: 200 }), {
      onStartPitchMonitor: () => new Promise<void>((resolve) => {
        microphoneReady = resolve;
      })
    });
    const shownIframe = iframe();
    expect(shownIframe).not.toBeNull();
    const renders: string[] = [];
    // Each trigger below redraws the page: the practice screen element is a new one after it.
    const redrawn = (label: string) => {
      const screen = root.querySelector('[data-practice-screen]');
      return () => {
        if (root.querySelector('[data-practice-screen]') !== screen) {
          renders.push(label);
        }
      };
    };

    let check = redrawn('microphone');
    microphoneReady();
    await vi.waitFor(() => expect(element<HTMLButtonElement>('[data-action="toggle-playback"]').disabled).toBe(false));
    check();
    check = redrawn('reference display');
    element('[data-action="open-practice-settings"]').click();
    element('[data-action="toggle-reference-display"]').click();
    check();
    element('[data-sheet="practice-settings"] [data-action="close-sheet"]').click();
    check = redrawn('new run');
    app.setPlaybackState('playing');
    app.setPlaybackState('idle');
    app.setPlaybackState('playing');
    check();
    check = redrawn('capability');
    app.setPitchShiftCapability({ enabled: false, reason: 'render-failed', standardPlaybackEnabled: true });
    check();

    expect(renders).toEqual(['microphone', 'reference display', 'new run', 'capability']);
    expect(iframe()).toBe(shownIframe);
    expect(shownIframe?.isConnected).toBe(true);
    expect(mounts).toHaveLength(1);
    expect(onYouTubePlayerUnmount).not.toHaveBeenCalled();
  });

  it('removes the player when Practice is left, and a later status changes nothing', async () => {
    const { app, onYouTubePlayerUnmount } = await openYouTube(youtubeSong());

    element('[data-action="open-library"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).toBeNull());

    expect(onYouTubePlayerUnmount).toHaveBeenCalledOnce();
    expect(host()).toBeNull();
    app.setYouTubePlayerStatus('blocked', []);
    expect(root.querySelector('[data-youtube-panel]')).toBeNull();
  });

  it('shows a status told after Practice was left on no later YouTube song', async () => {
    const first = youtubeSong({ id: 'yt-1' });
    const second = youtubeSong({ id: 'yt-2', name: 'Other Song' }, { title: 'Other Song' });
    second.source = { ...second.source, kind: 'youtube', videoId: 'AAAAAAAAAAA' } as typeof second.source;
    let opening = first;
    const { app, mounts } = await openYouTube(first, { onOpenTemplate: async () => opening });
    app.setTemplates([first, second]);
    element('[data-action="open-library"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).toBeNull());

    app.setYouTubePlayerStatus('blocked', []);
    opening = second;
    app.setTemplates([first, second]);
    root.querySelector<HTMLButtonElement>('[data-action="open-template"][data-template-id="yt-2"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-view="practice"]')).not.toBeNull());

    expect(root.querySelector('[data-youtube-panel]')).toBeNull();
    expect(mounts.at(-1)?.videoId).toBe('AAAAAAAAAAA');
  });

  it('gives S4a a key hint in place of the key row, only the tempos the player offers, and no reference to make again', async () => {
    const onTempoRateChange = vi.fn(() => youtubeSong({ tempoRate: 0.75 }));
    const { app } = await openYouTube(youtubeSong(), { onTempoRateChange });
    element('[data-action="open-practice-settings"]').click();
    const sheet = () => element('[data-sheet="practice-settings"]');

    expect(sheet().querySelector('[data-youtube-key-hint]')?.textContent).toBe('To change the key, practise with your own file.');
    expect(sheet().querySelector('[data-action="shift-up"]')).toBeNull();
    expect(sheet().querySelector('[data-action="tempo-down"]')).toBeNull();
    expect(sheet().querySelector('[data-action="rerun-reference-analysis"]')).toBeNull();
    // Until the player is ready only the tempo in use shows, and takes no press.
    expect(Array.from(sheet().querySelectorAll<HTMLButtonElement>('[data-action="set-tempo-rate"]')).map((choice) => [choice.textContent, choice.disabled])).toEqual([['100%', true]]);

    app.setYouTubePlayerStatus('ready', [0.5, 0.75, 1]);
    const choices = () => Array.from(sheet().querySelectorAll<HTMLButtonElement>('[data-action="set-tempo-rate"]'));
    expect(choices().map((choice) => [choice.textContent, choice.getAttribute('aria-pressed')])).toEqual([['50%', 'false'], ['75%', 'false'], ['100%', 'true']]);
    choices()[1]?.click();

    expect(onTempoRateChange).toHaveBeenCalledExactlyOnceWith(0.75);
    expect(choices().map((choice) => choice.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    // The sheet stays open over the page, with the focus where it was.
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="practice-settings"]')?.hidden).toBe(false);
  });

  it('opens a saved tempo the player does not offer at 100%', async () => {
    const { app } = await openYouTube(youtubeSong({ tempoRate: 0.6 }));
    app.setYouTubePlayerStatus('ready', [0.5, 0.75, 1]);

    const pressed = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="set-tempo-rate"][aria-pressed="true"]')).map((choice) => choice.textContent);
    expect(pressed).toEqual(['100%']);
  });

  it.each([
    ['blocked', 'The uploader blocked playback of this video in other apps. Most official karaoke channels do.'],
    ['removed', 'This video was deleted or is private.'],
    ['failed', 'This video could not be played.']
  ] as const)('shows why a %s video does not play in place of the player, with the MR search and the other ways to practise', async (status, message) => {
    const { app } = await openYouTube(youtubeSong());

    app.setYouTubePlayerStatus(status, []);

    const panel = element(`[data-youtube-panel="${status}"]`);
    expect(panel.querySelector('.youtube-panel-message')?.textContent).toBe(message);
    expect(panel.querySelector<HTMLAnchorElement>('[data-youtube-search]')?.href).toBe('https://www.youtube.com/results?search_query=Song%20Title%20MR');
    expect(panel.querySelector<HTMLAnchorElement>('[data-youtube-search]')?.target).toBe('_blank');
    expect(Array.from(panel.querySelectorAll<HTMLButtonElement>('button')).map((button) => button.dataset.action)).toEqual(['open-add-song-sheet', 'pick-song-file']);
    expect(host()?.hidden).toBe(true);
    expect(element<HTMLButtonElement>('[data-action="toggle-playback"]').disabled).toBe(true);
  });

  it('asks to paste the link again in place of the MR search when the title was never read', async () => {
    const { app } = await openYouTube(youtubeSong({ name: 'YouTube video' }, { title: '' }));

    app.setYouTubePlayerStatus('blocked', []);

    expect(root.querySelector('[data-youtube-search]')).toBeNull();
    expect(root.querySelector('[data-youtube-repaste-hint]')?.textContent).toBe('The video title could not be read. Try pasting the link again.');
  });

  it('offers a retry when YouTube could not be reached, and shows the player again while it loads', async () => {
    const onRetryYouTubePlayer = vi.fn();
    const { app, mounts } = await openYouTube(youtubeSong(), { onRetryYouTubePlayer });
    app.setYouTubePlayerStatus('unreachable', []);

    expect(element('[data-youtube-panel="unreachable"] .youtube-panel-message').textContent).toBe('Could not connect to YouTube.');
    expect(root.querySelector('[data-youtube-search]')).toBeNull();
    element('[data-action="retry-youtube-player"]').click();
    expect(onRetryYouTubePlayer).toHaveBeenCalledOnce();
    app.setYouTubePlayerStatus('loading', []);

    expect(root.querySelector('[data-youtube-panel]')).toBeNull();
    expect(host()?.hidden).toBe(false);
    expect(mounts).toHaveLength(1);
  });

  it('opens the add-song sheet over Practice from the panel, reported as an overlay and closed by back', async () => {
    const overlay: boolean[] = [];
    const { app } = await openYouTube(youtubeSong(), { onOverlayOpenChange: (open) => overlay.push(open) });
    app.setYouTubePlayerStatus('blocked', []);

    element('[data-youtube-panel] [data-action="open-add-song-sheet"]').click();

    expect(root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden).toBe(false);
    expect(element('[data-practice-screen]').hasAttribute('inert')).toBe(true);
    expect(root.ownerDocument.activeElement?.closest('[data-sheet="add-song"]')).not.toBeNull();
    expect(app.handleBack()).toBe('handled');
    expect(root.querySelector<HTMLElement>('[data-sheet-layer="add-song"]')?.hidden).toBe(true);
    expect(root.ownerDocument.activeElement?.getAttribute('data-action')).toBe('open-add-song-sheet');
    expect(overlay).toEqual([true, false]);
  });

  it('opens the add-song sheet over Practice afresh each time: no copied video, link or line of the last open', async () => {
    const reads = [`https://youtu.be/${VIDEO}`, null];
    const { app } = await openYouTube(youtubeSong(), { onReadClipboardText: async () => reads.shift() ?? null, onAddYouTubeSong: async () => null });
    app.setYouTubePlayerStatus('blocked', []);
    const sheet = () => element<HTMLElement>('[data-sheet="add-song"]');

    element('[data-youtube-panel] [data-action="open-add-song-sheet"]').click();
    await vi.waitFor(() => expect(sheet().querySelector('[data-action="open-copied-youtube-link"]')).not.toBeNull());
    const input = sheet().querySelector<HTMLInputElement>('input[name="youtube-link"]');
    if (!input) {
      throw new Error('the link field is missing');
    }
    input.value = 'not a link';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    element('[data-sheet="add-song"] [data-action="open-youtube-link"]').click();
    expect(element('[data-youtube-link-message]').textContent).not.toBe('');
    expect(app.handleBack()).toBe('handled');

    element('[data-youtube-panel] [data-action="open-add-song-sheet"]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sheet().querySelector('[data-action="open-copied-youtube-link"]')).toBeNull();
    expect(sheet().querySelector<HTMLInputElement>('input[name="youtube-link"]')?.value).toBe('');
    expect(element('[data-youtube-link-message]').textContent).toBe('');
  });

  it('shows no copied video in Practice when the clipboard answers after the sheet closed, or for an earlier open', async () => {
    const reads: Array<(text: string | null) => void> = [];
    const { app } = await openYouTube(youtubeSong(), { onReadClipboardText: () => new Promise((resolve) => reads.push(resolve)) });
    app.setYouTubePlayerStatus('blocked', []);
    const copied = () => root.querySelectorAll('[data-sheet="add-song"] [data-action="open-copied-youtube-link"]');

    element('[data-youtube-panel] [data-action="open-add-song-sheet"]').click();
    expect(app.handleBack()).toBe('handled');
    reads[0](`https://youtu.be/${VIDEO}`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(copied()).toHaveLength(0);

    element('[data-youtube-panel] [data-action="open-add-song-sheet"]').click();
    expect(app.handleBack()).toBe('handled');
    element('[data-youtube-panel] [data-action="open-add-song-sheet"]').click();
    reads[1](`https://youtu.be/${VIDEO}`);
    reads[2](`https://youtu.be/${VIDEO}`);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Only the read of this open shows its copied video.
    expect(copied()).toHaveLength(1);
  });

  it('makes the player take no press while S4a or the recording check is open', async () => {
    const { app } = await openYouTube(youtubeSong());
    app.setYouTubePlayerStatus('ready', [1]);

    element('[data-action="open-practice-settings"]').click();
    expect(host()?.hasAttribute('inert')).toBe(true);
    expect(host()?.hidden).toBe(false);
    element('[data-sheet="practice-settings"] [data-action="close-sheet"]').click();
    expect(host()?.hasAttribute('inert')).toBe(false);
    element('[data-action="toggle-recording"]').click();
    expect(root.querySelector('.confirm-dialog')).not.toBeNull();
    expect(host()?.hasAttribute('inert')).toBe(true);
  });
});
