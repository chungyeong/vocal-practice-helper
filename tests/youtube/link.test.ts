import { isYouTubeVideoId, mrSearchQuery, mrSearchUrl, parseYouTubeLink, youtubeOEmbedUrl, youtubeSongName } from '../../src/youtube/link';

// Redesign 2026-11 §7 "R2-1 구현 기준" 링크 검사: the exact host allow-list (case-insensitive), the paths the SDD
// names, the 11-character id, the first YouTube link of a share text, and the reason a link is refused.

const ID = 'dQw4w9WgXcQ';

describe('parseYouTubeLink accepts the links the SDD allows', () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}`],
    [`https://m.youtube.com/watch?v=${ID}`],
    [`https://music.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://youtube.com/shorts/${ID}/`],
    [`https://www.youtube.com/embed/${ID}`],
    [`http://www.youtube.com/watch?v=${ID}`],
    [`http://youtu.be/${ID}`],
    [`www.youtube.com/watch?v=${ID}`],
    [`youtu.be/${ID}`],
    [`m.youtube.com/watch?v=${ID}`]
  ])('%s', (link) => {
    expect(parseYouTubeLink(link)).toEqual({ ok: true, videoId: ID });
  });

  it('ignores other query parameters, a start time, a share id and a fragment', () => {
    for (const link of [
      `https://www.youtube.com/watch?v=${ID}&t=42s`,
      `https://www.youtube.com/watch?feature=share&v=${ID}&list=PL1234567890`,
      `https://youtu.be/${ID}?si=AbCdEfGh12345&t=30`,
      `https://www.youtube.com/shorts/${ID}?feature=share`,
      `https://www.youtube.com/watch?v=${ID}#t=1m`,
      `https://youtu.be/${ID}#comments`
    ]) {
      expect(parseYouTubeLink(link), link).toEqual({ ok: true, videoId: ID });
    }
  });

  it('takes the host in any letter case, but keeps the id as written', () => {
    expect(parseYouTubeLink(`HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`https://YouTu.Be/${ID}`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`https://Music.YouTube.com/watch?v=${ID}`)).toEqual({ ok: true, videoId: ID });
  });

  it('allows white space around the link', () => {
    expect(parseYouTubeLink(`  \n\thttps://youtu.be/${ID}  \n`)).toEqual({ ok: true, videoId: ID });
  });

  it('finds the link inside a share text, around punctuation', () => {
    expect(parseYouTubeLink(`이 노래 MR 들어봐 https://youtu.be/${ID}?si=xyz 좋아`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`Check this out: (https://www.youtube.com/watch?v=${ID}).`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`「https://youtu.be/${ID}」`)).toEqual({ ok: true, videoId: ID });
  });

  it('finds a link glued to the text before it, ASCII letters included, from its http(s) scheme on', () => {
    expect(parseYouTubeLink(`Watch:https://youtu.be/${ID}`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`링크:https://www.youtube.com/watch?v=${ID}`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`Song->HTTPS://m.youtube.com/watch?v=${ID}`)).toEqual({ ok: true, videoId: ID });
    // Only the video id is taken from a text, whatever comes before its link.
    expect(parseYouTubeLink(`javascript:alert('https://youtu.be/${ID}')`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`data:text/html,https://youtu.be/${ID}`)).toEqual({ ok: true, videoId: ID });
    // A link without a scheme is still a link, with another link inside its query left as part of it.
    expect(parseYouTubeLink(`youtu.be/${ID}`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`youtube.com/watch?v=${ID}&u=http://example.com`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`m.youtube.com/watch?v=${ID}&feature=share&ref=https://t.co/x`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`youtu.be/${ID}?x=https://youtu.be/AAAAAAAAAAA`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`www.youtube.com/watch?v=${ID}&next=https://youtu.be/AAAAAAAAAAA`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`see youtube.com/watch?v=${ID}`)).toEqual({ ok: true, videoId: ID });
  });

  it('uses the first YouTube link of a text: a link to another site before it does not count', () => {
    const second = 'AAAAAAAAAAA';
    expect(parseYouTubeLink(`https://youtu.be/${ID} https://youtu.be/${second}`)).toEqual({ ok: true, videoId: ID });
    expect(parseYouTubeLink(`https://example.com/watch?v=${second} then https://youtu.be/${ID}`)).toEqual({ ok: true, videoId: ID });
  });

  it('takes the first v of a link that repeats it', () => {
    expect(parseYouTubeLink(`https://www.youtube.com/watch?v=${ID}&v=BBBBBBBBBBB`)).toEqual({ ok: true, videoId: ID });
  });

  it('keeps ids with digits, underscores and hyphens', () => {
    expect(parseYouTubeLink('https://youtu.be/a_B-9z_Y-0Q')).toEqual({ ok: true, videoId: 'a_B-9z_Y-0Q' });
  });
});

describe('parseYouTubeLink refuses every other address with its reason', () => {
  it('says an empty or blank input is empty', () => {
    expect(parseYouTubeLink('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseYouTubeLink('   \n ')).toEqual({ ok: false, reason: 'empty' });
  });

  it.each([
    [`https://youtube.com.evil.example/watch?v=${ID}`],
    [`https://a.youtube.com.evil/watch?v=${ID}`],
    [`https://notyoutube.com/watch?v=${ID}`],
    [`https://xyoutube.com/watch?v=${ID}`],
    [`https://youtube.co/watch?v=${ID}`],
    [`https://evil.example/https://youtu.be/${ID}`],
    [`https://www.youtube-nocookie.com/embed/${ID}`],
    [`https://gaming.youtube.com/watch?v=${ID}`],
    [`https://studio.youtube.com/video/${ID}`],
    [`https://youtube.com@evil.example/watch?v=${ID}`],
    [`https://www.yоutube.com/watch?v=${ID}`],
    [`https://ｙoutube.com/watch?v=${ID}`],
    [`ftp://youtube.com/watch?v=${ID}`],
    [`ftp:youtube.com/watch?v=${ID}`],
    [`https://example.com/?next=https://youtu.be/${ID}`],
    ['just some words'],
    ['https://example.com/']
  ])('%s is no YouTube link', (link) => {
    expect(parseYouTubeLink(link)).toEqual({ ok: false, reason: 'not-youtube' });
  });

  it('says a playlist without a video is a playlist', () => {
    expect(parseYouTubeLink('https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG')).toEqual({ ok: false, reason: 'playlist-only' });
    expect(parseYouTubeLink('https://www.youtube.com/watch?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG')).toEqual({ ok: false, reason: 'playlist-only' });
    expect(parseYouTubeLink('https://music.youtube.com/playlist?list=OLAK5uy_abc')).toEqual({ ok: false, reason: 'playlist-only' });
    // The embed of a playlist names it where a video id goes, in 11 characters.
    expect(parseYouTubeLink('https://www.youtube.com/embed/videoseries?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG')).toEqual({ ok: false, reason: 'playlist-only' });
    expect(parseYouTubeLink('https://www.youtube.com/embed/videoseries')).toEqual({ ok: false, reason: 'no-video-id' });
  });

  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXc'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQQ'],
    ['https://youtu.be/dQw4w9WgXc'],
    ['https://youtu.be/dQw4w9WgXcQ1'],
    ['https://www.youtube.com/watch?v=dQw4w9Wg$cQ'],
    ['https://www.youtube.com/watch?v=dQw4w9Wg.cQ'],
    ['https://www.youtube.com/watch?v=%64Qw4w9WgXcQ'],
    ['https://youtu.be/%64Qw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9Wg%2FcQ'],
    ['https://www.youtube.com/watch?v='],
    ['https://www.youtube.com/watch'],
    ['https://www.youtube.com/'],
    ['https://youtu.be/'],
    ['https://www.youtube.com/channel/UC38IQsAvIsxxjztdMZQtwHA'],
    ['https://www.youtube.com/@someone'],
    [`https://www.youtube.com/watch#v=${ID}`],
    [`https://www.youtube.com/live/${ID}`],
    [`https://www.youtube.com/shorts/${ID}/extra`]
  ])('%s has no video id', (link) => {
    expect(parseYouTubeLink(link)).toEqual({ ok: false, reason: 'no-video-id' });
  });

  it('answers for the first YouTube link even when a later one is good', () => {
    expect(parseYouTubeLink(`https://www.youtube.com/playlist?list=PL1 https://youtu.be/${ID}`)).toEqual({ ok: false, reason: 'playlist-only' });
  });
});

describe('YouTube ids, titles and the MR search', () => {
  it('tells an 11-character id apart', () => {
    expect(isYouTubeVideoId(ID)).toBe(true);
    expect(isYouTubeVideoId('dQw4w9WgXc')).toBe(false);
    expect(isYouTubeVideoId('dQw4w9WgXcQ ')).toBe(false);
    expect(isYouTubeVideoId(42)).toBe(false);
  });

  it('asks oEmbed for the watch page of the id as JSON', () => {
    expect(youtubeOEmbedUrl(ID)).toBe(`https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D${ID}&format=json`);
  });

  it('names a song after its trimmed title cut to 80 code points, or the fallback without one', () => {
    expect(youtubeSongName('  Song title  ', 'YouTube 영상')).toBe('Song title');
    expect(youtubeSongName('   ', 'YouTube 영상')).toBe('YouTube 영상');
    const long = `${'가'.repeat(79)}\u{1F3A4}\u{1F3A4}`;
    expect(youtubeSongName(long, 'x')).toBe(`${'가'.repeat(79)}\u{1F3A4}`);
  });

  it('builds the search words from the title without brackets, MV, official words and emoji, then MR', () => {
    expect(mrSearchQuery('아이유(IU) - 좋은 날 (Good Day) [MV]')).toBe('아이유 - 좋은 날 MR');
    expect(mrSearchQuery('BTS (방탄소년단) \'Dynamite\' Official MV')).toBe('BTS \'Dynamite\' MR');
    expect(mrSearchQuery('【MV】 YOASOBI「アイドル」 Official Music Video')).toBe('YOASOBI「アイドル」 MR');
    expect(mrSearchQuery('노래 （Live） 🎤🔥 M/V')).toBe('노래 MR');
    expect(mrSearchQuery('Song | official video')).toBe('Song MR');
  });

  it('puts the key words after MR when there are some, and none for an empty one', () => {
    expect(mrSearchQuery('Song (MV)', '-2키')).toBe('Song MR -2키');
    expect(mrSearchQuery('Song (MV)', '+3키')).toBe('Song MR +3키');
    expect(mrSearchQuery('Song (MV)', '')).toBe('Song MR');
    expect(mrSearchQuery('Song (MV)')).toBe('Song MR');
    expect(mrSearchUrl('Song', '-2키')).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent('Song MR -2키')}`);
    expect(mrSearchUrl('Song', '+3키')).toContain('Song%20MR%20%2B3');
    expect(mrSearchUrl('', '-2키')).toBeNull();
  });

  it('keeps the title as written when nothing but removable words is left', () => {
    expect(mrSearchQuery('(MV)')).toBe('(MV) MR');
  });

  it('opens the YouTube results for the words, encoding &, #, + and spaces', () => {
    expect(mrSearchUrl('Tom & Jerry #1 + C++')).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent('Tom & Jerry #1 + C++ MR')}`);
    expect(mrSearchUrl('Tom & Jerry #1 + C++')).toContain('Tom%20%26%20Jerry%20%231%20%2B%20C%2B%2B%20MR');
  });

  it('offers no search without a source title', () => {
    expect(mrSearchUrl('')).toBeNull();
    expect(mrSearchUrl('   ')).toBeNull();
  });
});
