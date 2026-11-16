import type { SavedSection } from '../domain/sections';
import type { AppLocale } from '../i18n/catalog';
import {
  compareDefault,
  compareTakes,
  pickPreviousTake,
  reviewTake,
  sectionNameFor,
  takeOrdinal,
  type OffSpot,
  type ReviewTake,
  type TakeReview
} from '../practice/take-review';
import { reviewAudioStartSec, reviewSourceSecAt } from '../practice/take-review-playback';
import { takeOf, type LocalRecording, type TakeInfo } from '../storage/local-store';
import type { NoteNotation } from './note-notation';
import type { TakeReviewModel } from './take-review-sheet';

/** The part of an audio element that plays the take; an HTMLAudioElement is one. */
export interface ReviewAudio {
  currentTime: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: 'ended' | 'error', listener: () => void): void;
  removeEventListener(type: 'ended' | 'error', listener: () => void): void;
}

export interface TakeReviewControllerDeps {
  createAudio(url: string): ReviewAudio;
  /** An address the audio can play, or null when none can be made. */
  createObjectUrl(blob: Blob): string | null;
  revokeObjectUrl(url: string): void;
  /** Asks for a call before the next paint and answers an id that cancels it. */
  requestFrame(callback: () => void): number;
  cancelFrame(id: number): void;
  /** The state the markup shows changed: the sheet or screen draws again. */
  onChange(): void;
  /** The playhead moved (a song time) or stopped (null); it moves without a redraw. */
  onPlayhead(sourceSec: number | null): void;
  /** The take being reviewed is gone: closed, or replaced by another one. */
  onClosed?(): void;
}

/** What the app hands over when a section take is to be reviewed. */
export interface TakeReviewSource {
  recording: LocalRecording;
  /** The section takes of the song, this one included or not; null when they could not be read. */
  songTakes: readonly ReviewTake[] | null;
  /** The saved sections of the song, for the name of the section the take was sung on. */
  sections: readonly SavedSection[];
}

interface OpenReview {
  input: ReviewTake;
  recording: LocalRecording;
  take: TakeInfo & { section: { startSec: number; endSec: number } };
  review: TakeReview;
  ordinal: number | null;
  comparison: TakeReviewModel['comparison'];
  canCompare: boolean;
  songTakes: readonly ReviewTake[] | null;
  sections: readonly SavedSection[];
  sectionName: string | null;
  selectedSpot: number;
  playingSpot: number | null;
  playheadSec: number | null;
  detailsOpen: boolean;
  audio: ReviewAudio | null;
  objectUrl: string | null;
  frameId: number | null;
  stopOnEnd: (() => void) | null;
}

export interface TakeReviewController {
  /** Reviews a section take; false (and nothing open) for any other recording. Another take that was open is closed. */
  open(source: TakeReviewSource): boolean;
  /** Stops the audio, gives its address back and forgets the take. */
  close(): void;
  readonly isOpen: boolean;
  /** The take being reviewed, as the app keeps it. */
  readonly current: {
    /** The take as the review reads it, and its review. */
    input: ReviewTake;
    review: TakeReview;
    recording: LocalRecording;
    section: { startSec: number; endSec: number };
    take: TakeInfo;
    spots: readonly OffSpot[];
    selectedSpot: number;
    /** The section takes of the song as they were read; null when they could not be. */
    songTakes: readonly ReviewTake[] | null;
    sections: readonly SavedSection[];
  } | null;
  /** What the markup shows now; null when no take is open. */
  model(locale: AppLocale, notation: NoteNotation, actions: boolean): TakeReviewModel | null;
  selectSpot(index: number): void;
  setDetailsOpen(open: boolean): void;
  /** Plays the take from a spot, moves to it when another one plays, or stops when this one plays. */
  togglePlay(index: number): void;
  stop(): void;
}

export function createTakeReviewController(deps: TakeReviewControllerDeps): TakeReviewController {
  let state: OpenReview | null = null;

  const stopSilently = (open: OpenReview): boolean => {
    const wasPlaying = open.playingSpot !== null;
    if (open.frameId !== null) {
      deps.cancelFrame(open.frameId);
      open.frameId = null;
    }
    if (wasPlaying) {
      open.audio?.pause();
    }
    open.playingSpot = null;
    open.playheadSec = null;
    return wasPlaying;
  };

  const stop = () => {
    if (state && stopSilently(state)) {
      deps.onPlayhead(null);
      deps.onChange();
    }
  };

  const release = (open: OpenReview) => {
    deps.onClosed?.();
    stopSilently(open);
    if (open.audio && open.stopOnEnd) {
      open.audio.removeEventListener('ended', open.stopOnEnd);
      open.audio.removeEventListener('error', open.stopOnEnd);
    }
    if (open.objectUrl !== null) {
      deps.revokeObjectUrl(open.objectUrl);
    }
    open.audio = null;
    open.objectUrl = null;
    open.stopOnEnd = null;
  };

  const trackPlayhead = (open: OpenReview) => {
    open.frameId = deps.requestFrame(() => {
      if (state !== open || open.playingSpot === null || !open.audio) {
        return;
      }
      const { startSec, endSec } = open.take.section;
      open.playheadSec = reviewSourceSecAt(open.audio.currentTime, open.take.passStartAudioMs, startSec, endSec, open.take.tempoRate);
      deps.onPlayhead(open.playheadSec);
      trackPlayhead(open);
    });
  };

  const audioOf = (open: OpenReview): ReviewAudio | null => {
    if (open.audio) {
      return open.audio;
    }
    const url = deps.createObjectUrl(open.recording.blob);
    if (url === null) {
      return null;
    }
    const audio = deps.createAudio(url);
    const stopOnEnd = () => {
      if (state === open) {
        stop();
      }
    };
    audio.addEventListener('ended', stopOnEnd);
    audio.addEventListener('error', stopOnEnd);
    open.audio = audio;
    open.objectUrl = url;
    open.stopOnEnd = stopOnEnd;
    return audio;
  };

  return {
    open(source) {
      const recording = source.recording;
      const take = takeOf(recording);
      if (state) {
        release(state);
        state = null;
      }
      if (take.mode !== 'section' || take.section === null) {
        return false;
      }
      const current: ReviewTake = { id: recording.id, createdAt: recording.createdAt, templateId: recording.templateId, take, pitchSamples: recording.pitchSamples };
      const review = reviewTake(current);
      const previous = source.songTakes ? pickPreviousTake(current, source.songTakes) : null;
      state = {
        input: current,
        recording,
        take: { ...take, section: take.section },
        review,
        ordinal: source.songTakes ? takeOrdinal(current, source.songTakes) : null,
        comparison: previous ? compareTakes(review, reviewTake(previous)) : null,
        songTakes: source.songTakes,
        sections: source.sections,
        canCompare: !review.shortVoice && source.songTakes !== null && compareDefault(current, source.songTakes) !== null,
        sectionName: sectionNameFor(source.sections, take.section),
        selectedSpot: 0,
        playingSpot: null,
        playheadSec: null,
        detailsOpen: false,
        audio: null,
        objectUrl: null,
        frameId: null,
        stopOnEnd: null
      };
      return true;
    },
    close() {
      if (state) {
        release(state);
        state = null;
      }
    },
    get isOpen() {
      return state !== null;
    },
    get current() {
      return state
        ? { input: state.input, review: state.review, recording: state.recording, section: state.take.section, take: state.take, spots: state.review.spots, selectedSpot: state.selectedSpot, songTakes: state.songTakes, sections: state.sections }
        : null;
    },
    model(locale, notation, actions) {
      if (!state) {
        return null;
      }
      return {
        locale,
        notation,
        review: state.review,
        section: state.take.section,
        sectionName: state.sectionName,
        ordinal: state.ordinal,
        comparison: state.comparison,
        selectedSpot: state.selectedSpot,
        playingSpot: state.playingSpot,
        playheadSec: state.playheadSec,
        canPlay: state.take.passStartAudioMs !== null,
        actions,
        canCompare: state.canCompare,
        detailsOpen: state.detailsOpen
      };
    },
    selectSpot(index) {
      if (state && index >= 0 && index < state.review.spots.length) {
        state.selectedSpot = index;
      }
    },
    setDetailsOpen(open) {
      if (state) {
        state.detailsOpen = open;
      }
    },
    togglePlay(index) {
      const open = state;
      const spot = open?.review.spots[index];
      if (!open || !spot) {
        return;
      }
      if (open.playingSpot === index) {
        stop();
        return;
      }
      const startSec = reviewAudioStartSec({
        passStartAudioMs: open.take.passStartAudioMs,
        sectionStartSec: open.take.section.startSec,
        spotSec: spot.startSec,
        tempoRate: open.take.tempoRate
      });
      const audio = startSec === null ? null : audioOf(open);
      if (startSec === null || !audio) {
        return;
      }
      const alreadyPlaying = open.playingSpot !== null;
      audio.currentTime = startSec;
      open.playingSpot = index;
      if (!alreadyPlaying) {
        audio.play().catch(() => {
          if (state === open && open.playingSpot === index) {
            stop();
          }
        });
        trackPlayhead(open);
      }
      deps.onChange();
    },
    stop
  };
}
