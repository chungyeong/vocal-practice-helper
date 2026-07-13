import { formatPracticeTime, parsePracticeTime } from '../../src/ui/time';

describe('practice time formatting', () => {
  it('formats seconds as zero-padded minutes, seconds, and tenths', () => {
    expect(formatPracticeTime(0)).toBe('00:00.0');
    expect(formatPracticeTime(65.4)).toBe('01:05.4');
  });

  it('accepts display time and seconds-only input', () => {
    expect(parsePracticeTime('01:05.4')).toBeCloseTo(65.4);
    expect(parsePracticeTime('95.2')).toBeCloseTo(95.2);
  });

  it('rejects an invalid time entry', () => {
    expect(parsePracticeTime('1:75')).toBeNull();
  });
});
