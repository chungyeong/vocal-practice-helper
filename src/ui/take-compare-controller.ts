import type { SavedSection } from '../domain/sections';
import type { AppLocale } from '../i18n/catalog';
import { compareCard, changeLines, compareGraph, thenChoices, type ChangeLine, type CompareCard, type CompareGraph } from '../practice/take-compare';
import { compareAudioSec, reviewSourceSecAt } from '../practice/take-review-playback';
import { compareDefault, sectionNameFor, type ReviewTake } from '../practice/take-review';
import { takeOf, type LocalRecording } from '../storage/local-store';
import type { NoteNotation } from './note-notation';
import type { GuideView } from './take-guide-controller';
import type { ReviewAudio } from './take-review-controller';

// redesign-2026-11.md §6 R3-3: the comparison of two takes of one section (S6): both curves on one time axis, one
// listening mode of three, and the lines of what changed. Each take's audio is read only when it is first played.
const END_EPSILON_SEC = 1e-6;

export type CompareListen = 'now' | 'then' | 'alternate';
type Side = 'now' | 'then';

export interface TakeCompareModel {
  locale: AppLocale;
  notation: NoteNotation;
  songName: string;
  sectionName: string | null;
  section: { startSec: number; endSec: number };
  semitones: number;
  now: CompareCard;
  then: CompareCard;
  /** The earlier takes the "then" card can be changed to, newest first. */
  thenChoices: CompareCard[];
  picking: boolean;
  changes: ChangeLine[];
  graph: CompareGraph;
  listen: CompareListen;
  playing: boolean;
  repeat: boolean;
  /** The song time of the play position line; the section start while nothing has played. */
  playheadSec: number;
  /** Which take is heard now, or was last. */
  heard: Side | null;
  /** The audio of a take could not be read or played. */
  failed: boolean;
  /** The button that makes this take the guide reference of its section (redesign §6 R3-5); null shows none. */
  guide?: GuideView | null;
}

export interface TakeCompareControllerDeps {
  createAudio(url: string): ReviewAudio;
  createObjectUrl(blob: Blob): string | null;
  revokeObjectUrl(url: string): void;
  requestFrame(callback: () => void): number;
  cancelFrame(id: number): void;
  /** The state the markup shows changed. */
  onChange(): void;
  /** The play position moved (a song time); it moves without a redraw. */
  onPlayhead(sourceSec: number): void;
  /** Reads a stored recording with its audio; null when it is gone. */
  readTakeAudio(recordingId: string): Promise<LocalRecording | null>;
  /** The comparison closed. */
  onClosed?(): void;
}

export interface TakeCompareSource {
  /** The take being reviewed with its stored recording (its audio is already in hand). */
  recording: LocalRecording;
  /** The section takes of the song, this one included or not. */
  songTakes: readonly ReviewTake[];
  songName: string;
  sections: readonly SavedSection[];
}

export interface TakeCompareController {
  /** Opens the comparison with the take the last-take comparison uses; false when there is none to compare with. */
  open(source: TakeCompareSource): boolean;
  close(): void;
  readonly isOpen: boolean;
  model(locale: AppLocale, notation: NoteNotation): TakeCompareModel | null;
  setListen(listen: CompareListen): void;
  togglePlay(): void;
  restart(): void;
  toggleRepeat(): void;
  /** Moves the play position to a song time inside the section. */
  seek(sourceSec: number): void;
  setPicking(picking: boolean): void;
  pickThen(takeId: string): void;
  /** Pauses the audio; the screen stays. */
  stop(): void;
}

interface SideState {
  take: ReviewTake;
  recording: LocalRecording | null;
  audio: ReviewAudio | null;
  objectUrl: string | null;
  onEnd: (() => void) | null;
  onError: (() => void) | null;
}

interface OpenCompare {
  now: SideState;
  then: SideState;
  songTakes: readonly ReviewTake[];
  songName: string;
  sections: readonly SavedSection[];
  section: { startSec: number; endSec: number };
  nowCard: CompareCard;
  thenCard: CompareCard;
  choices: CompareCard[];
  changes: ChangeLine[];
  graph: CompareGraph;
  listen: CompareListen;
  playing: boolean;
  repeat: boolean;
  picking: boolean;
  heard: Side | null;
  positionSec: number;
  failed: boolean;
  frameId: number | null;
  /** Counts every start and stop, so a late answer of an older start is ignored. */
  token: number;
}

export function createTakeCompareController(deps: TakeCompareControllerDeps): TakeCompareController {
  let state: OpenCompare | null = null;

  const cancelFrame = (open: OpenCompare) => {
    if (open.frameId !== null) {
      deps.cancelFrame(open.frameId);
      open.frameId = null;
    }
  };

  const pauseAll = (open: OpenCompare) => {
    cancelFrame(open);
    open.now.audio?.pause();
    open.then.audio?.pause();
  };

  const halt = (open: OpenCompare) => {
    open.token += 1;
    open.playing = false;
    pauseAll(open);
  };

  const releaseSide = (side: SideState) => {
    if (side.audio && side.onEnd && side.onError) {
      side.audio.removeEventListener('ended', side.onEnd);
      side.audio.removeEventListener('error', side.onError);
    }
    if (side.objectUrl !== null) {
      deps.revokeObjectUrl(side.objectUrl);
    }
    side.audio = null;
    side.objectUrl = null;
    side.onEnd = null;
    side.onError = null;
  };

  const sideOf = (open: OpenCompare, which: Side): SideState => (which === 'now' ? open.now : open.then);

  const firstSide = (open: OpenCompare): Side => (open.listen === 'then' ? 'then' : 'now');

  const attachAudio = (open: OpenCompare, side: SideState, which: Side, recording: LocalRecording): ReviewAudio | null => {
    const url = deps.createObjectUrl(recording.blob);
    if (url === null) {
      return null;
    }
    const audio = deps.createAudio(url);
    side.recording = recording;
    side.audio = audio;
    side.objectUrl = url;
    side.onEnd = () => {
      if (state === open && open.playing && open.heard === which) {
        reachedEnd(open);
      }
    };
    side.onError = () => {
      if (state === open && open.playing && open.heard === which) {
        failPlayback(open);
      }
    };
    audio.addEventListener('ended', side.onEnd);
    audio.addEventListener('error', side.onError);
    return audio;
  };

  /** The audio of a take: the open recording for this take, a read for the earlier one; null when it cannot be had. */
  const audioOf = async (open: OpenCompare, which: Side): Promise<ReviewAudio | null> => {
    const side = sideOf(open, which);
    if (side.audio) {
      return side.audio;
    }
    let recording = side.recording;
    if (!recording) {
      try {
        recording = await deps.readTakeAudio(side.take.id);
      } catch {
        return null;
      }
    }
    // A read that was overtaken by choosing another earlier take belongs to a side that is gone: its result is dropped.
    if (state !== open || sideOf(open, which) !== side || !recording) {
      return null;
    }
    return side.audio ?? attachAudio(open, side, which, recording);
  };

  /** The audio of the heard take could not be played: it stops and the failure notice shows (an error is no end of the section). */
  const failPlayback = (open: OpenCompare) => {
    halt(open);
    open.failed = true;
    deps.onChange();
  };

  /** The section a take was sung on; the placement of its audio uses its own start (SDD 세부 결정 4). */
  const sectionOf = (open: OpenCompare, side: SideState): { startSec: number; endSec: number } => side.take.take.section ?? open.section;

  const track = (open: OpenCompare) => {
    open.frameId = deps.requestFrame(() => {
      const audio = open.heard ? sideOf(open, open.heard).audio : null;
      if (state !== open || !open.playing || !open.heard || !audio) {
        return;
      }
      const side = sideOf(open, open.heard);
      const own = sectionOf(open, side);
      const sec = reviewSourceSecAt(audio.currentTime, side.take.take.passStartAudioMs, own.startSec, own.endSec, side.take.take.tempoRate);
      if (sec !== null) {
        open.positionSec = sec;
        deps.onPlayhead(sec);
      }
      if (sec !== null && sec >= own.endSec - END_EPSILON_SEC) {
        reachedEnd(open);
        return;
      }
      track(open);
    });
  };

  /** Plays one take from a song time. A start that is refused (by the browser, or the audio is gone) leaves it paused there. */
  const startSide = async (open: OpenCompare, which: Side, sourceSec: number) => {
    open.token += 1;
    const token = open.token;
    cancelFrame(open);
    pauseAll(open);
    open.playing = true;
    open.heard = which;
    open.positionSec = sourceSec;
    open.failed = false;
    deps.onChange();
    const audio = await audioOf(open, which);
    if (state !== open || open.token !== token) {
      return;
    }
    const side = sideOf(open, which);
    const at = compareAudioSec({ passStartAudioMs: side.take.take.passStartAudioMs, sectionStartSec: sectionOf(open, side).startSec, sourceSec, tempoRate: side.take.take.tempoRate });
    if (!audio || at === null) {
      open.playing = false;
      open.failed = true;
      deps.onChange();
      return;
    }
    audio.currentTime = at;
    track(open);
    try {
      await audio.play();
    } catch (error) {
      if (state === open && open.token === token) {
        open.playing = false;
        cancelFrame(open);
        audio.pause();
        // A blocked autoplay pauses where it is and ▶ goes on; any other refusal is a playback failure.
        open.failed = !(error instanceof DOMException && error.name === 'NotAllowedError');
        deps.onChange();
      }
    }
  };

  /** The take that is heard reached the end of the section (B or the end of its audio). */
  const reachedEnd = (open: OpenCompare) => {
    const heard = open.heard;
    const start = open.section.startSec;
    const startOf = (which: Side) => sectionOf(open, sideOf(open, which)).startSec;
    if (!heard) {
      return;
    }
    if (open.listen === 'alternate') {
      if (heard === 'now') {
        void startSide(open, 'then', startOf('then'));
        return;
      }
      if (open.repeat) {
        void startSide(open, 'now', startOf('now'));
        return;
      }
    } else if (open.repeat) {
      void startSide(open, heard, startOf(heard));
      return;
    }
    halt(open);
    open.positionSec = start;
    open.heard = null;
    deps.onPlayhead(start);
    deps.onChange();
  };

  const refresh = (open: OpenCompare, then: ReviewTake) => {
    open.then = { take: then, recording: null, audio: null, objectUrl: null, onEnd: null, onError: null };
    open.thenCard = compareCard(then, open.songTakes);
    open.changes = changeLines(open.now.take, then);
    open.graph = compareGraph(open.now.take, then);
  };

  return {
    open(source) {
      if (state) {
        this.close();
      }
      const take = takeOf(source.recording);
      if (take.mode !== 'section' || take.section === null || take.passStartAudioMs === null) {
        return false;
      }
      const now: ReviewTake = { id: source.recording.id, createdAt: source.recording.createdAt, templateId: source.recording.templateId, take, pitchSamples: source.recording.pitchSamples };
      const all = source.songTakes.some((other) => other.id === now.id) ? source.songTakes : [...source.songTakes, now];
      const first = compareDefault(now, all);
      if (!first) {
        return false;
      }
      const open: OpenCompare = {
        now: { take: now, recording: source.recording, audio: null, objectUrl: null, onEnd: null, onError: null },
        then: { take: first, recording: null, audio: null, objectUrl: null, onEnd: null, onError: null },
        songTakes: all,
        songName: source.songName,
        sections: source.sections,
        section: { startSec: take.section.startSec, endSec: take.section.endSec },
        nowCard: compareCard(now, all),
        thenCard: compareCard(first, all),
        choices: thenChoices(now, all),
        changes: changeLines(now, first),
        graph: compareGraph(now, first),
        listen: 'now',
        playing: false,
        repeat: false,
        picking: false,
        heard: null,
        positionSec: take.section.startSec,
        failed: false,
        frameId: null,
        token: 0
      };
      state = open;
      return true;
    },
    close() {
      if (state) {
        halt(state);
        releaseSide(state.now);
        releaseSide(state.then);
        state = null;
        deps.onClosed?.();
      }
    },
    get isOpen() {
      return state !== null;
    },
    model(locale, notation) {
      if (!state) {
        return null;
      }
      const section = state.section;
      return {
        locale,
        notation,
        songName: state.songName,
        sectionName: sectionNameFor(state.sections, section),
        section,
        semitones: state.now.take.take.semitones,
        now: state.nowCard,
        then: state.thenCard,
        thenChoices: state.choices,
        picking: state.picking,
        changes: state.changes,
        graph: state.graph,
        listen: state.listen,
        playing: state.playing,
        repeat: state.repeat,
        playheadSec: state.positionSec,
        heard: state.heard,
        failed: state.failed
      };
    },
    setListen(listen) {
      const open = state;
      if (!open || open.listen === listen) {
        return;
      }
      open.listen = listen;
      if (open.playing && listen !== 'alternate' && open.heard !== listen) {
        void startSide(open, listen, open.positionSec);
        return;
      }
      deps.onChange();
    },
    togglePlay() {
      const open = state;
      if (!open) {
        return;
      }
      if (open.playing) {
        halt(open);
        deps.onChange();
        return;
      }
      const at = open.positionSec >= open.section.endSec - END_EPSILON_SEC ? open.section.startSec : open.positionSec;
      const which = open.heard !== null && open.listen === 'alternate' ? open.heard : firstSide(open);
      void startSide(open, which, at);
    },
    restart() {
      const open = state;
      if (!open) {
        return;
      }
      open.positionSec = open.section.startSec;
      deps.onPlayhead(open.positionSec);
      if (open.playing) {
        void startSide(open, firstSide(open), open.section.startSec);
        return;
      }
      open.heard = null;
      deps.onChange();
    },
    toggleRepeat() {
      if (state) {
        state.repeat = !state.repeat;
        deps.onChange();
      }
    },
    seek(sourceSec) {
      const open = state;
      if (!open || !Number.isFinite(sourceSec)) {
        return;
      }
      const at = Math.min(open.section.endSec, Math.max(open.section.startSec, sourceSec));
      if (open.playing && open.heard) {
        void startSide(open, open.heard, at);
        return;
      }
      open.positionSec = at;
      deps.onPlayhead(at);
      deps.onChange();
    },
    setPicking(picking) {
      if (state && state.picking !== picking) {
        state.picking = picking;
        deps.onChange();
      }
    },
    pickThen(takeId) {
      const open = state;
      const chosen = open?.choices.find((card) => card.takeId === takeId);
      const take = open?.songTakes.find((candidate) => candidate.id === takeId);
      if (!open || !chosen || !take) {
        return;
      }
      halt(open);
      releaseSide(open.then);
      refresh(open, take);
      open.picking = false;
      open.failed = false;
      deps.onChange();
    },
    stop() {
      const open = state;
      if (open && open.playing) {
        halt(open);
        deps.onChange();
      }
    }
  };
}
