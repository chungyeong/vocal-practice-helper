import { describe, expect, it } from 'vitest';
import {
  NextPitchSequenceFilter,
  type FilteredPitchCandidate,
  type RawPitchCandidate
} from '../../src/audio/next-pitch-filter';

const C2_HZ = 65.406_391;
const C6_HZ = 1_046.502_261;

function candidate(
  timestampMs: number,
  frequencyHz: number,
  overrides: Partial<RawPitchCandidate> = {}
): RawPitchCandidate {
  return {
    timestampMs,
    frequencyHz,
    clarity: frequencyHz > 0 ? 0.98 : 0,
    rms: frequencyHz > 0 ? 0.08 : 0,
    ...overrides
  };
}

describe('NextPitchSequenceFilter', () => {
  it('requires two successive onset candidates that agree within 50 cents', () => {
    const filter = new NextPitchSequenceFilter();

    expect(filter.accept(candidate(0, 440))).toBeNull();
    expect(filter.accept(candidate(11, 445))).toMatchObject({
      frequencyHz: 445,
      startsNewSegment: true
    });
  });

  it('rejects isolated and repeated octave aliases while preserving the stable pitch', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(22, 440))).toBeNull();
    expect(filter.accept(candidate(33, 220))).toMatchObject({ frequencyHz: 220 });
    expect(filter.accept(candidate(44, 440))).toBeNull();
    expect(filter.accept(candidate(55, 440))).toBeNull();
    expect(filter.accept(candidate(66, 220))).toMatchObject({ frequencyHz: 220 });
  });

  it('accepts an intentional change of at least five semitones on the third agreeing frame', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(22, 440))).toBeNull();
    expect(filter.accept(candidate(33, 441))).toBeNull();
    const accepted = filter.accept(candidate(44, 439));

    expect(accepted).toMatchObject({
      frequencyHz: 439,
      startsNewSegment: true
    });
    expect(accepted!.timestampMs - 22).toBeLessThanOrEqual(80);
  });

  it('does not count a chained drift whose first and third candidates disagree by over 50 cents', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(22, 440))).toBeNull();
    expect(filter.accept(candidate(33, 451.8))).toBeNull();
    expect(filter.accept(candidate(44, 464))).toBeNull();
  });

  it('rejects a single 4.9-semitone high-clarity transient', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const transientHz = 220 * 2 ** (4.9 / 12);

    expect(filter.accept(candidate(22, transientHz))).toBeNull();
    expect(filter.accept(candidate(33, 220))).toMatchObject({ frequencyHz: 220 });
  });

  it('requires confirmation for a single 3.5-semitone high-clarity transient', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const transientHz = 220 * 2 ** (3.5 / 12);

    expect(filter.accept(candidate(22, transientHz))).toBeNull();
  });

  it('treats the exact three-semitone boundary as confirmable without delaying a pitch just below it', () => {
    const exactBoundary = new NextPitchSequenceFilter();
    exactBoundary.accept(candidate(0, 220));
    exactBoundary.accept(candidate(11, 220));
    const exactThreeSemitonesHz = 220 * 2 ** (3 / 12);

    expect(exactBoundary.accept(candidate(22, exactThreeSemitonesHz))).toBeNull();
    expect(exactBoundary.accept(candidate(33, exactThreeSemitonesHz))).toBeNull();
    expect(exactBoundary.accept(candidate(44, exactThreeSemitonesHz))).toMatchObject({
      startsNewSegment: false
    });

    const justBelowBoundary = new NextPitchSequenceFilter();
    justBelowBoundary.accept(candidate(0, 220));
    justBelowBoundary.accept(candidate(11, 220));
    const justBelowThreeSemitonesHz = 220 * 2 ** (2.999 / 12);

    expect(justBelowBoundary.accept(candidate(22, justBelowThreeSemitonesHz))).toMatchObject({
      startsNewSegment: false
    });
  });

  it('accepts a confirmed 4.9-semitone change without starting a new segment', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const confirmedHz = 220 * 2 ** (4.9 / 12);

    expect(filter.accept(candidate(22, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(33, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(44, confirmedHz))).toMatchObject({
      startsNewSegment: false
    });
  });

  it('starts a new segment for a confirmed exact five-semitone change', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));
    const confirmedHz = 220 * 2 ** (5 / 12);

    expect(filter.accept(candidate(22, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(33, confirmedHz))).toBeNull();
    expect(filter.accept(candidate(44, confirmedHz))).toMatchObject({
      startsNewSegment: true
    });
  });

  it('expires stable history after 400 ms without a gated voiced candidate', () => {
    const filter = new NextPitchSequenceFilter();
    filter.accept(candidate(0, 220));
    filter.accept(candidate(11, 220));

    expect(filter.accept(candidate(411, 0))).toBeNull();
    expect(filter.accept(candidate(422, 440))).toBeNull();
    expect(filter.accept(candidate(433, 440))).toMatchObject({
      frequencyHz: 440,
      startsNewSegment: true
    });
  });

  it('accepts only the C2 through C6 vocal range', () => {
    const below = new NextPitchSequenceFilter();
    expect(below.accept(candidate(0, C2_HZ - 1))).toBeNull();
    expect(below.accept(candidate(11, C2_HZ - 1))).toBeNull();

    const lowEdge = new NextPitchSequenceFilter();
    lowEdge.accept(candidate(0, C2_HZ));
    expect(lowEdge.accept(candidate(11, C2_HZ))).not.toBeNull();

    const highEdge = new NextPitchSequenceFilter();
    highEdge.accept(candidate(0, C6_HZ));
    expect(highEdge.accept(candidate(11, C6_HZ))).not.toBeNull();

    const above = new NextPitchSequenceFilter();
    expect(above.accept(candidate(0, C6_HZ + 1))).toBeNull();
    expect(above.accept(candidate(11, C6_HZ + 1))).toBeNull();
  });

  it('applies Pitchy clarity after learning an adaptive RMS noise floor', () => {
    const filter = new NextPitchSequenceFilter();

    for (let index = 0; index < 12; index += 1) {
      expect(
        filter.accept(candidate(index * 11, 220, { clarity: 0.2, rms: 0.018 }))
      ).toBeNull();
    }

    expect(filter.accept(candidate(132, 220, { clarity: 0.98, rms: 0.02 }))).toBeNull();
    expect(filter.accept(candidate(143, 220, { clarity: 0.89, rms: 0.08 }))).toBeNull();
    expect(filter.accept(candidate(154, 220, { clarity: 0.98, rms: 0.08 }))).toBeNull();
    expect(filter.accept(candidate(165, 220, { clarity: 0.98, rms: 0.08 }))).not.toBeNull();
  });

  it('decays a loud learned noise floor during silence so the next voice is not locked out', () => {
    const filter = new NextPitchSequenceFilter();
    for (let index = 0; index < 30; index += 1) {
      filter.accept(candidate(index * 11, 220, { clarity: 0.2, rms: 0.08 }));
    }
    for (let index = 30; index < 60; index += 1) {
      filter.accept(candidate(index * 11, 0));
    }

    expect(filter.accept(candidate(660, 220, { rms: 0.02 }))).toBeNull();
    expect(filter.accept(candidate(671, 220, { rms: 0.02 }))).not.toBeNull();
  });
});

describe('NextPitchSequenceFilter noise floor after a short loud unclear burst', () => {
  const HOP_MS = 11;
  const VOICE_ACCEPTANCE_LIMIT_MS = 500;

  function unclear(timestampMs: number, rms: number): RawPitchCandidate {
    return candidate(timestampMs, 220, { clarity: 0.3, rms });
  }

  function acceptBurst(filter: NextPitchSequenceFilter, frames: number, rms: number): number {
    for (let index = 0; index < frames; index += 1) {
      expect(filter.accept(unclear(index * HOP_MS, rms))).toBeNull();
    }
    return frames * HOP_MS;
  }

  function acceptSteadyVoice(
    filter: NextPitchSequenceFilter,
    startMs: number,
    rms: number,
    frames: number
  ): Array<FilteredPitchCandidate | null> {
    return Array.from({ length: frames }, (_, index) =>
      filter.accept(candidate(startMs + index * HOP_MS, 220, { rms })));
  }

  it('accepts a steady clear voice within 500 ms after a start transient raised the floor above it', () => {
    const filter = new NextPitchSequenceFilter();
    const burstEndMs = acceptBurst(filter, 4, 0.55);

    const outputs = acceptSteadyVoice(filter, burstEndMs, 0.7, 120);

    // Without the raised floor the second voice frame would complete the onset.
    expect(outputs[1]).toBeNull();
    const firstAccepted = outputs.findIndex((output) => output !== null);
    expect(firstAccepted).toBeGreaterThan(1);
    expect(firstAccepted * HOP_MS).toBeLessThanOrEqual(VOICE_ACCEPTANCE_LIMIT_MS);
    expect(outputs[firstAccepted]).toMatchObject({ frequencyHz: 220, startsNewSegment: true });
    expect(outputs.slice(firstAccepted).every((output) => output?.frequencyHz === 220)).toBe(true);
  });

  it.each([
    { burstFrames: 1, burstRms: 1, voiceRms: 0.3 },
    { burstFrames: 4, burstRms: 1, voiceRms: 0.3 },
    { burstFrames: 12, burstRms: 1, voiceRms: 0.3 },
    { burstFrames: 47, burstRms: 1, voiceRms: 0.3 },
    { burstFrames: 12, burstRms: 1, voiceRms: 0.02 },
    { burstFrames: 47, burstRms: 1, voiceRms: 0.006 }
  ])(
    'does not lock out a $voiceRms RMS voice after a $burstFrames-frame $burstRms RMS burst',
    ({ burstFrames, burstRms, voiceRms }) => {
      const filter = new NextPitchSequenceFilter();
      const burstEndMs = acceptBurst(filter, burstFrames, burstRms);

      const outputs = acceptSteadyVoice(filter, burstEndMs, voiceRms, 100);

      expect(outputs[1]).toBeNull();
      const firstAccepted = outputs.findIndex((output) => output !== null);
      expect(firstAccepted).toBeGreaterThan(1);
      expect(firstAccepted * HOP_MS).toBeLessThanOrEqual(VOICE_ACCEPTANCE_LIMIT_MS);
      expect(outputs.slice(firstAccepted).every((output) => output !== null)).toBe(true);
    }
  );

  it('keeps steady stationary noise silent when it briefly reads as clear at its own level', () => {
    const filter = new NextPitchSequenceFilter();

    for (let index = 0; index < 400; index += 1) {
      // Three agreeing clear frames every 12 frames stay below 2.5 times the floor the noise keeps refreshing.
      const frame = index % 12 >= 9
        ? candidate(index * HOP_MS, 220, { clarity: 0.95, rms: 0.05 })
        : unclear(index * HOP_MS, 0.05);
      expect(filter.accept(frame), `frame ${index}`).toBeNull();
    }
  });

  it('keeps changing noise silent when it briefly reads as clear at its own level', () => {
    const filter = new NextPitchSequenceFilter();

    for (let index = 0; index < 480; index += 1) {
      const phase = index % 120;
      const rms = phase < 60 ? 0.02 + phase * 0.001 : 0.08 - (phase - 60) * 0.001;
      const frame = index % 12 >= 9
        ? candidate(index * HOP_MS, 220, { clarity: 0.95, rms })
        : unclear(index * HOP_MS, rms);
      expect(filter.accept(frame), `frame ${index}`).toBeNull();
    }
  });

  it('rejects a quiet clear signal heard through gaps in a sustained louder unclear noise bed', () => {
    const filter = new NextPitchSequenceFilter();

    for (let index = 0; index < 280; index += 1) {
      // The bed keeps the floor near 0.1 RMS, so 0.11 RMS clear runs never reach 2.5 times the floor.
      const frame = index % 7 >= 4
        ? candidate(index * HOP_MS, 220, { rms: 0.11 })
        : unclear(index * HOP_MS, 0.1);
      expect(filter.accept(frame), `frame ${index}`).toBeNull();
    }
  });

  it.each([
    { bypass: '0.004 RMS clear 220 Hz', frame: (timestampMs: number) => candidate(timestampMs, 220, { rms: 0.004 }) },
    { bypass: '0.1 RMS clear 50 Hz hum', frame: (timestampMs: number) => candidate(timestampMs, 50, { rms: 0.1 }) }
  ])('keeps the floor raised by a louder unclear noise bed through $bypass frames', ({ frame }) => {
    // Only a clear in-range frame of at least 0.006 RMS lowers the floor: these frames below the
    // absolute RMS gate or outside C2–C6 must not let the 0.11 RMS clear runs through the 0.1 RMS bed.
    const filter = new NextPitchSequenceFilter();
    const outputs: Array<FilteredPitchCandidate | null> = [];

    for (let index = 0; index < 280; index += 1) {
      const phase = index % 10;
      const timestampMs = index * HOP_MS;
      if (phase < 4) {
        outputs.push(filter.accept(unclear(timestampMs, 0.1)));
      } else if (phase < 7) {
        outputs.push(filter.accept(frame(timestampMs)));
      } else {
        outputs.push(filter.accept(candidate(timestampMs, 220, { rms: 0.11 })));
      }
    }

    expect(outputs.filter((output) => output !== null)).toEqual([]);
  });
});

describe('NextPitchSequenceFilter noise floor when the detector queue drops frames', () => {
  // One 512-sample hop at 48 kHz.
  const HOP_MS = 512 / 48;
  const VOICE_ACCEPTANCE_LIMIT_MS = 500;
  const BURST_MS = 100;

  // A 0.5 RMS unclear burst for 100 ms, then a steady clear 220 Hz voice, both
  // seen every `cadenceMs` (10.67 ms is every 512-sample hop at 48 kHz).
  function msToAcceptVoiceAfterBurst(cadenceMs: number, voiceRms: number): number | null {
    const filter = new NextPitchSequenceFilter();
    let frame = 0;
    for (; frame * cadenceMs < BURST_MS; frame += 1) {
      expect(filter.accept(candidate(frame * cadenceMs, 220, { clarity: 0.3, rms: 0.5 }))).toBeNull();
    }
    const voiceStartMs = frame * cadenceMs;
    for (; frame * cadenceMs < voiceStartMs + 2_000; frame += 1) {
      if (filter.accept(candidate(frame * cadenceMs, 220, { rms: voiceRms })) !== null) {
        return frame * cadenceMs - voiceStartMs;
      }
    }
    return null;
  }

  it.each([
    { cadence: 10.67, cadenceMs: HOP_MS, voiceRms: 0.007 },
    { cadence: 10.67, cadenceMs: HOP_MS, voiceRms: 0.01 },
    { cadence: 21.3, cadenceMs: 2 * HOP_MS, voiceRms: 0.007 },
    { cadence: 21.3, cadenceMs: 2 * HOP_MS, voiceRms: 0.01 },
    { cadence: 32, cadenceMs: 32, voiceRms: 0.007 },
    { cadence: 32, cadenceMs: 32, voiceRms: 0.01 }
  ])('accepts a $voiceRms RMS voice within 500 ms at a $cadence ms detection cadence', ({ cadenceMs, voiceRms }) => {
    const latencyMs = msToAcceptVoiceAfterBurst(cadenceMs, voiceRms);

    expect(latencyMs).not.toBeNull();
    expect(latencyMs!).toBeLessThanOrEqual(VOICE_ACCEPTANCE_LIMIT_MS);
  });

  it('keeps stationary noise that briefly reads as clear silent when only every second or third frame is detected', () => {
    // Five clear frames in every twelve stay silent at the full cadence; dropping frames must not let them through.
    for (const keepEvery of [1, 2, 3]) {
      for (let phase = 0; phase < keepEvery; phase += 1) {
        const filter = new NextPitchSequenceFilter();
        for (let index = phase; index < 1_200; index += keepEvery) {
          const clarity = index % 12 >= 7 ? 0.95 : 0.3;
          expect(filter.accept(candidate(index * HOP_MS, 220, { clarity, rms: 0.05 })), `1/${keepEvery} frame ${index}`).toBeNull();
        }
      }
    }
  });

  it('counts the first candidate as one hop of noise-floor learning, whatever its timestamp', () => {
    // One 0.5 RMS unclear frame lifts the floor from 0.002 to 0.1016: a 0.3 RMS voice clears 2.5 times it, 0.2 RMS does not.
    const loud = new NextPitchSequenceFilter();
    expect(loud.accept(candidate(5_000, 220, { clarity: 0.3, rms: 0.5 }))).toBeNull();
    expect(loud.accept(candidate(5_000 + HOP_MS, 220, { rms: 0.3 }))).toBeNull();
    expect(loud.accept(candidate(5_000 + 2 * HOP_MS, 220, { rms: 0.3 }))).not.toBeNull();

    const quiet = new NextPitchSequenceFilter();
    expect(quiet.accept(candidate(5_000, 220, { clarity: 0.3, rms: 0.5 }))).toBeNull();
    expect(quiet.accept(candidate(5_000 + HOP_MS, 220, { rms: 0.2 }))).toBeNull();
    expect(quiet.accept(candidate(5_000 + 2 * HOP_MS, 220, { rms: 0.2 }))).toBeNull();
  });

  it('counts a long pause between candidates as at most four hops of noise-floor decay', () => {
    const filter = new NextPitchSequenceFilter();
    let frame = 0;
    for (; frame * HOP_MS < 100; frame += 1) {
      filter.accept(candidate(frame * HOP_MS, 220, { clarity: 0.3, rms: 0.5 }));
    }
    const voiceStartMs = frame * HOP_MS + 1_000;

    const outputs = Array.from({ length: 60 }, (_, index) =>
      filter.accept(candidate(voiceStartMs + index * HOP_MS, 220, { rms: 0.01 })));

    // A full decay over the pause would complete the onset on the second voice frame.
    const firstAccepted = outputs.findIndex((output) => output !== null);
    expect(firstAccepted).toBeGreaterThan(4);
    expect(firstAccepted * HOP_MS).toBeLessThanOrEqual(VOICE_ACCEPTANCE_LIMIT_MS);
  });
});

describe('NextPitchSequenceFilter noise floor across the unclear frames of a leap', () => {
  const VOICE_RMS = 0.14;
  // Frames that straddle a leap mix both pitches, so the detector reads them as unclear at about
  // the voice's own level (a little above it here); a 2,048-sample window holds three such frames.
  const TRANSITION_RMS = 0.15;
  const TRANSITION_FRAMES = 3;

  function leapThroughUnclearFrames(
    hopMs: number,
    keepEvery: number,
    phase: number
  ): Array<FilteredPitchCandidate | null> {
    const filter = new NextPitchSequenceFilter();
    const outputs: Array<FilteredPitchCandidate | null> = [];
    for (let index = 0; index < 60; index += 1) {
      const transition = index - 30;
      const frame = transition < 0
        ? candidate(index * hopMs, 220, { rms: VOICE_RMS })
        : transition < TRANSITION_FRAMES
          ? candidate(index * hopMs, 220, { clarity: 0.85, rms: TRANSITION_RMS })
          : candidate(index * hopMs, 440, { rms: VOICE_RMS });
      outputs.push(index % keepEvery === phase ? filter.accept(frame) : null);
    }
    return outputs;
  }

  it.each([
    { capture: '48 kHz', hopMs: 512 / 48, keepEvery: 1 },
    { capture: '44.1 kHz', hopMs: 512 / 44.1, keepEvery: 1 },
    { capture: '48 kHz', hopMs: 512 / 48, keepEvery: 2 },
    { capture: '44.1 kHz', hopMs: 512 / 44.1, keepEvery: 2 },
    { capture: '48 kHz', hopMs: 512 / 48, keepEvery: 3 },
    { capture: '44.1 kHz', hopMs: 512 / 44.1, keepEvery: 3 }
  ])(
    'accepts the new pitch on its third detected frame at $capture with every $keepEvery frame detected',
    ({ hopMs, keepEvery }) => {
      for (let phase = 0; phase < keepEvery; phase += 1) {
        const outputs = leapThroughUnclearFrames(hopMs, keepEvery, phase);
        const firstClearLeapFrame = 30 + TRANSITION_FRAMES;
        const detectedLeapFrames = outputs
          .map((_, index) => index)
          .filter((index) => index >= firstClearLeapFrame && index % keepEvery === phase);
        const accepted = outputs.findIndex((output, index) => index >= 30 && output?.startsNewSegment);

        expect(accepted, `phase ${phase}`).toBe(detectedLeapFrames[2]);
        expect(outputs[accepted], `phase ${phase}`).toMatchObject({ frequencyHz: 440 });
      }
    }
  );

  it('still learns an unclear noise bed that lasts beyond the frames that overlap the voice', () => {
    const filter = new NextPitchSequenceFilter();
    expect(filter.accept(candidate(0, 220, { rms: 0.1 }))).toBeNull();
    for (let index = 1; index < 10; index += 1) {
      expect(filter.accept(candidate(index * 11, 220, { rms: 0.1 }))).not.toBeNull();
    }
    for (let index = 10; index < 30; index += 1) {
      expect(filter.accept(candidate(index * 11, 220, { clarity: 0.3, rms: 0.1 }))).toBeNull();
    }

    // The bed lifted the floor near 0.1 RMS, so a 0.11 RMS clear pitch stays below 2.5 times it
    // until those rejected clear frames have let the floor fall again.
    for (let index = 30; index < 34; index += 1) {
      expect(filter.accept(candidate(index * 11, 220, { rms: 0.11 })), `frame ${index}`).toBeNull();
    }
  });

  it('still learns unclear frames next to a single gated candidate that never became voiced', () => {
    const filter = new NextPitchSequenceFilter();
    expect(filter.accept(candidate(0, 220, { rms: 0.1 }))).toBeNull();
    for (let index = 1; index < 4; index += 1) {
      expect(filter.accept(candidate(index * 11, 220, { clarity: 0.3, rms: 0.1 }))).toBeNull();
    }

    // Holding the floor here would let these two agreeing clear frames at the bed's level through.
    expect(filter.accept(candidate(44, 220, { rms: 0.1 }))).toBeNull();
    expect(filter.accept(candidate(55, 220, { rms: 0.1 }))).toBeNull();
  });
});

describe('NextPitchSequenceFilter noise floor when noise follows a voice', () => {
  const HOP_MS = 512 / 48;
  // Unclear frames up to 52.2 ms after the voice's last frame may be its transition: four 48 kHz hops.
  const TRANSITION_FRAMES = 4;

  function noiseAfterVoice(
    filter: NextPitchSequenceFilter,
    noiseFrames: number,
    readsClear: (noiseFrame: number) => boolean
  ): Array<FilteredPitchCandidate | null> {
    const voiceFrames = 50;
    for (let index = 0; index < voiceFrames; index += 1) {
      filter.accept(candidate(index * HOP_MS, 220, { rms: 0.14 }));
    }
    return Array.from({ length: noiseFrames }, (_, noiseFrame) => filter.accept(candidate(
      (voiceFrames + noiseFrame) * HOP_MS,
      220,
      { clarity: readsClear(noiseFrame) ? 0.95 : 0.3, rms: 0.05 }
    )));
  }

  it('learns noise that reads clear at the voice pitch on every fourth frame once the transition has passed', () => {
    const outputs = noiseAfterVoice(new NextPitchSequenceFilter(), 400, (noiseFrame) => noiseFrame % 4 === 3);

    expect(
      outputs.flatMap((output, noiseFrame) => output && noiseFrame >= TRANSITION_FRAMES ? [noiseFrame] : [])
    ).toEqual([]);
  });

  it('learns noise that reads clear at the voice pitch on two frames in six once the first pair has passed', () => {
    const outputs = noiseAfterVoice(new NextPitchSequenceFilter(), 420, (noiseFrame) => noiseFrame % 6 >= 4);

    // Two accepted frames in a row are not a confirmed voice, so the first pair must not reopen the window.
    expect(
      outputs.flatMap((output, noiseFrame) => output && noiseFrame >= 6 ? [noiseFrame] : [])
    ).toEqual([]);
  });

  it('keeps noise that reads clear at the voice pitch on five frames in twelve silent after its first cycle', () => {
    const outputs = noiseAfterVoice(new NextPitchSequenceFilter(), 480, (noiseFrame) => noiseFrame % 12 >= 7);
    const accepted = outputs.flatMap((output, noiseFrame) => output ? [noiseFrame] : []);

    // The floor learned after the transition stops the first clear frame, which ends the voice. Only the
    // first cycle, with three learned unclear frames, lets the decaying floor pass a two-frame onset;
    // after a full cycle of unclear frames no two clear frames in a row clear 2.5 times the floor.
    expect(accepted.filter((noiseFrame) => noiseFrame >= 12)).toEqual([]);
    expect(accepted.length).toBeLessThanOrEqual(0.01 * outputs.length);
  });

  it('does not re-arm the transition exemption from a single gated noise frame', () => {
    const filter = new NextPitchSequenceFilter();
    const outputs = noiseAfterVoice(filter, 4, (noiseFrame) => noiseFrame === 3);
    // The clear frame still falls inside the voice's transition window and continues the voice.
    expect(outputs[3]).toMatchObject({ frequencyHz: 220 });

    // Four unclear 0.05 RMS frames after it are learned, so the floor stops two agreeing clear frames at that level.
    for (let noiseFrame = 4; noiseFrame < 8; noiseFrame += 1) {
      expect(filter.accept(candidate((50 + noiseFrame) * HOP_MS, 220, { clarity: 0.3, rms: 0.05 }))).toBeNull();
    }
    expect(filter.accept(candidate(58 * HOP_MS, 220, { clarity: 0.95, rms: 0.05 }))).toBeNull();
    expect(filter.accept(candidate(59 * HOP_MS, 220, { clarity: 0.95, rms: 0.05 }))).toBeNull();
  });
});
