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
  /**
   * Shows the first pass of a song run the student just started with its total passes. A repeat change mid-run
   * counts from the next pass boundary: the rest before the next pass and that pass show the repeat count set then.
   */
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
 * clears it as the run ends (redesign §9.5). Its waiting and progress notices are marked as such, so the
 * Practice view withdraws them when playback stops (redesign §5-1 S4a); a completion message is no such notice.
 */
export function createPracticeProgressPresenter(dependencies: PracticeProgressPresenterDependencies): PracticeProgressPresenter {
  const { view } = dependencies;
  let activeSongTotalPasses: number | null = null;
  const message = (key: PracticeRuntimeMessageKey, parameters?: PracticeRuntimeMessageParameters) =>
    view.setPracticeMessage(practiceRuntimeMessage(dependencies.locale(), key, parameters));
  const progressNotice = (key: PracticeRuntimeMessageKey, parameters?: PracticeRuntimeMessageParameters) =>
    view.setPracticeMessage(practiceRuntimeMessage(dependencies.locale(), key, parameters), true);
  // The session plays the pass a rest already in progress leads to even when the repeat count was lowered below it
  // during that rest, and then completes, so that pass is the last one.
  const songTotalPasses = (pass: number) => Math.max(pass, dependencies.templateLoopCount() ?? activeSongTotalPasses ?? pass);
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
          view.setPracticePass(event.pass, songTotalPasses(event.pass));
          progressNotice('playing', { pass: event.pass });
          return;
        case 'preparing-shift':
          // Tempo-only renders also emit this event with a zero shift; the
          // catalog message describes a key change, so keep the play message.
          if (event.semitoneShift !== 0) {
            progressNotice('preparing-shift', { semitoneShift: event.semitoneShift });
          }
          return;
        case 'playback-started':
          progressNotice('playing', { pass: event.pass });
          return;
        case 'playback-failed':
          view.setRestCountdown(null);
          view.setPlaybackState('idle');
          returnToFirstPass();
          return;
        case 'playback-interrupted':
          view.setPlaybackState('paused');
          progressNotice('interrupted');
          return;
        case 'playback-backgrounded':
          view.setPlaybackState('paused');
          progressNotice('backgrounded');
          return;
        case 'rest':
          // The rest follows the pass before the next one and begins the next pass boundary.
          view.setPracticePass(event.nextPass - 1, songTotalPasses(event.nextPass));
          view.setRestCountdown({ nextPass: event.nextPass, remainingMs: event.durationMs, totalMs: event.durationMs });
          progressNotice('rest', { nextPass: event.nextPass });
          return;
        case 'rest-resumed':
          progressNotice('rest', { nextPass: event.nextPass });
          return;
        case 'rest-progress':
          view.setRestCountdown({ nextPass: event.nextPass, remainingMs: event.remainingMs, totalMs: event.totalMs });
          return;
        case 'paused':
          progressNotice('paused');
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
        progressNotice(event.type);
      }
    }
  };
}
