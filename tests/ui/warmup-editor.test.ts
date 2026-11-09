// @vitest-environment jsdom

import { uiFeedbackMessage, type AppLocale } from '../../src/i18n/catalog';
import { createPracticeWiring, type PracticeWiringDependencies } from '../../src/practice/practice-wiring';
import type { WarmupTemplateInput } from '../../src/practice/warmup-template';
import { LocalPracticeStore, type PracticeTemplate } from '../../src/storage/local-store';
import { renderApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// Piano scale warm-up contract 3, 8 and 9: a saved warm-up is edited in the
// warm-up editor, saved in place, and its generated name follows the scale in
// the current locale until the student edits it.

const KOREAN_PATTERN = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;

function warmupTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'w1',
    name: 'My sharp scale',
    type: 'warmup',
    source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 30, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
    segment: null,
    semitoneShift: 0,
    loopCount: 7,
    restSeconds: 3.5,
    warmup: { kind: 'scale', root: 'C♯3', startNote: 'C♯3', highestNote: 'A♯4', stepDegrees: 8, direction: 'down', bpm: 95, passes: 3 },
    createdAt: 10,
    updatedAt: 10,
    ...overrides
  };
}

function songTemplate(id: string): PracticeTemplate {
  return {
    id,
    name: `Song ${id}`,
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

function mount(locale: AppLocale, options: RenderAppOptions = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const app = renderApp(root, { locale, languagePreference: locale, onStartPitchMonitor: () => undefined, ...options });
  return { root, app };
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

function fieldValue(root: HTMLElement, name: string): string | null {
  return root.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)?.value ?? null;
}

function choose(root: HTMLElement, name: string, value: string): void {
  const select = root.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  if (!select) {
    throw new Error(`no ${name} select`);
  }
  select.value = value;
  if (select.value !== value) {
    throw new Error(`${name} has no option ${value}`);
  }
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function typeName(root: HTMLElement, value: string): void {
  const input = root.querySelector<HTMLInputElement>('input[name="warmup-name"]');
  if (!input) {
    throw new Error('the warm-up editor shows no name field');
  }
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function formMessage(root: HTMLElement): string {
  return root.querySelector('.form-message')?.textContent ?? '';
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

// Renders the app with the real practice wiring on the given store.
function mountWithRealWiring(store: PracticeWiringDependencies['store']) {
  let app: LocalPracticeApp | null = null;
  const practice = createPracticeWiring({
    store,
    // No analysis result: an opened song without a reference stays without one (redesign §4 R1-4).
    audio: { load: async () => 0, unload: () => undefined, getWaveformPeaks: () => [], preflightPitchShift: async () => ({ enabled: true, reason: null, standardPlaybackEnabled: true }), analyzeReferencePitches: async () => [] },
    session: {
      playbackState: 'idle',
      setTemplate: () => undefined,
      start: async () => undefined,
      pause: async () => undefined,
      resume: async () => undefined,
      pauseForBackground: async () => undefined,
      stop: () => undefined,
      changeSemitone: () => undefined,
      changeTempo: () => undefined,
      updateSegment: () => undefined
    },
    warmup: { play: async () => undefined, stop: () => undefined, stopForBackground: () => undefined },
    pitchMonitor: { stop: async () => undefined },
    startPractice: async () => songTemplate('never'),
    stopRecordingIfActive: async () => false,
    runtimeLocale: { current: () => 'en' },
    view: () => {
      if (!app) {
        throw new Error('the app is not rendered yet');
      }
      return app;
    },
    progress: () => ({ beginSongRun: () => undefined, endSongRun: () => undefined, handleWarmupEvent: () => undefined })
  });
  const mounted = mount('en', practice.handlers);
  app = mounted.app;
  return mounted;
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:local'), revokeObjectURL: vi.fn() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('editing a saved warm-up (Piano scale warm-up contract 8)', () => {
  async function editWarmup(template: PracticeTemplate, options: RenderAppOptions = {}, locale: AppLocale = 'en') {
    const onLoadTemplateSource = vi.fn(async () => null);
    const mounted = mount(locale, { onEditTemplate: async () => template, onLoadTemplateSource, ...options });
    mounted.app.setTemplates([template]);
    click(mounted.root, `[data-action="edit-template"][data-template-id="${template.id}"]`);
    await settle();
    return { ...mounted, onLoadTemplateSource };
  }

  it('opens the warm-up editor prefilled with every stored field, sharp notes included', async () => {
    const { root, onLoadTemplateSource } = await editWarmup(warmupTemplate());

    expect(currentView(root)).toBe('warmup-editor');
    expect(onLoadTemplateSource).not.toHaveBeenCalled();
    expect(root.querySelector('input[type="file"]')).toBeNull();
    expect(fieldValue(root, 'warmup-start')).toBe('C#3');
    expect(fieldValue(root, 'warmup-highest')).toBe('A#4');
    expect(fieldValue(root, 'warmup-interval')).toBe('8');
    expect(fieldValue(root, 'warmup-direction')).toBe('down');
    expect(fieldValue(root, 'warmup-bpm')).toBe('95');
    expect(fieldValue(root, 'warmup-passes')).toBe('7');
    expect(fieldValue(root, 'warmup-rest')).toBe('3.5');
    expect(fieldValue(root, 'warmup-name')).toBe('My sharp scale');
    expect(root.querySelector('[data-action="save-warmup-edit"]')).not.toBeNull();
    expect(root.querySelector('[data-action="start-warmup"]')).toBeNull();
  });

  it('offers 1 to 20 passes and prefills a pass count above 10', async () => {
    const { root } = await editWarmup(warmupTemplate({ loopCount: 18 }));
    const passes = [...root.querySelectorAll<HTMLOptionElement>('select[name="warmup-passes"] option')].map((option) => option.value);

    expect(passes).toEqual(Array.from({ length: 20 }, (_, index) => String(index + 1)));
    expect(fieldValue(root, 'warmup-passes')).toBe('18');
  });

  it('prefills a legacy major-scale warm-up with its one-octave up-and-down interpretation', async () => {
    const legacy = warmupTemplate({ name: 'Legacy', loopCount: 2, restSeconds: 1, warmup: { kind: 'major-scale', root: 'D3', bpm: 70, passes: 2 } });
    const { root } = await editWarmup(legacy);

    expect(fieldValue(root, 'warmup-start')).toBe('D3');
    expect(fieldValue(root, 'warmup-highest')).toBe('D4');
    expect(fieldValue(root, 'warmup-interval')).toBe('2');
    expect(fieldValue(root, 'warmup-direction')).toBe('up-down');
    expect(fieldValue(root, 'warmup-bpm')).toBe('70');
    expect(fieldValue(root, 'warmup-passes')).toBe('2');
  });

  it('still opens the song editor for a song template', async () => {
    const onLoadTemplateSource = vi.fn(async () => null);
    const { root, app } = mount('en', { onEditTemplate: async () => songTemplate('s1'), onLoadTemplateSource });
    app.setTemplates([songTemplate('s1')]);
    click(root, '[data-action="edit-template"][data-template-id="s1"]');
    await settle();

    expect(currentView(root)).toBe('editor');
    expect(onLoadTemplateSource).toHaveBeenCalledWith('s1');
  });

  it('saves the edited fields with the unchanged ones and returns to the library', async () => {
    const onSaveWarmupEdit = vi.fn(async (templateId: string, input: WarmupTemplateInput) => ({
      ...warmupTemplate(), id: templateId, name: input.name ?? '', updatedAt: 20, warmup: { ...warmupTemplate().warmup!, bpm: input.bpm }
    }));
    const { root } = await editWarmup(warmupTemplate(), { onSaveWarmupEdit });
    choose(root, 'warmup-bpm', '110');
    click(root, '[data-action="save-warmup-edit"]');
    await settle();

    expect(onSaveWarmupEdit).toHaveBeenCalledWith('w1', {
      kind: 'scale',
      startNote: 'C#3',
      highestNote: 'A#4',
      stepDegrees: 8,
      direction: 'down',
      bpm: 110,
      passes: 7,
      restSeconds: 3.5,
      name: 'My sharp scale'
    });
    expect(currentView(root)).toBe('home');
  });

  it('cannot save a maximum note that is not above the start note', async () => {
    const onSaveWarmupEdit = vi.fn();
    const { root } = await editWarmup(warmupTemplate(), { onSaveWarmupEdit });
    choose(root, 'warmup-highest', 'C#3');
    click(root, '[data-action="save-warmup-edit"]');
    await settle();

    expect(onSaveWarmupEdit).not.toHaveBeenCalled();
    expect(currentView(root)).toBe('warmup-editor');
    expect(formMessage(root)).toBe(uiFeedbackMessage('en', 'warmup-range-invalid'));
  });

  it('keeps a stored Korean name as user text when an English edit is saved', async () => {
    const korean = warmupTemplate({ name: '피아노 스케일 · C3–C4 · 2도 · 왕복' });
    const onSaveWarmupEdit = vi.fn(async (_templateId: string, input: WarmupTemplateInput) => ({ ...korean, name: input.name ?? '' }));
    const { root } = await editWarmup(korean, { onSaveWarmupEdit });
    expect(fieldValue(root, 'warmup-name')).toBe('피아노 스케일 · C3–C4 · 2도 · 왕복');

    choose(root, 'warmup-start', 'D3');
    click(root, '[data-action="save-warmup-edit"]');
    await settle();

    expect(onSaveWarmupEdit.mock.calls[0]?.[1].name).toBe('피아노 스케일 · C3–C4 · 2도 · 왕복');
  });

  it('reports a warm-up deleted meanwhile and never recreates it (real store and wiring)', async () => {
    const store = await LocalPracticeStore.open(`warmup-editor-${crypto.randomUUID()}`);
    await store.saveTemplate(warmupTemplate());
    const mounted = mountWithRealWiring(store);
    mounted.app.setTemplates(await store.listTemplates());
    click(mounted.root, '[data-action="edit-template"][data-template-id="w1"]');
    await vi.waitFor(() => expect(currentView(mounted.root)).toBe('warmup-editor'));

    await store.deleteTemplate('w1');
    choose(mounted.root, 'warmup-bpm', '60');
    click(mounted.root, '[data-action="save-warmup-edit"]');
    await vi.waitFor(() => expect(formMessage(mounted.root)).toBe(uiFeedbackMessage('en', 'warmup-missing')));

    expect(currentView(mounted.root)).toBe('warmup-editor');
    expect(await store.getTemplate('w1')).toBeNull();
    expect(await store.listTemplates()).toEqual([]);
  });

  it('says a saved edit could not refresh the list and lists the saved edit (real store and wiring)', async () => {
    const store = await LocalPracticeStore.open(`warmup-editor-${crypto.randomUUID()}`);
    await store.saveTemplate(warmupTemplate());
    const failingList = Object.assign(Object.create(store) as LocalPracticeStore, {
      listTemplates: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });
    const mounted = mountWithRealWiring(failingList);
    mounted.app.setTemplates(await store.listTemplates());
    click(mounted.root, '[data-action="edit-template"][data-template-id="w1"]');
    await vi.waitFor(() => expect(currentView(mounted.root)).toBe('warmup-editor'));

    typeName(mounted.root, 'Renamed scale');
    click(mounted.root, '[data-action="save-warmup-edit"]');
    await vi.waitFor(() => expect(currentView(mounted.root)).toBe('home'));

    expect(mounted.root.querySelector('.home-message')?.textContent).toBe(uiFeedbackMessage('en', 'warmup-save-list-stale'));
    expect(mounted.root.querySelector('[data-action="open-template"][data-template-id="w1"]')?.textContent).toContain('Renamed scale');
    expect(mounted.root.textContent).not.toContain('IndexedDB internal detail');
    expect(await store.getTemplate('w1')).toMatchObject({ id: 'w1', name: 'Renamed scale', createdAt: 10 });
  });
});

describe('a warm-up save that settles after the student left the editor (Failure visibility 5)', () => {
  it('lists the saved revision on Home without a message when a stale-list save settles after the student went back (real store and wiring)', async () => {
    const store = await LocalPracticeStore.open(`warmup-editor-${crypto.randomUUID()}`);
    await store.saveTemplate(warmupTemplate());
    const failingList = Object.assign(Object.create(store) as LocalPracticeStore, {
      listTemplates: async () => {
        throw new Error('IndexedDB internal detail');
      }
    });
    const mounted = mountWithRealWiring(failingList);
    mounted.app.setTemplates(await store.listTemplates());
    click(mounted.root, '[data-action="edit-template"][data-template-id="w1"]');
    await vi.waitFor(() => expect(currentView(mounted.root)).toBe('warmup-editor'));

    typeName(mounted.root, 'Renamed scale');
    click(mounted.root, '[data-action="save-warmup-edit"]');
    click(mounted.root, '[data-action="open-library"]');
    await vi.waitFor(async () => expect(await store.getTemplate('w1')).toMatchObject({ name: 'Renamed scale' }));
    await settle();

    expect(currentView(mounted.root)).toBe('home');
    expect(mounted.root.querySelector('[data-action="open-template"][data-template-id="w1"]')?.textContent).toContain('Renamed scale');
    expect(mounted.root.querySelector('.home-message')?.textContent).toBe('');
  });

  it('keeps the student on Settings when the save settles after they went there', async () => {
    const saving: { resolve: (template: PracticeTemplate) => void } = { resolve: () => undefined };
    const onSaveWarmupEdit = vi.fn(() => new Promise<PracticeTemplate>((resolve) => {
      saving.resolve = resolve;
    }));
    const onLoadTemplateSource = vi.fn(async () => null);
    const { root, app } = mount('en', { onEditTemplate: async () => warmupTemplate(), onLoadTemplateSource, onSaveWarmupEdit, onListRecordings: () => [] });
    app.setTemplates([warmupTemplate()]);
    click(root, '[data-action="edit-template"][data-template-id="w1"]');
    await settle();
    click(root, '[data-action="save-warmup-edit"]');
    click(root, '[data-action="open-library"]');
    click(root, '[data-action="open-settings"]');

    saving.resolve({ ...warmupTemplate(), name: 'Saved later' });
    await settle();

    expect(onSaveWarmupEdit).toHaveBeenCalledTimes(1);
    expect(currentView(root)).toBe('settings');
  });
});

describe('the generated warm-up name (Piano scale warm-up contract 9)', () => {
  const LOCALE_WORDS: readonly [Exclude<AppLocale, 'ko'>, string][] = [
    ['en', 'Piano scale'],
    ['ja', 'ピアノスケール'],
    ['zh-CN', '钢琴音阶'],
    ['zh-TW', '鋼琴音階'],
    ['es', 'Escala de piano']
  ];

  it.each(LOCALE_WORDS)('creates a %s warm-up whose default name has no Hangul and uses that locale', async (locale, words) => {
    const onStartWarmup = vi.fn(async () => null);
    const { root } = mount(locale, { onStartWarmup });
    click(root, '[data-action="new-warmup"]');
    expect(fieldValue(root, 'warmup-name')).toContain(words);
    click(root, '[data-action="start-warmup"]');
    await settle();

    const name = (onStartWarmup.mock.calls[0] as unknown as [WarmupTemplateInput] | undefined)?.[0].name ?? '';
    expect(name).toContain(words);
    expect(name).toContain('C3–C4');
    expect(name).not.toMatch(KOREAN_PATTERN);
  });

  it('keeps the Korean default name in ko', async () => {
    const onStartWarmup = vi.fn(async () => null);
    const { root } = mount('ko', { onStartWarmup });
    click(root, '[data-action="new-warmup"]');
    click(root, '[data-action="start-warmup"]');
    await settle();

    expect((onStartWarmup.mock.calls[0] as unknown as [WarmupTemplateInput])[0].name).toBe('피아노 스케일 · C3–C4 · 2도 · 왕복');
  });

  it('follows the scale settings until the student edits the name', () => {
    const { root } = mount('en');
    click(root, '[data-action="new-warmup"]');
    expect(fieldValue(root, 'warmup-name')).toBe('Piano scale · C3–C4 · by 2nds · up and down');

    choose(root, 'warmup-start', 'D3');
    choose(root, 'warmup-highest', 'F#4');
    choose(root, 'warmup-interval', '3');
    choose(root, 'warmup-direction', 'up');
    expect(fieldValue(root, 'warmup-name')).toBe('Piano scale · D3–F♯4 · by 3rds · ascending');

    typeName(root, 'Morning slide');
    choose(root, 'warmup-start', 'E3');
    expect(fieldValue(root, 'warmup-name')).toBe('Morning slide');
  });

  it('regenerates an emptied name in the current locale', async () => {
    const onStartWarmup = vi.fn(async () => null);
    const { root } = mount('en', { onStartWarmup });
    click(root, '[data-action="new-warmup"]');
    typeName(root, 'Morning slide');
    typeName(root, '   ');

    expect(fieldValue(root, 'warmup-name')).toBe('Piano scale · C3–C4 · by 2nds · up and down');
    choose(root, 'warmup-direction', 'down');
    click(root, '[data-action="start-warmup"]');
    await settle();

    const name = (onStartWarmup.mock.calls[0] as unknown as [WarmupTemplateInput])[0].name ?? '';
    expect(name).toBe('Piano scale · C3–C4 · by 2nds · descending');
    expect(name).not.toMatch(KOREAN_PATTERN);
  });

  it('uses the current scale for a default name even when a select changed without a change event', async () => {
    const onStartWarmup = vi.fn(async () => null);
    const { root } = mount('es', { onStartWarmup });
    click(root, '[data-action="new-warmup"]');
    const interval = root.querySelector<HTMLSelectElement>('select[name="warmup-interval"]');
    if (interval) {
      interval.value = '5';
    }
    click(root, '[data-action="start-warmup"]');
    await settle();

    expect((onStartWarmup.mock.calls[0] as unknown as [WarmupTemplateInput])[0].name).toBe('Escala de piano · C3–C4 · por quintas · ida y vuelta');
  });
});
