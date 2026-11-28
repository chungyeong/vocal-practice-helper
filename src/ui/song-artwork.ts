import { isYouTubeTemplate, type PracticeTemplate } from '../storage/local-store';
import { youtubeThumbnailUrl } from '../youtube/link';
import { escapeAttribute } from './practice-screen';

/**
 * Thumbnails of YouTube songs in the song rows of Home and My songs (redesign 2026-11 §12-3 H2b). The markup only marks
 * the 40 px well with the video id and never holds a picture; after each render the app asks for the pictures of the
 * marked wells. Each video id is requested once, with no referrer, by one preload image; only a 320x180 answer counts,
 * and that very element is moved into the live well, so drawing a list again never requests again.
 */

type ThumbnailStatus = 'loading' | 'loaded' | 'failed';

interface Thumbnail {
  status: ThumbnailStatus;
  image: HTMLImageElement;
}

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_HEIGHT = 180;

const thumbnails = new Map<string, Thumbnail>();
let createImage: () => HTMLImageElement = () => new Image();

/** The icon well of a song row: marked with the video id for a YouTube song with a valid id, plain otherwise. */
export function songArtworkMarkup(song: PracticeTemplate, icon: string): string {
  if (isYouTubeTemplate(song) && youtubeThumbnailUrl(song.source.videoId) !== null) {
    return `<span class="song-icon song-art" aria-hidden="true" data-song-art-id="${escapeAttribute(song.source.videoId)}">${icon}</span>`;
  }
  return `<span class="song-icon" aria-hidden="true">${icon}</span>`;
}

/**
 * Whether a child of a kept node is the picture this module put in that well for the video it still shows. The markup
 * never holds the picture, so a redraw that patches the well in place keeps such a child instead of taking it out and
 * putting it back: a pressed node taken out of the page before the release gets no click.
 */
export function isShownThumbnail(parent: Element, node: ChildNode): boolean {
  if (!(node instanceof HTMLImageElement) || !node.classList.contains('song-art-image')) {
    return false;
  }
  const url = youtubeThumbnailUrl(parent.getAttribute('data-song-art-id') ?? '');
  return url !== null && node.src === url;
}

/**
 * Requests the thumbnail of every marked well under the root that has no request yet, and fills the wells of the ids
 * that already loaded. An id with any status is never requested again; a failed id attaches nothing.
 */
export function requestThumbnails(root: ParentNode): void {
  const filled = new Set<string>();
  for (const well of Array.from(root.querySelectorAll<HTMLElement>('[data-song-art-id]'))) {
    const id = well.dataset.songArtId ?? '';
    const url = youtubeThumbnailUrl(id);
    if (url === null) {
      continue;
    }
    const known = thumbnails.get(id);
    if (!known) {
      startRequest(id, url);
    } else if (known.status === 'loaded' && !filled.has(id)) {
      filled.add(id);
      attach(wellsOf(root, id), known.image);
    }
  }
}

function startRequest(id: string, url: string): void {
  const image = createImage();
  const thumbnail: Thumbnail = { status: 'loading', image };
  thumbnails.set(id, thumbnail);
  // The policy is set before the address, so no request leaves with a referrer.
  image.referrerPolicy = 'no-referrer';
  image.alt = '';
  image.decoding = 'async';
  image.className = 'song-art-image';
  image.addEventListener('load', () => {
    if (thumbnail.status !== 'loading') {
      return;
    }
    // The image server answers a missing video with a 120x90 grey picture, which is a failure.
    if (image.naturalWidth === THUMBNAIL_WIDTH && image.naturalHeight === THUMBNAIL_HEIGHT) {
      thumbnail.status = 'loaded';
      attach(wellsOf(document, id), image);
    } else {
      thumbnail.status = 'failed';
    }
  });
  image.addEventListener('error', () => {
    if (thumbnail.status === 'loading') {
      thumbnail.status = 'failed';
    }
  });
  image.src = url;
}

function wellsOf(scope: ParentNode, id: string): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(`[data-song-art-id="${id}"]`));
}

/**
 * Fills the given wells of one id that hold no picture: the preload element itself goes into the first of them
 * (leaving any older well it was in), a clone of it into each further one. A clone has the same address and is served
 * from the document's image list, so it makes no new request. A load that finishes after a re-render passes the wells
 * now in the document; a later pass passes the wells of the root it draws.
 */
function attach(wells: readonly HTMLElement[], image: HTMLImageElement): void {
  let placed = wells.some((well) => image.parentElement === well);
  for (const well of wells) {
    if (well.querySelector('img')) {
      continue;
    }
    if (placed) {
      well.append(image.cloneNode() as HTMLImageElement);
    } else {
      well.append(image);
      placed = true;
    }
  }
}

/** Test seam: the way a preload image is created. */
export function setThumbnailImageFactory(factory: () => HTMLImageElement): void {
  createImage = factory;
}

/** Test seam: forgets every id; the image factory is kept. */
export function resetThumbnails(): void {
  thumbnails.clear();
}
