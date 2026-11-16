import { describe, expect, it } from 'vitest';
import { compareAudioSec, reviewAudioStartSec, reviewSourceSecAt, temporarySegment } from '../../src/practice/take-review-playback';

// redesign-2026-11.md §6 R3-2 재생: (spot − A) ÷ speed + passStartAudioMs − 0.5 s; 부분만 연습: ±1 s inside A–B and the song.
describe('where the take audio starts for a spot', () => {
  const base = { passStartAudioMs: 250, sectionStartSec: 10, spotSec: 12, tempoRate: 1 };

  it('is the pass start plus the spot time at the tempo, minus half a second', () => {
    expect(reviewAudioStartSec(base)).toBeCloseTo(0.25 + 2 - 0.5, 9);
    expect(reviewAudioStartSec({ ...base, tempoRate: 0.5 })).toBeCloseTo(0.25 + 4 - 0.5, 9);
    expect(reviewAudioStartSec({ ...base, tempoRate: 0.75 })).toBeCloseTo(0.25 + 2 / 0.75 - 0.5, 9);
  });

  it('starts at 0 and not before when the spot is within half a second of the audio start', () => {
    expect(reviewAudioStartSec({ ...base, passStartAudioMs: 0, spotSec: 10 })).toBe(0);
    expect(reviewAudioStartSec({ ...base, passStartAudioMs: 100, spotSec: 10.3 })).toBe(0);
    expect(reviewAudioStartSec({ ...base, passStartAudioMs: 0, spotSec: 10.5 })).toBe(0);
    expect(reviewAudioStartSec({ ...base, passStartAudioMs: 0, spotSec: 10.6 })).toBeCloseTo(0.1, 9);
  });

  it('has no start when the take does not know when the pass began', () => {
    expect(reviewAudioStartSec({ ...base, passStartAudioMs: null })).toBeNull();
  });
});

describe('the source time of a position in the take audio', () => {
  it('maps the audio time to the song time at the tempo and keeps it inside the section', () => {
    expect(reviewSourceSecAt(0.25 + 2, 250, 10, 20, 1)).toBeCloseTo(12, 9);
    expect(reviewSourceSecAt(0.25 + 4, 250, 10, 20, 0.5)).toBeCloseTo(12, 9);
    expect(reviewSourceSecAt(0, 250, 10, 20, 1)).toBe(10);
    expect(reviewSourceSecAt(100, 250, 10, 20, 1)).toBe(20);
  });

  it('has no position without a pass start', () => {
    expect(reviewSourceSecAt(3, null, 10, 20, 1)).toBeNull();
  });
});

describe('the temporary section around a spot', () => {
  const section = { startSec: 10, endSec: 20 };

  it('is one second each side of the spot', () => {
    expect(temporarySegment(15, section, 200)).toEqual({ startSec: 14, endSec: 16, sourceDurationSec: 200 });
  });

  it('is cut at the start and the end of the section', () => {
    expect(temporarySegment(10.3, section, 200)).toEqual({ startSec: 10, endSec: 11.3, sourceDurationSec: 200 });
    expect(temporarySegment(19.8, section, 200)).toEqual({ startSec: 18.8, endSec: 20, sourceDurationSec: 200 });
  });

  it('is cut at the end of the song when the song is shorter than the section', () => {
    expect(temporarySegment(19, section, 19.5)).toEqual({ startSec: 18, endSec: 19.5, sourceDurationSec: 19.5 });
  });

  it('uses the end of the section as the song length when the song length is unknown', () => {
    expect(temporarySegment(15, section, null)).toEqual({ startSec: 14, endSec: 16, sourceDurationSec: 20 });
  });

  it('stays inside the section at both ends', () => {
    const narrow = { startSec: 10, endSec: 10.6 };
    expect(temporarySegment(10.55, narrow, 200)).toEqual({ startSec: 10, endSec: 10.6, sourceDurationSec: 200 });
    const tail = temporarySegment(19.99, section, 200);
    expect(tail.endSec).toBe(20);
    expect(tail.startSec).toBeCloseTo(18.99, 9);
  });
});

describe('where the take audio is heard at a song time (comparison)', () => {
  const base = { passStartAudioMs: 250, sectionStartSec: 10, sourceSec: 12, tempoRate: 1 };

  it('is the pass start plus the time since the section start at the tempo, with no lead-in', () => {
    expect(compareAudioSec(base)).toBeCloseTo(0.25 + 2, 9);
    expect(compareAudioSec({ ...base, tempoRate: 0.5 })).toBeCloseTo(0.25 + 4, 9);
    expect(compareAudioSec({ ...base, tempoRate: 0.75 })).toBeCloseTo(0.25 + 2 / 0.75, 9);
    expect(compareAudioSec({ ...base, sourceSec: 10 })).toBeCloseTo(0.25, 9);
  });

  it('is null without a pass start and never negative', () => {
    expect(compareAudioSec({ ...base, passStartAudioMs: null })).toBeNull();
    expect(compareAudioSec({ ...base, passStartAudioMs: 0, sourceSec: 9 })).toBe(0);
  });
});
