import { formatPracticeTime } from '../../src/ui/time';

describe('practice time formatting', () => {
  it('formats seconds as zero-padded minutes, seconds, and tenths', () => {
    expect(formatPracticeTime(0)).toBe('00:00.0');
    expect(formatPracticeTime(65.4)).toBe('01:05.4');
  });
});
