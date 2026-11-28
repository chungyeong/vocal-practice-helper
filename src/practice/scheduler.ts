export interface SchedulerSettings {
  loopCount: number;
  restSeconds: number;
}

export type SchedulerEvent =
  | { type: 'play'; pass: number }
  | { type: 'rest'; nextPass: number; durationMs: number }
  | { type: 'rest-progress'; nextPass: number; remainingMs: number; totalMs: number }
  | { type: 'paused' }
  | { type: 'complete' };

export class PracticeScheduler {
  private currentPass = 0;
  private running = false;
  private paused = false;
  private restTimer: ReturnType<typeof setTimeout> | null = null;
  private restProgressTimer: ReturnType<typeof setInterval> | null = null;
  private restDeadlineMs: number | null = null;
  private restRemainingMs: number | null = null;
  private restTotalMs: number | null = null;
  private nextPass: number | null = null;

  constructor(
    private settings: SchedulerSettings,
    private readonly onEvent: (event: SchedulerEvent) => void
  ) {}

  get isResting(): boolean {
    return this.nextPass !== null;
  }

  updateSettings(settings: SchedulerSettings): void {
    this.settings = settings;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.paused = false;
    this.currentPass = 1;
    this.onEvent({ type: 'play', pass: this.currentPass });
  }

  /**
   * Plays the pass that plays, or is paused in its middle, again (redesign §6 "R3-1 개정: 녹음 모드"): its play event
   * comes again with the same number, and the run goes on from it. Nothing happens during a rest or without a run.
   * Returns whether it played the pass again.
   */
  restartPass(): boolean {
    if (!this.running || this.nextPass !== null) {
      return false;
    }
    this.paused = false;
    this.onEvent({ type: 'play', pass: this.currentPass });
    return true;
  }

  /**
   * Ends a rest, also a paused one, and plays its next pass at once. Nothing happens outside a rest. Returns whether
   * it ended a rest.
   */
  endRest(): boolean {
    if (!this.running || this.nextPass === null) {
      return false;
    }
    this.paused = false;
    this.advanceRest();
    return true;
  }

  completePass(): void {
    if (!this.running || this.paused || this.restTimer) {
      return;
    }

    if (this.currentPass >= this.settings.loopCount) {
      this.running = false;
      this.onEvent({ type: 'complete' });
      return;
    }

    const nextPass = this.currentPass + 1;
    const durationMs = this.settings.restSeconds * 1_000;
    this.onEvent({ type: 'rest', nextPass, durationMs });
    this.nextPass = nextPass;
    this.restRemainingMs = durationMs;
    this.restTotalMs = durationMs;

    if (durationMs === 0) {
      this.advanceRest();
      return;
    }

    this.scheduleRest(durationMs);
  }

  pause(): void {
    if (!this.running || this.paused) {
      return;
    }
    this.paused = true;
    if (this.restTimer) {
      this.clearRestTimers();
      this.restRemainingMs = Math.max(0, (this.restDeadlineMs ?? Date.now()) - Date.now());
      this.restDeadlineMs = null;
    }
    this.onEvent({ type: 'paused' });
  }

  resume(): void {
    if (!this.running || !this.paused) {
      return;
    }
    this.paused = false;
    if (this.nextPass === null || this.restRemainingMs === null) {
      return;
    }
    if (this.restRemainingMs === 0) {
      this.advanceRest();
      return;
    }
    this.scheduleRest(this.restRemainingMs);
  }

  stop(): void {
    this.running = false;
    this.paused = false;
    this.clearRestTimers();
    this.restDeadlineMs = null;
    this.restRemainingMs = null;
    this.restTotalMs = null;
    this.nextPass = null;
  }

  private scheduleRest(durationMs: number): void {
    this.clearRestTimers();
    this.restRemainingMs = durationMs;
    this.restDeadlineMs = Date.now() + durationMs;
    this.restTimer = setTimeout(() => this.advanceRest(), durationMs);
    this.restProgressTimer = setInterval(() => {
      if (this.paused || this.nextPass === null || this.restDeadlineMs === null) {
        return;
      }
      this.onEvent({
        type: 'rest-progress',
        nextPass: this.nextPass,
        remainingMs: Math.max(0, this.restDeadlineMs - Date.now()),
        totalMs: this.restTotalMs ?? durationMs
      });
    }, 100);
  }

  private advanceRest(): void {
    this.clearRestTimers();
    this.restDeadlineMs = null;
    this.restRemainingMs = null;
    this.restTotalMs = null;
    const nextPass = this.nextPass;
    this.nextPass = null;
    if (!this.running || this.paused || nextPass === null) {
      return;
    }
    this.currentPass = nextPass;
    this.onEvent({ type: 'play', pass: this.currentPass });
  }

  private clearRestTimers(): void {
    if (this.restTimer) {
      clearTimeout(this.restTimer);
      this.restTimer = null;
    }
    if (this.restProgressTimer) {
      clearInterval(this.restProgressTimer);
      this.restProgressTimer = null;
    }
  }
}
