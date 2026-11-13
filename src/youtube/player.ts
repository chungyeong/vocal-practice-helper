import type { Segment } from '../domain/models';

/**
 * The YouTube song player behind the song session's playback port (redesign 2026-11 §7 "R2-1 구현 기준" 플레이어,
 * 재생·구간, 속도, 차단·오류): the official IFrame API in an iframe the app creates, a pass from A until B or the
 * video's end watched with getCurrentTime, the rest paused, and the student's own taps on the video told apart from
 * what the app asked for.
 */

/** The player's state the media area shows. */
export type YouTubePlayerStatus = 'loading' | 'ready' | 'blocked' | 'removed' | 'failed' | 'unreachable';

export type YouTubeStartResult = 'started' | 'cancelled';

/** The IFrame API's player states (https://developers.google.com/youtube/iframe_api_reference). */
export const YT_STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

/** The part of the IFrame API player this app uses. */
export interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  cueVideoById(options: { videoId: string; startSeconds?: number }): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoUrl(): string;
  setPlaybackRate(rate: number): void;
  getAvailablePlaybackRates(): number[];
  destroy(): void;
}

export interface YTPlayerOptions {
  events: {
    onReady(event: { target: YTPlayer }): void;
    onStateChange(event: { target: YTPlayer; data: number }): void;
    onError(event: { target: YTPlayer; data: number }): void;
  };
}

/** The window of the page: the IFrame API puts its namespace there and calls its ready callback. */
export interface YouTubeApiWindow {
  YT?: { Player: new (element: HTMLIFrameElement, options: YTPlayerOptions) => YTPlayer };
  onYouTubeIframeAPIReady?: () => void;
}

export interface YouTubePlayerDependencies {
  window: YouTubeApiWindow;
  document: Document;
  /** The page's origin, given to the embed so the API's messages reach it. */
  origin: string;
  /** The status of the mounted video changed. */
  onStatus(status: YouTubePlayerStatus): void;
  /** The player told the video's length for the first time on this mount (above 0). */
  onDuration(durationSec: number): void;
  /** The student paused the video by tapping it during a pass, or it changed to another video. */
  onStudentPause(): void;
  /**
   * The student played the video by tapping it while the practice was paused. Returns whether the practice resumes
   * with it; when it does not (the app is in the background), the video is paused again.
   */
  onStudentPlay(): boolean;
}

export interface YouTubePlayRequest {
  segment: Segment | null;
  tempoRate: number;
  onEnded: () => void;
}

export interface YouTubePlayer {
  /** Shows the video in the host: an iframe of the official embed, created once for this mount. */
  mount(host: HTMLElement, videoId: string, frameTitle: string): void;
  /** Removes the player; nothing of an earlier mount reports any more. */
  unmount(): void;
  /** Loads the IFrame API again after it could not be loaded, and shows the video again. */
  retry(): void;
  /** Plays a pass of the request's range from its start: it ends at its end or the video's end. */
  play(request: YouTubePlayRequest): Promise<YouTubeStartResult>;
  pause(): void;
  resume(): Promise<YouTubeStartResult>;
  stop(): void;
  readonly status: YouTubePlayerStatus | null;
  /** The video time while a pass sounds, or null (resting, paused, stopped or just after a seek). */
  readonly playbackPositionSec: number | null;
  /** The tempo rates the player offers between 0.5 and 1, ascending; empty until it is ready. */
  readonly playbackRates: readonly number[];
}

export const IFRAME_API_URL = 'https://www.youtube.com/iframe_api';
/** How long a mounted video may take to become ready. */
export const YOUTUBE_READY_TIMEOUT_MS = 15_000;
// How often the pass end is looked for: the loop point is to be within 0.3 s (redesign §7).
const POLL_INTERVAL_MS = 50;
// A time read after a seek counts as the new position once it is this close before the range start or later.
const SEEK_SETTLE_SEC = 1;
// How long what a first load tells after a pause ended it is still the app's. The real player tells only what was
// already on its way, within 15 ms of the pause, and then nothing (fix3/real-raw-player-2.json H,
// fix4/real-unstarted-repause.json S1, S2); a whole first load takes about 0.5 s (fix2/real-rest-transition.json:
// UNSTARTED to PLAYING in 479 ms). Four times that also covers a load that goes on all the same; a play after it
// buffers, then plays, as any play does (S1, S2), and is told as one.
const CANCELLED_LOAD_MS = 2_000;
// Rises of the time read one after another that show a starting video moves (one rise may be a seek told late).
const MOVING_READS = 2;
const MIN_RATE = 0.5;
const MAX_RATE = 1;

type Mode = 'idle' | 'starting' | 'playing' | 'paused' | 'resting';

interface Pass {
  startSec: number;
  endSec: number | null;
  tempoRate: number;
  onEnded: () => void;
  /** A time of the new position was read since the last seek. */
  settled: boolean;
  /** The tempo, the seek to its start and the play were sent to the player. */
  begun: boolean;
  /** While it starts: the last time read since the seek settled, and how many reads in a row rose above the one before. */
  startingReadSec: number | null;
  startingRises: number;
}

/** The embed address of a video with the parameters of redesign §7 R2-1: no autoplay, controls or related videos. */
export function youtubeEmbedUrl(videoId: string, origin: string): string {
  const parameters = new URLSearchParams({
    enablejsapi: '1',
    origin,
    playsinline: '1',
    rel: '0',
    controls: '0',
    disablekb: '1',
    fs: '0'
  });
  return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${parameters.toString()}`;
}

export function createYouTubePlayer(dependencies: YouTubePlayerDependencies): YouTubePlayer {
  const { window: win, document: doc } = dependencies;
  let apiLoad: Promise<void> | null = null;
  let apiScript: HTMLScriptElement | null = null;
  let apiReady = false;
  // Counts mounts; a callback of an earlier mount, or of the API load it started, changes nothing.
  let generation = 0;
  let host: HTMLElement | null = null;
  let videoId: string | null = null;
  let title = '';
  // The player made for this mount, and the same player once it is ready: before onReady only destroy may be called.
  let player: YTPlayer | null = null;
  let api: YTPlayer | null = null;
  // What the app asked of the video and what the video told (redesign §7 R2-1: what the app does is never the
  // student's). The real player tells a play from a stopped video with BUFFERING then PLAYING (its first load with
  // UNSTARTED, BUFFERING, UNSTARTED first), a pause of a moving video with PAUSED, and nothing for a pause of a stopped
  // video, a play of a playing one or a pause during its first load, which that pause ends (fix3/real-raw-player*.json).
  // `target` is the state the app last asked for. `pending` holds, oldest first, the asked-for states a told state is
  // still to answer: only calls that the player answers are kept, and every settled state answers or clears them, so
  // none stays. `loaded`: the video played since it was mounted or cued. `cancelledLoadUntil` (Date.now()): a pause
  // ended the first load; what that load still tells until then is the app's and is paused again.
  let target: 'playing' | 'paused' = 'paused';
  let pending: Array<'playing' | 'paused'> = [];
  let reportedState: number = YT_STATE.UNSTARTED;
  let loaded = false;
  let cancelledLoadUntil = 0;
  let status: YouTubePlayerStatus | null = null;
  let rates: number[] = [];
  let durationReported = false;
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let mode: Mode = 'idle';
  let pass: Pass | null = null;
  let pendingStart: ((result: YouTubeStartResult) => void) | null = null;

  const loadApi = (): Promise<void> => {
    if (apiReady || win.YT?.Player) {
      apiReady = true;
      return Promise.resolve();
    }
    apiLoad ??= new Promise<void>((resolve, reject) => {
      const previous = win.onYouTubeIframeAPIReady;
      win.onYouTubeIframeAPIReady = () => {
        apiReady = true;
        previous?.();
        resolve();
      };
      const script = doc.createElement('script');
      script.src = IFRAME_API_URL;
      script.async = true;
      script.addEventListener('error', () => {
        apiLoad = null;
        reject(new Error('The YouTube IFrame API could not be loaded'));
      }, { once: true });
      apiScript = script;
      doc.head.append(script);
    });
    return apiLoad;
  };

  const setStatus = (next: YouTubePlayerStatus) => {
    status = next;
    dependencies.onStatus(next);
  };

  const finishStart = (result: YouTubeStartResult) => {
    const resolve = pendingStart;
    pendingStart = null;
    resolve?.(result);
  };

  const stopPolling = () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const clearReadyTimer = () => {
    if (readyTimer !== null) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
  };

  const teardown = () => {
    generation += 1;
    clearReadyTimer();
    stopPolling();
    finishStart('cancelled');
    mode = 'idle';
    pass = null;
    player?.destroy();
    player = null;
    api = null;
    target = 'paused';
    pending = [];
    reportedState = YT_STATE.UNSTARTED;
    loaded = false;
    cancelledLoadUntil = 0;
    rates = [];
  };

  // The media area shows why in place of the player: the player goes, and nothing it reports later counts.
  const fail = (failure: Exclude<YouTubePlayerStatus, 'loading' | 'ready'>) => {
    teardown();
    host?.replaceChildren();
    setStatus(failure);
  };

  // Buffering counts as playing (redesign §7 R2-1). PLAYING, PAUSED, CUED and ENDED are settled states; BUFFERING and
  // UNSTARTED are on the way to one.
  const isPlayingState = (state: number) => state === YT_STATE.PLAYING || state === YT_STATE.BUFFERING;
  const isSettled = (state: number) => state !== YT_STATE.BUFFERING && state !== YT_STATE.UNSTARTED;
  const settles = (state: number, wanted: 'playing' | 'paused') => (wanted === 'playing'
    ? state === YT_STATE.PLAYING
    : state === YT_STATE.PAUSED || state === YT_STATE.CUED || state === YT_STATE.ENDED);
  const loadCancelled = () => Date.now() < cancelledLoadUntil;
  // Whether the video plays, or will once what the app asked arrives.
  const headsToPlaying = () => (pending.length > 0 ? pending.at(-1) === 'playing' : !loadCancelled() && isPlayingState(reportedState));

  // The app asks the video to play. Returns whether a play is to be sent: not when the video plays or will.
  const aimPlaying = (): boolean => {
    target = 'playing';
    if (headsToPlaying()) {
      return false;
    }
    cancelledLoadUntil = 0;
    pending.push('playing');
    return true;
  };

  // The app asks the video to pause. Returns whether a pause is to be sent: not when the video is stopped or a pause
  // is on the way. A pause during the first load ends the load with nothing told, so it is sent and awaits no answer.
  const aimPaused = (): boolean => {
    target = 'paused';
    if (!headsToPlaying()) {
      return false;
    }
    if (!loaded && pending.at(-1) === 'playing') {
      pending.pop();
      cancelledLoadUntil = Date.now() + CANCELLED_LOAD_MS;
      return true;
    }
    pending.push('paused');
    return true;
  };

  // The app pauses the video: at the pass end, for a rest, a pause or a stop. Before the player is ready there is
  // nothing to pause.
  const pauseVideo = () => {
    if (api && aimPaused()) {
      api.pauseVideo();
    }
  };

  const reportDuration = () => {
    const durationSec = api?.getDuration() ?? 0;
    if (!durationReported && Number.isFinite(durationSec) && durationSec > 0) {
      durationReported = true;
      dependencies.onDuration(durationSec);
    }
  };

  const endPass = () => {
    const ended = pass;
    stopPolling();
    mode = 'resting';
    pass = null;
    pauseVideo();
    ended?.onEnded();
  };

  // A starting pass sounds once its video moves, also where no PLAYING answers the app's play: the player tells
  // nothing for a play of a video that already plays, and may tell nothing for a seek of it.
  const movesWhileStarting = (starting: Pass, timeSec: number): boolean => {
    const rose = starting.startingReadSec !== null && timeSec > starting.startingReadSec;
    starting.startingReadSec = timeSec;
    starting.startingRises = rose ? starting.startingRises + 1 : 0;
    if (starting.startingRises < MOVING_READS) {
      return false;
    }
    mode = 'playing';
    finishStart('started');
    return true;
  };

  const poll = () => {
    if (!api || !pass || (mode !== 'playing' && mode !== 'starting')) {
      return;
    }
    reportDuration();
    const timeSec = api.getCurrentTime();
    if (!pass.settled) {
      // Just after a seek the player may still tell the old time: it never ends a pass.
      if (timeSec < pass.startSec - SEEK_SETTLE_SEC || (pass.endSec !== null && timeSec >= pass.endSec)) {
        return;
      }
      pass.settled = true;
    }
    if (mode === 'starting' && !movesWhileStarting(pass, timeSec)) {
      return;
    }
    if (pass.endSec !== null && timeSec >= pass.endSec) {
      endPass();
    }
  };

  const startPolling = () => {
    stopPolling();
    pollTimer = setInterval(poll, POLL_INTERVAL_MS);
  };

  const rateFor = (tempoRate: number) => (rates.some((rate) => Math.abs(rate - tempoRate) < 1e-6) ? tempoRate : 1);

  // Starts the requested pass once the player is ready: the tempo, a seek to A, and play.
  const beginPass = () => {
    if (!api || !pass) {
      return;
    }
    pass.begun = true;
    api.setPlaybackRate(rateFor(pass.tempoRate));
    api.seekTo(pass.startSec, true);
    aimPlaying();
    // Sent also to a playing video (no answer comes): the seek alone would not play a stopped one.
    api.playVideo();
    startPolling();
  };

  const playingVideoId = (): string | null => {
    const url = api?.getVideoUrl() ?? '';
    const match = /[?&]v=([^&#]+)/.exec(url);
    return match ? match[1] : null;
  };

  // Another video plays than the one the app shows (an end screen or a link in the player): it goes back to the
  // song's video at the time it was at, and a running pass pauses as if the student had paused it.
  const restoreVideo = (): boolean => {
    const playing = playingVideoId();
    if (!api || videoId === null || playing === null || playing === videoId) {
      return false;
    }
    const startSeconds = pass?.startSec ?? 0;
    // The cue stops the video (UNSTARTED, then CUED) and loads it again.
    target = 'paused';
    pending = ['paused'];
    cancelledLoadUntil = 0;
    loaded = false;
    api.cueVideoById({ videoId, startSeconds });
    if (pass) {
      pass.settled = false;
    }
    if (mode === 'playing' || mode === 'starting') {
      dependencies.onStudentPause();
    }
    return true;
  };

  // Whether a told state is the app's: it answers the oldest call it settles (the calls before it the player passed
  // over), or is on the way while a call is, or comes of a first load a pause just ended. Any other settled state is
  // the student's (or the player's own), and the calls it went past are void.
  const tellsApp = (state: number): boolean => {
    const answered = pending.findIndex((wanted) => settles(state, wanted));
    if (answered >= 0) {
      pending.splice(0, answered + 1);
      return true;
    }
    if (loadCancelled() && isPlayingState(state)) {
      return true;
    }
    if (!isSettled(state)) {
      return pending.length > 0;
    }
    pending = [];
    return false;
  };

  const onStateChange = (state: number) => {
    reportedState = state;
    if (state === YT_STATE.PLAYING) {
      loaded = true;
    }
    // Only a video that moves is checked: the CUED of the app's own cue may still tell the video before it.
    if (isPlayingState(state) && restoreVideo()) {
      return;
    }
    const fromApp = tellsApp(state);
    if (isSettled(state) && !isPlayingState(state)) {
      cancelledLoadUntil = 0;
    }
    if (isPlayingState(state)) {
      if (state === YT_STATE.PLAYING) {
        reportDuration();
      }
      if (target === 'playing') {
        if (state === YT_STATE.PLAYING && mode === 'starting') {
          mode = 'playing';
          finishStart('started');
        }
        return;
      }
      if (fromApp) {
        // The app wants it paused. A first load a pause ended that plays all the same is paused again; otherwise the
        // app's pause is already on the way. A video that never played tells nothing for that pause (it ends the load
        // as the first did), one that played answers it.
        if (pending.length === 0 && api) {
          if (loaded) {
            pending.push('paused');
          }
          api.pauseVideo();
        }
        return;
      }
      // The student's tap plays the video, buffering first or not.
      if (mode === 'paused') {
        if (!dependencies.onStudentPlay()) {
          pauseVideo();
        }
      } else if (mode === 'resting' || mode === 'idle') {
        // A tap on the video during a rest, or with no run, does not play it: the rest goes on.
        pauseVideo();
      }
      return;
    }
    if (state === YT_STATE.PAUSED && target === 'playing' && !fromApp && (mode === 'playing' || mode === 'starting')) {
      dependencies.onStudentPause();
      return;
    }
    if (state === YT_STATE.ENDED && (mode === 'playing' || mode === 'starting') && pass?.settled !== false) {
      endPass();
    }
  };

  const createPlayer = (own: number) => {
    const Player = win.YT?.Player;
    if (!Player || !host || videoId === null) {
      fail('unreachable');
      return;
    }
    const iframe = doc.createElement('iframe');
    iframe.src = youtubeEmbedUrl(videoId, dependencies.origin);
    // The page sends no referrer; the embed needs the app's origin as one (no Error 153).
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.setAttribute('allow', 'autoplay; encrypted-media');
    iframe.title = title;
    iframe.dataset.youtubePlayer = '';
    host.replaceChildren(iframe);
    player = new Player(iframe, {
      events: {
        onReady: () => {
          if (own !== generation || !player) {
            return;
          }
          clearReadyTimer();
          api = player;
          rates = api.getAvailablePlaybackRates()
            .filter((rate) => rate >= MIN_RATE && rate <= MAX_RATE)
            .sort((left, right) => left - right);
          if (!rates.includes(1)) {
            rates.push(1);
          }
          setStatus('ready');
          if (mode === 'starting') {
            beginPass();
          }
        },
        onStateChange: (event) => {
          if (own === generation) {
            onStateChange(event.data);
          }
        },
        onError: (event) => {
          if (own !== generation) {
            return;
          }
          const code = event.data;
          fail(code === 101 || code === 150 ? 'blocked' : code === 100 ? 'removed' : 'failed');
        }
      }
    });
  };

  const start = () => {
    const own = ++generation;
    durationReported = false;
    rates = [];
    setStatus('loading');
    readyTimer = setTimeout(() => {
      if (own === generation) {
        fail(apiReady ? 'failed' : 'unreachable');
      }
    }, YOUTUBE_READY_TIMEOUT_MS);
    loadApi().then(
      () => {
        if (own === generation) {
          createPlayer(own);
        }
      },
      () => {
        if (own === generation) {
          fail('unreachable');
        }
      }
    );
  };

  return {
    mount: (nextHost, nextVideoId, frameTitle) => {
      teardown();
      host?.replaceChildren();
      host = nextHost;
      videoId = nextVideoId;
      title = frameTitle;
      start();
    },
    unmount: () => {
      teardown();
      host?.replaceChildren();
      host = null;
      videoId = null;
      status = null;
    },
    retry: () => {
      if (!host || videoId === null) {
        return;
      }
      teardown();
      if (!apiReady) {
        // A half-loaded API does not load its player script again while its namespace is there.
        apiScript?.remove();
        apiScript = null;
        apiLoad = null;
        win.YT = undefined;
      }
      start();
    },
    play: (request) => {
      finishStart('cancelled');
      if (status !== 'loading' && status !== 'ready') {
        return Promise.reject(new Error('The YouTube video cannot be played'));
      }
      pass = {
        startSec: request.segment?.startSec ?? 0,
        endSec: request.segment?.endSec ?? null,
        tempoRate: request.tempoRate,
        onEnded: request.onEnded,
        settled: false,
        begun: false,
        startingReadSec: null,
        startingRises: 0
      };
      mode = 'starting';
      const started = new Promise<YouTubeStartResult>((resolve) => {
        pendingStart = resolve;
      });
      beginPass();
      return started;
    },
    pause: () => {
      if (mode !== 'playing' && mode !== 'starting') {
        return;
      }
      mode = 'paused';
      stopPolling();
      finishStart('cancelled');
      pauseVideo();
    },
    resume: () => {
      if (mode !== 'paused' || !pass) {
        return Promise.resolve('cancelled');
      }
      mode = 'starting';
      const started = new Promise<YouTubeStartResult>((resolve) => {
        pendingStart = resolve;
      });
      if (!api) {
        // Paused before the player was ready: the pass begins once it is.
        return started;
      }
      if (!pass.begun) {
        // Paused before the player was ready, resumed after: the pass begins now.
        beginPass();
        return started;
      }
      pass.startingReadSec = null;
      startPolling();
      if (!pass.settled) {
        api.seekTo(pass.startSec, true);
      }
      if (aimPlaying()) {
        api.playVideo();
      } else if (pending.length === 0) {
        // The student's tap already plays it.
        mode = 'playing';
        finishStart('started');
      }
      // Otherwise a play of the app is already on the way: its PLAYING starts the pass.
      return started;
    },
    stop: () => {
      finishStart('cancelled');
      stopPolling();
      mode = 'idle';
      pass = null;
      pauseVideo();
    },
    get status() {
      return status;
    },
    get playbackPositionSec() {
      if (!api || mode !== 'playing' || !pass?.settled) {
        return null;
      }
      return api.getCurrentTime();
    },
    get playbackRates() {
      return rates;
    }
  };
}
