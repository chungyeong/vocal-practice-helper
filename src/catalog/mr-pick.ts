/**
 * The rules the refresh batch judges a YouTube video with (redesign 2026-11 §7 R2-3d 배치 3-5): the key-change marks of a
 * title, the MR words, the song and the artist in the title, what the player needs, the order of the candidates, the play
 * check's decision and the guard before the list goes up. The batch script runs this module under Node, so it imports
 * nothing from the browser, and nothing here reaches the network.
 */

/** What the batch needs to know of one video, read from videos.list (snippet, contentDetails, status). */
export interface VideoFacts {
  readonly id: string;
  readonly title: string;
  readonly channelTitle: string;
  /** The length in seconds, or null when videos.list gave none. */
  readonly durationSeconds: number | null;
  readonly embeddable: boolean;
  readonly privacyStatus: string;
  /** Contents of regionRestriction say Korea cannot play it. */
  readonly blockedInKr: boolean;
}

export interface PlayerEvent {
  readonly type: 'state' | 'error';
  readonly value: number;
  readonly atMs: number;
}

export const MIN_DURATION_SECONDS = 60;
export const MAX_DURATION_SECONDS = 900;
const PLAYING = 1;
const BLOCKED_ERRORS: readonly number[] = [101, 150];

/** A title as the rules see it: in the NFKC form (full-width letters and signs become plain ones), with the minus look-alikes made "-". */
function ruleForm(text: string): string {
  return text.normalize('NFKC').replace(/[−–]/gu, '-');
}

const KEY_SHIFT_PATTERNS: readonly RegExp[] = [
  /[+-]\s*\d+\s*(?:키|key)/iu,
  /원키\s*[+-]/u,
  /(?:남자|여자|남|여)\s*키/u,
  /키\s*(?:다운|업|down|up)/iu,
  /\b(?:male|female)\s*key\b/iu,
  /remix|리믹스|edm/iu
];
// A key with a sharp or a flat (#, ♯, ♭ after a letter in either case, or a capital letter with "b"), right before or right
// after a "+" or "-" with a number: "F# -1", "B♭ +2", "Bb -1", "-1 (Bb)". A signed number elsewhere ("(F#m) MR 2017-09") is none.
const KEY_NAME = '(?:[A-Ga-g][#♯♭]|[A-G]b)';
const SHARP_OR_FLAT_SHIFT: readonly RegExp[] = [
  new RegExp(`${KEY_NAME}m?\\s*[/(\\[]?\\s*[+-]\\s*\\d`, 'u'),
  new RegExp(`[+-]\\s*\\d+\\s*[/)\\]]?\\s*[/(\\[]?\\s*${KEY_NAME}(?![A-Za-z])`, 'u')
];

/** Whether the title marks the video as another key than the song's own (a key count, a male or a female key, a remix). */
export function keyShiftMarked(title: string): boolean {
  const form = ruleForm(title);
  return KEY_SHIFT_PATTERNS.some((pattern) => pattern.test(form)) || SHARP_OR_FLAT_SHIFT.some((pattern) => pattern.test(form));
}

// A word has no letter or digit of any writing right before or after it ("노래방에서", "instrumental버전" hold none), except
// MR, which may follow or precede Hangul ("응급실MR") but no Latin letter or digit ("Mr. Chu", "AMR" hold none).
const CASE_FREE_WORDS = /(?<![\p{L}\p{N}])(?:inst|instrumental|karaoke)(?![\p{L}\p{N}])/iu;
const UPPER_MR = /(?<![A-Za-z0-9])MR(?![A-Za-z0-9])/u;
const KOREAN_MR_WORDS = /(?<![\p{L}\p{N}])(?:반주|노래방)(?![\p{L}\p{N}])/u;

/** Whether the title says the video is an MR: the word MR in capitals, 반주, 노래방, or inst, instrumental or karaoke in any case. */
export function isMrTitle(title: string): boolean {
  const form = title.normalize('NFKC');
  return UPPER_MR.test(form) || KOREAN_MR_WORDS.test(form) || CASE_FREE_WORDS.test(form);
}

/** Letters and digits of any writing: what makes a short name part of a longer word. */
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

function comparable(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

/** Whether `name` (already comparable) is in `text` (comparable); a name of two characters or fewer only as a word. */
function holdsName(text: string, name: string, asWord: boolean): boolean {
  if (name === '') {
    return false;
  }
  let from = 0;
  for (let at = text.indexOf(name, from); at !== -1; at = text.indexOf(name, from)) {
    if (!asWord) {
      return true;
    }
    const before = Array.from(text.slice(0, at)).at(-1);
    const after = Array.from(text.slice(at + name.length))[0];
    if ((before === undefined || !LETTER_OR_DIGIT.test(before)) && (after === undefined || !LETTER_OR_DIGIT.test(after))) {
      return true;
    }
    from = at + 1;
  }
  return false;
}

/** The title without every part in parentheses ("응급실(쾌걸춘향OST)" is "응급실"); the whole title when nothing is left. */
function titleCore(title: string): string {
  const form = title.normalize('NFKC');
  const core = form.replace(/\([^)]*\)/gu, '').trim();
  return core === '' ? form : core;
}

const FEATURED = /^\s*(?:feat|ft|narr|with)\b\.?/iu;

/** The names of an artist: the parts outside the parentheses and inside them, without the Feat. and Narr. parts. */
function artistNames(artist: string): string[] {
  const names: string[] = [];
  const form = artist.normalize('NFKC');
  const pieces: string[] = [];
  let outside = '';
  let depth = 0;
  let inside = '';
  for (const character of form) {
    if (character === '(') {
      if (depth === 0) {
        pieces.push(outside);
        outside = '';
        inside = '';
      } else {
        inside += character;
      }
      depth += 1;
    } else if (character === ')' && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        pieces.push(inside);
      } else {
        inside += character;
      }
    } else if (depth > 0) {
      inside += character;
    } else {
      outside += character;
    }
  }
  pieces.push(depth > 0 ? inside : outside);
  for (const piece of pieces) {
    if (FEATURED.test(piece)) {
      continue;
    }
    const main = piece.split(/\b(?:feat|ft|narr)\b\.?/iu)[0] ?? '';
    const name = comparable(main);
    if (name !== '' && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/**
 * Whether the video is that song by that artist: its title holds the song's title (the part outside parentheses, spaces and
 * letter case ignored) and its title or its channel's name holds one of the artist's names. A name of two characters or fewer
 * counts only as a word ("비" is not in "비밀"). A song with no artist is judged by its title alone.
 */
export function matchesSong(song: { readonly title: string; readonly artist: string }, video: VideoFacts): boolean {
  const core = comparable(titleCore(song.title));
  if (core === '' || !comparable(video.title).includes(core)) {
    return false;
  }
  const names = artistNames(song.artist);
  if (names.length === 0) {
    return true;
  }
  // Two characters or fewer is counted before the spaces go, so "a b" is not short.
  return names.some((name) => {
    const asWord = Array.from(name).length <= 2;
    return holdsName(wordForm(video.title, asWord), name, asWord) || holdsName(wordForm(video.channelTitle, asWord), name, asWord);
  });
}

/** The text a name is looked for in: without spaces for a long name, with its spaces for a short one (which needs word edges). */
function wordForm(text: string, asWord: boolean): string {
  return asWord ? text.normalize('NFKC').toLowerCase() : comparable(text);
}

/** Whether the video can be played in the app: embeddable, public, 60 seconds to 15 minutes long, and not blocked in Korea. */
export function passesFacts(video: VideoFacts): boolean {
  return video.embeddable
    && video.privacyStatus === 'public'
    && video.durationSeconds !== null
    && video.durationSeconds >= MIN_DURATION_SECONDS
    && video.durationSeconds <= MAX_DURATION_SECONDS
    && !video.blockedInKr;
}

const ORIGINAL_KEY = /원키|original\s*key/iu;

/**
 * The videos fit for the song, in the order to try them: those that pass the facts, are not on the blocklist, have no key
 * mark, say MR and are that song by that artist; the ones that say 원키 or original key first, then the others, each group in
 * the order given (the search order). The same filters judge an id of the earlier list when it is checked again.
 */
export function rankCandidates(
  song: { readonly title: string; readonly artist: string },
  videos: readonly VideoFacts[],
  blocklist: ReadonlySet<string>
): VideoFacts[] {
  const fit = videos.filter((video) => !blocklist.has(video.id)
    && passesFacts(video)
    && !keyShiftMarked(video.title)
    && isMrTitle(video.title)
    && matchesSong(song, video));
  const original = (video: VideoFacts) => ORIGINAL_KEY.test(video.title.normalize('NFKC'));
  return [...fit.filter(original), ...fit.filter((video) => !original(video))];
}

/**
 * Whether the play check passed: the player told PLAYING within `timeoutMs` and told no error 101 or 150 before it. Events
 * are judged in the order of their time, not of their arrival.
 */
export function interpretPlayerEvents(events: readonly PlayerEvent[], timeoutMs: number): boolean {
  const ordered = [...events].sort((first, second) => first.atMs - second.atMs);
  for (const event of ordered) {
    if (event.atMs > timeoutMs) {
      return false;
    }
    if (event.type === 'error' && BLOCKED_ERRORS.includes(event.value)) {
      return false;
    }
    if (event.type === 'state' && event.value === PLAYING) {
      return true;
    }
  }
  return false;
}

/** Why the list must not go up, or null: no song has a video, or fewer than half as many as the earlier list had (exactly half goes up). */
export function deployGuard(withVideoNow: number, withVideoBefore: number): string | null {
  if (withVideoNow === 0) {
    return 'no song has a video: the lookups probably failed, so nothing is published';
  }
  if (withVideoNow * 2 < withVideoBefore) {
    return `${withVideoNow} songs have a video, fewer than half of the ${withVideoBefore} of the earlier list: nothing is published`;
  }
  return null;
}

const ISO_DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/u;

/** The seconds of an ISO 8601 duration as videos.list writes it ("PT3M20S"), or null when it is none (weeks, years, empty). */
export function parseIsoDuration(value: string): number | null {
  const parts = ISO_DURATION.exec(value);
  if (!parts || value === 'P' || value.endsWith('T')) {
    return null;
  }
  const [days, hours, minutes, seconds] = [parts[1], parts[2], parts[3], parts[4]].map((part) => (part === undefined ? 0 : Number(part)));
  return (days ?? 0) * 86_400 + (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (seconds ?? 0);
}
