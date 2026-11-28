// @vitest-environment jsdom

import type { PracticeTemplate } from '../../src/storage/local-store';
import { requestThumbnails, resetThumbnails, setThumbnailImageFactory, songArtworkMarkup } from '../../src/ui/song-artwork';
import { youtubeThumbnailUrl } from '../../src/youtube/link';

// Redesign 2026-11 §12-3 H2b (module level of AC1-4): the artwork placeholder markup, one preload per video id with no
// referrer, the 320x180 success rule, and the preload element itself moving into the live placeholder.

// jsdom serializes a valueless attribute with ="", so the icon is written that way to compare with innerHTML.
const ICON = '<svg data-test-icon=""></svg>';
const ID_A = 'dQw4w9WgXcQ';
const ID_B = 'aaaaaaaaaaa';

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

function createYouTubeTemplate(videoId: string, overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return createTemplate({
    id: `yt-${videoId}`,
    name: 'Clip',
    source: { kind: 'youtube', videoId, title: '', durationSec: 0, blobKey: null },
    ...overrides
  });
}

interface FakeImage {
  element: HTMLImageElement;
  /** The order in which referrerPolicy and src were assigned. */
  assignments: string[];
}

interface Fake {
  images: FakeImage[];
  /** The preload image of the n-th factory call. */
  image: (index: number) => HTMLImageElement;
}

/** A real jsdom image whose naturalWidth/naturalHeight the test defines and whose load/error it dispatches by hand. */
function installFakeImages(): Fake {
  const images: FakeImage[] = [];
  setThumbnailImageFactory(() => {
    const element = document.createElement('img');
    const assignments: string[] = [];
    const nativeSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(element, 'referrerPolicy', {
      configurable: true,
      get: () => element.getAttribute('referrerpolicy') ?? '',
      set: (value: string) => {
        assignments.push('referrerPolicy');
        element.setAttribute('referrerpolicy', value);
      }
    });
    Object.defineProperty(element, 'src', {
      configurable: true,
      get: () => nativeSrc?.get?.call(element) as string,
      set: (value: string) => {
        assignments.push('src');
        nativeSrc?.set?.call(element, value);
      }
    });
    images.push({ element, assignments });
    return element;
  });
  return { images, image: (index) => images[index]!.element };
}

function finish(image: HTMLImageElement, width: number, height: number): void {
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(image, 'naturalHeight', { configurable: true, value: height });
  image.dispatchEvent(new Event('load'));
}

function succeed(image: HTMLImageElement): void {
  finish(image, 320, 180);
}

function fail(image: HTMLImageElement): void {
  image.dispatchEvent(new Event('error'));
}

/** A list of artwork wells for the given songs, attached to the document as the app's root is. */
function mountRoot(...songs: PracticeTemplate[]): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = songs.map((song) => songArtworkMarkup(song, ICON)).join('');
  document.body.append(root);
  return root;
}

function wells(root: ParentNode, id?: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(id ? `[data-song-art-id="${id}"]` : '.song-icon'));
}

function imagesIn(root: ParentNode): HTMLImageElement[] {
  return Array.from(root.querySelectorAll('img'));
}

let fake: Fake;

beforeEach(() => {
  resetThumbnails();
  fake = installFakeImages();
});

afterEach(() => {
  resetThumbnails();
  document.body.innerHTML = '';
});

describe('songArtworkMarkup', () => {
  // AC1 (confirm): a YouTube song with a valid id gets a marked well; AC3 (bypass): the markup never holds an image.
  it('marks the well of a YouTube song with a valid id and keeps the icon inside', () => {
    expect(songArtworkMarkup(createYouTubeTemplate(ID_A), ICON)).toBe(`<span class="song-icon song-art" aria-hidden="true" data-song-art-id="${ID_A}">${ICON}</span>`);
  });

  it('never holds an <img>, before a request, while loading, after a success and after a failure', () => {
    const song = createYouTubeTemplate(ID_A);
    const markups: string[] = [songArtworkMarkup(song, ICON)];
    const root = mountRoot(song);
    requestThumbnails(root);
    markups.push(songArtworkMarkup(song, ICON));
    succeed(fake.image(0));
    markups.push(songArtworkMarkup(song, ICON));
    const failing = createYouTubeTemplate(ID_B);
    requestThumbnails(mountRoot(failing));
    fail(fake.image(1));
    markups.push(songArtworkMarkup(failing, ICON), songArtworkMarkup(song, ICON));
    for (const markup of markups) {
      expect(markup).not.toContain('<img');
    }
  });

  // AC1 (bypass): a file song asks for nothing.
  it('gives a file song the plain well with no art id', () => {
    expect(songArtworkMarkup(createTemplate(), ICON)).toBe(`<span class="song-icon" aria-hidden="true">${ICON}</span>`);
  });

  // AC2 (confirm): an id that does not fit gets the plain well and no request.
  it.each([
    ['10 characters', 'dQw4w9WgXc'],
    ['12 characters', 'dQw4w9WgXcQQ'],
    ['a slash', 'dQw4w9/gXcQ'],
    ['a markup-breaking quote', 'dQw4w9"><gXc'],
    ['empty', '']
  ])('gives a YouTube song with an invalid id (%s) the plain well with no art id and requests nothing', (_label, videoId) => {
    const markup = songArtworkMarkup(createYouTubeTemplate(videoId), ICON);
    expect(markup).toBe(`<span class="song-icon" aria-hidden="true">${ICON}</span>`);
    expect(markup).not.toContain('data-song-art-id');
    requestThumbnails(mountRoot(createYouTubeTemplate(videoId)));
    expect(fake.images).toHaveLength(0);
  });
});

describe('requestThumbnails: one request per video id', () => {
  // AC1 (bypass): nothing to request without a marked well.
  it('makes no request for a root without artwork wells, a file song or an unmarked icon', () => {
    const root = mountRoot(createTemplate());
    requestThumbnails(root);
    requestThumbnails(document.createElement('div'));
    expect(fake.images).toHaveLength(0);
    expect(imagesIn(root)).toHaveLength(0);
  });

  // AC1 (confirm): the request goes to the SDD address.
  it('requests the mqdefault address of each id and one image per id', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A), createYouTubeTemplate(ID_B), createTemplate({ id: 'file' }));
    requestThumbnails(root);
    expect(fake.images).toHaveLength(2);
    expect(fake.image(0).src).toBe(youtubeThumbnailUrl(ID_A));
    expect(fake.image(1).src).toBe(youtubeThumbnailUrl(ID_B));
    expect(fake.image(0).src).toBe(`https://i.ytimg.com/vi/${ID_A}/mqdefault.jpg`);
  });

  // AC3 (confirm/bypass): the same id never starts a second request, in any status.
  it('does not request the same id twice across two roots while the first request is loading', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    expect(fake.images).toHaveLength(1);
  });

  it('does not request the same id twice when the same root is passed again while loading', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    requestThumbnails(root);
    expect(fake.images).toHaveLength(1);
  });

  it('does not request the same id again once it loaded', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    succeed(fake.image(0));
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    expect(fake.images).toHaveLength(1);
  });

  it('does not request the same id again once it failed (a 120x90 answer)', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    finish(fake.image(0), 120, 90);
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    expect(fake.images).toHaveLength(1);
  });

  it('does not request the same id again once it failed (an error)', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    fail(fake.image(0));
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    expect(fake.images).toHaveLength(1);
  });

  it('keeps one request per id when two songs of one root share it', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A, { id: 'one' }), createYouTubeTemplate(ID_A, { id: 'two' })));
    expect(fake.images).toHaveLength(1);
  });

  it('forgets every id on reset so the next pass requests again', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    resetThumbnails();
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    expect(fake.images).toHaveLength(2);
  });
});

describe('requestThumbnails: no referrer', () => {
  // AC4 (confirm): the preload carries no-referrer and the prescribed attributes.
  it('configures the preload image with no-referrer, an empty alt, async decoding and its class', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    const image = fake.image(0);
    expect(image.referrerPolicy).toBe('no-referrer');
    expect(image.alt).toBe('');
    expect(image.decoding).toBe('async');
    expect(image.classList.contains('song-art-image')).toBe(true);
  });

  // AC4 (bypass): a policy set after src would let the request leave with a referrer.
  it('sets referrerPolicy before src', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A), createYouTubeTemplate(ID_B)));
    for (const { assignments } of fake.images) {
      expect(assignments).toContain('referrerPolicy');
      expect(assignments).toContain('src');
      expect(assignments.indexOf('referrerPolicy')).toBeLessThan(assignments.indexOf('src'));
    }
  });

  it('keeps no-referrer on the image that is attached after the load', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    succeed(fake.image(0));
    expect(imagesIn(root)[0]!.referrerPolicy).toBe('no-referrer');
    expect(imagesIn(root)[0]!.alt).toBe('');
  });
});

describe('requestThumbnails: success and the placeholder', () => {
  // AC3 (bypass): while loading the icon alone shows.
  it('puts no image in the well while the request is loading', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    expect(imagesIn(root)).toHaveLength(0);
    expect(wells(root)[0]!.innerHTML).toBe(ICON);
  });

  // AC1 (confirm): a 320x180 load puts THE preload element into the well, the icon staying.
  it('attaches the very preload element to the well on a 320x180 load', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    succeed(fake.image(0));
    const [well] = wells(root, ID_A);
    expect(imagesIn(root)).toHaveLength(1);
    expect(imagesIn(root)[0]).toBe(fake.image(0));
    expect(fake.image(0).parentElement).toBe(well);
    expect(fake.images).toHaveLength(1);
  });

  it('attaches the preload element right away when a later pass finds the id already loaded', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    succeed(fake.image(0));
    const later = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(later);
    expect(imagesIn(later)).toEqual([fake.image(0)]);
    expect(fake.images).toHaveLength(1);
  });

  it('attaches a load that finishes after a re-render to the new well, not to the removed one', () => {
    const first = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(first);
    first.remove();
    const second = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(second);
    expect(fake.images).toHaveLength(1);
    succeed(fake.image(0));
    expect(imagesIn(second)).toEqual([fake.image(0)]);
    expect(imagesIn(first)).toHaveLength(0);
  });

  it('fills only the wells of the id that loaded', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A), createYouTubeTemplate(ID_B));
    requestThumbnails(root);
    succeed(fake.image(1));
    expect(imagesIn(wells(root, ID_A)[0]!)).toHaveLength(0);
    expect(imagesIn(wells(root, ID_B)[0]!)).toEqual([fake.image(1)]);
  });

  // AC3 (confirm): a re-render moves the same element; AC3 (bypass): no second request for the screen.
  it('moves the same element into the new well when the list is drawn again, out of the old detached one', () => {
    const first = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(first);
    succeed(fake.image(0));
    expect(imagesIn(first)).toEqual([fake.image(0)]);
    first.remove();
    const second = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(second);
    expect(imagesIn(second)).toEqual([fake.image(0)]);
    expect(imagesIn(first)).toHaveLength(0);
    expect(fake.images).toHaveLength(1);
  });

  it('leaves an already filled well alone on a repeated pass', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    succeed(fake.image(0));
    requestThumbnails(root);
    requestThumbnails(root);
    expect(imagesIn(root)).toEqual([fake.image(0)]);
    expect(fake.images).toHaveLength(1);
  });

  // AC3: two live wells of one id: the second gets a clone with the same address and no new request.
  it('gives the second live well of the same id a clone of the preload element', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A, { id: 'one' }), createYouTubeTemplate(ID_A, { id: 'two' }));
    requestThumbnails(root);
    succeed(fake.image(0));
    const [firstWell, secondWell] = wells(root, ID_A);
    const first = firstWell!.querySelector('img');
    const second = secondWell!.querySelector('img');
    expect(first).toBe(fake.image(0));
    expect(second).not.toBeNull();
    expect(second).not.toBe(fake.image(0));
    expect(second!.getAttribute('src')).toBe(fake.image(0).getAttribute('src'));
    expect(second!.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(second!.alt).toBe('');
    expect(imagesIn(root)).toHaveLength(2);
    expect(fake.images).toHaveLength(1);
  });

  it('gives the wells of a later pass the preload element once and a clone for the rest', () => {
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    succeed(fake.image(0));
    const later = mountRoot(createYouTubeTemplate(ID_A, { id: 'one' }), createYouTubeTemplate(ID_A, { id: 'two' }));
    requestThumbnails(later);
    const [firstWell, secondWell] = wells(later, ID_A);
    expect(firstWell!.querySelector('img')).toBe(fake.image(0));
    expect(secondWell!.querySelector('img')).not.toBe(fake.image(0));
    expect(imagesIn(later)).toHaveLength(2);
    expect(fake.images).toHaveLength(1);
  });
});

describe('requestThumbnails: failure', () => {
  // AC3 (confirm): a 120x90 grey picture is a failure.
  it('attaches no image on a 120x90 load, the grey picture of a missing video', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    finish(fake.image(0), 120, 90);
    expect(imagesIn(root)).toHaveLength(0);
    expect(wells(root)[0]!.innerHTML).toBe(ICON);
  });

  // AC3 (bypass): only exactly 320x180 passes.
  it.each([
    ['320x181', 320, 181],
    ['321x180', 321, 180],
    ['180x320', 180, 320],
    ['640x360', 640, 360],
    ['0x0', 0, 0]
  ])('attaches no image on a %s load', (_label, width, height) => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    finish(fake.image(0), width, height);
    expect(imagesIn(root)).toHaveLength(0);
    requestThumbnails(mountRoot(createYouTubeTemplate(ID_A)));
    expect(fake.images).toHaveLength(1);
  });

  it('attaches no image on an error, a block or a network failure', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    fail(fake.image(0));
    expect(imagesIn(root)).toHaveLength(0);
    expect(wells(root)[0]!.innerHTML).toBe(ICON);
  });

  it('never attaches a failed id on later passes, in the same root or a new one', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(root);
    fail(fake.image(0));
    requestThumbnails(root);
    const later = mountRoot(createYouTubeTemplate(ID_A));
    requestThumbnails(later);
    expect(imagesIn(root)).toHaveLength(0);
    expect(imagesIn(later)).toHaveLength(0);
    expect(fake.images).toHaveLength(1);
  });

  it('keeps one failed id from taking the picture of another id away', () => {
    const root = mountRoot(createYouTubeTemplate(ID_A), createYouTubeTemplate(ID_B));
    requestThumbnails(root);
    fail(fake.image(0));
    succeed(fake.image(1));
    expect(imagesIn(wells(root, ID_A)[0]!)).toHaveLength(0);
    expect(imagesIn(wells(root, ID_B)[0]!)).toEqual([fake.image(1)]);
  });
});
