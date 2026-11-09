import type { PracticeProgressEvent } from '../app-runtime';
import type { WarmupProgressEvent } from '../audio/warmup-engine';
import {
  practiceRuntimeMessage,
  type AppLocale,
  type PracticeRuntimeMessageKey,
  type PracticeRuntimeMessageParameters
} from '../i18n/catalog';
import type { LocalPracticeApp } from '../ui/app';

export type PracticeProgressView = Pick<
  LocalPracticeApp,
  'setPlaybackState' | 'setPracticeMessage' | 'setPracticePass' | 'setReferenceSemitoneShift' | 'setRestCountdown' | 'setWarmupTargetNote' | 'setWarmupRunActive'
>;

export interface PracticeProgressPresenterDependencies {
  view: PracticeProgressView;
  locale: () => AppLocale;
  activeSemitoneShift: () => number;
  /** The tempo the song session plays at now (not a queued one), for the lane's upcoming reference. */
  activeTempoRate: () => number;
  templateLoopCount: () => number | null;
}

export interface PracticeProgressPresenter {
  /** Snapshots the total passes of a song run the student just started. */
  beginSongRun(totalPasses: number): void;
  endSongRun(): void;
  handleSessionEvent(event: PracticeProgressEvent): void;
  handleWarmupEvent(event: WarmupProgressEvent): void;
}

/**
 * Maps structured song-session and warm-up progress to the Practice view.
 * Song events that end, interrupt or background playback (playback-failed,
 * complete, playback-interrupted, playback-backgrounded) always set the
 * transport. The warm-up transport is a static Play button: a warm-up
 * completion leaves the playback state alone, and a warm-up interruption or
 * background stop only resets it to idle and shows its message. A warm-up
 * pass start marks its run active and every other warm-up event ends it. The
 * warm-up target note is left to the practice wiring, which judges it and
 * clears it as the run ends (redesign §9.5).
 */
export function createPracticeProgressPresenter(dependencies: PracticeProgressPresenterDependencies): PracticeProgressPresenter {
  const { view } = dependencies;
  let activeSongTotalPasses: number | null = null;
  const message = (key: PracticeRuntimeMessageKey, parameters?: PracticeRuntimeMessageParameters) =>
    view.setPracticeMessage(practiceRuntimeMessage(dependencies.locale(), key, parameters));
  const returnToFirstPass = () => {
    activeSongTotalPasses = null;
    view.setPracticePass(1);
  };

  return {
    beginSongRun: (totalPasses) => {
      activeSongTotalPasses = totalPasses;
      view.setPracticePass(1, totalPasses);
    },
    endSongRun: () => {
      activeSongTotalPasses = null;
    },
    handleSessionEvent: (event) => {
      switch (event.type) {
        case 'play':
          view.setRestCountdown(null);
          view.setReferenceSemitoneShift(dependencies.activeSemitoneShift(), dependencies.activeTempoRate());
          view.setPracticePass(event.pass, activeSongTotalPasses ?? dependencies.templateLoopCount() ?? event.pass);
          message('playing', { pass: event.pass });
          return;
        case 'preparing-shift':
          // Tempo-only renders also emit this event with a zero shift; the
          // catalog message describes a key change, so keep the play message.
          if (event.semitoneShift !== 0) {
            message('preparing-shift', { semitoneShift: event.semitoneShift });
          }
          return;
        case 'playback-started':
          message('playing', { pass: event.pass });
          return;
        case 'playback-failed':
          view.setRestCountdown(null);
          view.setPlaybackState('idle');
          returnToFirstPass();
          return;
        case 'playback-interrupted':
          view.setPlaybackState('paused');
          message('interrupted');
          return;
        case 'playback-backgrounded':
          view.setPlaybackState('paused');
          message('backgrounded');
          return;
        case 'rest':
          view.setRestCountdown({ nextPass: event.nextPass, remainingMs: event.durationMs, totalMs: event.durationMs });
          message('rest', { nextPass: event.nextPass });
          return;
        case 'rest-resumed':
          message('rest', { nextPass: event.nextPass });
          return;
        case 'rest-progress':
          view.setRestCountdown({ nextPass: event.nextPass, remainingMs: event.remainingMs, totalMs: event.totalMs });
          return;
        case 'paused':
          message('paused');
          return;
        case 'complete':
          view.setRestCountdown(null);
          view.setPlaybackState('idle');
          message('complete');
          returnToFirstPass();
          return;
      }
    },
    handleWarmupEvent: (event) => {
      if (event.type === 'pass-start') {
        view.setWarmupRunActive(true);
        view.setPracticePass(event.pass, event.totalPasses);
        return;
      }
      view.setWarmupRunActive(false);
      view.setPracticePass(1);
      if (event.type === 'interrupted' || event.type === 'backgrounded') {
        view.setPlaybackState('idle');
        message(event.type);
      }
    }
  };
}
