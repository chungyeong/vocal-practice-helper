// @vitest-environment jsdom

import type { PracticeTemplate } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { historyScreenMarkup } from '../../src/ui/history-screen';

// Redesign 2026-11 §4 "화면 높이 개정" (owner feedback 2 and 1-a): a tab screen keeps its title line and the tab bar
// in place, and only its content box, from the message line to the last row, scrolls. A redraw of the same tab keeps
// where the box was scrolled; another tab, or the current tab pressed again, shows its box from the top.

function song(index: number): PracticeTemplate {
  return {
    id: `song-${index}`,
    name: `Song ${index}`,
    type: 'song',
    source: { name: `song-${index}.mp3`, mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: `song-${index}:source` },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: index,
    updatedAt: index,
    lastPracticedAt: 100 + index
  };
}

const SONGS = Array.from({ length: 20 }, (_, index) => song(index + 1));

describe('the tab screens keep their title line and scroll only their content box', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'en', languagePreference: 'en', onStartPitchMonitor: () => undefined, ...options });
    apps.push(app);
    app.setTemplates(SONGS);
    return app;
  }

  const box = () => {
    const found = root.querySelector<HTMLElement>('[data-tab-screen] > [data-tab-scroll]');
    if (!found) {
      throw new Error('the tab screen has no content box');
    }
    return found;
  };
  const click = (selector: string) => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) {
      throw new Error(`nothing matches ${selector}`);
    }
    found.click();
  };

  /** The children of the tab screen: the title line, then the content box that holds everything else. */
  function expectTitleAndBox(screen: Element | null, message: string, content: string) {
    expect(screen).not.toBeNull();
    const children = Array.from(screen?.children ?? []);
    expect(children.map((child) => child.matches('header.tab-header') ? 'header' : child.matches('[data-tab-scroll]') ? 'box' : child.tagName)).toEqual(['header', 'box']);
    expect(children[1].firstElementChild?.matches(message)).toBe(true);
    expect(children[1].querySelector(content)).not.toBeNull();
  }

  it('puts the message line and every row of Home in the content box under the title line', () => {
    mount({ lastPracticeTemplateId: 'song-1' });

    expectTitleAndBox(root.querySelector('[data-home-screen]'), '.home-message', '[data-recent-songs]');
    expect(root.querySelector('[data-tab-scroll] [data-resume-card]')).not.toBeNull();
    expect(root.querySelector('[data-tab-scroll] [data-new-start]')).not.toBeNull();
  });

  it('puts the message line, the songs and the warm-ups of My songs in the content box', () => {
    mount();
    click('[data-tab-bar] [data-action="open-my-songs"]');

    expectTitleAndBox(root.querySelector('[data-my-songs-screen]'), '.my-songs-message', '[data-song-list]');
  });

  it('puts the message line, the ranges and the days of History in the content box', () => {
    const markup = historyScreenMarkup({ locale: 'en', now: 1, notation: 'both', ranges: [], load: 'ready', total: 0, shown: [], hasMore: false });
    const host = document.createElement('div');
    host.innerHTML = markup;

    expectTitleAndBox(host.querySelector('[data-history-screen]'), '.history-message', '[data-history-empty]');
  });

  it('keeps where the content box of Home was scrolled when Home is drawn again', () => {
    const app = mount();
    box().scrollTop = 150;

    app.setTemplates([...SONGS, song(21)]);

    expect(box().scrollTop).toBe(150);
  });

  it('keeps where the content box of My songs was scrolled when a song row opens', () => {
    mount();
    click('[data-tab-bar] [data-action="open-my-songs"]');
    box().scrollTop = 150;

    click('[data-song-row="song-3"] [data-action="toggle-song-row"]');

    expect(root.querySelector('[data-song-row="song-3"] [data-action="toggle-song-row"]')?.getAttribute('aria-expanded')).toBe('true');
    expect(box().scrollTop).toBe(150);
  });

  it('shows another tab, and the current tab pressed again, from the top of its content box', () => {
    mount();
    box().scrollTop = 150;
    click('[data-tab-bar] [data-action="open-my-songs"]');
    expect(box().scrollTop).toBe(0);

    box().scrollTop = 150;
    click('[data-tab-bar] [data-action="open-my-songs"]');
    expect(box().scrollTop).toBe(0);
  });
});
