// @vitest-environment jsdom

import { Blob as NodeBlob } from 'node:buffer';
import { decimatePitchSamples, type DetectedPitch } from '../src/audio/pitch';
import { playbackFailureMessage, practiceRuntimeMessage, recordingRecoveryMessage, uiFeedbackMessage } from '../src/i18n/catalog';
import type { ActiveLocalRecording, StartRecordingOptions } from '../src/media/recording';
import type { AppSettings, LocalPracticeStore, LocalRecording, PracticeTemplate } from '../src/storage/local-store';

// The bootstrap wiring of src/main.ts, imported for real with the browser
// media, audio and service-worker ports replaced (Failure visibility 1, 2
// and 4, Localized interface contract 2): what the student sees through the
// real app, the real wiring factories and a real local store.

const INTERNAL_ERROR_TEXT = 'IndexedDB internal detail';

interface FakePitchMonitor {
  /** Every tuning offset this monitor was given, starting with the one it was created with. */
  offsets: number[];
  starts: number;
  stops: number;
  /** The frame callback main.ts started this monitor with. */
  onPitch: ((pitch: DetectedPitch) => void) | null;
}

const harness = vi.hoisted(() => ({
  stored: null as AppSettings | null,
  templates: [] as PracticeTemplate[],
  drafts: [] as string[],
  /** Finalized recordings the store holds, listed in Settings. */
  finals: [] as string[],
  /** Each recovery-list load takes the next outcome; once empty, it loads. */
  recoverableListOutcomes: [] as Array<'fail' | 'load'>,
  recoverableListCalls: 0,
  failSettingsSaves: false,
  monitors: [] as FakePitchMonitor[],
  recordingStarts: [] as StartRecordingOptions[],
  stopRecording: null as (() => Promise<LocalRecording>) | null,
  /** How often a frame target was resolved. */
  frameTargetCalls: 0,
  /** Song audio engines main.ts created; a test moves their playback position. */
  audioEngines: [] as Array<{ playbackPositionSec: number | null }>,
  /** The range of every song pass main.ts asked the audio engine to play. */
  playedSegments: [] as unknown[],
  failSegmentSaves: false,
  /** While set, a practice range save waits for it before it reaches the store. */
  segmentSaveGate: null as Promise<void> | null,
  /** How often main.ts stopped the warm-up engine, and stopped it for the background. */
  warmupStops: 0,
  warmupBackgroundStops: 0,
  /** While set, a background stop of the warm-up throws. */
  failWarmupBackgroundStop: false,
  /** How often main.ts stopped the song audio engine. */
  songStops: 0,
  /** The pass-end callback of every song pass played; calling one ends that pass. */
  songPassEnds: [] as Array<() => void>,
  /** While set, pausing the song audio engine throws. */
  failSongPause: false
}));

vi.mock('../src/styles.css', () => ({}));
vi.mock('../src/practice/target-pitch', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/practice/target-pitch')>();
  return {
    ...original,
    resolveFrameTarget: (...args: Parameters<typeof original.resolveFrameTarget>) => {
      harness.frameTargetCalls += 1;
      return original.resolveFrameTarget(...args);
    }
  };
});
vi.mock('../src/pwa', () => ({ registerPwa: async () => undefined }));
vi.mock('../src/audio/engine', () => ({
  LocalAudioEngine: class {
    playbackPositionSec: number | null = 0;
    constructor() {
      harness.audioEngines.push(this);
    }
    getPitchShiftCapability() {
      return { enabled: true, reason: null };
    }
    async preflightPitchShift() {
      return { enabled: true, reason: null };
    }
    async load() {
      return undefined;
    }
    unload() {
      return undefined;
    }
    // A started pass keeps playing until the test ends; it never reports its end.
    async play(request: { segment: unknown; onEnded: () => void }) {
      harness.playedSegments.push(request.segment);
      harness.songPassEnds.push(request.onEnded);
      return undefined;
    }
    async pause() {
      if (harness.failSongPause) {
        throw new Error(INTERNAL_ERROR_TEXT);
      }
    }
    stop() {
      harness.songStops += 1;
    }
  }
}));
vi.mock('../src/audio/warmup-engine', () => ({
  WarmupAudioEngine: class {
    async play() {
      return undefined;
    }
    stop() {
      harness.warmupStops += 1;
    }
    stopForBackground() {
      harness.warmupBackgroundStops += 1;
      if (harness.failWarmupBackgroundStop) {
        throw new Error(INTERNAL_ERROR_TEXT);
      }
    }
  }
}));
vi.mock('../src/audio/live-pitch-monitor', () => ({
  LivePitchMonitor: class implements FakePitchMonitor {
    offsets: number[];
    starts = 0;
    stops = 0;
    onPitch: ((pitch: DetectedPitch) => void) | null = null;
    constructor(options: { tuningOffsetCents: number }) {
      this.offsets = [options.tuningOffsetCents];
      harness.monitors.push(this);
    }
    setTuningOffsetCents(cents: number) {
      this.offsets.push(cents);
    }
    async start(onPitch: (pitch: DetectedPitch) => void) {
      this.starts += 1;
      this.onPitch = onPitch;
    }
    async stop() {
      this.stops += 1;
    }
  }
}));
vi.mock('../src/media/export', () => ({ createWebExportPort: () => ({}), exportLocalRecording: async () => 'downloaded' }));
vi.mock('../src/media/recording', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/media/recording')>();
  return {
    ...original,
    startLocalRecording: async (options: StartRecordingOptions): Promise<ActiveLocalRecording> => {
      harness.recordingStarts.push(options);
      return {
        hasVideo: false,
        stop: () => {
          if (!harness.stopRecording) {
            throw new Error('the test did not set how the recorder stops');
          }
          return harness.stopRecording();
        }
      };
    }
  };
});
vi.mock('../src/storage/local-store', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/storage/local-store')>();
  return {
    ...original,
    LocalPracticeStore: {
      open: async (): Promise<LocalPracticeStore> => {
        const real = await original.LocalPracticeStore.open(`main-bootstrap-${crypto.randomUUID()}`);
        if (harness.stored) {
          await real.saveAppSettings(harness.stored);
        }
        for (const template of harness.templates) {
          await real.saveTemplate(template, template.type === 'song' ? new Blob(['song'], { type: 'audio/mpeg' }) : undefined);
        }
        for (const id of harness.drafts) {
          await real.startRecordingDraft({ id, templateId: 'w1', mimeType: 'audio/webm', hasVideo: false, width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1 });
          await real.appendRecordingChunk(id, new Blob(['take'], { type: 'audio/webm' }));
        }
        for (const id of harness.finals) {
          await real.startRecordingDraft({ id, templateId: 'w1', mimeType: 'audio/webm', hasVideo: false, width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 1_000, createdAt: 1 });
          await real.appendRecordingChunk(id, new Blob([`saved ${id}`], { type: 'audio/webm' }));
          await real.finalizeRecording(id, 1_000);
        }
        // Only the reads and writes a test makes fail are replaced; everything else is the real store.
        return Object.assign(Object.create(real) as LocalPracticeStore, {
          listRecoverableRecordings: async () => {
            harness.recoverableListCalls += 1;
            if (harness.recoverableListOutcomes.shift() === 'fail') {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.listRecoverableRecordings();
          },
          saveAppSettings: async (settings: AppSettings) => {
            if (harness.failSettingsSaves) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.saveAppSettings(settings);
          },
          updateTemplateSegment: async (...args: Parameters<LocalPracticeStore['updateTemplateSegment']>) => {
            if (harness.segmentSaveGate) {
              await harness.segmentSaveGate;
            }
            if (harness.failSegmentSaves) {
              throw new Error(INTERNAL_ERROR_TEXT);
            }
            return real.updateTemplateSegment(...args);
          }
        });
      }
    }
  };
});

function storedSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return { id: 'app-settings', theme: 'light', language: 'en', adConsent: 'declined', microphoneCalibrationCents: 0, ...overrides };
}

function warmupTemplate(): PracticeTemplate {
  return {
    id: 'w1',
    name: 'Morning scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    semitoneShift: 0,
    loopCount: 2,
    restSeconds: 2,
    warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'G4', stepDegrees: 2, direction: 'up', bpm: 90, passes: 2 },
    createdAt: 10,
    updatedAt: 10
  };
}

function songTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 's1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 30, sizeBytes: 4, decodeStatus: 'ready', blobKey: 's1:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 1,
    restSeconds: 0,
    tempoRate: 1,
    referencePitches: [{ timeSec: 0, midi: 69, origin: 'analysis', confidence: 0.9 }],
    createdAt: 11,
    updatedAt: 11,
    ...overrides
  };
}

async function settle(rounds = 10): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function appRoot(): HTMLElement {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) {
    throw new Error('no #app root');
  }
  return root;
}

function currentView(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
}

function click(root: HTMLElement, selector: string): void {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`nothing matches ${selector}`);
  }
  element.click();
}

function practiceMessage(root: HTMLElement): string | null | undefined {
  return root.querySelector('.practice-message')?.textContent;
}

/** Runs src/main.ts against a fresh store and resolves once its first recovery-list load settled. */
async function boot(): Promise<HTMLElement> {
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';
  await import('../src/main');
  const root = appRoot();
  await vi.waitFor(() => expect(harness.recoverableListCalls).toBe(1));
  await settle();
  return root;
}

async function openSettings(root: HTMLElement): Promise<void> {
  click(root, '[data-action="open-settings"]');
  await vi.waitFor(() => expect(currentView(root)).toBe('settings'));
}

async function chooseLanguage(root: HTMLElement, language: string): Promise<void> {
  await openSettings(root);
  click(root, `[data-language-option="${language}"]`);
  await settle();
  click(root, '[data-action="open-library"]');
  await vi.waitFor(() => expect(currentView(root)).toBe('home'));
}

async function openPractice(root: HTMLElement): Promise<void> {
  click(root, '[data-action="open-template"][data-template-id="w1"]');
  await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
}

async function startRecording(root: HTMLElement): Promise<void> {
  await openPractice(root);
  click(root, '[data-action="toggle-recording"]');
  click(root, '[data-action="confirm-start-recording"]');
  await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
  await settle();
}

/** The browser reports less free space than a recording needs. */
function stubLowStorage(): void {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { estimate: async () => ({ quota: 1_024, usage: 0 }) }
  });
}

function startedMonitor(): FakePitchMonitor {
  const started = harness.monitors.filter((monitor) => monitor.starts > 0);
  if (started.length !== 1) {
    throw new Error(`expected one started pitch monitor, found ${started.length}`);
  }
  return started[0];
}

let visibilityListeners: EventListenerOrEventListenerObject[] = [];
let addDocumentListener: { mockRestore(): void } | null = null;

beforeEach(() => {
  harness.stored = storedSettings();
  harness.templates = [warmupTemplate()];
  harness.drafts = [];
  harness.finals = [];
  harness.recoverableListOutcomes = [];
  harness.recoverableListCalls = 0;
  harness.failSettingsSaves = false;
  harness.monitors = [];
  harness.recordingStarts = [];
  harness.stopRecording = null;
  harness.frameTargetCalls = 0;
  harness.audioEngines = [];
  harness.playedSegments = [];
  harness.failSegmentSaves = false;
  harness.segmentSaveGate = null;
  harness.warmupStops = 0;
  harness.warmupBackgroundStops = 0;
  harness.failWarmupBackgroundStop = false;
  harness.songStops = 0;
  harness.songPassEnds = [];
  harness.failSongPause = false;
  document.documentElement.removeAttribute('lang');
  visibilityListeners = [];
  addDocumentListener = vi.spyOn(document, 'addEventListener').mockImplementation(function record(this: Document, ...args: Parameters<Document['addEventListener']>) {
    if (args[0] === 'visibilitychange') {
      visibilityListeners.push(args[1]);
    }
    EventTarget.prototype.addEventListener.apply(this, args);
  });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage');
  document.body.innerHTML = '';
  // Each boot installs main.ts's background listener on the shared jsdom document; a later test never hears an earlier app.
  addDocumentListener?.mockRestore();
  for (const listener of visibilityListeners) {
    document.removeEventListener('visibilitychange', listener);
  }
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('main.ts: the first recovery-list load (Failure visibility 4)', () => {
  it('shows the startup failure screen instead of Home when the first load fails', async () => {
    harness.recoverableListOutcomes = ['fail'];
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    await import('../src/main');
    const root = appRoot();

    await vi.waitFor(() => expect(root.querySelector('[data-boot-error]')).not.toBeNull());

    expect(root.querySelector('[data-view]')).toBeNull();
    expect(root.querySelector('[data-action="retry-bootstrap"]')).not.toBeNull();
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('shows Home with the loaded list when the first load succeeds', async () => {
    harness.drafts = ['r1'];

    const root = await boot();

    expect(currentView(root)).toBe('home');
    expect(root.querySelector('[data-boot-error]')).toBeNull();
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r1"]')).not.toBeNull();
    expect(root.querySelector('[data-recovery-unavailable]')).toBeNull();
  });
});

describe('main.ts: the recovery handlers on Home (Failure visibility 4)', () => {
  it('says the list is stale after a discard whose refresh fails, and entering Home again reloads it', async () => {
    harness.drafts = ['r1', 'r2'];
    const root = await boot();
    harness.recoverableListOutcomes = ['fail'];

    click(root, '[data-action="discard-recoverable-recording"][data-recording-id="r1"]');
    await vi.waitFor(() => expect(root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'recording-discard-list-stale')));
    expect(root.querySelector('[data-recovery-unavailable]')?.textContent).toContain(uiFeedbackMessage('en', 'recovery-list-failed'));
    expect(harness.recoverableListCalls).toBe(2);

    await openSettings(root);
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(harness.recoverableListCalls).toBe(3));
    await settle();

    expect(currentView(root)).toBe('home');
    expect(root.querySelector('[data-recovery-unavailable]')).toBeNull();
    expect(root.querySelector('.home-message')?.textContent).toBe('');
    expect(root.querySelector('[data-recording-id="r1"]')).toBeNull();
    expect(root.querySelector('[data-action="recover-recording"][data-recording-id="r2"]')).not.toBeNull();
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });
});

describe('main.ts: a recording whose stop fails (Failure visibility 1)', () => {
  it('shows the English recovery guidance on Practice and reloads the recovery list', async () => {
    const root = await boot();
    await startRecording(root);
    harness.stopRecording = async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    };

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(harness.recoverableListCalls).toBe(2));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceMessage(root)).toBe(recordingRecoveryMessage('en'));
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('shows the recovery guidance in the language the student switched to', async () => {
    const root = await boot();
    await chooseLanguage(root, 'es');
    await startRecording(root);
    harness.stopRecording = async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    };

    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(harness.recoverableListCalls).toBe(2));
    await settle();

    expect(practiceMessage(root)).toBe(recordingRecoveryMessage('es'));
  });

  it('keeps the write failure of a recording that already failed fatally', async () => {
    const root = await boot();
    await startRecording(root);
    harness.stopRecording = async () => {
      throw new Error(INTERNAL_ERROR_TEXT);
    };

    harness.recordingStarts[0].onFatalError?.(new Error(INTERNAL_ERROR_TEXT));
    // The failed stop reloads the list, then the write-failure cleanup reloads it again.
    await vi.waitFor(() => expect(harness.recoverableListCalls).toBe(3));
    await settle();

    expect(currentView(root)).toBe('practice');
    expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-write-failed'));
  });
});

describe('main.ts: a recording that cannot start for lack of storage (Failure visibility 1)', () => {
  it('shows the English storage copy on Practice and starts no recorder', async () => {
    stubLowStorage();
    const root = await boot();
    await openPractice(root);

    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-storage-low')));

    expect(harness.recordingStarts).toHaveLength(0);
  });

  it('uses the language the student switched to', async () => {
    stubLowStorage();
    const root = await boot();
    await chooseLanguage(root, 'es');
    await openPractice(root);

    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');

    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('es', 'recording-storage-low')));
  });
});

describe('main.ts: the Settings wiring (Failure visibility 2, Localized interface contract 2)', () => {
  it('reverts the theme of the page when its save fails', async () => {
    const root = await boot();
    await openSettings(root);
    harness.failSettingsSaves = true;

    click(root, '[data-theme-option="dark"]');
    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-theme-save-failed')));

    expect(root.querySelector<HTMLElement>('[data-view]')?.dataset.theme).toBe('light');
    expect(root.querySelector('[data-theme-option="light"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('reverts the document language and the runtime copy language when the language save fails', async () => {
    stubLowStorage();
    const root = await boot();
    await openSettings(root);
    harness.failSettingsSaves = true;

    click(root, '[data-language-option="es"]');
    await vi.waitFor(() => expect(root.querySelector('.settings-message')?.textContent).toBe(uiFeedbackMessage('en', 'settings-language-save-failed')));
    expect(document.documentElement.lang).toBe('en');

    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await openPractice(root);
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');

    await vi.waitFor(() => expect(practiceMessage(root)).toBe(uiFeedbackMessage('en', 'recording-storage-low')));
  });

  it('gives a saved calibration to the pitch monitor Practice listens with', async () => {
    harness.stored = storedSettings({ microphoneCalibrationCents: 5 });
    const root = await boot();
    await openSettings(root);

    const slider = root.querySelector<HTMLInputElement>('input[name="microphone-calibration"]');
    if (!slider) {
      throw new Error('no calibration slider');
    }
    slider.value = '-30';
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
    await openPractice(root);
    await vi.waitFor(() => expect(harness.monitors.some((monitor) => monitor.starts > 0)).toBe(true));

    expect(startedMonitor().offsets).toEqual([5, -30]);
  });
});

describe('main.ts: a saved recording opened from Settings (truthfulness 6)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the tapped recording in its result view through the wiring main.ts passes to the app', async () => {
    // jsdom's Blob does not survive fake-indexeddb's structured clone; Node's does.
    vi.stubGlobal('Blob', NodeBlob);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap-saved');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    harness.finals = ['saved-1'];
    const root = await boot();
    await openSettings(root);
    await vi.waitFor(() => expect(root.querySelector('[data-action="open-saved-recording"][data-recording-id="saved-1"]')).not.toBeNull());

    click(root, '[data-action="open-saved-recording"][data-recording-id="saved-1"]');

    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));
    expect(root.querySelector('[data-local-media]')?.getAttribute('src')).toBe('blob:bootstrap-saved');
    await expect((createObjectURL.mock.calls[0][0] as Blob).text()).resolves.toBe('saved saved-1');
  });
});

describe('main.ts: one target per frame for Practice, the overlay and the stored take (Target-note feedback 1, 2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('judges a song frame against its estimated reference note in Practice, on the overlay and in the stored recording', async () => {
    // jsdom's Blob does not survive fake-indexeddb's structured clone; Node's does.
    vi.stubGlobal('Blob', NodeBlob);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bootstrap-take');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    harness.templates = [warmupTemplate(), songTemplate()];
    const root = await boot();
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    click(root, '[data-action="toggle-recording"]');
    click(root, '[data-action="confirm-start-recording"]');
    await vi.waitFor(() => expect(harness.recordingStarts).toHaveLength(1));
    await settle();
    const recordingOptions = harness.recordingStarts[0];
    const report = startedMonitor().onPitch;
    const resolvedBefore = harness.frameTargetCalls;

    report?.({ timestampMs: 1_000, frequencyHz: 452.4, note: 'A4', cents: 48, confidence: 0.9, voiced: true });

    expect(harness.frameTargetCalls - resolvedBefore).toBe(1);
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference A4 · high');
    const overlayTexts: string[] = [];
    const context = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left',
      fillRect: () => undefined, beginPath: () => undefined, moveTo: () => undefined, lineTo: () => undefined,
      stroke: () => undefined, arc: () => undefined, fill: () => undefined,
      fillText: (text: string) => {
        overlayTexts.push(text);
      }
    };
    recordingOptions.drawPitchOverlay?.(context as unknown as CanvasRenderingContext2D, 640, 360);
    expect(overlayTexts).toContain('Estimated reference A4 · high');

    harness.stopRecording = async () => {
      const sink = recordingOptions.sink;
      await sink.startRecordingDraft({
        id: recordingOptions.recordingId, templateId: recordingOptions.templateId, mimeType: 'audio/webm', hasVideo: false,
        width: null, height: null, frameRate: null, audioBitrate: 128_000, durationMs: 0, createdAt: 1
      });
      await sink.appendRecordingChunk(recordingOptions.recordingId, new Blob(['take'], { type: 'audio/webm' }));
      return sink.finalizeRecording(recordingOptions.recordingId, 1_000, decimatePitchSamples(recordingOptions.getPitchSamples?.() ?? []));
    };
    click(root, '[data-action="toggle-recording"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('result-audio'));

    const stored = await (recordingOptions.sink as LocalPracticeStore).getRecording(recordingOptions.recordingId);
    expect(stored?.pitchSamples).toEqual([expect.objectContaining({ note: 'A4', cents: 48, target: { midi: 69, kind: 'estimate' } })]);
    expect(root.querySelector('[data-take-summary]')?.getAttribute('data-take-summary')).toBe('not-enough');
  });

  function songAudio() {
    if (harness.audioEngines.length !== 1) {
      throw new Error(`expected one song audio engine, found ${harness.audioEngines.length}`);
    }
    return harness.audioEngines[0];
  }

  function voicedFrame(timestampMs: number, note: string): DetectedPitch {
    return { timestampMs, frequencyHz: 440, note, cents: 0, confidence: 0.9, voiced: true };
  }

  async function openSong(root: HTMLElement): Promise<(pitch: DetectedPitch) => void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    const report = startedMonitor().onPitch;
    if (!report) {
      throw new Error('the pitch monitor was started without a frame callback');
    }
    return report;
  }

  it('follows the song source position from one reference note to the next', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'analysis', confidence: 0.9 }, { timeSec: 1, midi: 71, origin: 'analysis', confidence: 0.9 }]
    })];
    const root = await boot();
    const report = await openSong(root);

    songAudio().playbackPositionSec = 0.2;
    report(voicedFrame(5_000, 'A4'));
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference A4 · on pitch');

    songAudio().playbackPositionSec = 1.5;
    report(voicedFrame(5_100, 'A4'));
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference B4 · low');

    songAudio().playbackPositionSec = null;
    report(voicedFrame(5_200, 'A4'));
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Nearly in tune');
  });

  it('judges against the key the song plays now while a different key is queued for the next pass', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ semitoneShift: 2 })];
    const root = await boot();
    const report = await openSong(root);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="toggle-playback"]')?.getAttribute('data-playback-state')).toBe('playing'));
    click(root, '[data-action="shift-up"]');
    await settle();

    songAudio().playbackPositionSec = 0.2;
    report(voicedFrame(6_000, 'B4'));

    // Active +2 on A4 is B4; the queued +3 (C5) applies only from the next pass.
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference B4 · on pitch');
  });
});

describe('main.ts: the practice range fine-tune (Practice range fine-tune 3, 4, 5)', () => {
  const RANGE = { startSec: 10, endSec: 20, sourceDurationSec: 30 };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openSongPractice(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(root.querySelector('[data-action="range-end-earlier"]')).not.toBeNull());
  }

  async function goHome(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-library"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('home'));
  }

  function shownRange(root: HTMLElement): [string | null | undefined, string | null | undefined] {
    return [root.querySelector('[data-practice-range-start]')?.textContent, root.querySelector('[data-practice-range-end]')?.textContent];
  }

  it('saves a moved range to the local store, lists it on Home and shows it again in Practice and the Editor', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-end-earlier"]');
    await settle();
    await goHome(root);

    expect(root.querySelector('[data-template-id="s1"]')?.textContent).toContain('00:10.0 to 00:19.9');
    await openSongPractice(root);
    expect(shownRange(root)).toEqual(['00:10.0', '00:19.9']);
    await goHome(root);
    click(root, '[data-action="edit-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('editor'));
    expect(root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value).toBe('00:19.9');
  });

  it('starts a stopped song on the moved range even before its save finished', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-start-later"]');
    click(root, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedSegments[0]).toEqual({ startSec: 10.1, endSec: 20, sourceDurationSec: 30 });
    release();
  });

  it('reverts the shown and played range and says the range was not saved when the store rejects it', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    harness.failSegmentSaves = true;
    const root = await boot();
    await openSongPractice(root);

    click(root, '[data-action="range-end-earlier"]');

    await vi.waitFor(() => expect(root.querySelector('[data-practice-range-message]')?.textContent).toBe(uiFeedbackMessage('en', 'practice-range-save-failed')));
    expect(shownRange(root)).toEqual(['00:10.0', '00:20.0']);
    expect(root.textContent).not.toContain(INTERNAL_ERROR_TEXT);
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedSegments[0]).toEqual(RANGE);
  });

  it('opens the Editor with the moved range when the student opens it while the save is pending', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);
    click(root, '[data-action="range-end-earlier"]');
    await goHome(root);

    click(root, '[data-action="edit-template"][data-template-id="s1"]');
    await settle();
    expect(currentView(root)).toBe('home');
    release();

    await vi.waitFor(() => expect(currentView(root)).toBe('editor'));
    expect(root.querySelector<HTMLInputElement>('[name="segment-end"]')?.value).toBe('00:19.9');
  });

  it('starts on the moved range after repeat and title saves while its range save is pending', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);
    click(root, '[data-action="range-end-earlier"]');

    const loops = root.querySelector<HTMLSelectElement>('[name="practice-loop-count"]');
    const title = root.querySelector<HTMLInputElement>('[name="practice-title"]');
    if (!loops || !title) {
      throw new Error('the repeat or title control is missing');
    }
    loops.value = '2';
    loops.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    title.value = 'Chorus renamed';
    title.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    click(root, '[data-action="toggle-playback"]');

    await vi.waitFor(() => expect(harness.playedSegments).toHaveLength(1));
    expect(harness.playedSegments[0]).toEqual({ startSec: 10, endSec: 19.9, sourceDurationSec: 30 });
    expect(shownRange(root)).toEqual(['00:10.0', '00:19.9']);
    release();
  });

  it('reopens on the stored range, without an open failure, when the range save the open waits for fails', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ segment: RANGE })];
    harness.failSegmentSaves = true;
    let release: () => void = () => undefined;
    harness.segmentSaveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const root = await boot();
    await openSongPractice(root);
    click(root, '[data-action="range-end-earlier"]');
    await goHome(root);

    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await settle();
    expect(currentView(root)).toBe('home');
    release();

    await vi.waitFor(() => expect(root.querySelector('[data-action="range-end-earlier"]')).not.toBeNull());
    expect(shownRange(root)).toEqual(['00:10.0', '00:20.0']);
    expect(root.querySelector('[data-practice-range-message]')?.textContent).toBe('');
    expect(root.textContent).not.toContain(uiFeedbackMessage('en', 'template-open-failed'));
  });

  it('judges frames just before and just after a reference event at its absolute time after a start move', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      segment: { startSec: 0.5, endSec: 3, sourceDurationSec: 30 },
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'analysis', confidence: 0.9 }, { timeSec: 1, midi: 71, origin: 'analysis', confidence: 0.9 }]
    })];
    const root = await boot();
    await openSongPractice(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    click(root, '[data-action="range-start-later"]');
    await settle();
    const report = startedMonitor().onPitch;

    harness.audioEngines[0].playbackPositionSec = 1.05;
    report?.({ timestampMs: 9_000, frequencyHz: 494, note: 'B4', cents: 0, confidence: 0.9, voiced: true });
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference B4 · on pitch');
    harness.audioEngines[0].playbackPositionSec = 0.95;
    report?.({ timestampMs: 9_100, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference A4 · on pitch');
  });

  it('keeps reference notes at their absolute source times after a move', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({
      segment: { startSec: 0.5, endSec: 3, sourceDurationSec: 30 },
      referencePitches: [{ timeSec: 0, midi: 69, origin: 'analysis', confidence: 0.9 }, { timeSec: 1, midi: 71, origin: 'analysis', confidence: 0.9 }]
    })];
    const root = await boot();
    await openSongPractice(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    const report = startedMonitor().onPitch;

    click(root, '[data-action="range-start-later"]');
    await settle();
    harness.audioEngines[0].playbackPositionSec = 1.5;
    report?.({ timestampMs: 7_000, frequencyHz: 494, note: 'B4', cents: 0, confidence: 0.9, voiced: true });

    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference B4 · on pitch');
    await goHome(root);
    await openSongPractice(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    harness.audioEngines[0].playbackPositionSec = 0.7;
    startedMonitor().onPitch?.({ timestampMs: 8_000, frequencyHz: 440, note: 'A4', cents: 0, confidence: 0.9, voiced: true });
    expect(root.querySelector('[data-live-status]')?.textContent).toBe('Estimated reference A4 · on pitch');
  });
});

describe('main.ts: Practice playback in the background (Playback lifecycle 13)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  function transportState(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-action="toggle-playback"]')?.dataset.playbackState;
  }

  async function playSong(root: HTMLElement): Promise<void> {
    click(root, '[data-action="open-template"][data-template-id="s1"]');
    await vi.waitFor(() => expect(currentView(root)).toBe('practice'));
    click(root, '[data-action="toggle-playback"]');
    await vi.waitFor(() => expect(transportState(root)).toBe('playing'));
    await settle();
  }

  it('pauses a playing song with the background message and stays paused when the app returns', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    await playSong(root);

    setVisibility('hidden');
    await settle();

    expect(transportState(root)).toBe('paused');
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'backgrounded'));
    setVisibility('visible');
    await settle();
    expect(transportState(root)).toBe('paused');
    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('en', 'backgrounded'));
    expect(harness.playedSegments).toHaveLength(1);
    expect(harness.warmupBackgroundStops).toBe(0);
  });

  it('writes the background message in the language the student switched to after start', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 2 })];
    const root = await boot();
    await chooseLanguage(root, 'ja');
    await playSong(root);

    setVisibility('hidden');
    await settle();

    expect(practiceMessage(root)).toBe(practiceRuntimeMessage('ja', 'backgrounded'));
  });

  it('stops the current warm-up for the background', async () => {
    const root = await boot();
    await openPractice(root);
    click(root, '[data-action="toggle-playback"]');
    await settle();

    setVisibility('hidden');
    await settle();

    expect(harness.warmupBackgroundStops).toBe(1);
    expect(practiceMessage(root)).not.toBe(playbackFailureMessage('en', 'unknown'));
  });

  it('stops the song and the warm-up and shows the playback failure message when the background pause fails', async () => {
    harness.failWarmupBackgroundStop = true;
    const root = await boot();
    await openPractice(root);
    click(root, '[data-action="toggle-playback"]');
    await settle();
    const stopsBeforeHidden = harness.warmupStops;

    setVisibility('hidden');
    await settle();

    expect(harness.warmupBackgroundStops).toBe(1);
    expect(harness.warmupStops).toBe(stopsBeforeHidden + 1);
    expect(practiceMessage(root)).toBe(playbackFailureMessage('en', 'unknown'));
    expect(root.querySelector('[data-action="toggle-playback"]')?.textContent).toBe('Play reference');
    expect(practiceMessage(root)).not.toContain(INTERNAL_ERROR_TEXT);
  });

  it('stops a song whose background pause fails, returns it to Play at the first pass with the failure message, and keeps the pitch monitor', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    harness.templates = [warmupTemplate(), songTemplate({ loopCount: 3, restSeconds: 0 })];
    harness.failSongPause = true;
    const root = await boot();
    await playSong(root);
    await vi.waitFor(() => expect(startedMonitor().onPitch).not.toBeNull());
    harness.songPassEnds.at(-1)?.();
    await vi.waitFor(() => expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 2 of 3'));
    const songStopsBeforeHidden = harness.songStops;
    const monitorStopsBeforeHidden = startedMonitor().stops;

    setVisibility('hidden');
    await settle();

    expect(harness.songStops).toBe(songStopsBeforeHidden + 1);
    expect(transportState(root)).toBe('idle');
    expect(root.querySelector('[data-action="toggle-playback"]')?.textContent).toBe('Play');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('Practice 1 of 3');
    expect(practiceMessage(root)).toBe(playbackFailureMessage('en', 'unknown'));
    expect(startedMonitor().stops).toBe(monitorStopsBeforeHidden);
  });

  it('changes nothing on Home before any template is opened', async () => {
    const root = await boot();

    setVisibility('hidden');
    await settle();

    expect(currentView(root)).toBe('home');
    expect(harness.warmupBackgroundStops).toBe(0);
    expect(harness.warmupStops).toBe(0);
    expect(root.querySelector('.practice-message')).toBeNull();
  });
});
