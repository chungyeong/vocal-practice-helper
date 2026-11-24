// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp as renderProductionApp } from '../../src/ui/app';
import type { PracticeTemplate } from '../../src/storage/local-store';

// Redesign 2026-11 연습 시트 단계 버튼 개정 (owner feedback 10, decision "−/+ 스테퍼"): the repeats, the rest before a
// repeat and the practice high note of S4a are −/+ steppers in the shape of the key and tempo rows, not device lists.

function renderApp(root: HTMLElement, options: Parameters<typeof renderProductionApp>[1] = {}) {
  return renderProductionApp(root, { onStartPitchMonitor: () => undefined, ...options });
}

type RepeatSettings = { loopCount: number; restSeconds: number };
type RepeatSave = (settings: RepeatSettings) => Promise<PracticeTemplate>;

function withRepeatSave(onPracticeRepeatSettingsChange: RepeatSave, extra: Parameters<typeof renderProductionApp>[1] = {}) {
  return { ...extra, onPracticeRepeatSettingsChange } as Parameters<typeof renderProductionApp>[1];
}

const button = (root: HTMLElement, action: string) => {
  const found = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  if (!found) {
    throw new Error(`No ${action} button.`);
  }
  return found;
};
const shown = (root: HTMLElement, selector: string) => root.querySelector(selector)?.textContent;
const REPEAT_BUTTONS = ['loop-count-down', 'loop-count-up', 'rest-down', 'rest-up'];

/** A save that resolves to the saved settings, and the template the app opened with. */
function savingAs(template: { loopCount: number; restSeconds: number }) {
  return vi.fn<RepeatSave>(async (settings) => ({ ...template, ...settings }) as PracticeTemplate);
}

/** Presses a stepper button until its value shows the expected text, waiting out each save. */
async function stepUntil(root: HTMLElement, action: string, selector: string, expected: string): Promise<void> {
  for (let presses = 0; presses < 40 && shown(root, selector) !== expected; presses += 1) {
    await vi.waitFor(() => expect(button(root, action).disabled).toBe(false));
    button(root, action).click();
  }
  expect(shown(root, selector)).toBe(expected);
}

describe('the steppers of the practice sheet', () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it('shows no device list in Practice, only steppers for the repeats, the rest and the practice high note', () => {
    const app = renderApp(root);
    app.navigate('practice');

    expect(root.querySelector('select')).toBeNull();
    for (const action of [...REPEAT_BUTTONS, 'viewport-highest-down', 'viewport-highest-up', 'viewport-highest-auto']) {
      expect(button(root, action).getAttribute('type')).toBe('button');
    }
    expect(shown(root, '[data-practice-loop-count]')).toBe('3회');
    expect(shown(root, '[data-practice-rest]')).toBe('2초');
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('자동');
  });

  it('names every step button and reads a changed value out', () => {
    const app = renderApp(root);
    app.navigate('practice');

    expect(REPEAT_BUTTONS.map((action) => button(root, action).getAttribute('aria-label'))).toEqual(['반복 줄이기', '반복 늘리기', '휴식 줄이기', '휴식 늘리기']);
    expect(['viewport-highest-down', 'viewport-highest-up'].map((action) => button(root, action).getAttribute('aria-label'))).toEqual(['연습 최고음 낮춤', '연습 최고음 높임']);
    for (const selector of ['[data-practice-loop-count]', '[data-practice-rest]', '[data-pitch-viewport-highest]']) {
      const output = root.querySelector(selector);
      expect(output?.tagName).toBe('OUTPUT');
      expect(output?.getAttribute('aria-live')).toBe('polite');
    }
  });

  it('steps the repeats by one and saves each step, with every repeat button off while it saves', async () => {
    let finish: () => void = () => undefined;
    const onSave = vi.fn<RepeatSave>((settings) => new Promise((resolve) => {
      finish = () => resolve({ loopCount: settings.loopCount, restSeconds: settings.restSeconds } as PracticeTemplate);
    }));
    const app = renderApp(root, withRepeatSave(onSave));
    app.navigate('practice');

    button(root, 'loop-count-up').click();

    expect(onSave).toHaveBeenCalledExactlyOnceWith({ loopCount: 4, restSeconds: 2 });
    expect(shown(root, '[data-practice-loop-count]')).toBe('4회');
    expect(REPEAT_BUTTONS.map((action) => button(root, action).disabled)).toEqual([true, true, true, true]);
    button(root, 'loop-count-up').click();
    expect(onSave).toHaveBeenCalledOnce();

    finish();
    await vi.waitFor(() => expect(button(root, 'loop-count-up').disabled).toBe(false));
    expect(REPEAT_BUTTONS.map((action) => button(root, action).disabled)).toEqual([false, false, false, false]);
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/4회');

    button(root, 'loop-count-down').click();
    expect(onSave).toHaveBeenLastCalledWith({ loopCount: 3, restSeconds: 2 });
  });

  it('steps the rest by half a second and keeps the repeats', async () => {
    const onSave = savingAs({ loopCount: 3, restSeconds: 2 });
    const app = renderApp(root, withRepeatSave(onSave));
    app.navigate('practice');

    button(root, 'rest-up').click();
    expect(onSave).toHaveBeenLastCalledWith({ loopCount: 3, restSeconds: 2.5 });
    expect(shown(root, '[data-practice-rest]')).toBe('2.5초');
    await vi.waitFor(() => expect(button(root, 'rest-down').disabled).toBe(false));
    button(root, 'rest-down').click();
    button(root, 'rest-down').click();
    await vi.waitFor(() => expect(button(root, 'rest-down').disabled).toBe(false));
    button(root, 'rest-down').click();
    expect(onSave).toHaveBeenLastCalledWith({ loopCount: 3, restSeconds: 1.5 });
  });

  it('turns off the down buttons at 1 repetition and 0 s of rest, and the up buttons at 20 and 10 s', async () => {
    const onSave = savingAs({ loopCount: 3, restSeconds: 2 });
    const app = renderApp(root, withRepeatSave(onSave));
    app.navigate('practice');

    await stepUntil(root, 'loop-count-down', '[data-practice-loop-count]', '1회');
    await stepUntil(root, 'rest-down', '[data-practice-rest]', '0초');
    await vi.waitFor(() => expect(button(root, 'loop-count-up').disabled).toBe(false));
    expect(button(root, 'loop-count-down').disabled).toBe(true);
    expect(button(root, 'rest-down').disabled).toBe(true);

    await stepUntil(root, 'loop-count-up', '[data-practice-loop-count]', '20회');
    await stepUntil(root, 'rest-up', '[data-practice-rest]', '10초');
    await vi.waitFor(() => expect(button(root, 'loop-count-down').disabled).toBe(false));
    expect(button(root, 'loop-count-up').disabled).toBe(true);
    expect(button(root, 'rest-up').disabled).toBe(true);
    expect(onSave).toHaveBeenLastCalledWith({ loopCount: 20, restSeconds: 10 });
    expect(onSave).not.toHaveBeenCalledWith(expect.objectContaining({ loopCount: 21 }));
    expect(onSave).not.toHaveBeenCalledWith(expect.objectContaining({ restSeconds: -0.5 }));
  });

  it('puts the value back and says why when a step cannot be saved', async () => {
    const onSave = vi.fn<RepeatSave>(async () => {
      throw new Error('quota');
    });
    const app = renderApp(root, withRepeatSave(onSave));
    app.navigate('practice');

    button(root, 'loop-count-up').click();
    expect(shown(root, '[data-practice-loop-count]')).toBe('4회');

    await vi.waitFor(() => expect(shown(root, '[data-practice-loop-count]')).toBe('3회'));
    await vi.waitFor(() => expect(button(root, 'loop-count-up').disabled).toBe(false));
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/3회');
    expect(root.querySelector('.practice-message')?.textContent?.trim()).not.toBe('');
  });

  it('shows the values in the language of the app', () => {
    const app = renderApp(root, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderProductionApp>[1]);
    app.navigate('practice');

    expect(shown(root, '[data-practice-loop-count]')).toBe('3 repetitions');
    expect(shown(root, '[data-practice-rest]')).toBe('2 seconds');
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('Auto');
    expect(button(root, 'loop-count-up').getAttribute('aria-label')).toBe('More repeats');
  });

  it('shows a stepped value in the language of the app too', async () => {
    const onSave = savingAs({ loopCount: 3, restSeconds: 2 });
    const app = renderApp(root, withRepeatSave(onSave, { locale: 'en', languagePreference: 'en' } as Parameters<typeof renderProductionApp>[1]));
    app.navigate('practice');

    button(root, 'rest-up').click();
    expect(shown(root, '[data-practice-rest]')).toBe('2.5 seconds');
  });

  it('fixes the practice high note one note above or below the chart top from auto, and goes back with auto adjust', () => {
    const app = renderApp(root);
    app.navigate('practice');
    [0, 100, 200, 300].forEach((timestampMs) => {
      app.setLivePitch({ timestampMs, note: 'A4', cents: 0, confidence: 0.92, voiced: true });
    });
    const top = root.querySelector('[data-pitch-viewport-status]')?.textContent;
    expect(button(root, 'viewport-highest-auto').disabled).toBe(true);

    button(root, 'viewport-highest-up').click();
    const raised = shown(root, '[data-pitch-viewport-highest]');
    expect(raised).not.toBe('자동');
    expect(root.querySelector('[data-pitch-viewport-status]')?.textContent).toBe(`그래프 상단 ${raised}에 고정됩니다.`);
    expect(button(root, 'viewport-highest-auto').disabled).toBe(false);

    button(root, 'viewport-highest-down').click();
    button(root, 'viewport-highest-down').click();
    const lowered = shown(root, '[data-pitch-viewport-highest]');
    expect(lowered).not.toBe(raised);

    button(root, 'viewport-highest-auto').click();
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('자동');
    expect(root.querySelector('[data-pitch-viewport-status]')?.textContent).toBe(top);
    expect(button(root, 'viewport-highest-auto').disabled).toBe(true);
  });

  it('steps the practice high note through the white keys from 1옥 도 to 4옥 도 and stops at both ends', () => {
    const app = renderApp(root);
    app.navigate('practice');

    button(root, 'viewport-highest-up').click();
    const seen = [shown(root, '[data-pitch-viewport-highest]')];
    for (let presses = 0; presses < 30 && !button(root, 'viewport-highest-up').disabled; presses += 1) {
      button(root, 'viewport-highest-up').click();
      seen.push(shown(root, '[data-pitch-viewport-highest]'));
    }
    expect(seen.at(-1)).toBe('4옥 도 · C6');
    expect(button(root, 'viewport-highest-up').disabled).toBe(true);
    for (let presses = 0; presses < 30 && !button(root, 'viewport-highest-down').disabled; presses += 1) {
      button(root, 'viewport-highest-down').click();
    }
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('1옥 도 · C3');
    expect(button(root, 'viewport-highest-down').disabled).toBe(true);
    button(root, 'viewport-highest-up').click();
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('1옥 레 · D3');
  });

  it('changes the practice high note in place, so the value read out stays the same output', () => {
    const app = renderApp(root);
    app.navigate('practice');
    const output = root.querySelector('[data-pitch-viewport-highest]');
    const status = root.querySelector('[data-pitch-viewport-status]');

    button(root, 'viewport-highest-up').click();
    button(root, 'viewport-highest-up').click();
    button(root, 'viewport-highest-auto').click();

    expect(output?.isConnected).toBe(true);
    expect(root.querySelector('[data-pitch-viewport-highest]')).toBe(output);
    expect(root.querySelector('[data-pitch-viewport-status]')).toBe(status);
    expect(output?.textContent).toBe('자동');
  });

  it('hands the keyboard focus to the other step when a high-note step turns itself off', () => {
    const app = renderApp(root);
    app.navigate('practice');

    button(root, 'viewport-highest-up').focus();
    for (let presses = 0; presses < 30 && !button(root, 'viewport-highest-up').disabled; presses += 1) {
      button(root, 'viewport-highest-up').click();
    }
    expect(document.activeElement).toBe(button(root, 'viewport-highest-down'));

    button(root, 'viewport-highest-auto').focus();
    button(root, 'viewport-highest-auto').click();
    expect(document.activeElement).toBe(button(root, 'viewport-highest-up'));
  });

  it('fixes the nearest end of the list from auto when the chart top is beyond it', () => {
    const app = renderApp(root);
    app.navigate('practice');
    // The automatic chart follows a voice above the list until its top passes 4옥 도 · C6.
    for (let timestampMs = 0; timestampMs < 6000; timestampMs += 100) {
      app.setLivePitch({ timestampMs, note: 'D6', cents: 0, confidence: 0.92, voiced: true });
    }
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('자동');
    // The axis names its notes from the bottom up: its last is the chart top.
    const topLabel = () => Array.from(root.querySelectorAll('[data-pitch-axis] [data-pitch-octave-label]'), (label) => label.getAttribute('data-pitch-octave-label')).at(-1);
    expect(['D6', 'E6', 'F6', 'G6']).toContain(topLabel());

    button(root, 'viewport-highest-up').click();
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('4옥 도 · C6');
    button(root, 'viewport-highest-auto').click();
    for (let timestampMs = 6000; timestampMs < 12000; timestampMs += 100) {
      app.setLivePitch({ timestampMs, note: 'A1', cents: 0, confidence: 0.92, voiced: true });
    }
    expect(['G2', 'A2', 'B2']).toContain(topLabel());
    button(root, 'viewport-highest-down').click();
    expect(shown(root, '[data-pitch-viewport-highest]')).toBe('1옥 도 · C3');
  });
});

describe('a repeat step being saved', () => {
  let root: HTMLElement;
  const songA = { id: 'song-a', loopCount: 3, restSeconds: 2 };
  const songB = { id: 'song-b', loopCount: 7, restSeconds: 4 };

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    root.remove();
  });

  function template(fields: { id: string; loopCount: number; restSeconds: number }): PracticeTemplate {
    return {
      name: fields.id,
      type: 'song',
      source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: `${fields.id}:source` },
      segment: { startSec: 95, endSec: 112, sourceDurationSec: 180 },
      semitoneShift: 0,
      createdAt: 1,
      updatedAt: 1,
      ...fields
    } as PracticeTemplate;
  }

  /** Opens a song of the list from Home, or from the library when Practice is open. */
  async function open(id: string) {
    root.querySelector<HTMLButtonElement>('.practice-header [data-action="open-library"]')?.click();
    const row = `[data-action="open-template"][data-template-id="${id}"]`;
    await vi.waitFor(() => expect(root.querySelector(row)).not.toBeNull());
    root.querySelector<HTMLButtonElement>(row)?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-practice-screen]')).not.toBeNull());
  }

  function mountWithDeferredSave() {
    const saves: Array<{ settings: RepeatSettings; finish: () => void }> = [];
    const onSave = vi.fn<RepeatSave>((settings) => new Promise((resolve) => {
      saves.push({ settings, finish: () => resolve(template({ id: songA.id, ...settings })) });
    }));
    const songs = [template(songA), template(songB)];
    const app = renderApp(root, {
      onOpenTemplate: async (id: string) => songs.find((song) => song.id === id) ?? songs[0],
      onPracticeRepeatSettingsChange: onSave
    } as Parameters<typeof renderProductionApp>[1]);
    app.setTemplates(songs);
    return { app, onSave, saves };
  }

  it('stays shown with every repeat button off through a redraw, and a press meanwhile does nothing', async () => {
    const { onSave, saves } = mountWithDeferredSave();
    await open(songA.id);
    await vi.waitFor(() => expect(shown(root, '[data-practice-loop-count]')).toBe('3회'));

    button(root, 'loop-count-up').click();
    await open(songA.id);

    expect(shown(root, '[data-practice-loop-count]')).toBe('4회');
    expect(REPEAT_BUTTONS.map((action) => button(root, action).disabled)).toEqual([true, true, true, true]);
    button(root, 'rest-up').click();
    expect(onSave).toHaveBeenCalledOnce();

    saves[0].finish();
    await vi.waitFor(() => expect(button(root, 'rest-up').disabled).toBe(false));
    expect(shown(root, '[data-practice-loop-count]')).toBe('4회');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/4회');
  });

  it('changes only the list when it ends after another song was opened', async () => {
    const { saves } = mountWithDeferredSave();
    await open(songA.id);
    await vi.waitFor(() => expect(shown(root, '[data-practice-loop-count]')).toBe('3회'));

    button(root, 'loop-count-up').click();
    await open(songB.id);
    await vi.waitFor(() => expect(shown(root, '[data-practice-loop-count]')).toBe('7회'));
    expect(button(root, 'loop-count-up').disabled).toBe(false);

    saves[0].finish();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(shown(root, '[data-practice-loop-count]')).toBe('7회');
    expect(shown(root, '[data-practice-rest]')).toBe('4초');
    expect(root.querySelector('.practice-stage')?.textContent).toBe('1/7회');
    expect(button(root, 'loop-count-up').disabled).toBe(false);
  });
});
