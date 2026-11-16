import { guideEventsOf, type ReferencePitchEvent } from '../practice/reference-pitch';
import { guideNotesOfTake, guideOffer, type ReviewTake, type TakeReview } from '../practice/take-review';

// redesign-2026-11.md §6 R3-5: the button that makes a take the guide reference of its section. One state per surface that
// shows it (the result of a take, and the comparison); the state lives only while that surface shows the take.
export type GuideSurface = 'review' | 'compare';
export type GuidePhase = 'idle' | 'saving' | 'confirm' | 'saved' | 'failed';

/** What a surface shows: the button (in a phase) or the line that no note was held long enough. */
export interface GuideView {
  offer: 'button' | 'no-notes';
  phase: GuidePhase;
}

export interface TakeGuideControllerDeps {
  /** Puts the guide into the song's reference; 'needs-confirm' leaves a section that holds a note as it is; a rejection saved nothing. */
  save(templateId: string, section: { startSec: number; endSec: number }, guide: ReferencePitchEvent[], confirmed: boolean): Promise<'saved' | 'needs-confirm'>;
  /** The state a surface shows changed. */
  onChange(surface: GuideSurface): void;
}

export interface TakeGuideController {
  /** Starts a surface for a take; a null take (the song is gone) or a take with no offer shows nothing. */
  begin(surface: GuideSurface, take: ReviewTake | null, review: TakeReview | null): void;
  /** Forgets the surface's state; an answer still on its way changes nothing. */
  end(surface: GuideSurface): void;
  view(surface: GuideSurface): GuideView | null;
  /** The press on the button. */
  press(surface: GuideSurface): void;
  confirm(surface: GuideSurface): void;
  cancel(surface: GuideSurface): void;
  /** The surface whose question is open (the comparison first), or null. */
  dialogSurface(): GuideSurface | null;
  /** Closes the open question like its cancel button; false when none is open. */
  closeDialog(): boolean;
}

interface SurfaceState {
  take: ReviewTake & { templateId: string; take: ReviewTake['take'] & { section: { startSec: number; endSec: number } } };
  offer: 'button' | 'no-notes';
  phase: GuidePhase;
}

export function createTakeGuideController(deps: TakeGuideControllerDeps): TakeGuideController {
  const states = new Map<GuideSurface, SurfaceState>();

  const save = async (surface: GuideSurface, state: SurfaceState, confirmed: boolean): Promise<void> => {
    state.phase = 'saving';
    deps.onChange(surface);
    const { section } = state.take.take;
    const guide = guideEventsOf(guideNotesOfTake(state.take), section);
    let answer: 'saved' | 'needs-confirm' | null;
    try {
      answer = await deps.save(state.take.templateId, section, guide, confirmed);
    } catch {
      // The failure line is the answer to a write that did not happen; the phase says so and the button stays.
      answer = null;
    }
    if (states.get(surface) !== state) {
      return;
    }
    state.phase = answer === 'saved' ? 'saved' : answer === 'needs-confirm' ? 'confirm' : 'failed';
    deps.onChange(surface);
  };

  const dialogSurface = (): GuideSurface | null => {
    for (const surface of ['compare', 'review'] as const) {
      if (states.get(surface)?.phase === 'confirm') {
        return surface;
      }
    }
    return null;
  };

  const cancel = (surface: GuideSurface) => {
    const state = states.get(surface);
    if (state?.phase === 'confirm') {
      state.phase = 'idle';
      deps.onChange(surface);
    }
  };

  return {
    begin(surface, take, review) {
      states.delete(surface);
      const section = take?.take.section;
      if (!take || !review || take.templateId === null || !section) {
        return;
      }
      const offer = guideOffer(take, review);
      if (offer === 'none') {
        return;
      }
      states.set(surface, { take: { ...take, templateId: take.templateId, take: { ...take.take, section } }, offer, phase: 'idle' });
    },
    end(surface) {
      states.delete(surface);
    },
    view(surface) {
      const state = states.get(surface);
      return state ? { offer: state.offer, phase: state.phase } : null;
    },
    press(surface) {
      const state = states.get(surface);
      if (state?.offer === 'button' && (state.phase === 'idle' || state.phase === 'failed')) {
        void save(surface, state, false);
      }
    },
    confirm(surface) {
      const state = states.get(surface);
      if (state?.phase === 'confirm') {
        void save(surface, state, true);
      }
    },
    cancel,
    dialogSurface,
    closeDialog() {
      const surface = dialogSurface();
      if (surface === null) {
        return false;
      }
      cancel(surface);
      return true;
    }
  };
}
