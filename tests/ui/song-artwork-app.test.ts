// @vitest-environment jsdom

import type { MrCatalog } from '../../src/catalog/mr-catalog';
import { FREE_TAKE, type HistoryRecord, type PracticeTemplate, type RecordingSummary } from '../../src/storage/local-store';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';
import { resetThumbnails, setThumbnailImageFactory } from '../../src/ui/song-artwork';

// Redesign 2026-11 §12-3 (H2b), app level: Home's recent songs and My songs ask for the thumbnail of each YouTube song
// with a valid video id once per id; the preloaded image is moved into the 40 px well of every live row; a failed id
// keeps the icon; no other screen carries a well id or asks for an image.

const VIDEO_A = 'dQw4w9WgXcQ';
const VIDEO_B = 'LoveWinsAll';
const VIDEO_C = 'Dynamite_01';
const thumbnailUrl = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

// Checked today, so the list is one the app uses (redesign §7 R2-3d): a test list is never dated by a fixed date.
const TODAY = new Date();
const CHECKED = `${TODAY.getFullYear()}-${String(TODAY.getMonth() + 1).padStart(2, '0')}-${String(TODAY.getDate()).padStart(2, '0')}`;
const CATALOG: MrCatalog = {
  version: 1,
  updated: CHECKED,
  checked: CHECKED,
  items: [
    { title: '가을 아침', artist: '아이유', videoId: 'CatalogAAA1' },
    { title: '밤편지', artist: '아이유', videoId: 'CatalogBBB2' }
  ]
};

function createTemplate(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus',
    type: 'song',
    source: { name: 'chorus.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source', waveformPeaks: [0.3, 0.6] },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function youtubeSong(id: string, videoId: string, overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return createTemplate({
    id,
    name: `Video ${id}`,
    source: { kind: 'youtube', videoId, title: `Video ${id}`, durationSec: 200, blobKey: null },
    ...overrides
  });
}

function fileSong(id: string, lastPracticedAt: number): PracticeTemplate {
  return createTemplate({ id, name: `File ${id}`, lastPracticedAt });
}

async function settle(rounds = 5): Promise<void> {
  for (let round = 0; round < rounds; round += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('YouTube thumbnails on Home and My songs (redesign §12-3, app level)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];
  let created: HTMLImageElement[] = [];

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
    vi.stubGlobal('scrollTo', vi.fn());
    created = [];
    resetThumbnails();
    setThumbnailImageFactory(() => {
      const image = document.createElement('img');
      created.push(image);
      return image;
    });
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    resetThumbnails();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount(options: RenderAppOptions = {}): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, onListRecordings: async () => [], ...options });
    apps.push(app);
    return app;
  }

  const view = () => root.querySelector<HTMLElement>('[data-view]')?.dataset.view;
  const element = <T extends HTMLElement = HTMLButtonElement>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (!found) {
      throw new Error(`nothing matches ${selector}`);
    }
    return found;
  };
  const click = (selector: string) => element(selector).click();
  const openMySongs = async () => {
    click('[data-tab-bar] [data-action="open-my-songs"]');
    await settle();
  };
  const openHome = async () => {
    click('[data-tab-bar] [data-action="open-home"]');
    await settle();
  };

  /** The preload images the app made for a video id. */
  const imagesFor = (videoId: string) => created.filter((image) => image.getAttribute('src') === thumbnailUrl(videoId));
  /** The one image the app made for a video id. */
  const imageFor = (videoId: string): HTMLImageElement => {
    const found = imagesFor(videoId);
    expect(found, `images made for ${videoId}`).toHaveLength(1);
    return found[0] as HTMLImageElement;
  };
  const finishLoad = (image: HTMLImageElement, width: number, height: number) => {
    Object.defineProperty(image, 'naturalWidth', { value: width, configurable: true });
    Object.defineProperty(image, 'naturalHeight', { value: height, configurable: true });
    image.dispatchEvent(new Event('load'));
  };
  const loadOk = (image: HTMLImageElement) => finishLoad(image, 320, 180);
  const failWith = (image: HTMLImageElement) => image.dispatchEvent(new Event('error'));

  const wellIds = (scope: ParentNode = root) => Array.from(scope.querySelectorAll<HTMLElement>('[data-song-art-id]')).map((well) => well.dataset.songArtId);
  const homeWell = (videoId: string) => element(`[data-recent-songs] [data-song-art-id="${videoId}"]`);
  const songWell = (songId: string) => element(`[data-song-row="${songId}"] [data-song-art-id]`);
  const imagesIn = (scope: ParentNode) => Array.from(scope.querySelectorAll('img'));
  const noImageAnywhere = () => expect(root.querySelectorAll('img')).toHaveLength(0);

  describe('Home asks for each recent YouTube id once', () => {
    it('requests the thumbnail of each recent YouTube song with its url, no referrer and an empty alt, and nothing for a file song', () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('b', VIDEO_B, { lastPracticedAt: 20 }), fileSong('f', 10)]);

      expect(wellIds(element('[data-recent-songs]'))).toEqual([VIDEO_A, VIDEO_B]);
      expect(created).toHaveLength(2);
      expect(created.map((image) => image.getAttribute('src')).sort()).toEqual([thumbnailUrl(VIDEO_A), thumbnailUrl(VIDEO_B)].sort());
      for (const image of created) {
        expect(image.referrerPolicy).toBe('no-referrer');
        expect(image.alt).toBe('');
      }
    });

    it('does not request a YouTube song that is not one of the three recent rows, and requests it when My songs lists it', async () => {
      const app = mount();
      app.setTemplates([
        fileSong('f1', 100),
        fileSong('f2', 99),
        youtubeSong('a', VIDEO_A, { lastPracticedAt: 98 }),
        youtubeSong('fourth', VIDEO_B, { lastPracticedAt: 50 })
      ]);

      expect(created.map((image) => image.getAttribute('src'))).toEqual([thumbnailUrl(VIDEO_A)]);
      expect(wellIds()).toEqual([VIDEO_A]);

      await openMySongs();

      expect(imagesFor(VIDEO_A)).toHaveLength(1);
      expect(imagesFor(VIDEO_B)).toHaveLength(1);
      expect(created).toHaveLength(2);
    });

    it('makes one request for a video id that two songs share, and one more for the next id only', () => {
      const app = mount();
      app.setTemplates([youtubeSong('a1', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('a2', VIDEO_A, { lastPracticedAt: 20 }), youtubeSong('c', VIDEO_C, { lastPracticedAt: 10 })]);

      expect(wellIds(element('[data-recent-songs]'))).toEqual([VIDEO_A, VIDEO_A, VIDEO_C]);
      expect(created).toHaveLength(2);
      expect(imagesFor(VIDEO_A)).toHaveLength(1);
      expect(imagesFor(VIDEO_C)).toHaveLength(1);
    });

    it('shows only the icon, no image element, while the request is pending', () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);

      expect(imageFor(VIDEO_A).isConnected).toBe(false);
      expect(imagesIn(homeWell(VIDEO_A))).toHaveLength(0);
      expect(homeWell(VIDEO_A).querySelector('svg')).not.toBeNull();
      noImageAnywhere();
    });

    it('puts the preloaded 320x180 image itself into the row well once it has loaded', () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);

      loadOk(image);

      expect(homeWell(VIDEO_A).contains(image)).toBe(true);
      expect(imagesIn(homeWell(VIDEO_A))).toEqual([image]);
      expect(image.classList.contains('song-art-image')).toBe(true);
      expect(image.getAttribute('alt')).toBe('');
      expect(homeWell(VIDEO_A).getAttribute('aria-hidden')).toBe('true');
      expect(created).toHaveLength(1);
    });

    it('moves the loaded image into the new well when the list is read again, without another request', () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      const oldWell = homeWell(VIDEO_A);

      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), fileSong('f', 10)]);

      const newWell = homeWell(VIDEO_A);
      expect(newWell).not.toBe(oldWell);
      expect(newWell.contains(image)).toBe(true);
      expect(imagesIn(root)).toEqual([image]);
      expect(created).toHaveLength(1);
    });

    it('gives the second well of a shared id a copy with the same address and keeps the preloaded one in the first', () => {
      const app = mount();
      app.setTemplates([youtubeSong('a1', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('a2', VIDEO_A, { lastPracticedAt: 20 })]);
      const image = imageFor(VIDEO_A);

      loadOk(image);

      const wells = Array.from(root.querySelectorAll<HTMLElement>(`[data-recent-songs] [data-song-art-id="${VIDEO_A}"]`));
      expect(wells).toHaveLength(2);
      expect(wells.map((well) => imagesIn(well).length)).toEqual([1, 1]);
      expect(imagesIn(wells[0] as HTMLElement)[0]).toBe(image);
      expect(imagesIn(wells[1] as HTMLElement)[0]).not.toBe(image);
      expect(imagesIn(wells[1] as HTMLElement)[0]?.getAttribute('src')).toBe(thumbnailUrl(VIDEO_A));
      expect(created).toHaveLength(1);
    });
  });

  describe('a switch of tabs does not ask again', () => {
    it('shows the image in My songs when the load finishes there after a switch while it was pending, with no second request', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);

      await openMySongs();
      expect(view()).toBe('my-songs');
      expect(songWell('a').dataset.songArtId).toBe(VIDEO_A);
      expect(imagesIn(songWell('a'))).toHaveLength(0);
      expect(created).toHaveLength(1);

      loadOk(image);

      expect(songWell('a').contains(image)).toBe(true);
      expect(imagesIn(root)).toEqual([image]);
      expect(created).toHaveLength(1);
    });

    it('shows the loaded image at once on My songs and again on Home, the same element and one request throughout', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      expect(homeWell(VIDEO_A).contains(image)).toBe(true);

      await openMySongs();
      expect(songWell('a').contains(image)).toBe(true);
      expect(imagesIn(root)).toEqual([image]);

      await openHome();
      expect(view()).toBe('home');
      expect(homeWell(VIDEO_A).contains(image)).toBe(true);
      expect(imagesIn(root)).toEqual([image]);
      expect(created).toHaveLength(1);
    });

    it('asks once for an id when Home goes to My songs and back while the load is pending, then shows the image on Home', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);

      await openMySongs();
      await openHome();
      expect(created).toHaveLength(1);
      noImageAnywhere();

      loadOk(image);

      expect(homeWell(VIDEO_A).contains(image)).toBe(true);
      expect(created).toHaveLength(1);
    });

    it('keeps the image in the row of My songs when the row is opened and closed', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      await openMySongs();

      click('[data-song-row="a"] [data-action="toggle-song-row"]');
      expect(element('[data-song-row="a"] [data-song-detail]')).not.toBeNull();
      expect(songWell('a').contains(image)).toBe(true);

      click('[data-song-row="a"] [data-action="toggle-song-row"]');
      expect(songWell('a').contains(image)).toBe(true);
      expect(imagesIn(root)).toEqual([image]);
      expect(created).toHaveLength(1);
    });

    // A pressed node taken out of the page before the release gets no click in Chromium, so a redraw of My songs must
    // leave the shown picture where it is, not take it out and put it back (adversarial review C1).
    it('never takes the shown picture out of its well when My songs is drawn again', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('b', VIDEO_B, { lastPracticedAt: 20 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      await openMySongs();
      const well = songWell('a');
      expect(well.contains(image)).toBe(true);
      const removed: Node[] = [];
      const observer = new MutationObserver((records) => records.forEach((record) => removed.push(...record.removedNodes)));
      observer.observe(well, { childList: true });

      click('[data-song-row="b"] [data-action="toggle-song-row"]');
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('b', VIDEO_B, { lastPracticedAt: 20, name: 'Renamed' })]);
      await settle();
      observer.takeRecords().forEach((record) => removed.push(...record.removedNodes));
      observer.disconnect();

      expect(songWell('a')).toBe(well);
      expect(well.contains(image)).toBe(true);
      expect(removed).not.toContain(image);
    });

    // A well kept by the redraw but now showing another video keeps no picture of the old one.
    it('drops the picture of a kept well whose video changed', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      await openMySongs();
      expect(songWell('a').contains(image)).toBe(true);

      app.setTemplates([youtubeSong('a', VIDEO_C, { lastPracticedAt: 30 })]);
      await settle();

      expect(songWell('a').contains(image)).toBe(false);
      expect(imagesIn(songWell('a'))).toEqual([]);
    });

    it('shows the image in a row opened while the load was pending', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      await openMySongs();
      click('[data-song-row="a"] [data-action="toggle-song-row"]');

      loadOk(image);

      expect(songWell('a').contains(image)).toBe(true);
      expect(created).toHaveLength(1);
    });

    it('gives a row added later with the id of a loaded row its own picture, keeps the first row picture element and asks once', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a1', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      await openMySongs();
      expect(songWell('a1').contains(image)).toBe(true);

      app.setTemplates([youtubeSong('a1', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('a2', VIDEO_A, { lastPracticedAt: 20 })]);
      await settle();

      expect(imagesIn(songWell('a1'))).toEqual([image]);
      expect(imagesIn(songWell('a2'))).toHaveLength(1);
      expect(imagesIn(songWell('a2'))[0]).not.toBe(image);
      expect(imagesIn(songWell('a2'))[0]?.getAttribute('src')).toBe(thumbnailUrl(VIDEO_A));
      expect(imagesIn(root)).toHaveLength(2);
      expect(created).toHaveLength(1);
    });

    it('gives both My songs rows of a shared id an image and asks once', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a1', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('a2', VIDEO_A, { lastPracticedAt: 20 })]);
      await openMySongs();
      const image = imageFor(VIDEO_A);

      loadOk(image);

      expect(imagesIn(songWell('a1'))).toHaveLength(1);
      expect(imagesIn(songWell('a2'))).toHaveLength(1);
      expect(imagesIn(root)).toHaveLength(2);
      expect(imagesIn(root)).toContain(image);
      expect(created).toHaveLength(1);
    });
  });

  describe('a failed id keeps the icon and is not asked again', () => {
    it.each([
      ['an error', (image: HTMLImageElement) => failWith(image)],
      ['a 120x90 placeholder picture', (image: HTMLImageElement) => finishLoad(image, 120, 90)],
      ['a 320x240 picture, which is not 320x180', (image: HTMLImageElement) => finishLoad(image, 320, 240)]
    ] as const)('shows no image on Home or My songs after %s, and never asks again', async (_name, finish) => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      finish(imageFor(VIDEO_A));

      noImageAnywhere();
      expect(homeWell(VIDEO_A).querySelector('svg')).not.toBeNull();

      await openMySongs();
      noImageAnywhere();
      expect(songWell('a').querySelector('svg')).not.toBeNull();

      await openHome();
      noImageAnywhere();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 31 })]);
      noImageAnywhere();
      expect(created).toHaveLength(1);
    });

    it('shows no image in My songs when the load fails there after a switch made while it was pending, and never asks again', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);

      await openMySongs();
      failWith(image);

      noImageAnywhere();
      expect(songWell('a').querySelector('svg')).not.toBeNull();

      await openHome();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 31 }), fileSong('f', 5)]);
      await openMySongs();
      noImageAnywhere();
      expect(created).toHaveLength(1);
    });

    it('treats a 120x90 answer that arrives after a switch to My songs as a failure there too', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);

      await openMySongs();
      finishLoad(image, 120, 90);

      noImageAnywhere();
      await openHome();
      noImageAnywhere();
      expect(created).toHaveLength(1);
    });

    it('fails one id without touching another that loaded', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), youtubeSong('b', VIDEO_B, { lastPracticedAt: 20 })]);

      failWith(imageFor(VIDEO_A));
      loadOk(imageFor(VIDEO_B));

      expect(imagesIn(homeWell(VIDEO_A))).toHaveLength(0);
      expect(imagesIn(homeWell(VIDEO_B))).toEqual([imageFor(VIDEO_B)]);
      await openMySongs();
      expect(imagesIn(songWell('a'))).toHaveLength(0);
      expect(imagesIn(songWell('b'))).toEqual([imageFor(VIDEO_B)]);
      expect(created).toHaveLength(2);
    });
  });

  describe('a file song and an invalid video id ask for nothing', () => {
    it.each(['short', 'dQw4w9WgXc', 'dQw4w9WgXcQQ', 'dQw4w9WgXc/', 'dQw4w9WgX?Q', 'dQw4w9Wg%2F'])('has no well id and no request for the id "%s" on Home and My songs', async (videoId) => {
      const app = mount();
      app.setTemplates([youtubeSong('bad', videoId, { lastPracticedAt: 30 }), fileSong('f', 20)]);

      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(created).toHaveLength(0);
      expect(element('[data-recent-songs] .song-icon svg')).not.toBeNull();

      await openMySongs();
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(created).toHaveLength(0);
      expect(element('[data-song-row="bad"] .song-icon').getAttribute('aria-hidden')).toBe('true');
      noImageAnywhere();
    });

    it('asks for the valid id next to an invalid one and for nothing else', async () => {
      const app = mount();
      app.setTemplates([youtubeSong('bad', 'nope', { lastPracticedAt: 30 }), youtubeSong('ok', VIDEO_A, { lastPracticedAt: 20 }), fileSong('f', 10)]);
      await openMySongs();

      expect(created.map((image) => image.getAttribute('src'))).toEqual([thumbnailUrl(VIDEO_A)]);
      expect(wellIds()).toEqual([VIDEO_A]);
    });
  });

  describe('the screens outside the scope carry no well id and ask for nothing', () => {
    it('keeps a Home whose only YouTube song is the resume card free of a well id and a request', async () => {
      const app = mount({ lastPracticeTemplateId: 'old' });
      app.setTemplates([youtubeSong('old', VIDEO_A, { lastPracticedAt: 1 }), fileSong('f1', 100), fileSong('f2', 99), fileSong('f3', 98)]);

      expect(element('[data-resume-card] [data-resume-name]').textContent).toBe('Video old');
      expect(root.querySelectorAll('[data-recent-song]')).toHaveLength(3);
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(created).toHaveLength(0);
      noImageAnywhere();

      // A re-render of Home changes nothing; My songs lists the song, so only there is it asked for.
      app.setTemplates([youtubeSong('old', VIDEO_A, { lastPracticedAt: 1 }), fileSong('f1', 100), fileSong('f2', 99), fileSong('f3', 98)]);
      expect(created).toHaveLength(0);
      await openMySongs();
      expect(created).toHaveLength(1);
      expect(wellIds()).toEqual([VIDEO_A]);
      await openHome();
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(created).toHaveLength(1);
    });

    it('puts no well id and no image in the resume card of a YouTube song that is also a recent row', () => {
      const app = mount({ lastPracticeTemplateId: 'a' });
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), fileSong('f', 20)]);
      loadOk(imageFor(VIDEO_A));

      const card = element('[data-resume-card]');
      expect(card.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(imagesIn(card)).toHaveLength(0);
      expect(element('[data-new-start]').querySelectorAll('[data-song-art-id], img')).toHaveLength(0);
      expect(imagesIn(root)).toHaveLength(1);
      expect(created).toHaveLength(1);
    });

    it.each(['home', 'my-songs'] as const)('keeps the add-song sheet on %s free of a well id and an image', async (host) => {
      const app = mount();
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), fileSong('f', 20)]);
      loadOk(imageFor(VIDEO_A));
      if (host === 'my-songs') {
        await openMySongs();
        click('[data-action="open-add-song-sheet"]');
      } else {
        click('[data-action="open-youtube-link-sheet"]');
      }

      const sheet = element('[data-sheet="add-song"]');
      expect(sheet.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(imagesIn(sheet)).toHaveLength(0);
      expect(element('[data-sheet-layer="add-song"]').querySelectorAll('[data-song-art-id], img')).toHaveLength(0);
      expect(created).toHaveLength(1);
    });

    it.each(['home', 'my-songs'] as const)('keeps the MR catalog list of the sheet on %s free of a well id, and asks for none of its ids', async (host) => {
      const app = mount({ loadMrCatalog: async () => CATALOG });
      app.setTemplates([fileSong('f', 20)]);
      if (host === 'my-songs') {
        await openMySongs();
        click('[data-action="open-add-song-sheet"]');
      } else {
        click('[data-action="open-youtube-link-sheet"]');
      }
      click('[data-sheet="add-song"] [data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(root.querySelectorAll('[data-sheet="add-song"] [data-mr-catalog-row]').length).toBeGreaterThan(0));

      expect(root.querySelectorAll('[data-sheet="add-song"] [data-mr-catalog-row]')).toHaveLength(CATALOG.items.length);
      expect(root.querySelectorAll('[data-sheet="add-song"] [data-song-art-id]')).toHaveLength(0);
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      noImageAnywhere();
      expect(created).toHaveLength(0);
    });

    it('keeps the MR catalog list free of an image request even when the library lists YouTube songs', async () => {
      const app = mount({ loadMrCatalog: async () => CATALOG });
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      click('[data-action="open-youtube-link-sheet"]');
      click('[data-sheet="add-song"] [data-action="open-mr-catalog"]');
      await vi.waitFor(() => expect(root.querySelectorAll('[data-sheet="add-song"] [data-mr-catalog-row]').length).toBeGreaterThan(0));

      expect(root.querySelectorAll('[data-sheet="add-song"] [data-song-art-id]')).toHaveLength(0);
      expect(created.map((image) => image.getAttribute('src'))).toEqual([thumbnailUrl(VIDEO_A)]);
    });

    it('keeps History free of a well id and a request, with a take of a YouTube song, and asks only once the student is back on Home', async () => {
      const summary: RecordingSummary = { id: 'take-1', templateId: 'a', templateName: 'Video a', hasVideo: false, durationMs: 65_000, sizeBytes: 10, createdAt: 1 };
      const take: HistoryRecord = { id: 'take-1', templateId: 'a', createdAt: 1, durationMs: 65_000, hasVideo: false, take: FREE_TAKE, pitchSamples: [], template: { name: 'Video a', kind: 'song', sections: [] } };
      const app = mount({ onListRecordings: async () => [summary], onListHistory: async () => [take] });
      click('[data-tab-bar] [data-action="open-history"]');
      await settle();
      expect(view()).toBe('history');
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      await settle();

      expect(view()).toBe('history');
      // The take of the YouTube song is on screen, so the checks below are not about an empty list.
      expect(root.querySelectorAll('[data-history-row]').length).toBeGreaterThanOrEqual(1);
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      noImageAnywhere();
      expect(created).toHaveLength(0);

      await openHome();
      expect(created).toHaveLength(1);
      expect(wellIds()).toEqual([VIDEO_A]);
    });

    it('keeps a loaded image out of History when the student goes there from Home', async () => {
      const take: HistoryRecord = { id: 'take-1', templateId: 'a', createdAt: 1, durationMs: 65_000, hasVideo: false, take: FREE_TAKE, pitchSamples: [], template: { name: 'Video a', kind: 'song', sections: [] } };
      const app = mount({ onListHistory: async () => [take] });
      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 })]);
      const image = imageFor(VIDEO_A);
      loadOk(image);
      click('[data-tab-bar] [data-action="open-history"]');
      await settle();

      expect(view()).toBe('history');
      expect(root.querySelectorAll('[data-history-row]').length).toBeGreaterThanOrEqual(1);
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      noImageAnywhere();
      expect(created).toHaveLength(1);
    });

    it('keeps free-sing Practice free of a well id and a request, even when the list is read while it is open', async () => {
      const app = mount();
      click('[data-action="start-free-sing"]');
      expect(view()).toBe('practice');

      app.setTemplates([youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 }), fileSong('f', 20)]);
      await settle();

      expect(view()).toBe('practice');
      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      noImageAnywhere();
      expect(created).toHaveLength(0);
    });

    it('keeps the Practice screen of a YouTube song free of a well id and of any new request', async () => {
      const song = youtubeSong('a', VIDEO_A, { lastPracticedAt: 30 });
      const app = mount({
        onOpenTemplate: async () => song,
        onLeavePractice: async () => true,
        onYouTubePlayerMount: (host) => host.replaceChildren(document.createElement('iframe'))
      });
      app.setTemplates([song]);
      expect(created).toHaveLength(1);
      const image = imageFor(VIDEO_A);
      loadOk(image);

      click('[data-action="open-template"][data-template-id="a"]');
      await vi.waitFor(() => expect(view()).toBe('practice'));
      app.setTemplates([song, fileSong('f', 20)]);
      await settle();

      expect(root.querySelectorAll('[data-song-art-id]')).toHaveLength(0);
      expect(root.querySelectorAll('img')).toHaveLength(0);
      expect(created).toHaveLength(1);
    });
  });
});
