import { createTemplateLoader, type TemplateLoaderDependencies } from '../../src/practice/template-loader';
import type { PitchShiftCapability } from '../../src/audio/pitch-shift';
import type { PracticeStartInput } from '../../src/app-runtime';
import type { PracticeTemplate } from '../../src/storage/local-store';
import { builtinWarmupName, CatalogCopyError } from '../../src/i18n/catalog';
import { BUILTIN_WARMUP_ID } from '../../src/practice/warmup-template';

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
const DISABLED_A: PitchShiftCapability = { enabled: false, reason: 'preflight-failed', standardPlaybackEnabled: true };

function createLoaderHarness() {
  const templates = new Map<string, PracticeTemplate>([
    ['a', songTemplate('a')],
    ['b', songTemplate('b')],
    ['w', { ...songTemplate('w'), type: 'warmup' }]
  ]);
  const loads = new Map<string, Deferred<number>>();
  const preflights: Array<Deferred<PitchShiftCapability>> = [];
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
      saveTemplate: vi.fn(async () => undefined),
      // Gets or creates like the real store: a stored template is returned as stored.
      ensureTemplate: vi.fn(async (template: PracticeTemplate) => {
        const stored = templates.get(template.id) ?? template;
        templates.set(template.id, stored);
        return stored;
      })
    },
    audio: {
      load: vi.fn(async (blob: Blob) => {
        loadedBlobs.push(blob);
        return loadDeferred(await blob.text()).promise;
      }),
      unload: vi.fn(),
      getWaveformPeaks: vi.fn(() => [0.1]),
      preflightPitchShift: vi.fn(() => {
        const preflight = createDeferred<PitchShiftCapability>();
        preflights.push(preflight);
        return preflight.promise;
      })
    },
    startPractice,
    activateSong: vi.fn(),
    activateWarmup: vi.fn(),
    locale: () => 'en' as const
  };
  return { loader: createTemplateLoader(dependencies), dependencies, loadDeferred, preflights, startPractice, templates };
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
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
    expect(harness.preflights).toHaveLength(1);
  });

  it('ignores the preflight of template A that finishes after template B was opened', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loadDeferred('a').resolve(120);
    await flush();
    expect(harness.preflights).toHaveLength(1);
    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loadDeferred('b').resolve(120);
    await flush();
    harness.preflights[1]?.resolve(ENABLED);
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    harness.preflights[0]?.resolve(DISABLED_A);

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
    harness.preflights[0]?.resolve(ENABLED);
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
    harness.preflights[0]?.resolve(ENABLED);
    await expect(startB).resolves.toMatchObject({ id: 'b' });
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('drops a pending open when the editor inspects another source', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    const inspect = harness.loader.inspectSource(new File(['x'], 'x.mp3'));
    harness.loadDeferred('x').resolve(90);
    await expect(inspect).resolves.toEqual({ durationSec: 90, waveformPeaks: [0.1] });
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });

  it('drops a pending source inspection that is superseded by opening a template', async () => {
    const harness = createLoaderHarness();

    const inspect = harness.loader.inspectSource(new File(['x'], 'x.mp3'));
    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loadDeferred('x').resolve(90);

    await expect(inspect).resolves.toBeNull();
    harness.loadDeferred('a').resolve(120);
    await flush();
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openA).resolves.toMatchObject({ id: 'a' });
  });

  it('drops a pending open when a template source is loaded for editing', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    const editB = harness.loader.loadSourceForEditing('b');
    await flush();
    harness.loadDeferred('b').resolve(120);
    const file = await editB;
    harness.loadDeferred('a').resolve(120);

    expect(file).toBeInstanceOf(File);
    expect(file instanceof File ? file.name : file).toBe('b.mp3');
    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });

  it('drops a pending open when a new warm-up starts', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    const warmup = await harness.loader.startWarmup({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2, restSeconds: 2 });
    harness.loadDeferred('a').resolve(120);

    expect(warmup).toMatchObject({ type: 'warmup' });
    expect(harness.dependencies.store.saveTemplate).toHaveBeenCalledWith(warmup);
    expect(harness.dependencies.activateWarmup).toHaveBeenCalledWith(warmup);
    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });
});

async function loadedSourceTexts(harness: ReturnType<typeof createLoaderHarness>): Promise<string[]> {
  return Promise.all(vi.mocked(harness.dependencies.audio.load).mock.calls.map(([blob]) => blob.text()));
}

describe('template edits in the loader generation (Playback lifecycle 11)', () => {
  it('starts the edit generation when the edit is requested, so an open requested in the same tick wins', async () => {
    const harness = createLoaderHarness();

    const editB = harness.loader.editTemplate('b');
    const openA = harness.loader.openTemplate('a');

    await expect(editB).resolves.toBe('superseded');
    await flush();
    harness.loadDeferred('a').resolve(120);
    await flush();
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openA).resolves.toMatchObject({ id: 'a' });
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), ENABLED);
  });

  it('resolves a missing template to edit as null, not as superseded', async () => {
    const harness = createLoaderHarness();

    await expect(harness.loader.editTemplate('missing')).resolves.toBeNull();
    await expect(harness.loader.editTemplate('b')).resolves.toMatchObject({ id: 'b' });
  });

  it('resolves an edit source load superseded by a later open as superseded, even when its load rejects', async () => {
    const harness = createLoaderHarness();

    const editB = harness.loader.loadSourceForEditing('b');
    await flush();
    const openA = harness.loader.openTemplate('a');
    harness.loadDeferred('b').reject(Object.assign(new Error('superseded'), { reason: 'superseded' }));

    await expect(editB).resolves.toBe('superseded');
    await flush();
    harness.loadDeferred('a').resolve(120);
    await flush();
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openA).resolves.toMatchObject({ id: 'a' });
  });

  it('rejects opening a template whose saved source is missing with the guidance as catalog copy of the current locale', async () => {
    const harness = createLoaderHarness();
    vi.mocked(harness.dependencies.store.getSourceBlob).mockResolvedValueOnce(null);

    const opening = harness.loader.openTemplate('a');

    await expect(opening).rejects.toBeInstanceOf(CatalogCopyError);
    await expect(opening).rejects.toThrow('The saved song file could not be found. Create the template again with a new file.');
    expect(harness.dependencies.audio.load).not.toHaveBeenCalled();
  });

  it('resolves a current edit whose saved source is missing to null without loading anything', async () => {
    const harness = createLoaderHarness();
    vi.mocked(harness.dependencies.store.getSourceBlob).mockResolvedValueOnce(null);

    await expect(harness.loader.loadSourceForEditing('b')).resolves.toBeNull();
    expect(harness.dependencies.audio.load).not.toHaveBeenCalled();
  });

  it('resolves a pending edit as superseded when the student leaves the template list, even when its load rejects', async () => {
    const harness = createLoaderHarness();

    const editB = harness.loader.editTemplate('b');
    harness.loader.cancelPending();
    await expect(editB).resolves.toBe('superseded');

    const editSourceB = harness.loader.loadSourceForEditing('b');
    await flush();
    harness.loader.cancelPending();
    harness.loadDeferred('b').reject(new Error('decode failed'));
    await expect(editSourceB).resolves.toBe('superseded');
  });

  it('drops a pending open when the student leaves the template list', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loader.cancelPending();
    harness.loadDeferred('a').resolve(120);

    await expect(openA).resolves.toBeNull();
    expect(harness.preflights).toHaveLength(0);
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
  });

  it('drops a pending open or edit of a template that is being deleted, but not of another template', async () => {
    const harness = createLoaderHarness();

    const openA = harness.loader.openTemplate('a');
    await flush();
    harness.loader.cancelPending('b');
    harness.loader.cancelPending('a');
    harness.loadDeferred('a').resolve(120);
    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.activateSong).not.toHaveBeenCalled();

    const editA = harness.loader.editTemplate('a');
    harness.loader.cancelPending('a');
    await expect(editA).resolves.toBe('superseded');

    const editSourceA = harness.loader.loadSourceForEditing('a');
    harness.loader.cancelPending('a');
    await expect(editSourceA).resolves.toBe('superseded');

    const openB = harness.loader.openTemplate('b');
    await flush();
    harness.loader.cancelPending('a');
    harness.loadDeferred('b').resolve(120);
    await flush();
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('keeps a practice start or a source inspection that superseded an open of A when A is deleted', async () => {
    const harness = createLoaderHarness();
    const started = createDeferred<PracticeTemplate>();
    harness.startPractice.mockReturnValueOnce(started.promise);

    void harness.loader.openTemplate('a');
    const startB = harness.loader.startPractice({ source: new File(['b'], 'b.mp3') });
    harness.loader.cancelPending('a');
    started.resolve(songTemplate('b'));
    await flush();
    harness.preflights[0]?.resolve(ENABLED);
    await expect(startB).resolves.toMatchObject({ id: 'b' });
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);

    void harness.loader.openTemplate('a');
    const inspect = harness.loader.inspectSource(new File(['x'], 'x.mp3'));
    harness.loader.cancelPending('a');
    await flush();
    harness.loadDeferred('x').resolve(90);
    await expect(inspect).resolves.toEqual({ durationSec: 90, waveformPeaks: [0.1] });
  });

  it('keeps a pending edit of B when another template A is deleted', async () => {
    const harness = createLoaderHarness();

    const editB = harness.loader.editTemplate('b');
    harness.loader.cancelPending('a');
    await expect(editB).resolves.toMatchObject({ id: 'b' });

    const editSourceB = harness.loader.loadSourceForEditing('b');
    harness.loader.cancelPending('a');
    await flush();
    harness.loadDeferred('b').resolve(120);
    const file = await editSourceB;
    expect(file instanceof File ? file.name : file).toBe('b.mp3');
  });

  it('releases the decoded song source when a warm-up becomes current', async () => {
    const harness = createLoaderHarness();

    await expect(harness.loader.openTemplate('w')).resolves.toMatchObject({ id: 'w' });
    expect(harness.dependencies.audio.unload).toHaveBeenCalledOnce();
    await harness.loader.startWarmup({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2, restSeconds: 2 });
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
    harness.preflights[0]?.resolve(ENABLED);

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
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    readW.resolve({ ...songTemplate('w'), type: 'warmup' });

    await expect(openW).resolves.toBeNull();
    expect(harness.dependencies.activateWarmup).not.toHaveBeenCalled();
    expect(harness.dependencies.audio.unload).not.toHaveBeenCalled();
  });

  it('never loads the source of a superseded edit whose template read finishes late', async () => {
    const harness = createLoaderHarness();
    const readB = createDeferred<PracticeTemplate | null>();
    vi.mocked(harness.dependencies.store.getTemplate).mockImplementationOnce(() => readB.promise);

    const editB = harness.loader.loadSourceForEditing('b');
    const openA = harness.loader.openTemplate('a');
    await flush();
    readB.resolve(songTemplate('b'));
    await flush();
    harness.loadDeferred('a').resolve(120);
    await flush();
    harness.preflights[0]?.resolve(ENABLED);

    await expect(openA).resolves.toMatchObject({ id: 'a' });
    await expect(editB).resolves.toBe('superseded');
    expect(harness.dependencies.store.getSourceBlob).not.toHaveBeenCalledWith('b');
    await expect(loadedSourceTexts(harness)).resolves.toEqual(['a']);
  });

  it('never loads the source of a superseded edit whose source read finishes late', async () => {
    const harness = createLoaderHarness();
    const blobB = createDeferred<Blob | null>();
    vi.mocked(harness.dependencies.store.getSourceBlob).mockImplementationOnce(() => blobB.promise);

    const editB = harness.loader.loadSourceForEditing('b');
    await flush();
    const openA = harness.loader.openTemplate('a');
    await flush();
    blobB.resolve(new Blob(['b']));
    await flush();
    harness.loadDeferred('a').resolve(120);
    await flush();
    harness.preflights[0]?.resolve(ENABLED);

    await expect(openA).resolves.toMatchObject({ id: 'a' });
    harness.loadDeferred('b').resolve(120);
    await expect(editB).resolves.toBe('superseded');
    await expect(loadedSourceTexts(harness)).resolves.toEqual(['a']);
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
    harness.preflights[0]?.resolve(ENABLED);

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
    harness.preflights[0]?.resolve(ENABLED);
    await expect(openB).resolves.toMatchObject({ id: 'b' });
    saves.resolve(undefined);

    await expect(openA).resolves.toBeNull();
    expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalledWith('a');
    expect(harness.dependencies.store.getSourceBlob).not.toHaveBeenCalledWith('a');
    expect(harness.dependencies.activateSong).toHaveBeenCalledOnce();
    expect(harness.dependencies.activateSong).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), ENABLED);
  });

  it('drops a waiting open when a warm-up starts or the student leaves the list meanwhile', async () => {
    for (const supersede of ['warm-up', 'cancel'] as const) {
      const harness = createLoaderHarness();
      const saves = createDeferred<void>();

      const openA = harness.loader.openTemplate('a', { awaitBefore: saves.promise });
      if (supersede === 'warm-up') {
        await harness.loader.startWarmup({ kind: 'scale', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up', bpm: 80, passes: 2, restSeconds: 2 });
      } else {
        harness.loader.cancelPending();
      }
      saves.resolve(undefined);

      await expect(openA).resolves.toBeNull();
      expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalledWith('a');
      expect(harness.dependencies.activateSong).not.toHaveBeenCalled();
    }
  });

  it('reads the template to edit only after the awaited saves settle, unless a newer open wins', async () => {
    const harness = createLoaderHarness();
    const saves = createDeferred<void>();

    const editA = harness.loader.editTemplate('a', { awaitBefore: saves.promise });
    await flush();
    expect(harness.dependencies.store.getTemplate).not.toHaveBeenCalled();
    saves.resolve(undefined);
    await expect(editA).resolves.toMatchObject({ id: 'a' });

    const later = createDeferred<void>();
    const editAgain = harness.loader.editTemplate('a', { awaitBefore: later.promise });
    void harness.loader.openTemplate('b');
    later.resolve(undefined);
    await expect(editAgain).resolves.toBe('superseded');
    expect(harness.dependencies.store.getTemplate).toHaveBeenCalledTimes(2);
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

describe('the built-in warm-up start (redesign §4 R1-4 목 풀기 시작)', () => {
  it('creates the built-in warm-up under its fixed id with the localized name and opens it as a warm-up', async () => {
    const harness = createLoaderHarness();

    const started = await harness.loader.startBuiltinWarmup();

    expect(started).toMatchObject({ id: BUILTIN_WARMUP_ID, type: 'warmup', name: builtinWarmupName('en') });
    expect(harness.dependencies.store.ensureTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: BUILTIN_WARMUP_ID, name: builtinWarmupName('en') }));
    expect(harness.dependencies.store.saveTemplate).not.toHaveBeenCalled();
    expect(harness.dependencies.audio.unload).toHaveBeenCalled();
    expect(harness.dependencies.activateWarmup).toHaveBeenCalledWith(started);
  });

  it('opens the stored built-in warm-up as stored instead of the one it would create', async () => {
    const harness = createLoaderHarness();
    const stored: PracticeTemplate = { ...songTemplate(BUILTIN_WARMUP_ID), type: 'warmup', name: 'stored name', loopCount: 5, lastPracticedAt: 99 };
    harness.templates.set(BUILTIN_WARMUP_ID, stored);

    await expect(harness.loader.startBuiltinWarmup()).resolves.toBe(stored);
    expect(harness.dependencies.activateWarmup).toHaveBeenCalledWith(stored);
  });

  it('waits for the awaited saves before it reads the built-in warm-up', async () => {
    const harness = createLoaderHarness();
    const saves = createDeferred<void>();

    const started = harness.loader.startBuiltinWarmup({ awaitBefore: saves.promise });
    await flush();
    expect(harness.dependencies.store.ensureTemplate).not.toHaveBeenCalled();
    saves.resolve(undefined);

    await expect(started).resolves.toMatchObject({ id: BUILTIN_WARMUP_ID });
  });

  it('activates nothing when a newer open supersedes it', async () => {
    const harness = createLoaderHarness();
    const ensured = createDeferred<PracticeTemplate>();
    vi.mocked(harness.dependencies.store.ensureTemplate).mockReturnValueOnce(ensured.promise);

    const started = harness.loader.startBuiltinWarmup();
    await flush();
    harness.loader.cancelPending();
    ensured.resolve({ ...songTemplate(BUILTIN_WARMUP_ID), type: 'warmup' });

    await expect(started).resolves.toBeNull();
    expect(harness.dependencies.activateWarmup).not.toHaveBeenCalled();
  });
});
