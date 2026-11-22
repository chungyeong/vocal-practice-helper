// Redesign 2026-11 §5-3 "큰 현재 음 붙잡기" (owner feedback 18, 2026-11-22): the big current note of Practice and the
// warm-up does not follow every frame. The first note after none shows at once; another note replaces it only once it
// has lasted 0.25 s; an unvoiced gap shorter than 0.5 s keeps what is shown. The lane curve, the verdict and the
// recording overlay still take every frame; only the text a student reads is held.

/** How long another note must last before it replaces the shown one. */
export const NOTE_CHANGE_MS = 250;
/** How long after the last voiced frame the shown note and status stay through unvoiced frames. */
export const NOTE_GAP_MS = 500;
// Frame times are fractional performance.now() milliseconds, so a length of exactly a boundary can come out a hair
// short; as for the verdict (§5-3 "시간과 경계"), a difference within this counts as the boundary itself.
const TIME_TOLERANCE_MS = 1e-6;

export interface HeldNote {
  /** The note to show, or null for none ("감지 전"). */
  readonly note: string | null;
  /**
   * True when the frame was unvoiced but the gap since the last voiced frame is still short, so the note and the
   * status line stay as the last voiced frame left them.
   */
  readonly holding: boolean;
}

export class LiveNoteHold {
  private shown: string | null = null;
  private candidate: { readonly note: string; readonly sinceMs: number } | null = null;
  private lastVoicedMs: number | null = null;

  /** The note shown now, without a new frame (a redraw or a language change writes it again). */
  get current(): string | null {
    return this.shown;
  }

  /** Takes one frame: its time and its note, or null when the frame is unvoiced. */
  observe(timeMs: number, note: string | null): HeldNote {
    if (note === null) {
      if (this.lastVoicedMs !== null && timeMs - this.lastVoicedMs < NOTE_GAP_MS - TIME_TOLERANCE_MS) {
        return { note: this.shown, holding: true };
      }
      this.reset();
      return { note: null, holding: false };
    }
    this.lastVoicedMs = timeMs;
    if (this.shown === null || note === this.shown) {
      this.shown = note;
      this.candidate = null;
      return { note, holding: false };
    }
    if (this.candidate === null || this.candidate.note !== note) {
      this.candidate = { note, sinceMs: timeMs };
    }
    if (timeMs - this.candidate.sinceMs >= NOTE_CHANGE_MS - TIME_TOLERANCE_MS) {
      this.shown = note;
      this.candidate = null;
    }
    return { note: this.shown, holding: false };
  }

  /** Forgets the shown note, as when the verdict starts again (entering Practice, a replay, a microphone retry). */
  reset(): void {
    this.shown = null;
    this.candidate = null;
    this.lastVoicedMs = null;
  }
}
