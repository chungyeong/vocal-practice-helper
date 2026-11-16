import type { Segment } from '../domain/models';

// redesign-2026-11.md §6 "R3-2 구현 기준" 재생과 부분만 연습.
const LEAD_IN_SEC = 0.5;
const SPOT_PRACTICE_SEC = 1;

/**
 * Where in the take audio to start for a spot: the pass start plus the spot's time since the section start at
 * the tempo, half a second earlier, and not before 0. Null when the take does not know when the pass started.
 */
export function reviewAudioStartSec(input: {
  passStartAudioMs: number | null;
  sectionStartSec: number;
  spotSec: number;
  tempoRate: number;
}): number | null {
  if (input.passStartAudioMs === null) {
    return null;
  }
  const audioSec = input.passStartAudioMs / 1_000 + (input.spotSec - input.sectionStartSec) / input.tempoRate - LEAD_IN_SEC;
  return Math.max(0, audioSec);
}

/**
 * Where in the take audio a song time is heard: the pass start plus the time since the section start at the tempo (no
 * lead-in, unlike a spot). Null when the take does not know when its pass began.
 */
export function compareAudioSec(input: { passStartAudioMs: number | null; sectionStartSec: number; sourceSec: number; tempoRate: number }): number | null {
  if (input.passStartAudioMs === null) {
    return null;
  }
  return Math.max(0, input.passStartAudioMs / 1_000 + (input.sourceSec - input.sectionStartSec) / input.tempoRate);
}

/** The song time heard at a position of the take audio, kept inside the section; null without a pass start. */
export function reviewSourceSecAt(audioSec: number, passStartAudioMs: number | null, startSec: number, endSec: number, tempoRate: number): number | null {
  if (passStartAudioMs === null) {
    return null;
  }
  const sourceSec = startSec + (audioSec - passStartAudioMs / 1_000) * tempoRate;
  return Math.min(endSec, Math.max(startSec, sourceSec));
}

/**
 * The range one second either side of a spot, cut to the section and to the song (an unknown song length is
 * taken as the section's end). A spot lies inside a take of at least 1.0 s of voice, so the range is never shorter than that.
 */
export function temporarySegment(spotSec: number, section: { startSec: number; endSec: number }, songSec: number | null): Segment {
  const limitSec = songSec === null ? section.endSec : Math.min(section.endSec, songSec);
  const startSec = Math.max(section.startSec, spotSec - SPOT_PRACTICE_SEC);
  const endSec = Math.min(limitSec, spotSec + SPOT_PRACTICE_SEC);
  return { startSec, endSec, sourceDurationSec: songSec ?? section.endSec };
}
