import type { LocalRecording } from '../../src/storage/local-store';
import { createTakeReviewController, type ReviewAudio, type TakeReviewControllerDeps } from '../../src/ui/take-review-controller';
import { TakeRig } from '../practice/fixtures/take-review-rig';
import type { ReviewTake } from '../../src/practice/take-review';

// redesign-2026-11.md §6 R3-2: what the sheet and the full screen know about a take, and how its audio plays from a spot.
const A = 10;

class FakeAudio implements ReviewAudio {
  currentTime = 0;
  duration = 30;
  playCalls = 0;
  pauseCalls = 0;
  playResult: Promise<void> = Promise.resolve();
  private readonly listeners = new Map<string, Set<() => void>>();
  constructor(readonly url: string) {}
  play(): Promise<void> {
    this.playCalls += 1;
    return this.playResult;
  }
  pause(): void {
    this.pauseCalls += 1;
  }
  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener();
    }
  }
  listenerCount(): number {
    return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
  }
}

function setup(overrides: Partial<TakeReviewControllerDeps> = {}) {
  const audios: FakeAudio[] = [];
  const frames: Array<() => void> = [];
  const playheads: Array<number | null> = [];
  const revoked: string[] = [];
  const deps: TakeReviewControllerDeps = {
    createAudio: (url) => {
      const audio = new FakeAudio(url);
      audios.push(audio);
      return audio;
    },
    createObjectUrl: () => 'blob:take-audio',
    revokeObjectUrl: (url) => revoked.push(url),
    requestFrame: (callback) => frames.push(callback),
    cancelFrame: (id) => {
      frames[id - 1] = () => undefined;
    },
    onChange: vi.fn(),
    onPlayhead: (sec) => playheads.push(sec),
    ...overrides
  };
  return { controller: createTakeReviewController(deps), deps, audios, frames, playheads, revoked };
}

const THREE_SPOTS = [{ fromSec: 1, deviation: -90 }, { fromSec: 3, deviation: 100 }, { fromSec: 5, deviation: -200 }];

function takeOf(spots: readonly { fromSec: number; deviation: number }[] = THREE_SPOTS, options: ConstructorParameters<typeof TakeRig>[0] = {}): ReviewTake {
  const rig = new TakeRig(options);
  for (const spot of spots) {
    rig.sing(A + spot.fromSec, A + spot.fromSec + 1, 60, spot.deviation).mark(A + spot.fromSec + 1);
  }
  return rig.sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

function recordingOf(take: ReviewTake, hasVideo = false): LocalRecording {
  return {
    id: take.id, templateId: take.templateId, mimeType: hasVideo ? 'video/webm' : 'audio/webm', hasVideo, width: null, height: null, frameRate: null,
    audioBitrate: 128_000, durationMs: 12_000, createdAt: take.createdAt, blob: new Blob(['x']), isFinal: true, pitchSamples: [...take.pitchSamples], take: take.take
  };
}

const SOURCE = (take = takeOf(), extra: Record<string, unknown> = {}) => ({ recording: recordingOf(take), songTakes: [take], sections: [], ...extra });

describe('opening a take', () => {
  it('reviews a section take with its number, comparison and the saved section it was sung on', () => {
    const { controller } = setup();
    const previous = takeOf([{ fromSec: 1, deviation: 90 }, { fromSec: 3, deviation: 90 }, { fromSec: 5, deviation: 90 }, { fromSec: 6.5, deviation: 90 }], { id: 'old', createdAt: 500 });
    const take = takeOf(THREE_SPOTS, { id: 'new', createdAt: 900 });

    expect(controller.open({ recording: recordingOf(take), songTakes: [previous, take], sections: [{ id: 's', name: '후렴', startSec: 10.02, endSec: 19.97, memo: '' }] })).toBe(true);

    const model = controller.model('ko', 'both', true);
    expect(model).toMatchObject({ ordinal: 2, sectionName: '후렴', selectedSpot: 0, playingSpot: null, playheadSec: null, canPlay: true, actions: true, detailsOpen: false });
    expect(model?.comparison).toEqual({ previousSpotCount: 4, delta: -1 });
    expect(model?.review.spotCount).toBe(3);
    expect(model?.section).toEqual({ startSec: 10, endSec: 20 });
  });

  it('shows no number or comparison when the takes of the song could not be read', () => {
    const { controller } = setup();
    controller.open({ recording: recordingOf(takeOf()), songTakes: null, sections: [] });
    const model = controller.model('ko', 'both', true);
    expect(model?.ordinal).toBeNull();
    expect(model?.comparison).toBeNull();
  });

  it('opens only a section take', () => {
    const { controller } = setup();
    const whole = recordingOf(takeOf());
    whole.take = { ...whole.take!, mode: 'whole', section: null, passStartAudioMs: null };
    expect(controller.open({ recording: whole, songTakes: [], sections: [] })).toBe(false);
    expect(controller.model('ko', 'both', true)).toBeNull();
    const legacy = recordingOf(takeOf());
    delete legacy.take;
    expect(controller.open({ recording: legacy, songTakes: [], sections: [] })).toBe(false);
  });

  it('cannot play from a spot when the take does not know when its pass began', () => {
    const { controller, audios } = setup();
    controller.open(SOURCE(takeOf(THREE_SPOTS, { passStartAudioMs: null })));
    expect(controller.model('ko', 'both', true)?.canPlay).toBe(false);
    controller.togglePlay(0);
    expect(audios).toHaveLength(0);
  });

  it('selects a spot and keeps the detail state', () => {
    const { controller, deps } = setup();
    controller.open(SOURCE());
    controller.selectSpot(2);
    controller.setDetailsOpen(true);
    const model = controller.model('en', 'scientific', false);
    expect(model).toMatchObject({ selectedSpot: 2, detailsOpen: true, actions: false, locale: 'en', notation: 'scientific' });
    controller.selectSpot(9);
    expect(controller.model('ko', 'both', true)?.selectedSpot).toBe(2);
    expect(deps.onChange).not.toHaveBeenCalled();
  });
});

describe('playing the take from a spot', () => {
  // The first spot starts 1 s into the section; the pass began 250 ms into the audio.
  const startFor = (rate: number, spotOffsetSec = 1) => 0.25 + spotOffsetSec / rate - 0.5;

  it.each([1, 0.5, 0.75])('starts half a second before the spot in the audio, at tempo %s, and tells the app', (rate) => {
    const { controller, audios, deps } = setup();
    controller.open(SOURCE(takeOf(THREE_SPOTS, { rate })));

    controller.togglePlay(0);

    expect(audios).toHaveLength(1);
    expect(audios[0].url).toBe('blob:take-audio');
    expect(audios[0].currentTime).toBeCloseTo(startFor(rate), 9);
    expect(audios[0].playCalls).toBe(1);
    expect(controller.model('ko', 'both', true)?.playingSpot).toBe(0);
    expect(deps.onChange).toHaveBeenCalled();
  });

  it('starts at 0 and not before when the spot is within half a second of the audio start', () => {
    const { controller, audios } = setup();
    controller.open(SOURCE(takeOf([{ fromSec: 0.1, deviation: 90 }], { passStartAudioMs: 0 })));
    controller.togglePlay(0);
    expect(audios[0].currentTime).toBe(0);
  });

  it('stops on a second press of the same spot, and keeps the audio for another play', () => {
    const { controller, audios } = setup();
    controller.open(SOURCE());
    controller.togglePlay(0);
    controller.togglePlay(0);

    expect(audios[0].pauseCalls).toBe(1);
    expect(controller.model('ko', 'both', true)?.playingSpot).toBeNull();
    controller.togglePlay(1);
    expect(audios).toHaveLength(1);
    expect(audios[0].playCalls).toBe(2);
  });

  it('moves to another spot while playing without starting a second playback', () => {
    const { controller, audios } = setup();
    controller.open(SOURCE());
    controller.togglePlay(0);

    controller.togglePlay(2);

    expect(audios[0].currentTime).toBeCloseTo(0.25 + 5 - 0.5, 9);
    expect(audios[0].playCalls).toBe(1);
    expect(audios[0].pauseCalls).toBe(0);
    expect(controller.model('ko', 'both', true)?.playingSpot).toBe(2);
  });

  it('follows the playhead by the audio position in song time, until it stops', () => {
    const { controller, audios, frames, playheads } = setup();
    controller.open(SOURCE(takeOf(THREE_SPOTS, { rate: 0.5 })));
    controller.togglePlay(0);

    audios[0].currentTime = 0.25 + 4;
    frames.at(-1)?.();
    // 4 s of audio at tempo 0.5 is 2 s of the song.
    expect(playheads.at(-1)).toBeCloseTo(A + 2, 9);
    expect(controller.model('ko', 'both', true)?.playheadSec).toBeCloseTo(A + 2, 9);

    audios[0].currentTime = 100;
    frames.at(-1)?.();
    expect(playheads.at(-1)).toBe(20);

    controller.stop();
    const framesAfterStop = frames.length;
    frames.at(-1)?.();
    expect(frames.length).toBe(framesAfterStop);
    expect(playheads.at(-1)).toBeNull();
    expect(controller.model('ko', 'both', true)?.playheadSec).toBeNull();
  });

  it('stops by itself when the audio ends', () => {
    const { controller, audios, playheads } = setup();
    controller.open(SOURCE());
    controller.togglePlay(1);

    audios[0].emit('ended');

    expect(controller.model('ko', 'both', true)?.playingSpot).toBeNull();
    expect(playheads.at(-1)).toBeNull();
  });

  it('stops when the audio cannot play and does not leave a rejection unhandled', async () => {
    const { controller } = setup({ createAudio: (url) => {
      const audio = new FakeAudio(url);
      audio.playResult = Promise.reject(new Error('blocked'));
      return audio;
    } });
    controller.open(SOURCE());
    controller.togglePlay(0);
    expect(controller.model('ko', 'both', true)?.playingSpot).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.model('ko', 'both', true)?.playingSpot).toBeNull();
  });

  it('plays nothing when no playable URL can be made', () => {
    const { controller, audios } = setup({ createObjectUrl: () => null });
    controller.open(SOURCE());
    controller.togglePlay(0);
    expect(audios).toHaveLength(0);
    expect(controller.model('ko', 'both', true)?.playingSpot).toBeNull();
  });

  it('plays a camera take as audio only', () => {
    const { controller, audios } = setup();
    const take = takeOf();
    controller.open({ recording: recordingOf(take, true), songTakes: [take], sections: [] });
    controller.togglePlay(0);
    expect(audios).toHaveLength(1);
  });

  it('stops, releases the URL and drops the listeners on close, and again on a later open', () => {
    const { controller, audios, revoked, frames } = setup();
    controller.open(SOURCE());
    controller.togglePlay(0);

    controller.close();

    expect(audios[0].pauseCalls).toBe(1);
    expect(audios[0].listenerCount()).toBe(0);
    expect(revoked).toEqual(['blob:take-audio']);
    expect(controller.model('ko', 'both', true)).toBeNull();
    const framesAtClose = frames.length;
    frames.at(-1)?.();
    expect(frames.length).toBe(framesAtClose);
    controller.close();
    expect(revoked).toEqual(['blob:take-audio']);
  });

  it('keeps its playing state and position across the model being read again (a redraw)', () => {
    const { controller, audios } = setup();
    controller.open(SOURCE());
    controller.togglePlay(1);
    audios[0].currentTime = 3;

    controller.model('en', 'scientific', true);
    const again = controller.model('ko', 'both', true);

    expect(again?.playingSpot).toBe(1);
    expect(audios[0].currentTime).toBe(3);
    expect(audios[0].pauseCalls).toBe(0);
  });

  it('opening another take stops the one that played', () => {
    const { controller, audios, revoked } = setup();
    controller.open(SOURCE());
    controller.togglePlay(0);
    controller.open(SOURCE(takeOf(THREE_SPOTS, { id: 'other', createdAt: 2_000 })));

    expect(audios[0].pauseCalls).toBe(1);
    expect(revoked).toEqual(['blob:take-audio']);
    expect(controller.model('ko', 'both', true)?.playingSpot).toBeNull();
  });
});

describe('whether a comparison is offered', () => {
  const canCompare = (current: ReviewTake, songTakes: ReviewTake[] | null) => {
    const { controller } = setup();
    controller.open({ recording: recordingOf(current), songTakes, sections: [] });
    return controller.model('ko', 'both', true)?.canCompare;
  };

  it('is offered with an earlier take of the same section and key that the last-take comparison can use', () => {
    const current = takeOf(THREE_SPOTS, { id: 'now', createdAt: 500 });
    expect(canCompare(current, [takeOf(THREE_SPOTS, { id: 'then', createdAt: 100 }), current])).toBe(true);
  });

  it('is not offered without an earlier take, another key or section, takes that could not be read, or a take that cannot be placed', () => {
    const current = takeOf(THREE_SPOTS, { id: 'now', createdAt: 500 });
    expect(canCompare(current, [current])).toBe(false);
    expect(canCompare(current, null)).toBe(false);
    expect(canCompare(current, [takeOf(THREE_SPOTS, { id: 'k', createdAt: 100, semitones: 2 }), current])).toBe(false);
    expect(canCompare(current, [takeOf(THREE_SPOTS, { id: 's', createdAt: 100, endSec: 21 }), current])).toBe(false);
    expect(canCompare(current, [takeOf(THREE_SPOTS, { id: 'p', createdAt: 100, passStartAudioMs: null }), current])).toBe(false);
  });

  it('is not offered when the newest earlier take has too little voice, as the last-take line is not shown either', () => {
    const current = takeOf(THREE_SPOTS, { id: 'now', createdAt: 500 });
    const short = new TakeRig({ id: 'short', createdAt: 300 }).sing(A + 1, A + 1.5, 60, 0).mark(A + 1.5).take();
    expect(canCompare(current, [takeOf(THREE_SPOTS, { id: 'old', createdAt: 100 }), short, current])).toBe(false);
  });

  it('is not offered for a take with too little voice itself', () => {
    const short = new TakeRig({ id: 'now', createdAt: 500 }).sing(A + 1, A + 1.5, 60, 0).mark(A + 1.5).take();
    expect(canCompare(short, [takeOf(THREE_SPOTS, { id: 'old', createdAt: 100 }), short])).toBe(false);
  });
});
