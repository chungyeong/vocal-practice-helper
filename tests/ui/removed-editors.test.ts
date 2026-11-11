// @vitest-environment jsdom

import { renderApp, type RenderAppOptions } from '../../src/ui/app';
import type { PracticeTemplate } from '../../src/storage/local-store';

// Redesign §4 R1-4: the song editor and the warm-up editor are removed. A control that still dispatches one of their
// actions, alone or after the action that opened the editor, changes nothing: the page stays as it was and no handler
// of the editors runs.

const SONG: PracticeTemplate = {
  id: 'song-1',
  name: 'First song',
  type: 'song',
  source: { name: 'first.mp3', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
  segment: null,
  semitoneShift: 0,
  loopCount: 3,
  restSeconds: 2,
  createdAt: 1,
  updatedAt: 1
};
const WARMUP: PracticeTemplate = {
  ...SONG,
  id: 'warmup-1',
  name: 'Old scale',
  type: 'warmup',
  source: { name: 'Old scale', mimeType: 'audio/mpeg', durationSec: 120, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'warmup-1:source' },
  warmup: { kind: 'scale', root: 'C3', bpm: 80, passes: 3, startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up' }
};

// Each attempt: the actions pressed in turn, on the template its control names.
const ATTEMPTS: readonly (readonly [string, readonly string[], string])[] = [
  ['opening a new song editor', ['new-template'], SONG.id],
  ['opening the editor of a saved song', ['edit-template'], SONG.id],
  ['opening the editor of a saved warm-up', ['edit-template'], WARMUP.id],
  ['opening a new warm-up editor', ['new-warmup'], WARMUP.id],
  ['saving and starting a new song', ['start-practice'], SONG.id],
  ['saving an edited song', ['edit-template', 'save-template-edit'], SONG.id],
  ['analysing the reference in the editor', ['new-template', 'analyze-reference-pitches'], SONG.id],
  ['starting a new warm-up', ['new-warmup', 'start-warmup'], WARMUP.id],
  ['saving an edited warm-up', ['edit-template', 'save-warmup-edit'], WARMUP.id]
];

const flush = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

describe('the removed song and warm-up editors (redesign §4 R1-4)', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  it.each(ATTEMPTS)('does nothing for %s from Home or My songs', async (_name, actions, templateId) => {
    for (const tab of ['home', 'my-songs'] as const) {
      root.replaceChildren();
      // The handlers the editors called; none may run.
      const editorHandlers = {
        onStartPractice: vi.fn(async () => SONG),
        onInspectSource: vi.fn(async () => ({ durationSec: 120, waveformPeaks: [0.5] })),
        onAnalyzeReferencePitches: vi.fn(async () => []),
        onEditTemplate: vi.fn(async (id: string) => (id === WARMUP.id ? WARMUP : SONG)),
        onLoadTemplateSource: vi.fn(async () => new File(['x'], 'first.mp3', { type: 'audio/mpeg' })),
        onSaveTemplateEdit: vi.fn(async () => SONG),
        onStartWarmup: vi.fn(async () => WARMUP),
        onSaveWarmupEdit: vi.fn(async () => WARMUP)
      };
      const options: RenderAppOptions & Record<string, unknown> = {
        onStartPitchMonitor: () => undefined,
        onOpenTemplate: vi.fn(async () => SONG),
        onAddSongFile: vi.fn(async () => SONG),
        ...editorHandlers
      };
      const app = renderApp(root, options);
      app.setTemplates([SONG, WARMUP]);
      app.navigate(tab);
      await flush();
      const before = root.innerHTML;

      for (const action of actions) {
        const control = document.createElement('button');
        control.type = 'button';
        control.dataset.action = action;
        control.dataset.templateId = templateId;
        root.querySelector('[data-view]')?.append(control);
        control.click();
        await flush();
        control.remove();
      }

      expect(root.querySelector('[data-view]')?.getAttribute('data-view'), tab).toBe(tab);
      expect(root.innerHTML, tab).toBe(before);
      for (const [name, handler] of Object.entries(editorHandlers)) {
        expect(handler, `${tab}: ${name}`).not.toHaveBeenCalled();
      }
      expect(options.onOpenTemplate).not.toHaveBeenCalled();
      expect(options.onAddSongFile).not.toHaveBeenCalled();
      app.destroy();
    }
  });
});
