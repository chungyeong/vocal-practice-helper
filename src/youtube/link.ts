import { truncateCodePoints } from '../domain/sections';
import { MAX_SONG_NAME_LENGTH } from '../domain/library';

/**
 * YouTube links, ids and titles (redesign 2026-11 §7 "R2-1 구현 기준"): the link check of the add-song sheet, the
 * oEmbed address the title is read from, the song name made from a title and the MR search opened from a blocked
 * video.
 */

/** Why a pasted text gives no video: nothing pasted, no YouTube link, a playlist only, or no valid video id. */
export type YouTubeLinkRejection = 'empty' | 'not-youtube' | 'playlist-only' | 'no-video-id';

export type YouTubeLinkResult = { ok: true; videoId: string } | { ok: false; reason: YouTubeLinkRejection };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
// The only hosts a link may name, compared without letter case; any other subdomain or look-alike is refused.
const YOUTUBE_HOSTS: ReadonlySet<string> = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);
// A link of a share text: an optional http(s) scheme, the host as written, then the path, the query and a fragment.
const LINK = /^(?:(https?):\/\/)?([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i;
const HTTP_SCHEME = /https?:\/\//i;
// Characters around a link in a share text: before it anything but a letter or digit, after it closing punctuation
// and any character a link never ends with.
const LEADING_NOISE = /^[^A-Za-z0-9]+/;
const TRAILING_NOISE = /[^A-Za-z0-9_\-/=&%#]+$/;
// YouTube's embed of a playlist names it in the place of a video id.
const PLAYLIST_EMBED = 'videoseries';

/** Whether a value is an 11-character YouTube video id. */
export function isYouTubeVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID.test(value);
}

/**
 * The video of the first YouTube link in a pasted text (redesign §7 링크 검사). White space around the link and
 * other text before and after it, as in a share text, are allowed; a link to another site before it does not count.
 * The id is read as written, so an encoded id is refused.
 */
export function parseYouTubeLink(text: string): YouTubeLinkResult {
  const tokens = text.split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) {
    return { ok: false, reason: 'empty' };
  }
  for (const token of tokens) {
    const trimmed = token.replace(LEADING_NOISE, '').replace(TRAILING_NOISE, '');
    // A token that is no link may have text glued before one, as in "Watch:https://…": the link is read from its
    // http(s) scheme on. A token that is a link keeps any other link in its query as part of it.
    const scheme = HTTP_SCHEME.exec(trimmed);
    const link = youtubeLinkOf(trimmed) ?? (scheme ? youtubeLinkOf(trimmed.slice(scheme.index)) : null);
    if (link) {
      return videoOf(link);
    }
  }
  return { ok: false, reason: 'not-youtube' };
}

interface YouTubeLinkParts {
  host: string;
  path: string;
  query: string;
}

/**
 * The parts of a link naming an allowed YouTube host; null for any other text or address. Another scheme leaves its
 * colon in the host part, so no allowed host matches it.
 */
function youtubeLinkOf(token: string): YouTubeLinkParts | null {
  const parts = LINK.exec(token);
  if (!parts) {
    return null;
  }
  const host = parts[2].toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return null;
  }
  return { host, path: parts[3], query: parts[4]?.slice(1) ?? '' };
}

function videoOf(link: YouTubeLinkParts): YouTubeLinkResult {
  const id = rawVideoId(link);
  if (id !== null && id !== PLAYLIST_EMBED && VIDEO_ID.test(id)) {
    return { ok: true, videoId: id };
  }
  return { ok: false, reason: queryValue(link.query, 'list') ? 'playlist-only' : 'no-video-id' };
}

/** The video id as written in the link: the youtu.be path, the first `v` of a watch page, or a shorts or embed path. */
function rawVideoId(link: YouTubeLinkParts): string | null {
  const segments = link.path.replace(/\/$/, '').split('/').slice(1);
  if (link.host === 'youtu.be') {
    return segments.length === 1 ? segments[0] : null;
  }
  if (segments.length === 1 && segments[0] === 'watch') {
    return queryValue(link.query, 'v');
  }
  if (segments.length === 2 && (segments[0] === 'shorts' || segments[0] === 'embed')) {
    return segments[1];
  }
  return null;
}

/** The first raw value of a query parameter, not decoded; null when it is missing or empty. */
function queryValue(query: string, name: string): string | null {
  const prefix = `${name}=`;
  const value = query.split('&').find((part) => part.startsWith(prefix))?.slice(prefix.length);
  return value ? value : null;
}

/** The oEmbed address of a video's title (redesign §7 제목). */
export function youtubeOEmbedUrl(videoId: string): string {
  return `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
}

/**
 * The address of a video's thumbnail (redesign §12-3 주소): the 320x180 picture of the image server, only for an
 * 11-character video id; null for any other id, so no request is made for it.
 */
export function youtubeThumbnailUrl(videoId: string): string | null {
  return VIDEO_ID.test(videoId) ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : null;
}

/** The name of a song made from its source title: trimmed and cut to 80 code points, or the fallback without one. */
export function youtubeSongName(title: string, fallback: string): string {
  const name = truncateCodePoints(title.trim(), MAX_SONG_NAME_LENGTH);
  return name === '' ? fallback : name;
}

// Brackets with what they hold, the official and video words of a title, and emoji with their joiners.
const BRACKETED = /\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】|\{[^}]*\}|〔[^〕]*〕/gu;
const VIDEO_WORDS = /\b(?:official\s+(?:music\s+)?(?:video|audio|mv)|music\s+video|lyric\s+video|official|m\/v|mv)\b/giu;
const EMOJI = /\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu;
const EDGE_SEPARATORS = /^[\s|\-–—:·/]+|[\s|\-–—:·/]+$/gu;

/**
 * The words of the MR search of a blocked video (redesign §7 차단·오류): the source title without brackets and what
 * they hold, the MV and official words and emoji, then "MR" and the key words of the recommended key when there are
 * some (redesign §6 R3-5). A title made only of such words is kept as written.
 */
export function mrSearchQuery(title: string, keyWord = ''): string {
  const cleaned = title
    .replace(BRACKETED, ' ')
    .replace(VIDEO_WORDS, ' ')
    .replace(EMOJI, ' ')
    .replace(/\s+/gu, ' ')
    .replace(EDGE_SEPARATORS, '');
  return `${cleaned === '' ? title.trim() : cleaned} MR${keyWord === '' ? '' : ` ${keyWord}`}`;
}

/** The YouTube search for an MR of the video, opened outside the app; null without a source title. */
export function mrSearchUrl(title: string, keyWord = ''): string | null {
  if (title.trim() === '') {
    return null;
  }
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(mrSearchQuery(title, keyWord))}`;
}
