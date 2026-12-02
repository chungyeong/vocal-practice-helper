import { describe, expect, it } from 'vitest';
import { compareWithSongs, SONG_PEAKS, type SongPeak } from '../../src/share/song-peaks';
import { formatNoteName } from '../../src/ui/note-notation';

// redesign-2026-11.md 12-9 (H6): the benchmark songs and the choice of the song a singer reaches and the next one to try.

// The researched top notes as written by the research: the title, the scientific name and the Korean name (1옥 = octave 3, so A4 is 2옥 라).
const EXPECTED_TOPS: Array<[string, string, string]> = [
  ['밤편지', 'B4', '2옥 시'],
  ['기다리다', 'C5', '3옥 도'],
  ['인연', 'C#5', '3옥 도#'],
  ['사건의 지평선', 'D5', '3옥 레'],
  ['오르막길', 'D5', '3옥 레'],
  ['친구라도 될 걸 그랬어', 'D5', '3옥 레'],
  ['첫눈처럼 너에게 가겠다', 'E5', '3옥 미'],
  ['꿈에', 'F5', '3옥 파'],
  ['체념', 'F5', '3옥 파'],
  ['그런 일은', 'F#5', '3옥 파#'],
  ['좋은 날', 'F#5', '3옥 파#'],
  ['Tears', 'G5', '3옥 솔'],
  ['옛사랑', 'C#4', '2옥 도#'],
  ['스토커', 'F#4', '2옥 파#'],
  ['사랑합니다', 'G4', '2옥 솔'],
  ['너의 모든 순간', 'G#4', '2옥 솔#'],
  ['모든 날, 모든 순간', 'G#4', '2옥 솔#'],
  ['가시', 'A4', '2옥 라'],
  ['너였다면', 'A4', '2옥 라'],
  ['눈의 꽃', 'A4', '2옥 라'],
  ['사랑했나봐', 'A4', '2옥 라'],
  ['중독된 사랑', 'A4', '2옥 라'],
  ['거리에서', 'A#4', '2옥 라#'],
  ['눈사람', 'A#4', '2옥 라#'],
  ['보고 싶다', 'A#4', '2옥 라#'],
  ['사랑아', 'A#4', '2옥 라#'],
  ['응급실', 'A#4', '2옥 라#'],
  ['좋니', 'A#4', '2옥 라#'],
  ['가을 안부', 'B4', '2옥 시'],
  ['말리꽃', 'B4', '2옥 시'],
  ['소주 한잔', 'B4', '2옥 시'],
  ['하늘을 달리다', 'B4', '2옥 시'],
  ['벌써 일년', 'C5', '3옥 도'],
  ['삭제', 'C5', '3옥 도'],
  ['야생화', 'C5', '3옥 도'],
  ['포장마차', 'C5', '3옥 도'],
  ['행복하지 말아요', 'C5', '3옥 도'],
  ['One Love', 'C#5', '3옥 도#'],
  ['너를 위해', 'C#5', '3옥 도#'],
  ['이미 슬픈 사랑', 'C#5', '3옥 도#'],
  ['헤어지자 말해요', 'C#5', '3옥 도#'],
  ['My Way', 'D5', '3옥 레'],
  ['어디에도', 'D5', '3옥 레'],
  ['바람기억', 'D#5', '3옥 레#'],
  ['형', 'D#5', '3옥 레#']
];

// The fame order of the artists the list puts first at a shared note (the coordinator's priority); 99 is every other song.
function fameRank(entry: SongPeak): number {
  const ranks: Array<[string, number]> = [['박효신', 1], ['김범수', 2], ['나얼', 3], ['브라운아이즈', 3], ['이수', 4], ['MC THE MAX', 4], ['소찬휘', 6], ['임재범', 7], ['더원', 8], ['윤도현', 9], ['버즈', 10], ['거미', 11], ['에일리', 12]];
  if (entry.artist === '아이유' && entry.title === '좋은 날') {
    return 5;
  }
  return ranks.find(([artist]) => artist === entry.artist)?.[1] ?? 99;
}

function song(title: string, topMidi: number, inCatalog: boolean): SongPeak {
  return { title, artist: 'artist', voice: 'male', topMidi, inCatalog, sources: ['https://a.example/1', 'https://b.example/2'], note: '' };
}

// One measurement time and the pair of songs it gives a singer whose highest note is C5 (the pick must not change between versions).
const PIN_TIME = Date.UTC(2026, 11, 2, 3, 0);
const PINNED = { reached: '포장마차', next: '이미 슬픈 사랑' };

const byTitle = (title: string) => {
  const found = SONG_PEAKS.find((entry) => entry.title === title);
  if (found === undefined) {
    throw new Error(`No benchmark song ${title}.`);
  }
  return found;
};

describe('the benchmark song list', () => {
  it('holds the 45 researched songs', () => {
    expect(SONG_PEAKS.map((entry) => entry.title).sort()).toEqual(EXPECTED_TOPS.map(([title]) => title).sort());
  });

  it('lists the songs from the lowest top note to the highest', () => {
    const tops = SONG_PEAKS.map((entry) => entry.topMidi);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
  });

  it('puts the iconic karaoke benchmarks first among the songs with the same top note, then the rest in the order of the research', () => {
    const researchIndex = (title: string) => EXPECTED_TOPS.findIndex(([name]) => name === title);
    for (const top of new Set(SONG_PEAKS.map((entry) => entry.topMidi))) {
      const group = SONG_PEAKS.filter((entry) => entry.topMidi === top);
      const ranks = group.map(fameRank);
      expect(ranks, `ranks at ${top}`).toEqual([...ranks].sort((a, b) => a - b));
      const rest = group.filter((entry) => fameRank(entry) === 99).map((entry) => researchIndex(entry.title));
      expect(rest, `the rest at ${top}`).toEqual([...rest].sort((a, b) => a - b));
    }
  });

  it('pins the order of the songs where the iconic ones share a note', () => {
    const at = (top: number) => SONG_PEAKS.filter((entry) => entry.topMidi === top).map((entry) => entry.title);
    expect(at(69).slice(0, 3)).toEqual(['눈의 꽃', '사랑했나봐', '가시']);
    expect(at(70).slice(0, 2)).toEqual(['보고 싶다', '사랑아']);
    expect(at(72).slice(0, 3)).toEqual(['야생화', '벌써 일년', '행복하지 말아요']);
    expect(at(73).slice(0, 2)).toEqual(['One Love', '너를 위해']);
    expect(at(74).slice(0, 3)).toEqual(['My Way', '어디에도', '친구라도 될 걸 그랬어']);
    expect(at(75)).toEqual(['바람기억', '형']);
    expect(at(78)).toEqual(['좋은 날', '그런 일은']);
  });

  it.each(EXPECTED_TOPS)('stores %s as the MIDI number of %s, named %s in the Korean octave notation', (title, scientific, korean) => {
    const entry = byTitle(title);
    expect(formatNoteName(entry.topMidi, { locale: 'en', notation: 'scientific' })).toBe(scientific.replace('#', '♯'));
    expect(formatNoteName(entry.topMidi, { locale: 'ko', notation: 'korean' })).toBe(korean.replace('#', '♯'));
  });

  it('has two or more distinct https sources, a title, an artist and a whole MIDI top note for every song', () => {
    for (const entry of SONG_PEAKS) {
      expect(entry.sources.length, entry.title).toBeGreaterThanOrEqual(2);
      expect(new Set(entry.sources).size, `${entry.title} sources are distinct`).toBe(entry.sources.length);
      for (const source of entry.sources) {
        expect(() => new URL(source), `${entry.title}: ${source}`).not.toThrow();
        expect(new URL(source).protocol, `${entry.title}: ${source}`).toBe('https:');
      }
      expect(Number.isInteger(entry.topMidi), entry.title).toBe(true);
      expect(entry.topMidi, entry.title).toBeGreaterThanOrEqual(60);
      expect(entry.topMidi, entry.title).toBeLessThanOrEqual(84);
      expect(entry.title.trim(), 'title').not.toBe('');
      expect(entry.artist.trim(), `${entry.title} artist`).not.toBe('');
    }
  });

  it('lists no song twice and says which songs are in the MR catalog', () => {
    expect(new Set(SONG_PEAKS.map((entry) => `${entry.artist}/${entry.title}`)).size).toBe(SONG_PEAKS.length);
    expect(SONG_PEAKS.filter((entry) => entry.inCatalog)).toHaveLength(29);
    expect(SONG_PEAKS.filter((entry) => entry.voice === 'female')).toHaveLength(12);
  });

  it('spans from C#4 up to G5 so that every singer with a mid range has a song on both sides', () => {
    const tops = SONG_PEAKS.map((entry) => entry.topMidi);
    expect([Math.min(...tops), Math.max(...tops)]).toEqual([61, 79]);
  });
});

// A measurement time like the ones the app stores (milliseconds since 1970), and a run of many different ones.
const BASE_TIME = Date.UTC(2026, 11, 2, 3, 0);
const TIMES = Array.from({ length: 3000 }, (_, index) => BASE_TIME + index * 997);
const tops = [...new Set(SONG_PEAKS.map((entry) => entry.topMidi))];
const group = (top: number) => SONG_PEAKS.filter((entry) => entry.topMidi === top);

describe('the song a singer reaches and the next one to try', () => {
  it('takes a song with the same top note when the singer reaches exactly it (A4 gives one of the five A4 songs)', () => {
    const result = compareWithSongs(69, BASE_TIME);
    expect(group(69).map((entry) => entry.title)).toContain(result.reached?.title);
    expect(result.reached?.topMidi).toBe(69);
    expect(result.next?.song.topMidi).toBe(70);
    expect(result.next?.semitones).toBe(1);
  });

  it('takes a song a semitone lower when the singer is a semitone under a top note, for every measurement', () => {
    for (const time of TIMES.slice(0, 200)) {
      const result = compareWithSongs(68, time);
      expect(result.reached?.topMidi).toBe(68);
      expect(group(68).map((entry) => entry.title)).toContain(result.reached?.title);
      expect(result.next?.song.topMidi).toBe(69);
      expect(result.next?.semitones).toBe(1);
    }
  });

  it('keeps the song below and moves the next one a semitone up when the singer is a semitone over a top note', () => {
    for (const time of TIMES.slice(0, 200)) {
      const result = compareWithSongs(70, time);
      expect(result.reached?.topMidi).toBe(70);
      expect(result.next?.song.topMidi).toBe(71);
      expect(result.next?.semitones).toBe(1);
      const over = compareWithSongs(66, time);
      expect(over.reached?.topMidi).toBe(66);
      expect(over.reached?.title).toBe('스토커');
      expect(over.next?.song.title).toBe('사랑합니다');
      expect(over.next?.semitones).toBe(1);
    }
  });

  it('counts the semitones to the next song, not the songs between', () => {
    for (const time of TIMES.slice(0, 200)) {
      const result = compareWithSongs(63, time);
      expect(result.reached?.topMidi).toBe(61);
      expect(result.next?.song.topMidi).toBe(66);
      expect(result.next?.semitones).toBe(3);
    }
  });

  it('gives only the next song below the lowest benchmark song', () => {
    for (const time of TIMES.slice(0, 200)) {
      const result = compareWithSongs(60, time);
      expect(result.reached).toBeNull();
      expect(result.next?.song.title).toBe('옛사랑');
      expect(result.next?.semitones).toBe(1);
    }
    expect(compareWithSongs(40, BASE_TIME).next?.semitones).toBe(21);
  });

  it('gives no next song above the highest benchmark song, the reached song being the highest one', () => {
    for (const top of [79, 80, 90]) {
      for (const time of TIMES.slice(0, 200)) {
        const result = compareWithSongs(top, time);
        expect(result.reached?.title, String(top)).toBe('Tears');
        expect(result.next, String(top)).toBeNull();
      }
    }
  });

  it('keeps a group of one song the same for every measurement (the boundaries do not move)', () => {
    const alone = tops.filter((top) => group(top).length === 1);
    expect(alone).toEqual(expect.arrayContaining([61, 66, 67, 76, 79]));
    for (const top of alone) {
      const only = group(top)[0];
      for (const time of TIMES.slice(0, 200)) {
        expect(compareWithSongs(top, time).reached).toBe(only);
        expect(compareWithSongs(top - 1, time).next?.song).toBe(only);
      }
    }
  });

  it('gives the same songs for the same measurement time, however often it is asked', () => {
    for (const time of TIMES.slice(0, 300)) {
      for (const top of [61, 69, 70, 72, 73, 74, 78, 80]) {
        const first = compareWithSongs(top, time);
        const again = compareWithSongs(top, time);
        expect(again.reached).toBe(first.reached);
        expect(again.next?.song).toBe(first.next?.song);
      }
    }
  });

  it('shows every song of a tie group as the reached song for some measurement, and none from another group', () => {
    for (const top of tops) {
      const seen = new Set<string>();
      for (const time of TIMES) {
        const reached = compareWithSongs(top, time).reached;
        expect(reached?.topMidi, String(top)).toBe(top);
        seen.add(reached?.title ?? '');
      }
      expect([...seen].sort(), `reached at ${top}`).toEqual(group(top).map((entry) => entry.title).sort());
    }
  });

  it('shows every song of a tie group as the next song for some measurement', () => {
    for (const top of tops) {
      const seen = new Set<string>();
      for (const time of TIMES) {
        const next = compareWithSongs(top - 1, time).next;
        expect(next?.song.topMidi, String(top)).toBe(top);
        seen.add(next?.song.title ?? '');
      }
      // Below the lowest group nothing is reached, but the next song still rotates inside its group.
      expect([...seen].sort(), `next at ${top}`).toEqual(group(top).map((entry) => entry.title).sort());
    }
  });

  it('spreads the measurements over a group about evenly, not mostly onto one song', () => {
    for (const top of [69, 70, 72, 73]) {
      const counts = new Map<string, number>();
      for (const time of TIMES) {
        const title = compareWithSongs(top, time).reached?.title ?? '';
        counts.set(title, (counts.get(title) ?? 0) + 1);
      }
      const mean = TIMES.length / group(top).length;
      for (const [title, count] of counts) {
        expect(count, `${top} ${title}`).toBeGreaterThan(mean * 0.7);
        expect(count, `${top} ${title}`).toBeLessThan(mean * 1.3);
      }
    }
  });

  it('chooses the reached song and the next song separately, so that they do not move in lockstep', () => {
    // C5 is reached and C#5 is next at the same time: six and five songs, so a lockstep index would give at most six pairs.
    const pairs = new Set<string>();
    for (const time of TIMES) {
      const result = compareWithSongs(72, time);
      pairs.add(`${result.reached?.title}/${result.next?.song.title}`);
    }
    expect(pairs.size).toBeGreaterThanOrEqual(25);
  });

  it('does not take the order of the list or the catalog flags into account', () => {
    const list = [song('a', 70, false), song('b', 70, true), song('c', 70, true), song('d', 80, false), song('e', 80, true)];
    const reached = new Set<string>();
    const next = new Set<string>();
    for (const time of TIMES) {
      reached.add(compareWithSongs(70, time, list).reached?.title ?? '');
      next.add(compareWithSongs(75, time, list).next?.song.title ?? '');
    }
    expect([...reached].sort()).toEqual(['a', 'b', 'c']);
    expect([...next].sort()).toEqual(['d', 'e']);
    const shuffled = [song('high', 80, true), song('low', 60, false), song('mid', 70, true), song('mid2', 70, false)];
    for (const time of TIMES.slice(0, 200)) {
      const result = compareWithSongs(72, time, shuffled);
      expect(['mid', 'mid2']).toContain(result.reached?.title);
      expect(result.next?.song.title).toBe('high');
      expect(result.next?.semitones).toBe(8);
    }
  });

  it('takes a song for any time value, including 0, a negative time and a fraction', () => {
    for (const time of [0, -1, -BASE_TIME, 0.5, BASE_TIME + 0.7, 2 ** 40, Number.MAX_SAFE_INTEGER]) {
      const result = compareWithSongs(72, time);
      expect(result.reached?.topMidi, String(time)).toBe(72);
      expect(result.next?.song.topMidi, String(time)).toBe(73);
    }
  });

  it('picks C5 songs for a singer whose top is C5, with 야생화 among them, and pins one measurement', () => {
    expect(group(72).map((entry) => entry.title)).toEqual(expect.arrayContaining(['야생화', '벌써 일년', '행복하지 말아요', '삭제', '포장마차', '기다리다']));
    const titles = new Set(TIMES.map((time) => compareWithSongs(72, time).reached?.title));
    expect(titles.has('야생화')).toBe(true);
    const nextTitles = new Set(TIMES.map((time) => compareWithSongs(71, time).next?.song.title));
    expect(nextTitles.has('야생화')).toBe(true);
    // A fixed measurement time always gives the same pair (the stored result shows the same songs every time).
    expect(PINNED).toEqual({ reached: compareWithSongs(72, PIN_TIME).reached?.title, next: compareWithSongs(72, PIN_TIME).next?.song.title });
  });

  it('gives nothing for an empty list', () => {
    expect(compareWithSongs(70, BASE_TIME, [])).toEqual({ reached: null, next: null });
  });
});
