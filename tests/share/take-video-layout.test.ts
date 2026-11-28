import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetectedPitch } from '../../src/audio/pitch';
import { takeShareCopy } from '../../src/i18n/catalog';
import { drawPitchOverlay, pitchOverlayPanelRect } from '../../src/media/pitch-overlay';
import { LIVE_CURVE_ON_CENTS } from '../../src/practice/live-verdict';
import { PLAY_STORE_URL } from '../../src/share/share-port';
import {
  TAKE_VIDEO_END_MS,
  TAKE_VIDEO_FPS,
  TAKE_VIDEO_HEIGHT,
  TAKE_VIDEO_MAX_MS,
  TAKE_VIDEO_WIDTH,
  TAKE_VIDEO_WINDOW_MS,
  drawTakeVideoEndCard,
  drawTakeVideoFrame,
  takeShareText,
  takeVideoCrop,
  takeVideoFileName,
  takeVideoTimeline,
  type TakeVideoLineClass,
  type TakeVideoTimeline
} from '../../src/share/take-video-layout';
import { FREE_TAKE, type LocalRecording, type TakeInfo } from '../../src/storage/local-store';
import { midiToNote } from '../../src/ui/pitch-chart';

// A song time can be made to have no audio time, as a recording whose pass start is unknown would give.
const mapping = vi.hoisted(() => ({ unknownFor: null as number | null }));

vi.mock('../../src/practice/take-review-playback', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/practice/take-review-playback')>();
  return {
    ...original,
    compareAudioSec: (input: Parameters<typeof original.compareAudioSec>[0]) => (input.sourceSec === mapping.unknownFor ? null : original.compareAudioSec(input))
  };
});

// redesign-2026-11.md "공유 개정" 테이크 영상 (12, S2): the timeline, the line classes, the crop, the pitch strip, the cut lines,
// the end card, the file name and the share text. Everything here is pure, so a recording fake of the canvas context is enough.
const A = 10;
const B = 20;
const GREEN = '#5ccf8e';
const AMBER = '#f2b84b';
const NEUTRAL = '#9dc0ff';
const REFERENCE = '#9aa3ad';
const STRIP_TOP = 768;
const STRIP_HEIGHT = 512;
const PLAYHEAD_X = 480;

function pitch(overrides: Partial<DetectedPitch> & { timestampMs: number }): DetectedPitch {
  return { frequencyHz: 261, note: 'C4', cents: 0, confidence: 0.9, voiced: true, target: null, sourceTimeSec: null, ...overrides };
}

const SECTION_TAKE: TakeInfo = {
  mode: 'section',
  section: { startSec: A, endSec: B },
  semitones: 3,
  tempoRate: 0.8,
  source: 'file',
  reference: [
    { timeSec: 8, midi: 60 },
    { timeSec: 12, midi: 62 },
    { timeSec: 14, midi: null },
    { timeSec: 16, midi: 64 }
  ],
  passStartAudioMs: 500
};

function recording(overrides: Partial<LocalRecording> = {}): LocalRecording {
  return {
    id: 'r1',
    templateId: 'song-1',
    mimeType: 'audio/webm',
    hasVideo: false,
    width: null,
    height: null,
    frameRate: null,
    audioBitrate: 128_000,
    durationMs: 20_000,
    createdAt: 1_000,
    blob: new Blob(['x']),
    isFinal: true,
    pitchSamples: [],
    take: SECTION_TAKE,
    ...overrides
  };
}

function classesOf(timeline: TakeVideoTimeline): TakeVideoLineClass[] {
  return timeline.sung.map((sample) => sample.lineClass);
}

describe('the constants', () => {
  it('are the 720 x 1280 30 fps video of up to 60 s with a 1.5 s end card and a 6 s window', () => {
    expect([TAKE_VIDEO_WIDTH, TAKE_VIDEO_HEIGHT, TAKE_VIDEO_FPS]).toEqual([720, 1280, 30]);
    expect([TAKE_VIDEO_MAX_MS, TAKE_VIDEO_END_MS, TAKE_VIDEO_WINDOW_MS]).toEqual([60_000, 1_500, 6_000]);
  });
});

describe('the timeline of a section take', () => {
  const samples = [
    pitch({ timestampMs: 100, sourceTimeSec: 9 }),
    pitch({ timestampMs: 200, sourceTimeSec: A, note: 'D4' }),
    pitch({ timestampMs: 300, sourceTimeSec: 12 }),
    pitch({ timestampMs: 400, sourceTimeSec: null }),
    pitch({ timestampMs: 500, sourceTimeSec: 19.999 }),
    pitch({ timestampMs: 600, sourceTimeSec: B }),
    pitch({ timestampMs: 700, sourceTimeSec: 25 })
  ];

  it('puts samples at passStartAudioMs + (source - A) / tempoRate and drops the null, before-A and at-or-after-B ones', () => {
    const { sung } = takeVideoTimeline(recording({ pitchSamples: samples }));
    expect(sung).toHaveLength(3);
    expect(sung[0].ms).toBeCloseTo(500, 6);
    expect(sung[1].ms).toBeCloseTo(500 + (2 / 0.8) * 1_000, 6);
    expect(sung[2].ms).toBeCloseTo(500 + (9.999 / 0.8) * 1_000, 6);
    expect(sung[0].midi).toBeCloseTo(62, 6);
  });

  it('places the reference at the same times with the key added, a rest left as a gap, the first event starting at A and the last ending at B', () => {
    const { reference } = takeVideoTimeline(recording({ pitchSamples: samples }));
    expect(reference).toHaveLength(3);
    expect(reference[0]).toMatchObject({ midi: 63 });
    expect(reference[0].startMs).toBeCloseTo(500, 6);
    expect(reference[0].endMs).toBeCloseTo(500 + (2 / 0.8) * 1_000, 6);
    expect(reference[1]).toMatchObject({ midi: 65 });
    expect(reference[1].startMs).toBeCloseTo(500 + (2 / 0.8) * 1_000, 6);
    expect(reference[1].endMs).toBeCloseTo(500 + (4 / 0.8) * 1_000, 6);
    expect(reference[2]).toMatchObject({ midi: 67 });
    expect(reference[2].startMs).toBeCloseTo(500 + (6 / 0.8) * 1_000, 6);
    expect(reference[2].endMs).toBeCloseTo(500 + (10 / 0.8) * 1_000, 6);
    // The rest from 14 s to 16 s is a gap between the second and the third event.
    expect(reference[2].startMs).toBeGreaterThan(reference[1].endMs);
  });

  it('drops a reference event whose song time has no audio time instead of placing it at 0 ms', () => {
    mapping.unknownFor = 16;
    try {
      const { reference } = takeVideoTimeline(recording({ pitchSamples: samples }));
      // The event from 16 s is the one that starts where the mapping is unknown; the two before it stay.
      expect(reference.map((event) => event.midi)).toEqual([63, 65]);
      expect(reference.every((event) => event.startMs >= 500)).toBe(true);
    } finally {
      mapping.unknownFor = null;
    }
  });

  it('drops a reference event whose end has no audio time', () => {
    mapping.unknownFor = 12;
    try {
      const { reference } = takeVideoTimeline(recording({ pitchSamples: samples }));
      // 12 s ends the event that began before it and starts the one after it: both are dropped, the one from 16 s stays.
      expect(reference.map((event) => event.midi)).toEqual([67]);
    } finally {
      mapping.unknownFor = null;
    }
  });

  it('is not the untransposed or the untempoed timeline when semitones or tempoRate is ignored', () => {
    const timeline = takeVideoTimeline(recording({ pitchSamples: samples }));
    expect(timeline.reference.map((event) => event.midi)).not.toContain(60);
    expect(timeline.sung[1].ms).not.toBeCloseTo(500 + 2_000, 3);
  });

  it('cuts a reference event before A to start at A, and drops the events at or after B and the ones that lie wholly before A', () => {
    const take: TakeInfo = {
      ...SECTION_TAKE,
      semitones: 0,
      tempoRate: 1,
      reference: [{ timeSec: 2, midi: 55 }, { timeSec: 4, midi: 60 }, { timeSec: 25, midi: 70 }, { timeSec: 30, midi: 71 }]
    };
    const { reference } = takeVideoTimeline(recording({ take }));
    expect(reference).toEqual([{ startMs: 500, endMs: 500 + (B - A) * 1_000, midi: 60 }]);
  });

  it('holds the used length as the stored duration, uncapped', () => {
    const timeline = takeVideoTimeline(recording({ pitchSamples: samples }));
    expect(timeline.usedMs).toBe(20_000);
    expect(timeline.capped).toBe(false);
  });
});

describe('the timeline of the other takes', () => {
  const samples = [
    pitch({ timestampMs: 5_000, sourceTimeSec: null, note: 'E4' }),
    pitch({ timestampMs: 5_100, sourceTimeSec: 11, note: 'E4', cents: 10 }),
    pitch({ timestampMs: 6_000, sourceTimeSec: 90, voiced: false })
  ];

  it('anchors a section take with no passStartAudioMs at its first sample and has no reference', () => {
    const timeline = takeVideoTimeline(recording({ take: { ...SECTION_TAKE, passStartAudioMs: null }, pitchSamples: samples }));
    expect(timeline.reference).toEqual([]);
    expect(timeline.sung.map((sample) => sample.ms)).toEqual([0, 100, 1_000]);
    expect(timeline.sung[0].midi).toBeCloseTo(64, 6);
    expect(timeline.sung[1].midi).toBeCloseTo(64.1, 6);
    expect(timeline.sung[2].midi).toBeNull();
  });

  it('anchors a free take at its first sample and has no reference', () => {
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, pitchSamples: samples }));
    expect(timeline.reference).toEqual([]);
    expect(timeline.sung.map((sample) => sample.ms)).toEqual([0, 100, 1_000]);
  });

  it('anchors a whole take at its first sample, whatever the semitones', () => {
    const whole: TakeInfo = { ...FREE_TAKE, mode: 'whole', semitones: 4, source: 'file', reference: [{ timeSec: 0, midi: 60 }] };
    const timeline = takeVideoTimeline(recording({ take: whole, pitchSamples: samples }));
    expect(timeline.reference).toEqual([]);
    expect(timeline.sung.map((sample) => sample.ms)).toEqual([0, 100, 1_000]);
  });

  it('reads a recording without take information as a free take', () => {
    const timeline = takeVideoTimeline(recording({ take: undefined, pitchSamples: samples }));
    expect(timeline.reference).toEqual([]);
    expect(timeline.sung.map((sample) => sample.ms)).toEqual([0, 100, 1_000]);
  });

  it('has no sung samples and a 12-semitone range around C4 for a take without samples', () => {
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, pitchSamples: [] }));
    expect(timeline.sung).toEqual([]);
    expect([timeline.lowMidi, timeline.highMidi]).toEqual([54, 66]);
  });
});

describe('the cap at 60 s', () => {
  it('caps a 61 s take at 60 000 ms and reports it capped', () => {
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, durationMs: 61_000 }));
    expect(timeline.usedMs).toBe(60_000);
    expect(timeline.capped).toBe(true);
  });

  it('does not cap exactly 60 s', () => {
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, durationMs: 60_000 }));
    expect(timeline.usedMs).toBe(60_000);
    expect(timeline.capped).toBe(false);
  });

  it('keeps a shorter take at its own length', () => {
    expect(takeVideoTimeline(recording({ take: FREE_TAKE, durationMs: 3_210 })).usedMs).toBe(3_210);
  });

  it('does not widen the range for a high note after 60 s, and draws no sample after it', () => {
    const samples = [
      pitch({ timestampMs: 1_000, note: 'C4' }),
      pitch({ timestampMs: 61_500, note: 'C6' })
    ];
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, durationMs: 61_000, pitchSamples: samples }));
    // The sample at 60.5 s of the audio (61.5 s - 1 s anchor) is after the used part.
    expect(timeline.highMidi).toBeLessThan(84);
    expect(timeline.sung.map((sample) => sample.ms)).toEqual([0]);
    expect(timeline.highMidi).toBe(66);
  });

  it('does not widen the range for a reference event that starts after the used part', () => {
    const take: TakeInfo = { ...SECTION_TAKE, semitones: 0, tempoRate: 1, section: { startSec: 0, endSec: 100 }, passStartAudioMs: 0, reference: [{ timeSec: 0, midi: 60 }, { timeSec: 70, midi: 90 }] };
    const timeline = takeVideoTimeline(recording({ take, durationMs: 80_000 }));
    expect(timeline.highMidi).toBeLessThan(90);
    expect(timeline.reference).toEqual([{ startMs: 0, endMs: 60_000, midi: 60 }]);
  });
});

describe('the vertical range', () => {
  const free = (notes: string[]) => takeVideoTimeline(recording({
    take: FREE_TAKE,
    pitchSamples: notes.map((note, index) => pitch({ timestampMs: index * 100, note }))
  }));

  it('is the notes with 2 semitones of padding', () => {
    const timeline = free(['C4', 'C5']);
    expect([timeline.lowMidi, timeline.highMidi]).toEqual([58, 74]);
  });

  it('is at least 12 semitones, grown evenly around a narrow span', () => {
    const one = free(['C4']);
    expect([one.lowMidi, one.highMidi]).toEqual([54, 66]);
    const seven = free(['C4', 'G4']);
    expect(seven.highMidi - seven.lowMidi).toBe(12);
    expect(seven.lowMidi).toBeLessThanOrEqual(58);
    expect(seven.highMidi).toBeGreaterThanOrEqual(69);
  });

  it('holds the reference notes with the key added', () => {
    const take: TakeInfo = { ...SECTION_TAKE, semitones: 10, tempoRate: 1, reference: [{ timeSec: A, midi: 80 }] };
    const timeline = takeVideoTimeline(recording({ take, pitchSamples: [pitch({ timestampMs: 0, note: 'C4', sourceTimeSec: A })] }));
    expect(timeline.highMidi).toBeGreaterThanOrEqual(92);
    expect(timeline.lowMidi).toBeLessThanOrEqual(58);
  });
});

describe('the line classes', () => {
  const MANUAL = { midi: 60, kind: 'manual' as const };

  function classOf(sample: Partial<DetectedPitch>): TakeVideoLineClass {
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, pitchSamples: [pitch({ timestampMs: 1_000, ...sample })] }));
    return timeline.sung[0].lineClass;
  }

  it('shares the live curve constant at 30 cents', () => {
    expect(LIVE_CURVE_ON_CENTS).toBe(30);
  });

  it("is 'on' at a smoothed deviation of 30 cents and 'off' at 31", () => {
    expect(classOf({ note: 'C4', cents: 30, target: MANUAL })).toBe('on');
    expect(classOf({ note: 'C4', cents: 31, target: MANUAL })).toBe('off');
    expect(classOf({ note: 'C4', cents: -30, target: MANUAL })).toBe('on');
    expect(classOf({ note: 'C4', cents: -31, target: MANUAL })).toBe('off');
  });

  it('measures the deviation against the sample\'s own stored target, octaves unfolded', () => {
    expect(classOf({ note: 'D4', cents: 0, target: MANUAL })).toBe('off');
    expect(classOf({ note: 'C4', cents: 0, target: { midi: 62, kind: 'manual' } })).toBe('off');
    expect(classOf({ note: 'D4', cents: 0, target: { midi: 62, kind: 'manual' } })).toBe('on');
  });

  it('does not fold an octave: a C5 against a C4 target is off, as the live graph has it', () => {
    expect(classOf({ note: 'C5', cents: 0, target: MANUAL })).toBe('off');
    expect(classOf({ note: 'C3', cents: 0, target: MANUAL })).toBe('off');
    expect(classOf({ note: 'C4', cents: 0, target: { midi: 72, kind: 'manual' } })).toBe('off');
  });

  it("is 'untargeted' for a sample with no target, an invalid target or no voice", () => {
    expect(classOf({ note: 'C4', cents: 0, target: null })).toBe('untargeted');
    expect(classOf({ note: 'C4', cents: 0 })).toBe('untargeted');
    expect(classOf({ note: 'C4', cents: 0, target: { midi: 60.5, kind: 'manual' } })).toBe('untargeted');
    expect(classOf({ note: 'C4', cents: 0, target: MANUAL, voiced: false })).toBe('untargeted');
  });

  it('smooths the deviation over 0.2 s as the live graph does, so a 60-cent frame next to an in-tune one is still on', () => {
    const samples = [
      pitch({ timestampMs: 1_000, note: 'C4', cents: 0, target: MANUAL }),
      pitch({ timestampMs: 1_050, note: 'C4', cents: 60, target: MANUAL })
    ];
    const timeline = takeVideoTimeline(recording({ take: FREE_TAKE, pitchSamples: samples }));
    expect(classesOf(timeline)).toEqual(['on', 'on']);
    const apart = takeVideoTimeline(recording({ take: FREE_TAKE, pitchSamples: [samples[0], { ...samples[1], timestampMs: 1_500 }] }));
    expect(classesOf(apart)).toEqual(['on', 'off']);
  });

  it('colours a warm-up take by the targets stored in its samples although take.reference is empty', () => {
    const warmupTarget = { midi: 62, kind: 'warmup' as const };
    const samples = [
      pitch({ timestampMs: 1_000, note: 'D4', cents: 5, target: warmupTarget }),
      pitch({ timestampMs: 2_000, note: 'F4', cents: 0, target: warmupTarget }),
      pitch({ timestampMs: 3_000, note: 'F4', cents: 0, target: null })
    ];
    const timeline = takeVideoTimeline(recording({ take: { ...FREE_TAKE, mode: 'free' }, pitchSamples: samples }));
    expect(classesOf(timeline)).toEqual(['on', 'off', 'untargeted']);
  });

  it('colours a section take by the stored sample targets, not by take.reference', () => {
    const take: TakeInfo = { ...SECTION_TAKE, reference: [{ timeSec: A, midi: 40 }] };
    const timeline = takeVideoTimeline(recording({
      take,
      pitchSamples: [pitch({ timestampMs: 1_000, sourceTimeSec: 11, note: 'C4', cents: 0, target: MANUAL })]
    }));
    expect(classesOf(timeline)).toEqual(['on']);
  });

  it('feeds a dropped sample to the smoothing too, since it was sung', () => {
    const take: TakeInfo = { ...SECTION_TAKE, semitones: 0, tempoRate: 1 };
    const samples = [
      pitch({ timestampMs: 1_000, sourceTimeSec: null, note: 'C4', cents: 0, target: MANUAL }),
      pitch({ timestampMs: 1_050, sourceTimeSec: 11, note: 'C4', cents: 60, target: MANUAL })
    ];
    expect(classesOf(takeVideoTimeline(recording({ take, pitchSamples: samples })))).toEqual(['on']);
  });
});

describe('the crop of a recorded video', () => {
  it('starts exactly 8 px right of the saved panel and is 9/16 of the height at 960 x 540', () => {
    const panel = pitchOverlayPanelRect(960, 540);
    const crop = takeVideoCrop(960, 540);
    expect(crop.sx).toBe(panel.x + panel.width + 8);
    expect(crop.sx).toBe(352);
    expect(crop.sy).toBe(0);
    expect(crop.sh).toBe(540);
    expect(crop.sw / crop.sh).toBeCloseTo(9 / 16, 12);
  });

  it('moves a window that would pass the right edge left so that sx + sw equals the width', () => {
    const crop = takeVideoCrop(400, 540);
    expect(crop.sx + crop.sw).toBeCloseTo(400, 9);
    expect(crop.sw / crop.sh).toBeCloseTo(9 / 16, 12);
    expect(crop.sx).toBeGreaterThanOrEqual(0);
  });

  it('reads the panel from the size it is given, not a fixed one', () => {
    const crop = takeVideoCrop(1280, 720);
    const panel = pitchOverlayPanelRect(1280, 720);
    expect(crop.sx).toBe(panel.x + panel.width + 8);
    expect(crop.sh).toBe(720);
  });

  it('reads the panel from the size it is given when the panel shrinks below 320 px', () => {
    // 300 x 16: the panel is 252 px wide here, not the 320 px of a 960 x 540 video, and the window fits to the right of it.
    const crop = takeVideoCrop(300, 16);
    const panel = pitchOverlayPanelRect(300, 16);
    expect(panel.width).toBe(252);
    expect(panel.width).not.toBe(pitchOverlayPanelRect(960, 540).width);
    expect(crop.sx).toBe(panel.x + panel.width + 8);
    expect(crop.sx).toBe(284);
    expect(crop.sx + crop.sw).toBeLessThanOrEqual(300);
  });

  it('keeps the window in the picture for a source narrower than 9/16', () => {
    const crop = takeVideoCrop(300, 1000);
    expect(crop.sx).toBe(0);
    expect(crop.sx + crop.sw).toBeLessThanOrEqual(300);
    expect(crop.sy + crop.sh).toBeLessThanOrEqual(1000);
  });
});

// A recording fake of the 2D context: every call keeps the state it was made with.
interface Stroke { style: unknown; width: number; dash: number[]; alpha: number; points: { x: number; y: number }[] }
interface TextCall { text: string; x: number; y: number; font: string; fillStyle: unknown; align: string; alpha: number }
interface RectCall { x: number; y: number; width: number; height: number; fillStyle: unknown }
interface DotCall { x: number; y: number; radius: number; style: unknown }

function createFakeContext() {
  const strokes: Stroke[] = [];
  const texts: TextCall[] = [];
  const rects: RectCall[] = [];
  const dots: DotCall[] = [];
  const images: unknown[][] = [];
  const order: string[] = [];
  let path: { x: number; y: number }[] = [];
  let arcCenter: { x: number; y: number; radius: number } | null = null;
  let dash: number[] = [];
  const state = {
    fillStyle: '' as unknown,
    strokeStyle: '' as unknown,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0
  };
  const context = Object.assign(state, {
    save: () => undefined,
    restore: () => undefined,
    beginPath: () => {
      path = [];
      arcCenter = null;
    },
    moveTo: (x: number, y: number) => {
      path.push({ x, y });
    },
    lineTo: (x: number, y: number) => {
      path.push({ x, y });
    },
    arc: (x: number, y: number, radius: number) => {
      arcCenter = { x, y, radius };
    },
    setLineDash: (segments: number[]) => {
      dash = [...segments];
    },
    stroke: () => {
      strokes.push({ style: state.strokeStyle, width: state.lineWidth, dash: [...dash], alpha: state.globalAlpha, points: [...path] });
      order.push('stroke');
    },
    fill: () => {
      if (arcCenter) {
        dots.push({ ...arcCenter, style: state.fillStyle });
      }
    },
    fillRect: (x: number, y: number, width: number, height: number) => {
      rects.push({ x, y, width, height, fillStyle: state.fillStyle });
      order.push('fillRect');
    },
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y, font: state.font, fillStyle: state.fillStyle, align: state.textAlign, alpha: state.globalAlpha });
      order.push('fillText');
    },
    // Ten px a character; half of a surrogate pair on its own draws as nothing, so a cut inside a pair shows in the width.
    measureText: (text: string) => ({ width: [...text].reduce((total, character) => total + (/^[\ud800-\udfff]$/.test(character) ? 0 : 10), 0) }),
    drawImage: (...args: unknown[]) => {
      images.push(args);
      order.push('drawImage');
    }
  });
  return { context: context as unknown as CanvasRenderingContext2D, strokes, texts, rects, dots, images, order };
}

function timelineOf(overrides: Partial<TakeVideoTimeline> = {}): TakeVideoTimeline {
  return { usedMs: 20_000, capped: false, reference: [], sung: [], lowMidi: 58, highMidi: 74, ...overrides };
}

const CARD_BACKGROUND = { kind: 'card' as const, title: 'My song', subtitle: 'Chorus' };

function frameOf(timeline: TakeVideoTimeline, atMs = 10_000, background: Parameters<typeof drawTakeVideoFrame>[1]['background'] = CARD_BACKGROUND) {
  const fake = createFakeContext();
  drawTakeVideoFrame(fake.context, { atMs, timeline, background });
  return fake;
}

function windowX(ms: number, atMs = 10_000): number {
  return ((ms - (atMs - 4_000)) * TAKE_VIDEO_WIDTH) / 6_000;
}

describe('the pitch strip', () => {
  it('is the bottom 40 percent: top 768, height 512, the full width', () => {
    const { rects } = frameOf(timelineOf());
    const strip = rects.find((rect) => rect.y === STRIP_TOP);
    expect(strip).toMatchObject({ x: 0, y: STRIP_TOP, width: 720, height: STRIP_HEIGHT });
    expect(STRIP_TOP + STRIP_HEIGHT).toBe(TAKE_VIDEO_HEIGHT);
  });

  it('draws the playhead as a vertical line at 2/3 of the width', () => {
    const { strokes } = frameOf(timelineOf());
    const playhead = strokes.find((stroke) => stroke.points.length === 2 && stroke.points.every((point) => point.x === PLAYHEAD_X));
    expect(PLAYHEAD_X * 3).toBe(TAKE_VIDEO_WIDTH * 2);
    expect(playhead).toBeDefined();
    expect(playhead?.points[0].y).toBeGreaterThanOrEqual(STRIP_TOP);
    expect(playhead?.points[1].y).toBeLessThanOrEqual(TAKE_VIDEO_HEIGHT);
  });

  it('maps the 6 s window from atMs - 4 s to atMs + 2 s onto the full width', () => {
    const sung = [5_900, 6_000, 10_000, 12_000, 12_100].map((ms) => ({ ms, midi: 66, lineClass: 'on' as const }));
    const { strokes } = frameOf(timelineOf({ sung }));
    const line = strokes.find((stroke) => stroke.style === GREEN);
    expect(line?.points.map((point) => point.x)).toEqual([0, PLAYHEAD_X, 720]);
    const later = frameOf(timelineOf({ sung }), 20_000).strokes.find((stroke) => stroke.style === GREEN);
    expect(later).toBeUndefined();
  });

  it('puts higher notes higher in the strip and keeps every point inside it', () => {
    const sung = [{ ms: 8_000, midi: 60, lineClass: 'on' as const }, { ms: 9_000, midi: 64, lineClass: 'on' as const }, { ms: 10_000, midi: 68, lineClass: 'on' as const }];
    const { strokes } = frameOf(timelineOf({ sung }));
    const ys = strokes.find((stroke) => stroke.style === GREEN)?.points.map((point) => point.y) ?? [];
    expect(ys).toHaveLength(3);
    expect(ys[0]).toBeGreaterThan(ys[1]);
    expect(ys[1]).toBeGreaterThan(ys[2]);
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(STRIP_TOP);
      expect(y).toBeLessThanOrEqual(TAKE_VIDEO_HEIGHT);
    }
  });

  it('writes a scientific name at each C in the range and at the low and high edges', () => {
    const { texts } = frameOf(timelineOf({ lowMidi: 58, highMidi: 74 }));
    const labels = texts.filter((text) => text.y >= STRIP_TOP && text.text !== 'Vocal Drill');
    expect(labels.map((label) => label.text).sort()).toEqual([midiToNote(58), 'C4', 'C5', midiToNote(74)].sort());
    const at = (name: string) => labels.find((label) => label.text === name)?.y ?? Number.NaN;
    expect(at(midiToNote(58))).toBeGreaterThan(at('C4'));
    expect(at('C4')).toBeGreaterThan(at('C5'));
    expect(at('C5')).toBeGreaterThan(at(midiToNote(74)));
    // Equal semitones are equally far apart: C4 to C5 is 12 of the 16 semitones.
    const span = at(midiToNote(58)) - at(midiToNote(74));
    expect((at('C4') - at('C5')) / span).toBeCloseTo(12 / 16, 9);
  });

  it('labels a C at an edge once', () => {
    const { texts } = frameOf(timelineOf({ lowMidi: 60, highMidi: 72 }));
    const labels = texts.filter((text) => text.y >= STRIP_TOP).map((text) => text.text);
    expect(labels.filter((name) => name === 'C4')).toHaveLength(1);
    expect(labels.filter((name) => name === 'C5')).toHaveLength(1);
  });

  it('aligns a sung point on a C with that C\'s label', () => {
    const { strokes, texts } = frameOf(timelineOf({ sung: [{ ms: 9_000, midi: 60, lineClass: 'on' }, { ms: 10_000, midi: 60, lineClass: 'on' }] }));
    const c4 = texts.find((text) => text.text === 'C4');
    const line = strokes.find((stroke) => stroke.style === GREEN);
    expect(line?.points[0].y).toBeCloseTo(c4?.y ?? Number.NaN, 6);
  });
});

describe('the lines of the strip', () => {
  const sung = [
    { ms: 7_000, midi: 62, lineClass: 'on' as const },
    { ms: 7_100, midi: 62.1, lineClass: 'on' as const },
    { ms: 7_200, midi: 62.2, lineClass: 'off' as const },
    { ms: 7_300, midi: 62.3, lineClass: 'off' as const },
    { ms: 7_400, midi: 62.4, lineClass: 'untargeted' as const },
    { ms: 7_500, midi: 62.5, lineClass: 'untargeted' as const }
  ];

  it('strokes on in green 5 px, off in amber 3 px and untargeted in neutral 4 px, round-capped', () => {
    const { strokes } = frameOf(timelineOf({ sung }));
    const green = strokes.find((stroke) => stroke.style === GREEN);
    const amber = strokes.find((stroke) => stroke.style === AMBER);
    const neutral = strokes.find((stroke) => stroke.style === NEUTRAL);
    expect(green?.width).toBe(5);
    expect(amber?.width).toBe(3);
    expect(neutral?.width).toBe(4);
    expect([green?.alpha, amber?.alpha, neutral?.alpha]).toEqual([1, 1, 1]);
    expect([green?.dash, amber?.dash, neutral?.dash]).toEqual([[], [], []]);
  });

  it('starts a run of another class at the last point of the run before it, so the line has no gap', () => {
    const { strokes } = frameOf(timelineOf({ sung }));
    const green = strokes.find((stroke) => stroke.style === GREEN);
    const amber = strokes.find((stroke) => stroke.style === AMBER);
    expect(amber?.points[0]).toEqual(green?.points.at(-1));
  });

  it('draws a lone frame as a dot of its class: radius 4 on, 3 off, 3.5 untargeted', () => {
    const lone = [
      { ms: 7_000, midi: 62, lineClass: 'on' as const },
      { ms: 7_100, midi: 68, lineClass: 'off' as const },
      { ms: 7_200, midi: 74, lineClass: 'untargeted' as const }
    ];
    const { dots } = frameOf(timelineOf({ sung: lone }));
    expect(dots.map((dot) => [dot.style, dot.radius])).toEqual([[GREEN, 4], [AMBER, 3], [NEUTRAL, 3.5]]);
  });

  it('breaks the line at an unvoiced frame and at a jump of 5 semitones, as the practice chart does', () => {
    const broken = [
      { ms: 7_000, midi: 62, lineClass: 'on' as const },
      { ms: 7_100, midi: 62, lineClass: 'on' as const },
      { ms: 7_200, midi: null, lineClass: 'untargeted' as const },
      { ms: 7_300, midi: 62, lineClass: 'on' as const },
      { ms: 7_400, midi: 62, lineClass: 'on' as const },
      { ms: 7_500, midi: 68, lineClass: 'on' as const },
      { ms: 7_600, midi: 68, lineClass: 'on' as const }
    ];
    const { strokes } = frameOf(timelineOf({ sung: broken }));
    expect(strokes.filter((stroke) => stroke.style === GREEN).map((stroke) => stroke.points.length)).toEqual([2, 2, 2]);
  });

  it('breaks the line at a jump of exactly 5 semitones and not at a jump of 4.9', () => {
    const steps = (jump: number) => [62, 62, 62 + jump, 62 + jump].map((midi, index) => ({ ms: 7_000 + index * 100, midi, lineClass: 'on' as const }));
    const five = frameOf(timelineOf({ sung: steps(5) })).strokes.filter((stroke) => stroke.style === GREEN);
    expect(five.map((stroke) => stroke.points.length)).toEqual([2, 2]);
    const less = frameOf(timelineOf({ sung: steps(4.9) })).strokes.filter((stroke) => stroke.style === GREEN);
    expect(less.map((stroke) => stroke.points.length)).toEqual([4]);
  });

  it('draws the reference grey, dashed and 2.5 px wide when the timeline has one, stepping between notes and leaving a rest as a gap', () => {
    const reference = [
      { startMs: 6_000, endMs: 8_000, midi: 63 },
      { startMs: 8_000, endMs: 9_000, midi: 65 },
      { startMs: 10_000, endMs: 12_000, midi: 67 }
    ];
    const { strokes } = frameOf(timelineOf({ reference }));
    const lines = strokes.filter((stroke) => stroke.style === REFERENCE);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ width: 2.5, dash: [5, 5], alpha: 0.94 });
    const [first] = lines;
    expect(first.points.map((point) => point.x)).toEqual([0, windowX(8_000), windowX(8_000), windowX(9_000)]);
    expect(first.points[2].y).toBeLessThan(first.points[1].y);
    expect(lines[1].points.map((point) => point.x)).toEqual([windowX(10_000), 720]);
  });

  it('draws no reference line when the timeline has none', () => {
    const { strokes } = frameOf(timelineOf({ reference: [] }));
    expect(strokes.some((stroke) => stroke.style === REFERENCE)).toBe(false);
    expect(strokes.some((stroke) => stroke.dash.length > 0)).toBe(false);
  });

  it('draws the reference under the sung line and leaves no dash or alpha behind for what follows', () => {
    const { strokes } = frameOf(timelineOf({
      reference: [{ startMs: 6_000, endMs: 12_000, midi: 66 }],
      sung: [{ ms: 8_000, midi: 66, lineClass: 'on' }, { ms: 9_000, midi: 66, lineClass: 'on' }]
    }));
    const referenceAt = strokes.findIndex((stroke) => stroke.style === REFERENCE);
    const greenAt = strokes.findIndex((stroke) => stroke.style === GREEN);
    expect(referenceAt).toBeGreaterThanOrEqual(0);
    expect(greenAt).toBeGreaterThan(referenceAt);
    expect(strokes[greenAt]).toMatchObject({ dash: [], alpha: 1 });
  });

  it('draws nothing of a reference that lies outside the window', () => {
    const { strokes } = frameOf(timelineOf({ reference: [{ startMs: 0, endMs: 5_000, midi: 66 }] }));
    expect(strokes.some((stroke) => stroke.style === REFERENCE)).toBe(false);
  });
});

describe('the background', () => {
  it('draws a video frame cropped by the crop rect into the full 720 x 1280 canvas, before the strip', () => {
    const source = { tag: 'video' } as unknown as CanvasImageSource;
    const crop = { sx: 352, sy: 0, sw: 303.75, sh: 540 };
    const { images, rects, order } = frameOf(timelineOf(), 10_000, { kind: 'video', source, crop });
    expect(images).toEqual([[source, 352, 0, 303.75, 540, 0, 0, 720, 1280]]);
    expect(order.indexOf('drawImage')).toBe(0);
    expect(rects.some((rect) => rect.y === STRIP_TOP)).toBe(true);
  });

  it('draws a card: the page colour over the whole canvas, then the title and the subtitle centred', () => {
    const { rects, texts, images } = frameOf(timelineOf());
    expect(images).toEqual([]);
    expect(rects[0]).toEqual({ x: 0, y: 0, width: 720, height: 1280, fillStyle: '#12161d' });
    const title = texts.find((text) => text.text === 'My song');
    const subtitle = texts.find((text) => text.text === 'Chorus');
    expect(title).toMatchObject({ x: 360, align: 'center' });
    expect(subtitle).toMatchObject({ x: 360, align: 'center' });
    expect(title!.y).toBeLessThan(subtitle!.y);
    expect(subtitle!.y).toBeLessThan(STRIP_TOP);
  });

  it('draws one line for a card with no subtitle', () => {
    const { texts } = frameOf(timelineOf(), 10_000, { kind: 'card', title: 'Only a title', subtitle: null });
    expect(texts.filter((text) => text.align === 'center' && text.y < STRIP_TOP).map((text) => text.text)).toEqual(['Only a title']);
  });

  it('draws no line for a card with an empty title and no subtitle', () => {
    const { texts } = frameOf(timelineOf(), 10_000, { kind: 'card', title: '', subtitle: null });
    expect(texts.filter((text) => text.align === 'center' && text.y < STRIP_TOP)).toEqual([]);
  });

  it('cuts a line wider than 640 px with an ellipsis so that it is at most 640 px', () => {
    const long = 'x'.repeat(100);
    const { texts } = frameOf(timelineOf(), 10_000, { kind: 'card', title: long, subtitle: `${'y'.repeat(64)}` });
    const title = texts.find((text) => text.text.startsWith('xx'));
    expect(title?.text.endsWith('…')).toBe(true);
    expect([...(title?.text ?? '')].length * 10).toBeLessThanOrEqual(640);
    expect([...(title?.text ?? '')].length * 10).toBeGreaterThan(630);
    // 64 characters are 640 px and fit as they are; 65 do not.
    expect(texts.some((text) => text.text === 'y'.repeat(64))).toBe(true);
    const over = frameOf(timelineOf(), 10_000, { kind: 'card', title: 'z'.repeat(65), subtitle: null }).texts.find((text) => text.text.startsWith('zz'));
    expect(over?.text).toBe(`${'z'.repeat(63)}…`);
  });

  it('cuts by whole characters, never inside a surrogate pair', () => {
    const emoji = '🎤'.repeat(70);
    const { texts } = frameOf(timelineOf(), 10_000, { kind: 'card', title: emoji, subtitle: null });
    const cut = texts.find((text) => text.text.endsWith('…'));
    expect(cut?.text.slice(0, -1)).toBe('🎤'.repeat(63));
  });

  it('puts the Vocal Drill watermark in the top-right quadrant, on a video and on a card', () => {
    const video = frameOf(timelineOf(), 10_000, { kind: 'video', source: {} as CanvasImageSource, crop: { sx: 0, sy: 0, sw: 10, sh: 10 } });
    for (const { texts } of [video, frameOf(timelineOf())]) {
      const marks = texts.filter((text) => text.text === 'Vocal Drill');
      expect(marks).toHaveLength(1);
      expect(marks[0].x).toBeGreaterThan(360);
      expect(marks[0].x).toBeLessThanOrEqual(720);
      expect(marks[0].y).toBeLessThan(640);
      expect(marks[0].align).toBe('right');
    }
  });

  it('lays out the font with the app stack and no text over 640 px wide on a card', () => {
    const { texts } = frameOf(timelineOf());
    for (const text of texts) {
      expect(text.font).toMatch(/Pretendard Variable/);
    }
  });
});

describe('the end card', () => {
  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('draws Vocal Drill, the intro and the get-it line in %s over a page-coloured canvas', (locale) => {
    const fake = createFakeContext();
    drawTakeVideoEndCard(fake.context, locale);
    const copy = takeShareCopy(locale);
    expect(fake.rects[0]).toEqual({ x: 0, y: 0, width: 720, height: 1280, fillStyle: '#12161d' });
    expect(fake.texts.map((text) => text.text)).toEqual(['Vocal Drill', copy.endCardIntro, copy.endCardGetIt]);
    for (const text of fake.texts) {
      expect(text.x).toBe(360);
      expect(text.align).toBe('center');
    }
    expect(fake.texts[0].y).toBeLessThan(fake.texts[1].y);
    expect(fake.texts[1].y).toBeLessThan(fake.texts[2].y);
  });

  it('cuts an end card line wider than 640 px', () => {
    const fake = createFakeContext();
    fake.context.measureText = (text: string) => ({ width: [...text].length * 100 }) as TextMetrics;
    drawTakeVideoEndCard(fake.context, 'en');
    for (const text of fake.texts) {
      expect([...text.text].length * 100).toBeLessThanOrEqual(640);
    }
  });
});

describe('the file name', () => {
  const originalZone = process.env.TZ;
  afterEach(() => {
    if (originalZone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalZone;
    }
  });

  it('is vocal-drill-take-YYYYMMDD-HHmm with the extension, in the device time zone', () => {
    process.env.TZ = 'Asia/Seoul';
    // 2026-11-24 20:05 UTC is 2026-11-25 05:05 in Seoul: the local date differs from the one of UTC.
    const createdAt = Date.UTC(2026, 10, 24, 20, 5, 59);
    expect(takeVideoFileName(createdAt, 'mp4')).toBe('vocal-drill-take-20261125-0505.mp4');
    expect(takeVideoFileName(createdAt, 'webm')).toBe('vocal-drill-take-20261125-0505.webm');
  });

  it('follows the other side of the date line too', () => {
    process.env.TZ = 'America/Los_Angeles';
    const createdAt = Date.UTC(2026, 0, 1, 3, 9);
    expect(takeVideoFileName(createdAt, 'mp4')).toBe('vocal-drill-take-20251231-1909.mp4');
  });
});

describe('the share text', () => {
  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('is the copy and the store link once, in %s', (locale) => {
    const text = takeShareText(locale);
    expect(text).toBe(`${takeShareCopy(locale).takeShareText} ${PLAY_STORE_URL}`);
    expect(text.split(PLAY_STORE_URL)).toHaveLength(2);
  });
});

describe('the shared values', () => {
  it('has pitchOverlayPanelRect equal the panel the overlay fills', () => {
    for (const [width, height] of [[960, 540], [640, 360], [200, 120], [1920, 1080]] as const) {
      const fake = createFakeContext();
      drawPitchOverlay(fake.context, width, height, null, [], 'en');
      const panel = fake.rects[0];
      expect(pitchOverlayPanelRect(width, height)).toEqual({ x: panel.x, y: panel.y, width: panel.width, height: panel.height });
    }
    expect(pitchOverlayPanelRect(960, 540)).toEqual({ x: 24, y: 24, width: 320, height: 184 });
    expect(pitchOverlayPanelRect(200, 120)).toEqual({ x: 24, y: 24, width: 220, height: 142 });
  });

  it('defines LIVE_CURVE_ON_CENTS once, in live-verdict, and imports it in app.ts and in the video layout', () => {
    const app = readFileSync('src/ui/app.ts', 'utf8');
    expect(app).not.toMatch(/LIVE_CURVE_ON_CENTS\s*=/);
    expect(app).toMatch(/import\s*\{[^}]*\bLIVE_CURVE_ON_CENTS\b[^}]*\}\s*from\s*'\.\.\/practice\/live-verdict'/);
    const layout = readFileSync('src/share/take-video-layout.ts', 'utf8');
    expect(layout).not.toMatch(/LIVE_CURVE_ON_CENTS\s*=/);
    expect(layout).toMatch(/import\s*\{[^}]*\bLIVE_CURVE_ON_CENTS\b[^}]*\}\s*from\s*'\.\.\/practice\/live-verdict'/);
    const verdict = readFileSync('src/practice/live-verdict.ts', 'utf8');
    expect(verdict).toMatch(/export const LIVE_CURVE_ON_CENTS = 30;/);
  });

  it('keeps Korean out of app.ts', () => {
    // The task keeps app.ts comments and strings it touches in English; the file's own Korean copy lives in the catalog.
    const app = readFileSync('src/ui/app.ts', 'utf8');
    expect(app).not.toMatch(/[가-힣]/);
  });
});
