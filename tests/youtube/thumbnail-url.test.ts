import { youtubeThumbnailUrl } from '../../src/youtube/link';

// Redesign 2026-11 §12-3 H2b "주소": https://i.ytimg.com/vi/<id>/mqdefault.jpg only for an 11-character
// [A-Za-z0-9_-] video id; any other id builds no address (AC1 confirm, AC2 bypass).

describe('youtubeThumbnailUrl builds the address for a well-formed video id', () => {
  it.each([
    ['dQw4w9WgXcQ'],
    ['aaaaaaaaaaa'],
    ['AAAAAAAAAAA'],
    ['00000000000'],
    ['-_-_-_-_-_-'],
    ['_abcDEF-123']
  ])('%s', (id) => {
    expect(youtubeThumbnailUrl(id)).toBe(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`);
  });
});

describe('youtubeThumbnailUrl builds no address for an id that does not fit', () => {
  it.each([
    ['10 characters', 'dQw4w9WgXc'],
    ['12 characters', 'dQw4w9WgXcQQ'],
    ['a slash', 'dQw4w9/gXcQ'],
    ['a path traversal of 11 characters', '../../x/y/z'],
    ['two dots', '..'],
    ['a question mark', 'dQw4w9?gXcQ'],
    ['a hash', 'dQw4w9#gXcQ'],
    ['an encoded slash', 'dQw%2FgXcQa'],
    ['a percent sign', 'dQw4w9%gXcQ'],
    ['a dot', 'dQw4w9.gXcQ'],
    ['a space inside', 'dQw4w9 gXcQ'],
    ['a quote', 'dQw4w9"gXcQ'],
    ['an angle bracket', 'dQw4w9<gXcQ'],
    ['a unicode letter', 'dQw4w9WgXcé'],
    ['a full-width letter', 'dQw4w9WgXcＱ'],
    ['an emoji', 'dQw4w9WgX😀'],
    ['empty', ''],
    ['whitespace only', '           '],
    ['a leading space', ' dQw4w9WgXc'],
    ['a trailing space', 'dQw4w9WgXc '],
    ['a trailing newline', 'dQw4w9WgXc\n'],
    ['a trailing newline after a full id', 'dQw4w9WgXcQ\n'],
    ['a full URL', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg']
  ])('%s', (_label, id) => {
    expect(youtubeThumbnailUrl(id)).toBeNull();
  });
});
