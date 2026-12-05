import {
  deployGuard,
  interpretPlayerEvents,
  isMrTitle,
  keyShiftMarked,
  matchesSong,
  parseIsoDuration,
  passesFacts,
  rankCandidates,
  type VideoFacts
} from '../../src/catalog/mr-pick';

// Redesign 2026-11 §7 R2-3d 배치 3 (후보 검사) and 인수 "고르기 함수": the pure rules the refresh batch judges a video with.

const song = { title: '밤편지', artist: '아이유' };

function video(overrides: Partial<VideoFacts> = {}): VideoFacts {
  return {
    id: 'aaaaaaaaaaa',
    title: '아이유 - 밤편지 MR',
    channelTitle: 'Karaoke Channel',
    durationSeconds: 240,
    embeddable: true,
    privacyStatus: 'public',
    blockedInKr: false,
    ...overrides
  };
}

describe('keyShiftMarked', () => {
  it.each([
    '[-1키] 밤편지 MR',
    '밤편지 MR +2키',
    '밤편지 MR - 3 key',
    '밤편지 MR +1 KEY',
    '밤편지 원키-1/G MR',
    '밤편지 원키 +2 MR',
    '밤편지 원키 - 1 MR',
    '밤편지 여자키 MR',
    '밤편지 남자키 MR',
    '밤편지 남 키 MR',
    '밤편지 여키 MR',
    '밤편지 키 다운 MR',
    '밤편지 키업 MR',
    '밤편지 키 down MR',
    '밤편지 키UP MR',
    'Song Male Key MR',
    'Song female   key MR',
    '밤편지 remix MR',
    '밤편지 리믹스 MR',
    '밤편지 EDM MR',
    '밤편지 F# -1 MR',
    '밤편지 B♭ +2 MR',
    '응급실 MR f# -1',
    '응급실 MR F# -1',
    '응급실 MR b♭ +2',
    '밤편지 여자키Ab/+1 MR',
    '밤편지 F♯ -1 MR',
    '밤편지 Bb -1 MR',
    '밤편지 Eb+2 MR',
    '밤편지 -1 (Bb) MR'
  ])('marks %s as a key change', (title) => {
    expect(keyShiftMarked(title)).toBe(true);
  });

  it.each([
    ['U+2212 minus', '밤편지 원키−1/G MR'],
    ['en dash', '밤편지 원키–1/G MR'],
    ['full-width plus', '밤편지 원키 ＋2 MR'],
    ['full-width hyphen', '[－1키] 밤편지 MR'],
    ['U+2212 before a key count', '밤편지 −2 key MR'],
    ['full-width Latin letters', '밤편지 ＲＥＭＩＸ MR'],
    ['decomposed hangul', '밤편지 여자키 MR'.normalize('NFD')],
    ['spacing and case', '밤편지 [ - 1  KEY ] MR']
  ])('marks the variant %s', (_name, title) => {
    expect(keyShiftMarked(title)).toBe(true);
  });

  it.each([
    '아이유 - 밤편지 MR',
    '밤편지 원키 MR',
    '밤편지 원키F MR',
    '밤편지 원키 Ab MR',
    '밤편지 원키 F# MR',
    '밤편지 원키 f# MR',
    '밤편지 Original key MR',
    '아이유 - 밤편지 (Inst.) 2020-11',
    '[노래방] 밤편지 - 아이유',
    '밤편지 MR #1',
    '가을아침 - 아이유 (F#m) MR 2017-09',
    '밤편지 원키 Bb MR',
    '밤편지 Eb MR 2020-11',
    'about -1 MR'
  ])('does not mark %s', (title) => {
    expect(keyShiftMarked(title)).toBe(false);
  });
});

describe('isMrTitle', () => {
  it.each([
    '밤편지 MR',
    '밤편지(MR)',
    '[MR] 밤편지',
    '밤편지MR',
    '응급실MR',
    '밤편지 반주',
    '밤편지 노래방',
    '밤편지 Inst',
    '밤편지 INSTRUMENTAL',
    '밤편지 karaoke ver.',
    '밤편지 ＭＲ',
    '밤편지 MR.'
  ])('accepts %s', (title) => {
    expect(isMrTitle(title)).toBe(true);
  });

  it.each([
    'Mr. Chu',
    'against',
    'Cream',
    'MRI scan',
    'AMR',
    'mr',
    'instinct',
    'karaokes',
    '밤편지 official video',
    '노래방에서 부른 밤편지',
    '응급실반주곡',
    'instrumental버전'
  ])('refuses %s', (title) => {
    expect(isMrTitle(title)).toBe(false);
  });
});

describe('matchesSong', () => {
  it('accepts a title that holds the song title and the artist, ignoring case and spaces', () => {
    expect(matchesSong(song, video())).toBe(true);
    expect(matchesSong({ title: 'Love Poem', artist: 'IU' }, video({ title: 'iu - LOVE  poem (MR)' }))).toBe(true);
  });

  it('accepts a title in another Unicode form', () => {
    expect(matchesSong(song, video({ title: '아이유 - 밤편지 MR'.normalize('NFD') }))).toBe(true);
  });

  it('refuses the same title by another artist', () => {
    expect(matchesSong(song, video({ title: '박효신 - 밤편지 MR', channelTitle: 'Some Karaoke' }))).toBe(false);
  });

  it('takes the artist from the channel name when the title does not hold it', () => {
    expect(matchesSong(song, video({ title: '밤편지 MR', channelTitle: '아이유 - Topic' }))).toBe(true);
  });

  it('refuses a video whose title does not hold the song title', () => {
    expect(matchesSong(song, video({ title: '아이유 - 좋은날 MR' }))).toBe(false);
  });

  it('leaves the part of a title in parentheses out: the OST name is not needed', () => {
    expect(matchesSong({ title: '응급실(쾌걸춘향OST)', artist: 'izi' }, video({ title: 'izi 응급실 MR' }))).toBe(true);
    expect(matchesSong({ title: '응급실(쾌걸춘향OST)', artist: 'izi' }, video({ title: 'izi 쾌걸춘향OST MR' }))).toBe(false);
  });

  it('takes both names of an artist written as 소연(SOYEON)(Narr.기안84) and not the narrator', () => {
    const soyeon = { title: '꽃길', artist: '소연(SOYEON)(Narr.기안84)' };

    expect(matchesSong(soyeon, video({ title: '소연 - 꽃길 MR' }))).toBe(true);
    expect(matchesSong(soyeon, video({ title: 'SOYEON 꽃길 MR' }))).toBe(true);
    expect(matchesSong(soyeon, video({ title: '기안84 꽃길 MR', channelTitle: 'X' }))).toBe(false);
  });

  it('takes the main artist of 에이치코드(Feat.전상근) and not the featured one', () => {
    const hcode = { title: '새벽', artist: '에이치코드(Feat.전상근)' };

    expect(matchesSong(hcode, video({ title: '에이치코드 새벽 MR' }))).toBe(true);
    expect(matchesSong(hcode, video({ title: '전상근 새벽 MR', channelTitle: 'X' }))).toBe(false);
  });

  it('cuts an artist at Feat. and Narr. written without parentheses', () => {
    expect(matchesSong({ title: '새벽', artist: 'A Feat. B' }, video({ title: 'A 새벽 MR' }))).toBe(true);
    expect(matchesSong({ title: '새벽', artist: 'A Feat. B' }, video({ title: 'B 새벽 MR', channelTitle: 'X' }))).toBe(false);
  });

  it('matches an artist of two characters or fewer only as a word: 비 is not in 비밀', () => {
    const rain = { title: '사랑해', artist: '비' };

    expect(matchesSong(rain, video({ title: '사랑해 비밀 MR', channelTitle: 'X' }))).toBe(false);
    expect(matchesSong(rain, video({ title: '비 - 사랑해 MR' }))).toBe(true);
    expect(matchesSong(rain, video({ title: '사랑해 MR', channelTitle: '비' }))).toBe(true);
    expect(matchesSong(rain, video({ title: '사랑해 MR', channelTitle: '비밀 노래방' }))).toBe(false);
    expect(matchesSong({ title: 'Song', artist: 'IU' }, video({ title: 'Song MR Fiume' }))).toBe(false);
  });

  it('judges by the song title alone when the song has no artist', () => {
    expect(matchesSong({ title: '밤편지', artist: '' }, video({ title: '밤편지 MR', channelTitle: 'X' }))).toBe(true);
  });
});

describe('passesFacts', () => {
  it.each([
    [59, false],
    [60, true],
    [900, true],
    [901, false]
  ])('a video of %i seconds: %s', (durationSeconds, expected) => {
    expect(passesFacts(video({ durationSeconds }))).toBe(expected);
  });

  it('refuses a video with no known length', () => {
    expect(passesFacts(video({ durationSeconds: null }))).toBe(false);
  });

  it.each([
    ['not embeddable', { embeddable: false }],
    ['private', { privacyStatus: 'private' }],
    ['unlisted', { privacyStatus: 'unlisted' }],
    ['blocked in Korea', { blockedInKr: true }]
  ])('refuses a video that is %s', (_name, change) => {
    expect(passesFacts(video(change))).toBe(false);
  });

  it('accepts a public embeddable video that is free in Korea', () => {
    expect(passesFacts(video())).toBe(true);
  });
});

describe('parseIsoDuration', () => {
  it.each([
    ['PT3M20S', 200],
    ['PT1H', 3600],
    ['PT1H2M3S', 3723],
    ['PT45S', 45],
    ['PT10M', 600],
    ['P1DT1S', 86_401],
    ['PT0S', 0],
    ['P0D', 0]
  ])('reads %s as %i seconds', (value, seconds) => {
    expect(parseIsoDuration(value)).toBe(seconds);
  });

  it.each(['', 'PT', 'P', '3:20', 'PT-5S', 'PT3M20', 'garbage', 'P1W', 'pt3m'])('reads %j as no length', (value) => {
    expect(parseIsoDuration(value)).toBeNull();
  });
});

describe('rankCandidates', () => {
  const none = new Set<string>();

  it('puts the 원키 and original key candidates first and keeps search order inside each group', () => {
    const plain1 = video({ id: 'plain111111', title: '아이유 밤편지 MR' });
    const plain2 = video({ id: 'plain222222', title: '아이유 밤편지 반주' });
    const original = video({ id: 'origin11111', title: '아이유 밤편지 MR 원키' });
    const english = video({ id: 'origin22222', title: '아이유 밤편지 MR Original key' });

    const ranked = rankCandidates(song, [plain1, original, plain2, english], none);

    expect(ranked.map((item) => item.id)).toEqual(['origin11111', 'origin22222', 'plain111111', 'plain222222']);
  });

  it('keeps search order when no candidate says original key', () => {
    const first = video({ id: 'first111111' });
    const second = video({ id: 'second22222' });

    expect(rankCandidates(song, [first, second], none).map((item) => item.id)).toEqual(['first111111', 'second22222']);
  });

  it('drops a candidate with a key mark, however it is spelled', () => {
    const marked = video({ id: 'marked11111', title: '아이유 밤편지 MR 원키-1/G' });
    const good = video({ id: 'good1111111' });

    expect(rankCandidates(song, [marked, good], none).map((item) => item.id)).toEqual(['good1111111']);
  });

  it('drops the same title by another artist, a title that is no MR, and facts that fail', () => {
    const other = video({ id: 'other111111', title: '박효신 밤편지 MR', channelTitle: 'Y' });
    const notMr = video({ id: 'notmr111111', title: '아이유 밤편지 official' });
    const short = video({ id: 'short111111', durationSeconds: 30 });
    const blocked = video({ id: 'blocked1111', blockedInKr: true });
    const good = video({ id: 'good1111111' });

    expect(rankCandidates(song, [other, notMr, short, blocked, good], none).map((item) => item.id)).toEqual(['good1111111']);
  });

  it('drops a video on the blocklist', () => {
    const listed = video({ id: 'listed11111' });
    const good = video({ id: 'good1111111' });

    expect(rankCandidates(song, [listed, good], new Set(['listed11111'])).map((item) => item.id)).toEqual(['good1111111']);
  });

  it('judges an earlier id by the same rules: a single video that fails comes back empty', () => {
    expect(rankCandidates(song, [video({ title: '아이유 밤편지 MR [-2키]' })], none)).toEqual([]);
    expect(rankCandidates(song, [video()], new Set(['aaaaaaaaaaa']))).toEqual([]);
    expect(rankCandidates(song, [video()], none)).toHaveLength(1);
  });

  it('leaves its arguments as they were', () => {
    const videos = [video({ id: 'one11111111' }), video({ id: 'two22222222', title: '아이유 밤편지 MR 원키' })];
    const copy = structuredClone(videos);

    rankCandidates(song, videos, none);

    expect(videos).toEqual(copy);
  });
});

describe('interpretPlayerEvents', () => {
  const TIMEOUT = 15_000;

  it('accepts a player that reaches PLAYING in time', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: -1, atMs: 100 }, { type: 'state', value: 3, atMs: 900 }, { type: 'state', value: 1, atMs: 2_000 }], TIMEOUT)).toBe(true);
  });

  it('accepts PLAYING exactly at the timeout', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: 1, atMs: TIMEOUT }], TIMEOUT)).toBe(true);
  });

  it('refuses PLAYING after the timeout', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: 1, atMs: TIMEOUT + 1 }], TIMEOUT)).toBe(false);
  });

  it.each([101, 150])('refuses an error %i before PLAYING', (value) => {
    expect(interpretPlayerEvents([{ type: 'error', value, atMs: 500 }, { type: 'state', value: 1, atMs: 900 }], TIMEOUT)).toBe(false);
    expect(interpretPlayerEvents([{ type: 'error', value, atMs: 500 }], TIMEOUT)).toBe(false);
  });

  it('judges by the time of the events, not the order they arrived in', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: 1, atMs: 900 }, { type: 'error', value: 150, atMs: 500 }], TIMEOUT)).toBe(false);
  });

  it('refuses a player that never plays, and no events at all', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: 3, atMs: 100 }, { type: 'state', value: 5, atMs: 200 }], TIMEOUT)).toBe(false);
    expect(interpretPlayerEvents([], TIMEOUT)).toBe(false);
  });

  it('does not count an error that comes after PLAYING', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: 1, atMs: 500 }, { type: 'error', value: 150, atMs: 800 }], TIMEOUT)).toBe(true);
  });

  it('does not take a state value of 101 or 150 for an error', () => {
    expect(interpretPlayerEvents([{ type: 'state', value: 101, atMs: 1 }, { type: 'state', value: 1, atMs: 2 }], TIMEOUT)).toBe(true);
  });
});

describe('deployGuard', () => {
  it('refuses a list with no song that has a video, whatever came before', () => {
    expect(deployGuard(0, 0)).toEqual(expect.any(String));
    expect(deployGuard(0, 120)).toEqual(expect.any(String));
  });

  it('passes the first list, with nothing before it, once it has a video', () => {
    expect(deployGuard(1, 0)).toBeNull();
  });

  it('passes exactly half of the earlier count and refuses less than half', () => {
    expect(deployGuard(50, 100)).toBeNull();
    expect(deployGuard(49, 100)).toEqual(expect.any(String));
  });

  it('refuses 2 of an odd 5 and passes 3', () => {
    expect(deployGuard(2, 5)).toEqual(expect.any(String));
    expect(deployGuard(3, 5)).toBeNull();
  });

  it('passes a list that grew', () => {
    expect(deployGuard(180, 100)).toBeNull();
  });
});
