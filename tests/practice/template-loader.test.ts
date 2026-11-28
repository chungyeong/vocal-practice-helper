import { createTemplateLoader, type TemplateLoaderDependencies } from '../../src/practice/template-loader';
import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import type { PracticeStartInput } from '../../src/app-runtime';
import { isYouTubeTemplate, type FileTemplateSource, type PracticeTemplate } from '../../src/storage/local-store';
import { CatalogCopyError } from '../../src/i18n/catalog';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  const handlers: { resolve: (value: T) => void; reject: (error: unknown) => void } = {
    resolve: () => undefined,
    reject: () => undefined
  };
  const promise = new Promise<T>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return { promise, resolve: (value) => handlers.resolve(value), reject: (error) => handlers.reject(error) };
}

function songTemplate(id: string): PracticeTemplate {
  return {
    id,
    name: `Template ${id}`,
    type: 'song',
    source: { name: `${id}.mp3`, mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: `${id}:source` },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1
  };
}

const ENABLED: PitchShiftCapability = { enabled: true, reason: null, standardPlaybackEnabled: true };
const DISABLED_A: PitchShiftCapability = { enabled: false, reason: 'insufficient-memory', standardPlaybackEnabled: true };

function createLoaderHarness() {
  const templates = new Map<string, PracticeTemplate>([
    ['a', songTemplate('a')],
    ['b', songTemplate('b')],
    ['w', { ...songTemplate('w'), type: 'warmup' }]
  ]);
  const loads = new Map<string, Deferred<number>>();
  const capabilities: PitchShiftCapability[] = [];
  const loadedBlobs: Blob[] = [];
  const blobFor = (id: string) => new Blob([id], { type: 'audio/mpeg' });
  const loadDeferred = (id: string) => {
    const existing = loads.get(id);
    if (existing) {
      return existing;
    }
    const created = createDeferred<number>();
    loads.set(id, created);
    return created;
  };
  const startPractice = vi.fn((_input: PracticeStartInput) => createDeferred<PracticeTemplate>().promise);
  const dependencies: TemplateLoaderDependencies = {
    store: {
      getTemplate: vi.fn(async (id: string) => templates.get(id) ?? null),
      getSourceBlob: vi.fn(async (id: string) => (templates.has(id) ? blobFor(id) : null)),
      // Gets or creates like the real store: a stored template is returned as stored.
      ensureTemplate: vi.fn(async (template: PracticeTemplate) => {
        const stored = templates.get(template.id) ?? template;
        templates.set(template.id, stored);
        return stored;
      }),
      // Gets or creates the song of the template's video like the real store.
      ensureYouTubeTemplate: vi.fn(async (template: PracticeTemplate) => {
        const videoId = isYouTubeTemplate(template) ? template.source.videoId : null;
        const stored = [...templates.values()].find((listed) => isYouTubeTemplate(listed) && listed.source.videoId === videoId);
        if (stored) {
          return { template: stored, created: false };
        }
        templates.set(template.id, template);
        return { template, created: true };
      })
    },
    audio: {
      load: vi.fn(async (blob: Blob) => {
        loadedBlobs.push(blob);
        return loadDeferred(await blob.text()).promise;
      }),
      unload: vi.fn(),
      // The static capability of the device; no processing trial decides it (redesign §4 R1-4 곡 바로 열기).
      getPitchShiftCapability: vi.fn(() => capabilities.shift() ?? ENABLED)
    },
    startPractice,
    activateSong: vi.fn(),
    activateWarmup: vi.fn(),
    activateYouTubeSong: vi.fn(),
    locale: () => 'en' as const
  };
  return { loader: createTemplateLoader(dependencies), dependencies, loadDeferred, capabilities, startPractice, templates };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('template loader identity (Playback lifecycle 11)', () => {
  it('activates only template B when B is opened before A finished loading', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loadDeferred('b').resolve(120);
    await flush();
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('activates a saved song right after its decode with the capability the engine reports, without any processing trial', async () => {
    const harness = createLoaderHarness();
    harness.capabilities.push(DISABLED_A);

    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toMatchObject({ id: 'a' });
    expect(harness.dependencies.audio.getPitchShiftCapability).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), DISABLED_A);
  });

  it('activates an added song right after it is saved with the capability the engine reports', async () => {
    const harness = createLoaderHarness();
    harness.startPractice.mockResolvedValueOnce(songTemplate('n'));

    await expect(harness.loader.startPractice({ source: new File(['n'], 'n.mp3') })).resolves.toMatchObject({ id: 'n' });

    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'n' }), ENABLED);
  });

  it('activates nothing for template A when B was opened before A finished decoding', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loadDeferred('a').resolve(120);
    harness.loadDeferred('b').resolve(120);
    await expect(openB).resolves.toMatchObject({ id: 'b' });

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('resolves a superseded open to null even when its load rejects afterwards', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    void harness.loader.openTemplate('b');
    harness.loadDeferred('a').reject(Object.assign(new Error('superseded'), { reason: 'superseded' }));

    await expect(openA).resolves.toBeNull();
  });

  it('rejects the current open when its saved template is missing', async () => {
    const harness = createLoaderHarness();

    await expect(harness.loader.openTemplate('missing')).rejects.toThrow('저장된 템플릿을 찾을 수 없습니다.');
  });

  it('activates a warm-up template opened after a pending song open', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    const openW = harness.loader.openTemplate('w');
    await expect(openW).resolves.toMatchObject({ id: 'w' });
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateWarmup).toHaveBeenCalledWith(expect.objectContaining({ id: 'w' }));
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });

  it('drops a practice start that is superseded by opening another template', async () => {
    const harness = createLoaderHarness();
    const started = createDeferred<PracticeTemplate>();
    harness.startPractice.mockReturnValueOnce(started.promise);

    const startA = harness.loader.startPractice({ source: new File(['a'], 'a.mp3') });
    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loadDeferred('b').resolve(120);
    await flush();
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    started.resolve(songTemplate('a'));

    await expect(startA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('drops an open that is superseded by a later practice start', async () => {
    const harness = createLoaderHarness();
    const started = createDeferred<PracticeTemplate>();
    harness.startPractice.mockReturnValueOnce(started.promise);

    const openA = harness.loader.openTemplate('a');
    const startB = harness.loader.startPractice({ source: new File(['b'], 'b.mp3') });
    started.resolve(songTemplate('b'));
    await flush();
    await expect(startB).resolves.toMatchObject({ id: 'b' });
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });
});

async function loadedSourceTexts(harness: ReturnType<typeof createLoaderHarness>): Promise<string[]> {
  return Promise.all(vi.mocked(harness.dependencies.audio.load).mock.calls.map(([blob]) => blob.text()));
}

describe('template opens in the loader generation (Playback lifecycle 11)', () => {
  it('rejects opening a template whose saved source is missing with the guidance as catalog copy of the current locale', async () => {
    const harness = createLoaderHarness();
    vi.mocked(harness.dependencies.store.getSourceBlob).mockResolvedValueOnce(null);

    const opening = harness.loader.openTemplate('a');

    await expect(opening).rejects.toBeInstanceOf(CatalogCopyError);
    await expect(opening).rejects.toThrow('The saved song file could not be found. Create the template again with a new file.');
    expect(harness.dependencies.audio.load).not.toHaveBeenCalled();
  });

  it('drops a pending open when the student leaves the template list', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loader.cancelPending();
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });

  it('drops a pending open of a template that is being deleted, but not of another template', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loader.cancelPending('b');
    harness.loader.cancelPending('a');
    harness.loadDeferred('a').resolve(120);
    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();

    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loader.cancelPending('a');
    harness.loadDeferred('b').resolve(120);
    await flush();
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('keeps a practice start that superseded an open of A when A is deleted', async () => {
    const harness = createLoaderHarness();
    const started = createDeferred<PracticeTemplate>();
    harness.startPractice.mockReturnValueOnce(started.promise);

    void harness.loader.openTemplate('a');
    const startB = harness.loader.startPractice({ source: new File(['b'], 'b.mp3') });
    harness.loader.cancelPending('a');
    started.resolve(songTemplate('b'));
    await flush();
    await expect(startB).resolves.toMatchObject({ id: 'b' });
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('releases the decoded song source when a warm-up becomes current', async () => {
    const harness = createLoaderHarness();

    await expect(harness.loader.openTemplate('w')).resolves.toMatchObject({ id: 'w' });
    expect(harness.dependencies.audio.unload).toHaveBeenCalledOnce();
    await harness.loader.openTemplate('w');
    expect(harness.dependencies.audio.unload).toHaveBeenCalledTimes(2);
  });
});

describe('stale loader work with a slow store read (Playback lifecycle 11)', () => {
  it('never loads the source of a superseded open whose source read finishes late', async () => {
    const harness = createLoaderHarness();
    const blobA = createDeferred<Blob | null>();
    vi.mocked(harness.dependencies.store.getSourceBlob).mockImplementationOnce(() => blobA.promise);

    const openA = harness.loader.openTemplate('a');
    await flush();
    const openB = harness.loader.openTemplate('b');
    await flush();
    blobA.resolve(new Blob(['a']));
    await flush();
    harness.loadDeferred('b').resolve(120);
    await flush();

    await expect(openB).resolves.toMatchObject({ id: 'b' });
    harness.loadDeferred('a').resolve(120);
    await expect(openA).resolves.toBeNull();
    await expect(loadedSourceTexts(harness)).resolves.toEqual(['b']);
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('never activates a superseded warm-up open whose template read finishes late', async () => {
    const harness = createLoaderHarness();
    const readW = createDeferred<PracticeTemplate | null>();
    vi.mocked(harness.dependencies.store.getTemplate).mockImplementationOnce(() => readW.promise);

    const openW = harness.loader.openTemplate('w');
    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loadDeferred('b').resolve(120);
    await flush();
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    readW.resolve({ ...songTemplate('w'), type: 'warmup' });

    await expect(openW).resolves.toBeNull();
    expect(harness.dependencies.activateWarmup).not.toHaveBeenCalled();
    expect(harness.dependencies.audio.unload).not.toHaveBeenCalled();
  });

});

describe('an open or edit that waits for pending saves first (Practice range fine-tune 4)', () => {
  it('reads and loads the template only after the awaited saves settle', async () => {
    const harness = createLoaderHarness();
    const saves = createDeferred<void>();

    const openA = harness.loader.openTemplate('a', { awaitBefore: saves.promise });
    await flush();
    expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalled();
    saves.resolve(undefined);
    await flush();
    harness.loadDeferred('a').resolve(120);
    await flush();

    await expect(openA).resolves.toMatchObject({ id: 'a' });
    expect(harness.dependencies.store.getTemplate).toHaveBeenCalledWith('a');
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), ENABLED);
  });

  it('lets an open of B requested while A waits win, so A is never read, loaded or activated', async () => {
    const harness = createLoaderHarness();
    const saves = createDeferred<void>();

    const openA = harness.loader.openTemplate('a', { awaitBefore: saves.promise });
    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loadDeferred('b').resolve(120);
    await flush();
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    saves.resolve(undefined);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalledWith('a');
    expect(harness.dependencies.store.getSourceBlob).not.toHaveBeenCalledWith('a');
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('drops a waiting open when a warm-up opens or the student leaves the list meanwhile', async () => {
    for (const supersede of ['warm-up', 'cancel'] as const) {
      const harness = createLoaderHarness();
      const saves = createDeferred<void>();

      const openA = harness.loader.openTemplate('a', { awaitBefore: saves.promise });
      if (supersede === 'warm-up') {
        await harness.loader.openTemplate('w');
      } else {
        harness.loader.cancelPending();
      }
      saves.resolve(undefined);

      await expect(openA).resolves.toBeNull();
      expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalledWith('a');
      expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
    }
  });

});

describe('an open whose awaited work fails (redesign §4 R1-4 내 곡 구간 열기)', () => {
  it('fails with that error and never reads, loads or activates the template', async () => {
    const harness = createLoaderHarness();
    const saved = createDeferred<void>();

    const openA = harness.loader.openTemplate('a', { awaitBefore: saved.promise });
    saved.reject(new Error('range not saved'));

    await expect(openA).rejects.toThrow('range not saved');
    expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalled();
    expect(harness.dependencies.audio.load).not.toHaveBeenCalled();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });

  it('resolves null without the failure once a newer open won meanwhile', async () => {
    const harness = createLoaderHarness();
    const saved = createDeferred<void>();

    const openA = harness.loader.openTemplate('a', { awaitBefore: saved.promise });
    void harness.loader.openTemplate('b');
    saved.reject(new Error('range not saved'));

    await expect(openA).resolves.toBeNull();
  });
});

const fileSource = (id: string): FileTemplateSource => ({ name: `${id}.mp3`, mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 1, decodeStatus: 'ready', blobKey: `${id}:source` });

// Redesign §5-5 파형(2026-11-28): a song stored with the old peak waveform shows the loudness waveform of its decode, and
// keeps it from then on.
describe('the waveform of an opened song', () => {
  it('shows and saves the waveform of the decode when the stored one differs', async () => {
    const harness = createLoaderHarness();
    harness.templates.set('a', { ...songTemplate('a'), source: { ...fileSource('a'), waveformPeaks: [1, 1, 1] } });
    const saveWaveformPeaks = vi.fn();
    const loader = createTemplateLoader({ ...harness.dependencies, audio: { ...harness.dependencies.audio, getWaveformPeaks: () => [0.2, 1, 0.5] }, saveWaveformPeaks });

    const open = loader.openTemplate('a');
    await flush();
    harness.loadDeferred('a').resolve(120);

    const opened = await open;
    expect(opened?.source).toMatchObject({ waveformPeaks: [0.2, 1, 0.5] });
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ source: expect.objectContaining({ waveformPeaks: [0.2, 1, 0.5] }) }), ENABLED);
    expect(saveWaveformPeaks).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'a' }), [0.2, 1, 0.5]);
  });

  it('saves nothing when the stored waveform is the one of the decode', async () => {
    const harness = createLoaderHarness();
    harness.templates.set('a', { ...songTemplate('a'), source: { ...fileSource('a'), waveformPeaks: [0.2, 1, 0.5] } });
    const saveWaveformPeaks = vi.fn();
    const loader = createTemplateLoader({ ...harness.dependencies, audio: { ...harness.dependencies.audio, getWaveformPeaks: () => [0.2, 1, 0.5] }, saveWaveformPeaks });

    const open = loader.openTemplate('a');
    await flush();
    harness.loadDeferred('a').resolve(120);

    await expect(open).resolves.toMatchObject({ id: 'a' });
    expect(saveWaveformPeaks).not.toHaveBeenCalled();
  });

  it('neither shows nor saves the waveform of an open that a later open superseded', async () => {
    const harness = createLoaderHarness();
    const saveWaveformPeaks = vi.fn();
    const loader = createTemplateLoader({ ...harness.dependencies, audio: { ...harness.dependencies.audio, getWaveformPeaks: () => [0.3] }, saveWaveformPeaks });

    const openA = loader.openTemplate('a');
    await flush();
    const openB = loader.openTemplate('b');
    harness.loadDeferred('a').resolve(120);
    await expect(openA).resolves.toBeNull();
    await flush();
    harness.loadDeferred('b').resolve(120);
    await expect(openB).resolves.toMatchObject({ id: 'b' });

    expect(saveWaveformPeaks).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'b' }), [0.3]);
  });
});

// Redesign 2026-11 §7 R2-1 (2026-11-28): the wiring deletes a song this open stored when the video cannot be played, so
// the loader tells whether the song it activates was stored by this very open.
describe('YouTube songs told as stored by this open or not', () => {
  const youtubeTemplate = (id: string): PracticeTemplate => ({
    ...songTemplate(id),
    source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '', durationSec: 0, blobKey: null }
  });

  it('tells a song added for a new video as created, and the song of a video stored before as not created', async () => {
    const harness = createLoaderHarness();

    await expect(harness.loader.addYouTubeSong(youtubeTemplate('new'))).resolves.toMatchObject({ id: 'new' });
    await expect(harness.loader.addYouTubeSong(youtubeTemplate('again'))).resolves.toMatchObject({ id: 'new' });

    expect(harness.dependencies.activateYouTubeSong).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'new' }), true);
    expect(harness.dependencies.activateYouTubeSong).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'new' }), false);
  });

  it('tells a YouTube song opened from the list as not created', async () => {
    const harness = createLoaderHarness();
    harness.templates.set('stored', youtubeTemplate('stored'));

    await expect(harness.loader.openTemplate('stored')).resolves.toMatchObject({ id: 'stored' });

    expect(harness.dependencies.activateYouTubeSong).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'stored' }), false);
  });
});
