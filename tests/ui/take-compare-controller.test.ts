import { createTakeCompareController, type TakeCompareControllerDeps } from '../../src/ui/take-compare-controller';
import type { LocalRecording } from '../../src/storage/local-store';
import type { ReviewTake } from '../../src/practice/take-review';
import { recordingFor, TakeRig, type RigOptions } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-3, "듣기": one take is heard at a time, a switch keeps the song time, the alternate
// listening hands over at B, and a refused play() leaves the screen paused.
const A = 10;
const B = 20;

class FakeAudio {
  currentTime = 0;
  playCalls = 0;
  pauseCalls = 0;
  /** Results of play(), consumed per call; a call after the list answers resolved. */
  plays: Array<'ok' | 'refuse' | 'fail'> = [];
  listeners = new Map<string, Set<() => void>>();
  constructor(readonly url: string) {}
  play(): Promise<void> {
    this.playCalls += 1;
    const result = this.plays.shift() ?? 'ok';
    if (result === 'fail') {
      return Promise.reject(new DOMException('cannot decode', 'NotSupportedError'));
    }
    return result === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('blocked', 'NotAllowedError'));
  }
  pause(): void {
    this.pauseCalls += 1;
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string): void {
    this.listeners.get(type)?.forEach((listener) => listener());
  }
}

function takeAt(id: string, createdAt: number, options: RigOptions = {}): ReviewTake {
  return new TakeRig({ id, createdAt, ...options }).sing(A + 1, A + 2.5, 60, 0).mark(A + 2.5).sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
}

const flush = async () => {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve();
  }
};

function setup(options: { now?: RigOptions; then?: RigOptions; extra?: ReviewTake[]; read?: (id: string) => Promise<LocalRecording | null> } = {}) {
  const now = takeAt('now', 500, { passStartAudioMs: 250, ...options.now });
  const then = takeAt('then', 300, { passStartAudioMs: 400, ...options.then });
  const songTakes = [then, now, ...(options.extra ?? [])];
  const audios = new Map<string, FakeAudio>();
  const frames: Array<() => void> = [];
  const cancelled: number[] = [];
  const revoked: string[] = [];
  const reads: string[] = [];
  const changes = { count: 0 };
  const playheads: number[] = [];
  const recordings = new Map<string, LocalRecording>(songTakes.map((take) => [take.id, recordingFor(take)]));
  const owners = new WeakMap<Blob, string>();
  recordings.forEach((recording, id) => owners.set(recording.blob, id));
  const deps: TakeCompareControllerDeps = {
    createAudio: (url) => {
      const audio = new FakeAudio(url);
      audios.set(url, audio);
      return audio;
    },
    createObjectUrl: (blob) => `blob:${owners.get(blob) ?? 'unknown'}`,
    revokeObjectUrl: (url) => {
      revoked.push(url);
    },
    requestFrame: (callback) => frames.push(callback),
    cancelFrame: (id) => {
      cancelled.push(id);
      frames[id - 1] = () => undefined;
    },
    onChange: () => {
      changes.count += 1;
    },
    onPlayhead: (sec) => {
      playheads.push(sec);
    },
    readTakeAudio: async (id) => {
      reads.push(id);
      const read = options.read ? await options.read(id) : recordings.get(id) ?? null;
      if (read) {
        owners.set(read.blob, id);
      }
      return read;
    }
  };
  const controller = createTakeCompareController(deps);
  const opened = controller.open({ recording: recordings.get('now') as LocalRecording, songTakes, songName: 'Song', sections: [] });
  const audioOf = (which: 'now' | 'then') => audios.get(`blob:${which}`) as FakeAudio | undefined;
  const tick = () => frames.at(-1)?.();
  return { controller, opened, audios, reads, revoked, cancelled, changes, playheads, audioOf, tick, now, then, songTakes, recordings };
}

describe('opening the comparison', () => {
  it('opens with the take the last-take comparison uses, listening to this take, at the start of the section', () => {
    const { controller, opened } = setup();
    expect(opened).toBe(true);
    const model = controller.model('ko', 'both');
    expect(model).toMatchObject({ listen: 'now', playing: false, repeat: false, picking: false, heard: null, playheadSec: A, failed: false });
    expect(model?.now).toMatchObject({ takeId: 'now', ordinal: 2 });
    expect(model?.then).toMatchObject({ takeId: 'then', ordinal: 1 });
  });

  it('does not open without an earlier take to compare with or when this take does not know its pass start', () => {
    const lone = setup({ then: { createdAt: 900 } });
    expect(lone.opened).toBe(false);
    expect(lone.controller.isOpen).toBe(false);
    const noStart = setup({ now: { passStartAudioMs: null } });
    expect(noStart.opened).toBe(false);
    const earlierNoStart = setup({ then: { passStartAudioMs: null } });
    expect(earlierNoStart.opened).toBe(false);
  });

  it('reads no audio when it opens', () => {
    const { reads, audios } = setup();
    expect(reads).toEqual([]);
    expect(audios.size).toBe(0);
  });
});

describe('listening', () => {
  it('plays this take from the section start at its own pass start and tempo, without reading the earlier take', async () => {
    const { controller, audioOf, reads } = setup({ now: { rate: 0.5, passStartAudioMs: 250 } });
    controller.togglePlay();
    await flush();
    expect(audioOf('now')?.playCalls).toBe(1);
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25, 9);
    expect(reads).toEqual([]);
    expect(controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'now' });
  });

  it('follows the heard take for the play position line', async () => {
    const { controller, audioOf, tick, playheads } = setup({ now: { rate: 0.5, passStartAudioMs: 250 } });
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 2 / 0.5;
    tick();
    expect(playheads.at(-1)).toBeCloseTo(A + 2, 9);
    expect(controller.model('ko', 'both')?.playheadSec).toBeCloseTo(A + 2, 9);
  });

  it('keeps the song time when the heard take changes, placing the audio with each take\'s pass start and tempo', async () => {
    const { controller, audioOf, tick, reads } = setup({ now: { rate: 1, passStartAudioMs: 250 }, then: { rate: 0.5, passStartAudioMs: 400 } });
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 3;
    tick();

    controller.setListen('then');
    await flush();

    expect(reads).toEqual(['then']);
    expect(audioOf('then')?.currentTime).toBeCloseTo(0.4 + 3 / 0.5, 9);
    expect(audioOf('then')?.playCalls).toBe(1);
    expect(audioOf('now')?.pauseCalls).toBeGreaterThan(0);
    expect(controller.model('ko', 'both')).toMatchObject({ listen: 'then', heard: 'then', playing: true });
    (audioOf('then') as FakeAudio).currentTime = 0.4 + 5 / 0.5;
    tick();
    expect(controller.model('ko', 'both')?.playheadSec).toBeCloseTo(A + 5, 9);
  });

  it('only changes the mode while paused, and then starts the chosen take from the position', async () => {
    const { controller, audioOf, reads } = setup();
    controller.seek(A + 4);
    controller.setListen('then');
    expect(reads).toEqual([]);
    controller.togglePlay();
    await flush();
    expect(audioOf('then')?.currentTime).toBeCloseTo(0.4 + 4, 9);
  });

  it('pauses on the second press and goes on from the same time on the next', async () => {
    const { controller, audioOf, tick } = setup();
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 2;
    tick();
    controller.togglePlay();
    expect(controller.model('ko', 'both')).toMatchObject({ playing: false });
    expect(audioOf('now')?.pauseCalls).toBeGreaterThan(0);
    controller.togglePlay();
    await flush();
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25 + 2, 9);
  });

  it('goes back to the section start with the skip back button, playing or not', async () => {
    const { controller, audioOf, tick } = setup();
    controller.seek(A + 5);
    controller.restart();
    expect(controller.model('ko', 'both')?.playheadSec).toBe(A);
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 4;
    tick();
    controller.restart();
    await flush();
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25, 9);
    expect(controller.model('ko', 'both')).toMatchObject({ playing: true, playheadSec: A });
  });

  it('moves to the song time of a tap on the graph, inside the section, playing or not', async () => {
    const { controller, audioOf } = setup();
    controller.seek(A + 6);
    expect(controller.model('ko', 'both')?.playheadSec).toBe(A + 6);
    controller.seek(A - 3);
    expect(controller.model('ko', 'both')?.playheadSec).toBe(A);
    controller.seek(B + 3);
    expect(controller.model('ko', 'both')?.playheadSec).toBe(B);
    controller.seek(Number.NaN);
    expect(controller.model('ko', 'both')?.playheadSec).toBe(B);
    controller.seek(A + 2);
    controller.togglePlay();
    await flush();
    controller.seek(A + 7);
    await flush();
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25 + 7, 9);
  });

  it('stops at the end of the section and starts over at the start on the next press', async () => {
    const { controller, audioOf, tick } = setup();
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
    tick();
    expect(controller.model('ko', 'both')).toMatchObject({ playing: false, playheadSec: A, heard: null });
    controller.togglePlay();
    await flush();
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25, 9);
  });

  it('starts over at the end of the section when repeat is on, with the same take', async () => {
    const { controller, audioOf, tick } = setup();
    controller.toggleRepeat();
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
    tick();
    await flush();
    expect(controller.model('ko', 'both')).toMatchObject({ playing: true, repeat: true, heard: 'now' });
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25, 9);
    controller.toggleRepeat();
    expect(controller.model('ko', 'both')?.repeat).toBe(false);
  });

  it('treats the end of the audio like the end of the section', async () => {
    const { controller, audioOf } = setup();
    controller.togglePlay();
    await flush();
    audioOf('now')?.emit('ended');
    expect(controller.model('ko', 'both')).toMatchObject({ playing: false, playheadSec: A });
  });
});

describe('the alternate listening', () => {
  it('plays this take to the end of the section and then the earlier take from its start', async () => {
    const { controller, audioOf, tick, reads } = setup({ now: { passStartAudioMs: 250 }, then: { rate: 0.5, passStartAudioMs: 400 } });
    controller.setListen('alternate');
    controller.togglePlay();
    await flush();
    expect(reads).toEqual([]);
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 10.4;
    tick();
    await flush();
    expect(reads).toEqual(['then']);
    expect(audioOf('now')?.pauseCalls).toBeGreaterThan(0);
    expect(audioOf('then')?.currentTime).toBeCloseTo(0.4, 9);
    expect(controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'then', playheadSec: A });
  });

  it('stops after the earlier take, or goes back to this take when repeat is on', async () => {
    const run = async (repeat: boolean) => {
      const rig = setup();
      rig.controller.setListen('alternate');
      if (repeat) {
        rig.controller.toggleRepeat();
      }
      rig.controller.togglePlay();
      await flush();
      (rig.audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
      rig.tick();
      await flush();
      (rig.audioOf('then') as FakeAudio).currentTime = 0.4 + 10;
      rig.tick();
      await flush();
      return rig;
    };
    const once = await run(false);
    expect(once.controller.model('ko', 'both')).toMatchObject({ playing: false, heard: null, playheadSec: A });
    const again = await run(true);
    expect(again.controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'now' });
    expect(again.audioOf('now')?.currentTime).toBeCloseTo(0.25, 9);
  });

  it('hands over at the end of this take\'s audio too', async () => {
    const { controller, audioOf } = setup();
    controller.setListen('alternate');
    controller.togglePlay();
    await flush();
    audioOf('now')?.emit('ended');
    await flush();
    expect(controller.model('ko', 'both')).toMatchObject({ heard: 'then', playing: true });
  });

  it('pauses at the start of the earlier take when the browser refuses the hand-over, and goes on with the next press', async () => {
    const rig = setup();
    const { controller } = rig;
    controller.setListen('alternate');
    controller.togglePlay();
    await flush();
    // The earlier take's audio is created at the hand-over; its first play() is refused.
    (rig.audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
    refuseNextAudio(rig);
    rig.tick();
    await flush();

    expect(controller.model('ko', 'both')).toMatchObject({ playing: false, heard: 'then', playheadSec: A, failed: false });
    const thenAudio = rig.audioOf('then') as FakeAudio;
    expect(thenAudio.pauseCalls).toBeGreaterThan(0);
    controller.togglePlay();
    await flush();
    expect(thenAudio.playCalls).toBe(2);
    expect(thenAudio.currentTime).toBeCloseTo(0.4, 9);
    expect(controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'then' });
  });
});

/** Makes the next audio the controller creates refuse its first play(). */
function refuseNextAudio(rig: ReturnType<typeof setup>): void {
  const create = rig.audios.set.bind(rig.audios);
  rig.audios.set = (url: string, audio: FakeAudio) => {
    audio.plays = ['refuse'];
    rig.audios.set = create;
    return create(url, audio);
  };
}

describe('when the audio cannot be had or played', () => {
  it('stays paused when the very first play() is refused', async () => {
    const rig = setup();
    refuseNextAudio(rig);
    rig.controller.togglePlay();
    await flush();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: false, failed: false });
    rig.controller.togglePlay();
    await flush();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: true });
  });

  it('says it failed when the earlier take is gone or cannot be read, and never throws', async () => {
    const gone = setup({ read: async () => null });
    gone.controller.setListen('then');
    gone.controller.togglePlay();
    await flush();
    expect(gone.controller.model('ko', 'both')).toMatchObject({ playing: false, failed: true });
    const broken = setup({ read: async () => Promise.reject(new Error('read failed')) });
    broken.controller.setListen('then');
    broken.controller.togglePlay();
    await flush();
    expect(broken.controller.model('ko', 'both')).toMatchObject({ playing: false, failed: true });
  });

  it('clears the failure on the next successful start', async () => {
    let fail = true;
    const rig = setup({ read: async (id) => (fail ? null : recordingFor(takeAt(id, 300, { passStartAudioMs: 400 }))) });
    rig.controller.setListen('then');
    rig.controller.togglePlay();
    await flush();
    expect(rig.controller.model('ko', 'both')?.failed).toBe(true);
    fail = false;
    rig.controller.togglePlay();
    await flush();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ failed: false, playing: true });
  });

  it('ignores the answer of a start that was overtaken by a pause (fast taps on play)', async () => {
    let release: (recording: LocalRecording | null) => void = () => undefined;
    const rig = setup({ read: () => new Promise<LocalRecording | null>((resolve) => { release = resolve; }) });
    rig.controller.setListen('then');
    rig.controller.togglePlay();
    rig.controller.togglePlay();
    release(recordingFor(takeAt('then', 300, { passStartAudioMs: 400 })));
    await flush();
    expect(rig.controller.model('ko', 'both')?.playing).toBe(false);
    expect(rig.audioOf('then')?.playCalls ?? 0).toBe(0);
  });
});

describe('choosing the earlier take', () => {
  it('lists only takes of the same condition, shows the picker, and keeps the mode and the time when one is chosen', async () => {
    const older = takeAt('older', 100, { passStartAudioMs: 100 });
    const otherKey = takeAt('key', 120, { semitones: 2 });
    const rig = setup({ extra: [older, otherKey] });
    expect(rig.controller.model('ko', 'both')?.thenChoices.map((card) => card.takeId)).toEqual(['then', 'older']);
    rig.controller.setListen('alternate');
    rig.controller.seek(A + 3);
    rig.controller.setPicking(true);
    expect(rig.controller.model('ko', 'both')?.picking).toBe(true);
    rig.controller.pickThen('older');
    expect(rig.controller.model('ko', 'both')).toMatchObject({ picking: false, listen: 'alternate', playheadSec: A + 3 });
    expect(rig.controller.model('ko', 'both')?.then.takeId).toBe('older');
    expect(rig.controller.model('ko', 'both')?.then.ordinal).toBe(1);
  });

  it('ignores a take that is not in the list and stops and releases the earlier take that was heard', async () => {
    const older = takeAt('older', 100, { passStartAudioMs: 100 });
    const rig = setup({ extra: [older] });
    rig.controller.setListen('then');
    rig.controller.togglePlay();
    await flush();
    const playing = rig.audioOf('then') as FakeAudio;
    rig.controller.pickThen('key');
    expect(rig.controller.model('ko', 'both')?.then.takeId).toBe('then');
    rig.controller.pickThen('older');
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: false });
    expect(playing.pauseCalls).toBeGreaterThan(0);
    expect(rig.revoked).toHaveLength(1);
    rig.controller.togglePlay();
    await flush();
    expect(rig.reads).toEqual(['then', 'older']);
  });

  it('recomputes the lines and the curves for the chosen take', () => {
    const older = new TakeRig({ id: 'older', createdAt: 100 }).sing(A + 1, A + 2, 60, -90).mark(A + 2).sing(A + 8, A + 9.2, 60, 0).mark(A + 9.2).take();
    const rig = setup({ extra: [older] });
    const before = rig.controller.model('ko', 'both');
    rig.controller.pickThen('older');
    const after = rig.controller.model('ko', 'both');
    expect(after?.changes).not.toEqual(before?.changes);
    expect(after?.graph.thenCurve).not.toEqual(before?.graph.thenCurve);
    expect(after?.graph.nowCurve).toEqual(before?.graph.nowCurve);
  });
});

describe('stopping and closing', () => {
  it('pauses both takes, keeps the screen, and plays again from the same time', async () => {
    const { controller, audioOf, tick } = setup();
    controller.setListen('alternate');
    controller.togglePlay();
    await flush();
    (audioOf('now') as FakeAudio).currentTime = 0.25 + 3;
    tick();
    controller.stop();
    expect(controller.isOpen).toBe(true);
    expect(controller.model('ko', 'both')).toMatchObject({ playing: false });
    expect(audioOf('now')?.pauseCalls).toBeGreaterThan(0);
    controller.stop();
    controller.togglePlay();
    await flush();
    expect(audioOf('now')?.currentTime).toBeCloseTo(0.25 + 3, 9);
  });

  it('gives every address back and stops the frame when closed, and ignores a late frame', async () => {
    const { controller, audioOf, revoked, cancelled, tick } = setup();
    controller.togglePlay();
    await flush();
    controller.setListen('then');
    await flush();
    controller.close();
    expect(revoked).toHaveLength(2);
    expect(cancelled.length).toBeGreaterThan(0);
    expect(controller.isOpen).toBe(false);
    expect(controller.model('ko', 'both')).toBeNull();
    expect(audioOf('then')?.pauseCalls).toBeGreaterThan(0);
    tick();
    controller.togglePlay();
    controller.seek(A + 1);
    expect(controller.isOpen).toBe(false);
  });

  it('closes the earlier comparison when another one is opened', async () => {
    const { controller, revoked, songTakes, recordings } = setup();
    controller.togglePlay();
    await flush();
    controller.open({ recording: recordings.get('now') as LocalRecording, songTakes, songName: 'Song', sections: [] });
    expect(revoked).toHaveLength(1);
  });
});

/** Makes the next audio the controller creates fail its first play() for a reason other than a blocked autoplay. */
function failNextAudio(rig: ReturnType<typeof setup>): void {
  const create = rig.audios.set.bind(rig.audios);
  rig.audios.set = (url: string, audio: FakeAudio) => {
    audio.plays = ['fail'];
    rig.audios.set = create;
    return create(url, audio);
  };
}

describe('a read that was overtaken by choosing another earlier take (fix cycle 1, SDD 세부 결정 4)', () => {
  it('drops the result of the earlier read and plays the take that was chosen, reading it', async () => {
    const older = takeAt('older', 100, { passStartAudioMs: 100 });
    const releases = new Map<string, (recording: LocalRecording | null) => void>();
    const rig = setup({ extra: [older], read: (id) => new Promise<LocalRecording | null>((resolve) => { releases.set(id, resolve); }) });
    rig.controller.setListen('then');
    rig.controller.togglePlay();
    rig.controller.setPicking(true);
    rig.controller.pickThen('older');
    releases.get('then')?.(rig.recordings.get('then') as LocalRecording);
    await flush();
    rig.controller.togglePlay();
    await flush();
    releases.get('older')?.(rig.recordings.get('older') as LocalRecording);
    await flush();

    expect(rig.reads).toEqual(['then', 'older']);
    expect([...rig.audios.entries()].filter(([, audio]) => audio.playCalls > 0).map(([url]) => url)).toEqual(['blob:older']);
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'then' });
    expect(rig.audioOf('then')).toBeUndefined();
  });
});

describe('playback that fails (fix cycle 1, SDD 세부 결정 4)', () => {
  it('stops and says it failed when the audio of the heard take raises an error, and does not count it as the end of the section', async () => {
    const rig = setup();
    rig.controller.setListen('alternate');
    rig.controller.togglePlay();
    await flush();
    rig.audioOf('now')?.emit('error');
    await flush();

    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: false, failed: true, heard: 'now' });
    expect(rig.audioOf('then')).toBeUndefined();
  });

  it('does not repeat the section after an error when repeat is on', async () => {
    const rig = setup();
    rig.controller.toggleRepeat();
    rig.controller.togglePlay();
    await flush();
    rig.audioOf('now')?.emit('error');
    await flush();

    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: false, failed: true });
    expect(rig.audioOf('now')?.playCalls).toBe(1);
  });

  it('ignores an error of the take that is not heard', async () => {
    const rig = setup();
    rig.controller.setListen('alternate');
    rig.controller.togglePlay();
    await flush();
    (rig.audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
    rig.tick();
    await flush();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'then' });

    rig.audioOf('now')?.emit('error');

    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'then', failed: false });
  });

  it('stops and says it failed when play() is rejected for a reason other than a blocked autoplay', async () => {
    const rig = setup();
    failNextAudio(rig);
    rig.controller.togglePlay();
    await flush();

    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: false, failed: true });
    expect(rig.audioOf('now')?.pauseCalls).toBeGreaterThan(0);
  });

  it('keeps the silent pause for a blocked autoplay at the hand-over and clears a failure with the next start', async () => {
    const rig = setup();
    failNextAudio(rig);
    rig.controller.togglePlay();
    await flush();
    expect(rig.controller.model('ko', 'both')?.failed).toBe(true);
    rig.controller.togglePlay();
    await flush();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: true, failed: false });
  });
});

describe('each take is placed with its own section start (fix cycle 1, SDD 세부 결정 4)', () => {
  it('places the earlier take with its own start when the heard take changes, with no lead-in', async () => {
    const rig = setup({ then: { startSec: A + 0.05, endSec: B + 0.05, passStartAudioMs: 400, rate: 0.5 } });
    rig.controller.setListen('then');
    rig.controller.seek(A + 2);
    rig.controller.togglePlay();
    await flush();

    expect(rig.audioOf('then')?.currentTime).toBeCloseTo(0.4 + (A + 2 - (A + 0.05)) / 0.5, 9);
  });

  it('follows the earlier take with its own start and ends at its own end', async () => {
    const rig = setup({ then: { startSec: A + 0.05, endSec: B + 0.05, passStartAudioMs: 400, rate: 0.5 } });
    rig.controller.setListen('then');
    rig.controller.togglePlay();
    await flush();
    const audio = rig.audioOf('then') as FakeAudio;
    audio.currentTime = 0.4 + (A + 3 - (A + 0.05)) / 0.5;
    rig.tick();
    expect(rig.playheads.at(-1)).toBeCloseTo(A + 3, 9);

    audio.currentTime = 0.4 + (B + 0.05 - (A + 0.05)) / 0.5;
    rig.tick();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: false, heard: null });
  });

  it('hands over to the earlier take at the start of that take', async () => {
    const rig = setup({ then: { startSec: A + 0.05, endSec: B + 0.05, passStartAudioMs: 400, rate: 0.5 } });
    rig.controller.setListen('alternate');
    rig.controller.togglePlay();
    await flush();
    (rig.audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
    rig.tick();
    await flush();

    expect(rig.audioOf('then')?.currentTime).toBeCloseTo(0.4, 9);
  });
});

describe('switching the mode while playing, and the end of the section (fix cycle 1)', () => {
  it('keeps the take that is heard when the mode changes to the alternate listening, and hands over at its end', async () => {
    const rig = setup();
    rig.controller.togglePlay();
    await flush();

    rig.controller.setListen('alternate');
    await flush();

    expect(rig.audioOf('now')?.playCalls).toBe(1);
    expect(rig.audioOf('then')).toBeUndefined();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ listen: 'alternate', playing: true, heard: 'now' });
    (rig.audioOf('now') as FakeAudio).currentTime = 0.25 + 10;
    rig.tick();
    await flush();
    expect(rig.controller.model('ko', 'both')).toMatchObject({ playing: true, heard: 'then' });
  });

  it('starts at the section start when play is pressed with the position at the end of the section', async () => {
    const rig = setup();
    rig.controller.seek(B);
    rig.controller.togglePlay();
    await flush();

    expect(rig.audioOf('now')?.currentTime).toBeCloseTo(0.25, 9);
    expect(rig.controller.model('ko', 'both')?.playheadSec).toBe(A);
  });

  it('ignores a take that is in the songs takes but not in the list of the same condition', async () => {
    const otherKey = takeAt('key', 120, { semitones: 2 });
    const rig = setup({ extra: [otherKey] });
    rig.controller.setListen('then');
    rig.controller.togglePlay();
    await flush();
    const playing = rig.audioOf('then') as FakeAudio;

    rig.controller.pickThen('key');

    expect(rig.controller.model('ko', 'both')?.then.takeId).toBe('then');
    expect(playing.pauseCalls).toBe(0);
    expect(rig.controller.model('ko', 'both')?.playing).toBe(true);
  });
});
