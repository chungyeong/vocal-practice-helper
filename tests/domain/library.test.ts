import { recentOrder, recentSongs, relativeDayLabel, songNameFromFileName } from '../../src/domain/library';
import type { PracticeTemplate } from '../../src/storage/local-store';

// Redesign 2026-11 §4 "R1-4 구현 기준": 최근 연습 시각, 곡 추가 (이름), 내 곡 (최근 연습 날짜).

function template(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song',
    name: '곡',
    type: 'song',
    source: { name: 'song.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 4_000, decodeStatus: 'ready', blobKey: 'song:source' },
    segment: null,
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

// Local wall-clock times, so the expectations hold in every time zone.
function local(year: number, monthIndex: number, day: number, hours = 12, minutes = 0): number {
  return new Date(year, monthIndex, day, hours, minutes).getTime();
}

describe('recent practice order', () => {
  it('orders by the recent practice time, or the creation time when never practised, newest first', () => {
    const templates = [
      template({ id: 'practised-long-ago', createdAt: 10, lastPracticedAt: 30 }),
      template({ id: 'never-practised', createdAt: 40 }),
      template({ id: 'practised-recently', createdAt: 5, lastPracticedAt: 50 })
    ];

    expect(recentOrder(templates).map((entry) => entry.id)).toEqual(['practised-recently', 'never-practised', 'practised-long-ago']);
  });

  it('uses a recent practice time of 0 instead of the creation time', () => {
    const templates = [
      template({ id: 'practised-at-zero', createdAt: 100, lastPracticedAt: 0 }),
      template({ id: 'created-at-fifty', createdAt: 50 })
    ];

    expect(recentOrder(templates).map((entry) => entry.id)).toEqual(['created-at-fifty', 'practised-at-zero']);
  });

  it('orders equal times by name', () => {
    const templates = [
      template({ id: 'c', name: '하늘', lastPracticedAt: 20 }),
      template({ id: 'a', name: '가을', createdAt: 20 }),
      template({ id: 'b', name: '나무', lastPracticedAt: 20 })
    ];

    expect(recentOrder(templates).map((entry) => entry.name)).toEqual(['가을', '나무', '하늘']);
  });

  it('keeps warm-ups and leaves the given list as it was', () => {
    const templates = [
      template({ id: 'song', createdAt: 10 }),
      template({ id: 'warmup', type: 'warmup', createdAt: 20 })
    ];

    expect(recentOrder(templates).map((entry) => entry.id)).toEqual(['warmup', 'song']);
    expect(templates.map((entry) => entry.id)).toEqual(['song', 'warmup']);
  });
});

describe('recent songs', () => {
  const templates = [
    template({ id: 'warmup', type: 'warmup', lastPracticedAt: 90 }),
    template({ id: 'song-a', lastPracticedAt: 80 }),
    template({ id: 'song-b', createdAt: 70 }),
    template({ id: 'song-c', lastPracticedAt: 60 }),
    template({ id: 'song-d', lastPracticedAt: 50 })
  ];

  it('lists the first n songs in recent practice order, without warm-ups', () => {
    expect(recentSongs(templates, 3).map((entry) => entry.id)).toEqual(['song-a', 'song-b', 'song-c']);
  });

  it('lists every song when there are fewer than n, and none for n = 0', () => {
    expect(recentSongs(templates, 10).map((entry) => entry.id)).toEqual(['song-a', 'song-b', 'song-c', 'song-d']);
    expect(recentSongs(templates, 0)).toEqual([]);
    expect(recentSongs([templates[0]], 3)).toEqual([]);
  });
});

describe('recent songs without the unplayable ones (redesign §7 R2-1, 2026-11-28)', () => {
  const youtube = (id: string, lastPracticedAt: number, unplayable?: 'removed' | 'blocked'): PracticeTemplate => template({
    id,
    lastPracticedAt,
    source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '', durationSec: 0, blobKey: null, ...(unplayable ? { unplayable } : {}) }
  });

  it.each(['removed', 'blocked'] as const)('leaves out a song marked %s, and the next songs fill in', (reason) => {
    const templates = [youtube('bad', 100, reason), template({ id: 'a', lastPracticedAt: 90 }), youtube('b', 80), template({ id: 'c', lastPracticedAt: 70 }), template({ id: 'd', lastPracticedAt: 60 })];

    expect(recentSongs(templates, 3).map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  });

  it('lists a YouTube song without a mark, and a file song that carries no such field', () => {
    expect(recentSongs([youtube('ok', 5), template({ id: 'file', lastPracticedAt: 4 })], 3).map((entry) => entry.id)).toEqual(['ok', 'file']);
  });

  it.each([null, 'unknown', 0, ''])('counts a stored mark of %j as no mark: only removed and blocked leave the recent songs', (garbage) => {
    const marked = template({ id: 'odd', lastPracticedAt: 9, source: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', title: '', durationSec: 0, blobKey: null, unplayable: garbage as never } });

    expect(recentSongs([marked], 3).map((entry) => entry.id)).toEqual(['odd']);
  });

  it('lists nothing when every song is unplayable', () => {
    expect(recentSongs([youtube('x', 5, 'blocked'), youtube('y', 4, 'removed')], 3)).toEqual([]);
  });
});

describe('song name from a file name', () => {
  // Redesign §4 R1-4 곡 추가: the extension is the part after the last dot only when it is 1–5 ASCII letters or digits.
  it.each([
    ['a.b.mp3', 'a.b'],
    ['track.flac', 'track'],
    ['take.MP3', 'take'],
    ['clip.m4a', 'clip'],
    ['Mr. Brightside', 'Mr. Brightside'],
    ['Mr. Brightside.mp3', 'Mr. Brightside'],
    ['v1.2 final', 'v1.2 final'],
    ['x.verylongext', 'x.verylongext'],
    ['x.abcde', 'x'],
    ['x.abcdef', 'x.abcdef'],
    ['x.mp-3', 'x.mp-3'],
    ['x.ｍｐ３', 'x.ｍｐ３'],
    ['song.', 'song.'],
    ['.hidden', '.hidden'],
    // A leading dot starts the name, like a hidden file's (path.extname('.m4a') is '').
    ['.m4a', '.m4a'],
    ['noext', 'noext'],
    ['  My Song  .m4a', 'My Song'],
    ['  noext  ', 'noext']
  ])('names %j as %j', (fileName, expected) => {
    expect(songNameFromFileName(fileName, '새 곡')).toBe(expected);
  });

  it.each(['', '   ', '  .mp3 ', ' .wav'])('uses the fallback for %j, which has no name before its extension', (fileName) => {
    expect(songNameFromFileName(fileName, '새 곡')).toBe('새 곡');
  });

  it('cuts a long name to 80 code points without splitting a surrogate pair', () => {
    const name = songNameFromFileName(`${'😀'.repeat(100)}.mp3`, '새 곡');

    expect(Array.from(name)).toEqual(Array.from({ length: 80 }, () => '😀'));
    expect(name).toHaveLength(160);
  });

  it('keeps an 80 code point name whole and cuts the 81st', () => {
    expect(songNameFromFileName(`${'a'.repeat(80)}.mp3`, '새 곡')).toBe('a'.repeat(80));
    expect(songNameFromFileName('a'.repeat(81), '새 곡')).toBe('a'.repeat(80));
  });

  it('strips the extension before cutting the name', () => {
    expect(songNameFromFileName(`a.b${'c'.repeat(80)}.mp3`, '새 곡')).toBe(`a.b${'c'.repeat(77)}`);
  });
});

describe('relative day label', () => {
  it('labels a template never practised as never', () => {
    expect(relativeDayLabel(undefined, local(2026, 10, 10))).toEqual({ kind: 'never' });
  });

  it('counts calendar days around midnight, not 24-hour spans', () => {
    const justAfterMidnight = local(2026, 10, 10, 0, 5);
    expect(relativeDayLabel(local(2026, 10, 10, 0, 1), justAfterMidnight)).toEqual({ kind: 'today' });
    expect(relativeDayLabel(local(2026, 10, 9, 23, 55), justAfterMidnight)).toEqual({ kind: 'yesterday' });

    const justBeforeMidnight = local(2026, 10, 10, 23, 55);
    expect(relativeDayLabel(local(2026, 10, 10, 0, 5), justBeforeMidnight)).toEqual({ kind: 'today' });
    expect(relativeDayLabel(local(2026, 10, 9, 0, 5), justBeforeMidnight)).toEqual({ kind: 'yesterday' });
    expect(relativeDayLabel(local(2026, 10, 8, 23, 59), justBeforeMidnight)).toEqual({ kind: 'days', n: 2 });
  });

  it('labels 2 to 6 days ago as days and 7 or more as the date', () => {
    const now = local(2026, 10, 10, 0, 5);
    expect(relativeDayLabel(local(2026, 10, 8, 23, 59), now)).toEqual({ kind: 'days', n: 2 });
    expect(relativeDayLabel(local(2026, 10, 4, 0, 0), now)).toEqual({ kind: 'days', n: 6 });
    expect(relativeDayLabel(local(2026, 10, 4, 23, 59), now)).toEqual({ kind: 'days', n: 6 });
    expect(relativeDayLabel(local(2026, 10, 3, 23, 59), now)).toEqual({ kind: 'date', year: 2026, month: 11, day: 3 });
    expect(relativeDayLabel(local(2025, 4, 17), now)).toEqual({ kind: 'date', year: 2025, month: 5, day: 17 });
  });

  it('counts across a month end', () => {
    const now = local(2026, 2, 1, 10, 0);
    expect(relativeDayLabel(local(2026, 1, 28, 22, 0), now)).toEqual({ kind: 'yesterday' });
    expect(relativeDayLabel(local(2026, 1, 23, 9, 0), now)).toEqual({ kind: 'days', n: 6 });
    expect(relativeDayLabel(local(2026, 1, 22, 11, 0), now)).toEqual({ kind: 'date', year: 2026, month: 2, day: 22 });
  });

  it('counts across a year end', () => {
    const now = local(2027, 0, 1, 0, 30);
    expect(relativeDayLabel(local(2026, 11, 31, 23, 30), now)).toEqual({ kind: 'yesterday' });
    expect(relativeDayLabel(local(2026, 11, 26, 0, 0), now)).toEqual({ kind: 'days', n: 6 });
    expect(relativeDayLabel(local(2026, 11, 25, 23, 59), now)).toEqual({ kind: 'date', year: 2026, month: 12, day: 25 });
  });

  it('labels the present moment and a future time as today', () => {
    const now = local(2026, 10, 10, 23, 59);
    expect(relativeDayLabel(now, now)).toEqual({ kind: 'today' });
    expect(relativeDayLabel(now + 60_000, now)).toEqual({ kind: 'today' });
    expect(relativeDayLabel(local(2026, 10, 15), now)).toEqual({ kind: 'today' });
  });
});
