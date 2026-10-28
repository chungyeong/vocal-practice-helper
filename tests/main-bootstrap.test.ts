// @vitest-environment jsdom

import { Blob as NodeBlob } from 'node:buffer';
import { recordingRecoveryMessage, uiFeedbackMessage } from '../src/i18n/catalog';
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
  stopRecording: null as (() => Promise<LocalRecording>) | null
}));

vi.mock('../src/styles.css', () => ({}));
vi.mock('../src/pwa', () => ({ registerPwa: async () => undefined }));
vi.mock('../src/audio/engine', () => ({
  LocalAudioEngine: class {
    playbackPositionSec = 0;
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
    stop() {
      return undefined;
    }
  }
}));
vi.mock('../src/audio/warmup-engine', () => ({
  WarmupAudioEngine: class {
    async play() {
      return undefined;
    }
    stop() {
      return undefined;
    }
  }
}));
vi.mock('../src/audio/live-pitch-monitor', () => ({
  LivePitchMonitor: class implements FakePitchMonitor {
    offsets: number[];
    starts = 0;
    constructor(options: { tuningOffsetCents: number }) {
      this.offsets = [options.tuningOffsetCents];
      harness.monitors.push(this);
    }
    setTuningOffsetCents(cents: number) {
      this.offsets.push(cents);
    }
    async start() {
      this.starts += 1;
    }
    async stop() {
      return undefined;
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
          await real.saveTemplate(template);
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
  document.documentElement.removeAttribute('lang');
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage');
  document.body.innerHTML = '';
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
