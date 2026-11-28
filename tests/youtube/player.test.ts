// @vitest-environment jsdom

import { LocalPracticeSession, type PracticeProgressEvent } from '../../src/app-runtime';
import {
  createYouTubePlayer,
  IFRAME_API_URL,
  YT_STATE,
  type YouTubeApiWindow,
  type YouTubePlayer,
  type YouTubePlayerStatus,
  type YTPlayer,
  type YTPlayerOptions
} from '../../src/youtube/player';
import type { PracticeTemplate } from '../../src/storage/local-store';

// Redesign 2026-11 §7 "R2-1 구현 기준" 플레이어, 재생·구간, 속도, 차단·오류, 백그라운드 against a fake IFrame API that
// behaves like the real one where it matters: a state change the app asks for arrives later, getDuration is 0 until
// the first PLAYING, getCurrentTime tells the old time for a few reads after a seek, a seek from ENDED or CUED plays,
// BUFFERING comes before PLAYING, and no method but destroy can be called before onReady (the real API adds them then).

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'AAAAAAAAAAA';
const ORIGIN = 'https://localhost';

class FakeYTPlayer implements YTPlayer {
  state: number = YT_STATE.UNSTARTED;
  /** The video time at `since` (Date.now(), faked), advancing at the rate while PLAYING. */
  private timeSec = 0;
  private since = 0;
  rate = 1;
  durationSec = 180;
  private durationShown = false;
  /** Reads of getCurrentTime still telling the time before the last seek. */
  staleReads = 0;
  private staleTimeSec = 0;
  videoId: string;
  readonly calls: Array<string | [string, number]> = [];
  destroyed = false;
  /** onReady was called: the API methods exist from then on. */
  isReady = false;
  /** A pause during the first load cancelled it (the real player then tells nothing more). */
  private loadCancelled = false;
  /** The video getVideoUrl tells: the cued one, at once or (staleUrlAfterCueMs) a while after its CUED. */
  private urlVideoId: string;
  private durationShownAt = 0;

  constructor(readonly iframe: HTMLIFrameElement, readonly options: YTPlayerOptions, private readonly fake: FakeYouTube) {
    this.videoId = /embed\/([^?]+)/.exec(iframe.src)?.[1] ?? '';
    this.urlVideoId = this.videoId;
  }

  /** The video's first load, as the real player tells it: UNSTARTED, BUFFERING, UNSTARTED, then later BUFFERING, PLAYING. */
  private firstLoad(): void {
    this.later(() => {
      this.emit(YT_STATE.UNSTARTED);
      this.emit(YT_STATE.BUFFERING);
      this.emit(YT_STATE.UNSTARTED);
      setTimeout(() => {
        if (this.destroyed || (this.loadCancelled && !this.fake.loadGoesOnAfterPause)) {
          return;
        }
        this.emit(YT_STATE.BUFFERING);
        setTimeout(() => {
          if (!this.destroyed && this.state === YT_STATE.BUFFERING) {
            this.emit(YT_STATE.PLAYING);
          }
        }, this.fake.bufferingMs);
      }, this.fake.firstLoadDipMs);
    });
  }

  /** Calling an API method before onReady fails as on the real player, where the method does not exist yet. */
  private api(name: string): void {
    if (!this.isReady) {
      throw new TypeError(`player.${name} is not a function`);
    }
  }

  private now(): number {
    if (this.state !== YT_STATE.PLAYING) {
      return this.timeSec;
    }
    return Math.min(this.durationSec, this.timeSec + ((Date.now() - this.since) / 1000) * this.rate);
  }

  private freeze(): void {
    this.timeSec = this.now();
    this.since = Date.now();
  }

  /** A state change the player reports itself, at once. */
  emit(state: number): void {
    this.freeze();
    this.state = state;
    if (state === YT_STATE.PLAYING && !this.durationShown) {
      this.durationShown = true;
      this.durationShownAt = Date.now();
    }
    this.options.events.onStateChange({ target: this, data: state });
  }

  private later(change: () => void): void {
    setTimeout(() => {
      if (!this.destroyed) {
        change();
      }
    }, this.fake.latencyMs);
  }

  ready(): void {
    this.isReady = true;
    this.options.events.onReady({ target: this });
  }

  error(code: number): void {
    this.options.events.onError({ target: this, data: code });
  }

  playVideo(): void {
    this.api('playVideo');
    this.calls.push('play');
    if (!this.durationShown && this.fake.firstLoadDipMs > 0) {
      this.loadCancelled = false;
      this.firstLoad();
      return;
    }
    this.later(() => {
      if (this.state === YT_STATE.PLAYING) {
        return;
      }
      this.emit(YT_STATE.BUFFERING);
      if (this.fake.bufferingMs === 0) {
        this.emit(YT_STATE.PLAYING);
        return;
      }
      // It plays once it has buffered, unless it was paused meanwhile.
      setTimeout(() => {
        if (!this.destroyed && this.state === YT_STATE.BUFFERING) {
          this.emit(YT_STATE.PLAYING);
        }
      }, this.fake.bufferingMs);
    });
  }

  pauseVideo(): void {
    this.api('pauseVideo');
    this.calls.push('pause');
    if (!this.durationShown && this.fake.firstLoadDipMs > 0 && !(this.loadCancelled && this.fake.loadGoesOnAfterPause)) {
      // A pause during the first load stops it with no state told (where the load goes on all the same, a later
      // pause pauses it as usual).
      this.loadCancelled = true;
      return;
    }
    this.later(() => {
      if (this.state === YT_STATE.PLAYING || this.state === YT_STATE.BUFFERING) {
        this.emit(YT_STATE.PAUSED);
      }
    });
  }

  seekTo(seconds: number): void {
    this.api('seekTo');
    this.calls.push(['seek', seconds]);
    this.staleTimeSec = this.now();
    this.staleReads = this.fake.staleReadsAfterSeek;
    this.timeSec = seconds;
    this.since = Date.now();
    // A seek from the end or a cued video plays it.
    if (this.state === YT_STATE.ENDED || this.state === YT_STATE.CUED) {
      this.later(() => {
        this.emit(YT_STATE.BUFFERING);
        this.emit(YT_STATE.PLAYING);
      });
    }
  }

  cueVideoById(options: { videoId: string; startSeconds?: number }): void {
    this.api('cueVideoById');
    this.calls.push(['cue', options.startSeconds ?? 0]);
    this.videoId = options.videoId;
    this.timeSec = options.startSeconds ?? 0;
    this.later(() => {
      this.emit(YT_STATE.UNSTARTED);
      if (this.fake.staleUrlAfterCueMs === 0) {
        this.urlVideoId = this.videoId;
      } else {
        setTimeout(() => {
          this.urlVideoId = this.videoId;
        }, this.fake.staleUrlAfterCueMs);
      }
      this.emit(YT_STATE.CUED);
    });
  }

  /** Another video plays in the player by itself (an end screen or a link in it). */
  switchTo(videoId: string): void {
    this.videoId = videoId;
    this.urlVideoId = videoId;
  }

  /** The video reaches its end by itself. */
  end(): void {
    this.timeSec = this.durationSec;
    this.emit(YT_STATE.ENDED);
  }

  getCurrentTime(): number {
    this.api('getCurrentTime');
    if (this.staleReads > 0) {
      this.staleReads -= 1;
      return this.staleTimeSec;
    }
    return this.now();
  }

  getDuration(): number {
    this.api('getDuration');
    return this.durationShown && Date.now() >= this.durationShownAt + this.fake.durationLateMs ? this.durationSec : 0;
  }

  getPlayerState(): number {
    this.api('getPlayerState');
    return this.state;
  }

  getVideoUrl(): string {
    this.api('getVideoUrl');
    return `https://www.youtube.com/watch?v=${this.urlVideoId}`;
  }

  setPlaybackRate(rate: number): void {
    this.api('setPlaybackRate');
    this.calls.push(['rate', rate]);
    this.freeze();
    this.rate = rate;
  }

  getAvailablePlaybackRates(): number[] {
    this.api('getAvailablePlaybackRates');
    return [...this.fake.availableRates];
  }

  destroy(): void {
    this.destroyed = true;
  }
}

class FakeYouTube {
  readonly players: FakeYTPlayer[] = [];
  latencyMs = 30;
  /** How long a play buffers before PLAYING; 0 reports both at once. */
  bufferingMs = 0;
  /** How long after the first PLAYING getDuration still tells 0. */
  durationLateMs = 0;
  /** Above 0: the first play loads as the real player does, with this long between its UNSTARTED dip and BUFFERING. */
  firstLoadDipMs = 0;
  /** Whether a first load paused in its dip still goes on to play (the real desktop player stops it). */
  loadGoesOnAfterPause = false;
  /** How long after a cue's CUED getVideoUrl still tells the video before it. */
  staleUrlAfterCueMs = 0;
  staleReadsAfterSeek = 3;
  availableRates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

  install(win: YouTubeApiWindow): void {
    const fake = this;
    win.YT = {
      Player: class {
        constructor(iframe: HTMLIFrameElement, options: YTPlayerOptions) {
          const player = new FakeYTPlayer(iframe, options, fake);
          fake.players.push(player);
          return player;
        }
      } as unknown as NonNullable<YouTubeApiWindow['YT']>['Player']
    };
    win.onYouTubeIframeAPIReady?.();
  }

  get last(): FakeYTPlayer {
    const player = this.players.at(-1);
    if (!player) {
      throw new Error('no player was created');
    }
    return player;
  }
}

interface Harness {
  player: YouTubePlayer;
  fake: FakeYouTube;
  win: YouTubeApiWindow;
  host: HTMLElement;
  statuses: YouTubePlayerStatus[];
  durations: number[];
  /** How many times the player told that the video plays (the PLAYING state). */
  playings: number;
  studentPauses: number;
  studentPlays: number;
  /** How many times the player told a student play made with no run going (a start, as the play button would). */
  studentStarts: number;
  /** What the practice answers to a student play: whether it resumes with it (true unless a test sets it). */
  studentPlayResumes: boolean;
  /** The IFrame API script elements the player appended. */
  scripts(): HTMLScriptElement[];
  /** Answers the latest script: the API loads (and installs the fake) or fails. */
  loadApi(): void;
  failApi(): void;
}

function setup(options: { apiLoaded?: boolean } = {}): Harness {
  const fake = new FakeYouTube();
  const win: YouTubeApiWindow = {};
  const host = document.createElement('div');
  document.body.append(host);
  const counts = { pauses: 0, plays: 0, starts: 0, playings: 0, resumes: true };
  const statuses: YouTubePlayerStatus[] = [];
  const durations: number[] = [];
  if (options.apiLoaded) {
    fake.install(win);
  }
  const player = createYouTubePlayer({
    window: win,
    document,
    origin: ORIGIN,
    onStatus: (status) => statuses.push(status),
    onDuration: (durationSec) => durations.push(durationSec),
    onPlaying: () => {
      counts.playings += 1;
    },
    onStudentPause: () => {
      counts.pauses += 1;
    },
    onStudentPlay: () => {
      counts.plays += 1;
      return counts.resumes;
    },
    onStudentStart: () => {
      counts.starts += 1;
    }
  });
  const scripts = () => Array.from(document.head.querySelectorAll<HTMLScriptElement>(`script[src="${IFRAME_API_URL}"]`));
  return {
    player,
    fake,
    win,
    host,
    statuses,
    durations,
    get playings() {
      return counts.playings;
    },
    get studentPauses() {
      return counts.pauses;
    },
    get studentPlays() {
      return counts.plays;
    },
    get studentStarts() {
      return counts.starts;
    },
    get studentPlayResumes() {
      return counts.resumes;
    },
    set studentPlayResumes(resumes: boolean) {
      counts.resumes = resumes;
    },
    scripts,
    loadApi: () => fake.install(win),
    failApi: () => scripts().at(-1)?.dispatchEvent(new Event('error'))
  };
}

/** Mounts the video on an already loaded API and makes the player ready. */
async function readyPlayer(options: { videoId?: string } = {}): Promise<Harness> {
  const harness = setup({ apiLoaded: true });
  harness.player.mount(harness.host, options.videoId ?? VIDEO, 'YouTube player');
  await flushMicrotasks();
  harness.fake.last.ready();
  return harness;
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

const range = (startSec: number, endSec: number) => ({ startSec, endSec, sourceDurationSec: 180 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  document.head.replaceChildren();
  document.body.replaceChildren();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the YouTube player iframe and the IFrame API', () => {
  it('creates one iframe of the official embed with the parameters and attributes of the SDD', async () => {
    const { host, fake, statuses } = await readyPlayer();

    const frames = host.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    const frame = frames[0];
    const src = new URL(frame.src);
    expect(`${src.origin}${src.pathname}`).toBe(`https://www.youtube.com/embed/${VIDEO}`);
    expect(Object.fromEntries(src.searchParams)).toEqual({
      enablejsapi: '1',
      origin: ORIGIN,
      playsinline: '1',
      rel: '0',
      controls: '0',
      disablekb: '1',
      fs: '0'
    });
    expect(src.searchParams.has('autoplay')).toBe(false);
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(frame.getAttribute('allow')).toBe('autoplay; encrypted-media');
    expect(frame.title).toBe('YouTube player');
    expect(fake.players).toHaveLength(1);
    expect(fake.last.iframe).toBe(frame);
    expect(statuses).toEqual(['loading', 'ready']);
  });

  it('loads the IFrame API once, from www.youtube.com, and makes the player when it is ready', async () => {
    const harness = setup();
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    expect(harness.scripts()).toHaveLength(1);
    expect(harness.fake.players).toHaveLength(0);

    harness.loadApi();
    await flushMicrotasks();
    expect(harness.fake.players).toHaveLength(1);

    harness.player.mount(harness.host, OTHER_VIDEO, 'YouTube player');
    await flushMicrotasks();
    expect(harness.scripts()).toHaveLength(1);
    expect(harness.fake.players).toHaveLength(2);
    expect(harness.fake.players[0].destroyed).toBe(true);
    expect(harness.host.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('says YouTube could not be reached when the API script fails, and loads it again on retry', async () => {
    const harness = setup();
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    harness.failApi();
    await flushMicrotasks();
    expect(harness.statuses).toEqual(['loading', 'unreachable']);

    harness.player.retry();
    expect(harness.scripts()).toHaveLength(1);
    expect(harness.statuses.at(-1)).toBe('loading');
    harness.loadApi();
    await flushMicrotasks();
    harness.fake.last.ready();

    expect(harness.statuses).toEqual(['loading', 'unreachable', 'loading', 'ready']);
  });

  it('says YouTube could not be reached when the API never becomes ready in 15 s', async () => {
    const harness = setup();
    harness.player.mount(harness.host, VIDEO, 'YouTube player');

    // §7 R2-1: 15 s, written out so a changed constant fails here.
    await advance(15_000 - 1);
    expect(harness.statuses).toEqual(['loading']);
    await advance(1);

    expect(harness.statuses).toEqual(['loading', 'unreachable']);

    // The half-loaded script is replaced on retry, and the player is made once the new one is ready.
    const halfLoaded = harness.scripts()[0];
    harness.player.retry();
    expect(harness.scripts()).toHaveLength(1);
    expect(harness.scripts()[0]).not.toBe(halfLoaded);
    harness.loadApi();
    await flushMicrotasks();
    harness.fake.last.ready();
    expect(harness.statuses).toEqual(['loading', 'unreachable', 'loading', 'ready']);
  });

  it('says the video could not be played when the player is not ready in 15 s', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    await flushMicrotasks();

    await advance(15_000 - 1);
    expect(harness.statuses).toEqual(['loading']);
    await advance(1);
    harness.fake.last.ready();

    expect(harness.statuses).toEqual(['loading', 'failed']);
  });

  it('removes a half-loaded API on retry: its namespace without a player goes, and a new script loads it', async () => {
    const harness = setup();
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    // The script ran in part: the namespace is there, its Player and the ready call never came.
    harness.win.YT = {} as NonNullable<YouTubeApiWindow['YT']>;
    await advance(15_000);
    expect(harness.statuses).toEqual(['loading', 'unreachable']);
    const halfLoaded = harness.scripts()[0];

    harness.player.retry();

    expect(harness.win.YT).toBeUndefined();
    expect(halfLoaded.isConnected).toBe(false);
    expect(harness.scripts()).toHaveLength(1);
    harness.loadApi();
    await flushMicrotasks();
    harness.fake.last.ready();
    expect(harness.statuses).toEqual(['loading', 'unreachable', 'loading', 'ready']);
  });

  it('calls no player method before it is ready: a pause, resume or stop meanwhile changes only the practice', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    await flushMicrotasks();

    const started = harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    expect(() => harness.player.pause()).not.toThrow();
    await expect(started).resolves.toBe('cancelled');
    const resumed = harness.player.resume();
    expect(() => harness.player.stop()).not.toThrow();
    await expect(resumed).resolves.toBe('cancelled');
    expect(harness.player.playbackPositionSec).toBeNull();

    // Ready after the stop: no pass begins, and the next play starts one.
    harness.fake.last.ready();
    await advance(200);
    expect(harness.fake.last.calls).toEqual([]);
    expect(harness.fake.last.state).toBe(YT_STATE.UNSTARTED);
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(200);
    expect(harness.fake.last.state).toBe(YT_STATE.PLAYING);
  });

  it('begins the pass asked before the player was ready only if the practice was not paused meanwhile', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    await flushMicrotasks();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    harness.player.pause();

    harness.fake.last.ready();
    await advance(200);
    expect(harness.fake.last.calls).toEqual([]);

    const resumed = harness.player.resume();
    await advance(200);
    await expect(resumed).resolves.toBe('started');
    expect(harness.fake.last.calls).toEqual([['rate', 1], ['seek', 10], 'play']);
    expect(harness.studentPauses).toBe(0);
  });

  it.each([
    [101, 'blocked'],
    [150, 'blocked'],
    [100, 'removed'],
    [2, 'failed'],
    [5, 'failed'],
    [153, 'failed']
  ] as const)('tells error %i as %s, and a pending pass does not start', async (code, status) => {
    const harness = await readyPlayer();
    const started = harness.player.play({ segment: null, tempoRate: 1, onEnded: vi.fn() });

    harness.fake.last.error(code);

    await expect(started).resolves.toBe('cancelled');
    expect(harness.statuses.at(-1)).toBe(status);
    await expect(harness.player.play({ segment: null, tempoRate: 1, onEnded: vi.fn() })).rejects.toThrow();
  });

  it('ignores a late ready, error or time-out of a video it no longer shows', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    await flushMicrotasks();
    const first = harness.fake.last;
    harness.player.unmount();

    first.ready();
    first.error(150);
    await advance(30_000);

    expect(harness.statuses).toEqual(['loading']);
    expect(harness.host.querySelector('iframe')).toBeNull();
  });

  it('ignores a late ready, state or error of the video it showed before the one it shows now', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    await flushMicrotasks();
    const first = harness.fake.last;
    harness.player.mount(harness.host, OTHER_VIDEO, 'YouTube player');
    await flushMicrotasks();
    const second = harness.fake.last;
    expect(second).not.toBe(first);

    first.ready();
    expect(harness.statuses).toEqual(['loading', 'loading']);
    second.ready();
    const onEnded = vi.fn();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded });
    await advance(500);
    first.emit(YT_STATE.PAUSED);
    first.emit(YT_STATE.ENDED);
    first.error(150);

    expect(harness.studentPauses).toBe(0);
    expect(onEnded).not.toHaveBeenCalled();
    expect(harness.statuses).toEqual(['loading', 'loading', 'ready']);
    expect(harness.player.playbackPositionSec).toBeCloseTo(10.44, 1);
  });

  it('makes only the latest video when the song changes while the API loads', async () => {
    const harness = setup();
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    harness.player.mount(harness.host, OTHER_VIDEO, 'YouTube player');

    harness.loadApi();
    await flushMicrotasks();

    expect(harness.fake.players.map((player) => player.videoId)).toEqual([OTHER_VIDEO]);
    harness.player.unmount();
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    harness.player.unmount();
    await flushMicrotasks();
    expect(harness.fake.players).toHaveLength(1);
  });
});

describe('a pass from A to B', () => {
  it('seeks to A, plays, and ends at B within 0.3 s and not before', async () => {
    const harness = await readyPlayer();
    const onEnded = vi.fn();
    const started = harness.player.play({ segment: range(10, 14), tempoRate: 1, onEnded });

    expect(harness.fake.last.calls).toEqual([['rate', 1], ['seek', 10], 'play']);
    await advance(100);
    await expect(started).resolves.toBe('started');
    await advance(3_800);
    expect(onEnded).not.toHaveBeenCalled();

    let endedAt: number | null = null;
    onEnded.mockImplementation(() => {
      endedAt = harness.fake.last.getCurrentTime();
    });
    await advance(400);

    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(endedAt).not.toBeNull();
    expect(endedAt! - 14).toBeGreaterThanOrEqual(0);
    expect(endedAt! - 14).toBeLessThanOrEqual(0.3);
    // The rest keeps the video paused, without a seek.
    expect(harness.fake.last.calls.slice(3)).toEqual(['pause']);
  });

  it('seeks to the point the pass plays from instead of A, and still ends it at B', async () => {
    const harness = await readyPlayer();
    const onEnded = vi.fn();
    const started = harness.player.play({ segment: range(10, 20), startSec: 15, tempoRate: 1, onEnded });

    expect(harness.fake.last.calls).toEqual([['rate', 1], ['seek', 15], 'play']);
    await advance(100);
    await expect(started).resolves.toBe('started');
    await advance(4_500);
    expect(onEnded).not.toHaveBeenCalled();
    await advance(700);
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('plays from A again once the next pass is asked without a point', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), startSec: 15, tempoRate: 1, onEnded: vi.fn() });
    await advance(100);

    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });

    expect(harness.fake.last.calls.slice(-3)).toEqual([['rate', 1], ['seek', 10], 'play']);
  });

  it('never ends a pass on the old time the player tells just after the seek', async () => {
    const harness = await readyPlayer();
    const firstEnd = vi.fn();
    void harness.player.play({ segment: range(10, 12), tempoRate: 1, onEnded: firstEnd });
    await advance(2_200);
    expect(firstEnd).toHaveBeenCalledTimes(1);

    // The next pass: the first reads after its seek still tell the end of the last one, past B.
    harness.fake.staleReadsAfterSeek = 6;
    const secondEnd = vi.fn();
    void harness.player.play({ segment: range(10, 12), tempoRate: 1, onEnded: secondEnd });
    await advance(100);
    // Nor is the old time told as the play position.
    expect(harness.player.playbackPositionSec).toBeNull();
    await advance(300);
    expect(secondEnd).not.toHaveBeenCalled();
    expect(harness.player.playbackPositionSec).toBeGreaterThanOrEqual(10);

    await advance(1_800);
    expect(secondEnd).toHaveBeenCalledTimes(1);
  });

  it('ends a pass when the video ends before B, and a whole-song pass only at the video end', async () => {
    const harness = await readyPlayer();
    harness.fake.last.durationSec = 20;
    const beforeB = vi.fn();
    void harness.player.play({ segment: range(18, 25), tempoRate: 1, onEnded: beforeB });
    await advance(500);
    harness.fake.last.end();
    expect(beforeB).toHaveBeenCalledTimes(1);

    const whole = vi.fn();
    void harness.player.play({ segment: null, tempoRate: 1, onEnded: whole });
    await advance(100);
    expect(harness.fake.last.calls.slice(-2)).toEqual([['seek', 0], 'play']);
    await advance(19_000);
    expect(whole).not.toHaveBeenCalled();
    harness.fake.last.end();
    expect(whole).toHaveBeenCalledTimes(1);
  });

  it('never ends the next pass on an ENDED of the video end that arrives after it was asked', async () => {
    const harness = await readyPlayer();
    harness.fake.last.durationSec = 20;
    void harness.player.play({ segment: range(18, 25), tempoRate: 1, onEnded: vi.fn() });
    await advance(500);
    harness.fake.last.end();

    const next = vi.fn();
    void harness.player.play({ segment: range(5, 8), tempoRate: 1, onEnded: next });
    harness.fake.last.emit(YT_STATE.ENDED);
    await advance(1_000);
    expect(next).not.toHaveBeenCalled();
    await advance(2_400);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('plays a pass at the tempo when the player offers it, and at 1 otherwise', async () => {
    const harness = await readyPlayer();
    harness.fake.availableRates = [0.25, 0.5, 1, 2];

    expect(harness.player.playbackRates).toEqual([0.5, 0.75, 1]);
    void harness.player.play({ segment: null, tempoRate: 0.75, onEnded: vi.fn() });
    void harness.player.play({ segment: null, tempoRate: 0.85, onEnded: vi.fn() });
    void harness.player.play({ segment: null, tempoRate: 0.25, onEnded: vi.fn() });

    expect(harness.fake.last.calls.filter((call) => Array.isArray(call) && call[0] === 'rate')).toEqual([['rate', 0.75], ['rate', 1], ['rate', 1]]);
  });

  it('offers only the rates from 0.5 to 1 the player returns', async () => {
    const harness = setup({ apiLoaded: true });
    harness.fake.availableRates = [1, 0.5, 2, 0.25, 0.75];
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    expect(harness.player.playbackRates).toEqual([]);
    await flushMicrotasks();
    harness.fake.last.ready();

    expect(harness.player.playbackRates).toEqual([0.5, 0.75, 1]);
  });

  it('starts one pass when play is asked twice while the player loads', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    const first = harness.player.play({ segment: range(5, 9), tempoRate: 1, onEnded: vi.fn() });
    const second = harness.player.play({ segment: range(6, 9), tempoRate: 1, onEnded: vi.fn() });
    await flushMicrotasks();

    harness.fake.last.ready();
    await advance(100);

    await expect(first).resolves.toBe('cancelled');
    await expect(second).resolves.toBe('started');
    expect(harness.fake.last.calls).toEqual([['rate', 1], ['seek', 6], 'play']);
  });

  // Redesign §7 R2-1 (2026-11-28): a blocked video tells ready and then the error, so only the PLAYING state tells that it plays.
  it('tells that the video plays at its PLAYING state, and not at ready, buffering or a pause', async () => {
    const harness = await readyPlayer();
    expect(harness.playings).toBe(0);

    harness.fake.last.emit(YT_STATE.BUFFERING);
    harness.fake.last.emit(YT_STATE.PAUSED);
    expect(harness.playings).toBe(0);

    harness.fake.last.emit(YT_STATE.PLAYING);
    expect(harness.playings).toBeGreaterThan(0);
  });

  it('tells playing of a pass the app started with play(), not only of the student\'s taps', async () => {
    const harness = await readyPlayer();
    expect(harness.playings).toBe(0);

    const started = harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);

    await expect(started).resolves.toBe('started');
    expect(harness.playings).toBeGreaterThan(0);
  });

  it('tells no playing while another video than the song\'s plays in the player', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    const before = harness.playings;

    harness.fake.last.switchTo(OTHER_VIDEO);
    harness.fake.last.emit(YT_STATE.PLAYING);

    expect(harness.playings).toBe(before);
  });

  it('tells no playing for a video that tells ready and then an error, and none of an earlier mount', async () => {
    const harness = setup({ apiLoaded: true });
    harness.player.mount(harness.host, VIDEO, 'YouTube player');
    await flushMicrotasks();
    const first = harness.fake.last;
    first.ready();
    first.error(150);
    first.emit(YT_STATE.PLAYING);
    harness.player.unmount();
    first.emit(YT_STATE.PLAYING);

    expect(harness.statuses).toEqual(['loading', 'ready', 'blocked']);
    expect(harness.playings).toBe(0);
  });

  it('tells the length once the player knows it, after the first PLAYING', async () => {
    const harness = await readyPlayer();
    expect(harness.durations).toEqual([]);

    void harness.player.play({ segment: null, tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);

    expect(harness.durations).toEqual([180]);
  });

  it('tells no length of 0: a player that knows it only a while after it plays tells it then', async () => {
    const harness = await readyPlayer();
    harness.fake.durationLateMs = 400;

    void harness.player.play({ segment: null, tempoRate: 1, onEnded: vi.fn() });
    await advance(200);
    expect(harness.durations).toEqual([]);
    await advance(600);

    expect(harness.durations).toEqual([180]);
  });

  it('tells the length of each mounted video, also of the next song in the same session', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: null, tempoRate: 1, onEnded: vi.fn() });
    await advance(500);
    harness.player.mount(harness.host, OTHER_VIDEO, 'YouTube player');
    await flushMicrotasks();
    harness.fake.last.ready();

    void harness.player.play({ segment: null, tempoRate: 1, onEnded: vi.fn() });
    await advance(500);

    expect(harness.durations).toEqual([180, 180]);
  });

  it('tells the play position only while a pass sounds', async () => {
    const harness = await readyPlayer();
    expect(harness.player.playbackPositionSec).toBeNull();
    void harness.player.play({ segment: range(30, 31), tempoRate: 1, onEnded: vi.fn() });
    expect(harness.player.playbackPositionSec).toBeNull();
    await advance(500);
    expect(harness.player.playbackPositionSec).toBeCloseTo(30.47, 1);

    await advance(700);
    expect(harness.player.playbackPositionSec).toBeNull();
  });
});

describe('what the app did and what the student did', () => {
  it('pauses and resumes a pass where it was without telling a student pause', async () => {
    const harness = await readyPlayer();
    const onEnded = vi.fn();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded });
    await advance(2_000);

    harness.player.pause();
    await advance(5_000);
    const resumed = harness.player.resume();
    await advance(100);

    await expect(resumed).resolves.toBe('started');
    expect(harness.studentPauses).toBe(0);
    expect(harness.fake.last.calls.filter((call) => Array.isArray(call) && call[0] === 'seek')).toEqual([['seek', 10]]);
    await advance(8_200);
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('pauses with the session when it pauses for the background or stops, and never tells a student pause for it', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 12), tempoRate: 1, onEnded: vi.fn() });
    await advance(2_500);
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(500);
    harness.player.pause();
    await advance(500);
    void harness.player.resume();
    await advance(500);
    harness.player.stop();
    await advance(500);

    expect(harness.studentPauses).toBe(0);
    expect(harness.studentPlays).toBe(0);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
  });

  it('pauses the video itself when the app pauses, also just after it asked for a play or a resume', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.player.pause();
    await advance(200);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);

    // The resume's PLAYING arrives after the pause that follows at once (going to the background).
    void harness.player.resume();
    harness.player.pause();
    await advance(500);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);

    harness.player.stop();
    void harness.player.play({ segment: range(30, 40), tempoRate: 1, onEnded: vi.fn() });
    harness.player.pause();
    await advance(500);

    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    expect(harness.studentPlays).toBe(0);
    expect(harness.studentPauses).toBe(0);
  });

  it('tells no student pause for the app\'s own pause when it resumes again before the player answered', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);

    harness.player.pause();
    await advance(10);
    const resumed = harness.player.resume();
    await advance(200);

    await expect(resumed).resolves.toBe('started');
    expect(harness.studentPauses).toBe(0);
    expect(harness.fake.last.state).toBe(YT_STATE.PLAYING);
    expect(harness.player.playbackPositionSec).not.toBeNull();
  });

  it('counts buffering as playing: a student pause while it buffers pauses the practice, buffering itself does not', async () => {
    const harness = await readyPlayer();
    harness.fake.bufferingMs = 500;
    const started = harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(100);
    expect(harness.fake.last.state).toBe(YT_STATE.BUFFERING);

    harness.fake.last.emit(YT_STATE.PAUSED);
    expect(harness.studentPauses).toBe(1);
    harness.player.pause();
    await expect(started).resolves.toBe('cancelled');

    // Buffering in the middle of a pass is no pause of the student.
    harness.fake.bufferingMs = 0;
    void harness.player.resume();
    await advance(500);
    harness.fake.last.emit(YT_STATE.BUFFERING);
    await advance(300);
    harness.fake.last.emit(YT_STATE.PLAYING);
    expect(harness.studentPauses).toBe(1);
    expect(harness.studentPlays).toBe(0);
  });

  it('takes a student pause during the app\'s start as ending that start: the student\'s next play is told', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.player.pause();
    await advance(100);
    harness.fake.bufferingMs = 500;
    void harness.player.resume();
    await advance(100);
    harness.fake.last.emit(YT_STATE.PAUSED);
    expect(harness.studentPauses).toBe(1);
    harness.player.pause();
    await advance(1_000);

    harness.fake.last.emit(YT_STATE.BUFFERING);

    expect(harness.studentPlays).toBe(1);
  });

  it('pauses the video when the app pauses while it buffers', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.fake.last.emit(YT_STATE.BUFFERING);

    harness.player.pause();
    await advance(100);

    expect(harness.fake.last.calls.at(-1)).toBe('pause');
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    expect(harness.studentPauses).toBe(0);
  });

  it('tells a pause the student made on the video during a pass', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);

    harness.fake.last.emit(YT_STATE.PAUSED);

    expect(harness.studentPauses).toBe(1);
  });

  it('tells a play the student made on the video while the practice is paused, and resumes from it', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.player.pause();
    await advance(100);

    harness.fake.last.emit(YT_STATE.PLAYING);
    expect(harness.studentPlays).toBe(1);
    await expect(harness.player.resume()).resolves.toBe('started');
    expect(harness.player.playbackPositionSec).not.toBeNull();
  });

  it('tells a student play as soon as the video buffers for it, and pauses the video again where the practice does not resume', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 40), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.fake.last.emit(YT_STATE.PAUSED);
    expect(harness.studentPauses).toBe(1);
    harness.player.pause();
    await advance(100);

    // The student's tap buffers first: that already is the student's play.
    harness.fake.last.emit(YT_STATE.BUFFERING);
    expect(harness.studentPlays).toBe(1);
    await expect(harness.player.resume()).resolves.toBe('started');
    harness.fake.last.emit(YT_STATE.PLAYING);
    expect(harness.studentPlays).toBe(1);

    // A practice that does not resume with the student's play (the app is in the background) has the video paused.
    harness.fake.last.emit(YT_STATE.PAUSED);
    harness.player.pause();
    await advance(100);
    harness.studentPlayResumes = false;
    const calls = harness.fake.last.calls.length;
    harness.fake.last.emit(YT_STATE.BUFFERING);
    expect(harness.fake.last.calls.slice(calls)).toEqual(['pause']);
    await advance(100);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    harness.fake.last.emit(YT_STATE.PLAYING);
    expect(harness.fake.last.calls.slice(calls)).toEqual(['pause', 'pause']);
  });

  it('takes a state that answers a later call of the app as answering the ones the player passed over', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 40), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.player.pause();
    await advance(100);
    // A resume and a pause at once: the player answers only the pause, the play in between it passes over.
    harness.fake.latencyMs = 60_000;
    void harness.player.resume();
    harness.player.pause();
    harness.fake.last.emit(YT_STATE.PAUSED);

    harness.fake.last.emit(YT_STATE.PLAYING);

    expect(harness.studentPlays).toBe(1);
  });

  it('pauses the video at once when a student tap during a rest makes it buffer', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 11), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_200);
    const calls = harness.fake.last.calls.length;

    harness.fake.last.emit(YT_STATE.BUFFERING);

    expect(harness.fake.last.calls.slice(calls)).toEqual(['pause']);
    await advance(100);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    expect(harness.studentPlays).toBe(0);
  });

  it('tells no student play or pause for a background pause sent just after a pass end and the next pass start', async () => {
    const harness = await readyPlayer();
    const passes: number[] = [];
    // A rest of 0: the next pass is asked as the last one ends, then the app goes to the background at once.
    void harness.player.play({
      segment: range(10, 11),
      tempoRate: 1,
      onEnded: () => {
        passes.push(1);
        void harness.player.play({ segment: range(10, 11), tempoRate: 1, onEnded: () => passes.push(2) });
        harness.player.pause();
      }
    });
    await advance(1_200);
    expect(passes).toEqual([1]);
    await advance(1_000);

    expect(harness.studentPlays).toBe(0);
    expect(harness.studentPauses).toBe(0);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    expect(passes).toEqual([1]);
  });

  it('pauses the video again when the student plays it during a rest, and the rest goes on', async () => {
    const harness = await readyPlayer();
    const onEnded = vi.fn();
    void harness.player.play({ segment: range(10, 11), tempoRate: 1, onEnded });
    await advance(1_200);
    expect(onEnded).toHaveBeenCalledTimes(1);
    const callsAtRest = harness.fake.last.calls.length;

    harness.fake.last.emit(YT_STATE.PLAYING);
    await advance(100);

    expect(harness.fake.last.calls.slice(callsAtRest)).toEqual(['pause']);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    expect(harness.studentPlays).toBe(0);
    expect(harness.studentPauses).toBe(0);
    expect(harness.studentStarts).toBe(0);
  });

  // Redesign §7 R2-1 (2026-11-21): the video's own play button, pressed with no run going, starts the practice as the
  // play button under it would: the player pauses the student's play at once and tells a start; the app's start then
  // plays the pass from A.
  it('tells a student play with no run going as a start once, and pauses the video at once for the app\'s start', async () => {
    const harness = await readyPlayer();
    harness.fake.bufferingMs = 200;
    const calls = harness.fake.last.calls.length;

    harness.fake.last.emit(YT_STATE.BUFFERING);
    harness.fake.last.emit(YT_STATE.PLAYING);
    await advance(100);

    expect(harness.studentStarts).toBe(1);
    expect(harness.studentPlays).toBe(0);
    expect(harness.fake.last.calls.slice(calls)[0]).toBe('pause');
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
  });

  it('tells a second tap after the first settled as another start, and a play after a stopped run too', async () => {
    const harness = await readyPlayer();
    harness.fake.last.emit(YT_STATE.PLAYING);
    await advance(100);
    expect(harness.studentStarts).toBe(1);

    harness.fake.last.emit(YT_STATE.PLAYING);
    await advance(100);
    expect(harness.studentStarts).toBe(2);

    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.player.stop();
    await advance(100);
    harness.fake.last.emit(YT_STATE.PLAYING);
    await advance(100);
    expect(harness.studentStarts).toBe(3);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
  });

  it('plays the pass from A when the app starts right after a student tap told the start', async () => {
    const harness = await readyPlayer();
    harness.fake.last.emit(YT_STATE.PLAYING);
    const started = harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);

    await expect(started).resolves.toBe('started');
    expect(harness.studentStarts).toBe(1);
    expect(harness.fake.last.calls).toContainEqual(['seek', 10]);
    expect(harness.fake.last.state).toBe(YT_STATE.PLAYING);
    expect(harness.player.playbackPositionSec).not.toBeNull();
  });

  it('goes back to the song video when another one plays, pausing the pass', async () => {
    const harness = await readyPlayer();
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);

    harness.fake.last.switchTo(OTHER_VIDEO);
    harness.fake.last.emit(YT_STATE.BUFFERING);

    expect(harness.fake.last.calls.at(-1)).toEqual(['cue', 10]);
    expect(harness.fake.last.videoId).toBe(VIDEO);
    expect(harness.studentPauses).toBe(1);
  });
});

describe('the real player\'s event orders (redesign §7 R2-1; fix3/real-raw-player*.json)', () => {
  async function firstLoad(options: { goesOn?: boolean } = {}) {
    const harness = await readyPlayer();
    harness.fake.firstLoadDipMs = 400;
    harness.fake.bufferingMs = 70;
    harness.fake.loadGoesOnAfterPause = options.goesOn ?? false;
    const started = harness.player.play({ segment: range(10, 40), tempoRate: 1, onEnded: vi.fn() });
    // The load tells UNSTARTED, BUFFERING, UNSTARTED; the next BUFFERING comes 400 ms later.
    await advance(50);
    expect(harness.fake.last.state).toBe(YT_STATE.UNSTARTED);
    return { harness, started };
  }

  it('sends the app\'s pause in the first load\'s UNSTARTED dip, and takes nothing after it as the student\'s play', async () => {
    const { harness, started } = await firstLoad();
    const calls = harness.fake.last.calls.length;

    harness.player.pause();

    expect(harness.fake.last.calls.slice(calls)).toEqual(['pause']);
    await expect(started).resolves.toBe('cancelled');
    await advance(2_000);
    expect(harness.studentPlays).toBe(0);
    expect(harness.fake.last.state).toBe(YT_STATE.UNSTARTED);
    expect(harness.player.playbackPositionSec).toBeNull();
  });

  it('pauses again a first load that goes on after the app\'s pause in its dip, with no student play', async () => {
    const { harness } = await firstLoad({ goesOn: true });
    harness.player.pause();
    await advance(2_000);

    expect(harness.studentPlays).toBe(0);
    expect(harness.studentPauses).toBe(0);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
  });

  it('starts the pass again after a background trip in the first load, shorter than the load, with no student action', async () => {
    const { harness } = await firstLoad();
    harness.player.pause();
    // Back before the load would have played: its BUFFERING would have come by now.
    await advance(600);

    const resumed = harness.player.resume();
    await advance(1_000);

    await expect(resumed).resolves.toBe('started');
    expect(harness.fake.last.state).toBe(YT_STATE.PLAYING);
    expect(harness.studentPlays).toBe(0);
    expect(harness.studentPauses).toBe(0);
  });

  it('sends the pause of a stop in the first load\'s dip', async () => {
    const { harness } = await firstLoad();
    const calls = harness.fake.last.calls.length;

    harness.player.stop();
    await advance(2_000);

    expect(harness.fake.last.calls.slice(calls)).toEqual(['pause']);
    expect(harness.studentPlays).toBe(0);
    expect(harness.fake.last.state).not.toBe(YT_STATE.PLAYING);
  });

  it('tells a student pause after it went back to the song video, also when the player tells the old video at its CUED', async () => {
    const harness = await readyPlayer();
    harness.fake.staleUrlAfterCueMs = 200;
    void harness.player.play({ segment: range(10, 20), tempoRate: 1, onEnded: vi.fn() });
    await advance(1_000);
    harness.fake.last.switchTo(OTHER_VIDEO);
    harness.fake.last.emit(YT_STATE.PLAYING);
    expect(harness.studentPauses).toBe(1);
    harness.player.pause();
    await advance(500);
    expect(harness.fake.last.calls.filter((call) => Array.isArray(call) && call[0] === 'cue')).toHaveLength(1);

    const resumed = harness.player.resume();
    await advance(500);
    await expect(resumed).resolves.toBe('started');
    harness.fake.last.emit(YT_STATE.PAUSED);

    expect(harness.studentPauses).toBe(2);
  });
});

describe('the song session over the YouTube player', () => {
  function youtubeSong(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
    return {
      id: 'youtube-song',
      name: 'Song',
      type: 'song',
      source: { kind: 'youtube', videoId: VIDEO, title: 'Song', durationSec: 180, blobKey: null },
      segment: range(10, 12),
      semitoneShift: 0,
      tempoRate: 1,
      loopCount: 3,
      restSeconds: 1,
      createdAt: 1,
      updatedAt: 1,
      ...overrides
    };
  }

  it('repeats the range with the rest between passes, paused, and completes after the repeat count', async () => {
    const harness = await readyPlayer();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(harness.player, vi.fn(), (event) => events.push(event));
    session.setTemplate(youtubeSong());

    await session.start();
    await advance(2_300);
    expect(events.map((event) => event.type).filter((type) => type !== 'rest-progress')).toEqual(['play', 'playback-started', 'rest']);
    await advance(500);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
    await advance(6_000);

    expect(events.filter((event) => event.type === 'play')).toHaveLength(3);
    expect(events.at(-1)?.type).toBe('complete');
    expect(session.playbackState).toBe('idle');
    expect(harness.fake.last.calls.filter((call) => Array.isArray(call) && call[0] === 'seek')).toEqual([['seek', 10], ['seek', 10], ['seek', 10]]);
    expect(harness.studentPauses).toBe(0);
  });

  it('plays the pass again from the moved point when the range moves, and the passes after it from A', async () => {
    const harness = await readyPlayer();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(harness.player, vi.fn(), (event) => events.push(event));
    session.setTemplate(youtubeSong({ segment: range(10, 20), restSeconds: 0 }));
    await session.start();
    await advance(500);

    await session.moveRange(range(10, 18));
    await advance(100);

    expect(harness.fake.last.calls.filter((call) => Array.isArray(call) && call[0] === 'seek')).toEqual([['seek', 10], ['seek', 13]]);
    expect(events.filter((event) => event.type === 'play')).toEqual([{ type: 'play', pass: 1 }, { type: 'play', pass: 1 }]);
    await advance(5_300);
    await advance(300);
    expect(harness.fake.last.calls.filter((call) => Array.isArray(call) && call[0] === 'seek').at(-1)).toEqual(['seek', 10]);
    expect(events.filter((event) => event.type === 'play').at(-1)).toEqual({ type: 'play', pass: 2 });
    session.stop();
  });

  it('pauses for the background and resumes to finish the same pass count', async () => {
    const harness = await readyPlayer();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(harness.player, vi.fn(), (event) => events.push(event));
    session.setTemplate(youtubeSong({ loopCount: 2, restSeconds: 0 }));

    await session.start();
    await advance(1_000);
    await session.pauseForBackground();
    await advance(10_000);
    expect(events.filter((event) => event.type === 'play')).toHaveLength(1);
    expect(events.at(-1)?.type).toBe('playback-backgrounded');

    void session.resume();
    await advance(5_000);

    expect(events.filter((event) => event.type === 'play')).toHaveLength(2);
    expect(events.at(-1)?.type).toBe('complete');
    expect(harness.studentPauses).toBe(0);
  });

  it('stops during a rest without another pass', async () => {
    const harness = await readyPlayer();
    const events: PracticeProgressEvent[] = [];
    const session = new LocalPracticeSession(harness.player, vi.fn(), (event) => events.push(event));
    session.setTemplate(youtubeSong({ restSeconds: 2 }));

    await session.start();
    await advance(2_500);
    expect(events.filter((event) => event.type !== 'rest-progress').at(-1)?.type).toBe('rest');
    session.stop();
    await advance(10_000);

    expect(events.filter((event) => event.type === 'play')).toHaveLength(1);
    expect(harness.fake.last.state).toBe(YT_STATE.PAUSED);
  });
});
