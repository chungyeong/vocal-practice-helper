import { PracticeScheduler } from '../../src/practice/scheduler';

describe('PracticeScheduler', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs three total plays with rests only between completed passes', () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const scheduler = new PracticeScheduler({ loopCount: 3, restSeconds: 2 }, (event) => {
      if (event.type !== 'rest-progress') {
        events.push(event.type === 'play' ? `play:${event.pass}` : event.type);
      }
    });

    scheduler.start();
    scheduler.completePass();
    vi.advanceTimersByTime(2_000);
    scheduler.completePass();
    vi.advanceTimersByTime(2_000);
    scheduler.completePass();

    expect(events).toEqual(['play:1', 'rest', 'play:2', 'rest', 'play:3', 'complete']);
  });

  it('advances immediately to the next total play when rest is zero', () => {
    const events: string[] = [];
    const scheduler = new PracticeScheduler({ loopCount: 2, restSeconds: 0 }, (event) => {
      events.push(event.type === 'play' ? `play:${event.pass}` : event.type);
    });

    scheduler.start();
    scheduler.completePass();
    scheduler.completePass();

    expect(events).toEqual(['play:1', 'rest', 'play:2', 'complete']);
  });

  it('stops an active rest countdown before it starts another pass', () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const scheduler = new PracticeScheduler({ loopCount: 2, restSeconds: 3 }, (event) => {
      if (event.type !== 'rest-progress') {
        events.push(event.type === 'play' ? `play:${event.pass}` : event.type);
      }
    });

    scheduler.start();
    scheduler.completePass();
    scheduler.stop();
    vi.advanceTimersByTime(3_000);

    expect(events).toEqual(['play:1', 'rest']);
  });

  it('reports the remaining rest time every 100 ms', () => {
    vi.useFakeTimers();
    const remaining: number[] = [];
    const scheduler = new PracticeScheduler({ loopCount: 2, restSeconds: 2 }, (event) => {
      if (event.type === 'rest-progress') {
        remaining.push(event.remainingMs);
      }
    });

    scheduler.start();
    scheduler.completePass();
    vi.advanceTimersByTime(100);

    expect(remaining).toEqual([1_900]);
  });

  it('keeps an active rest countdown while using changed settings for the next boundary', () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const scheduler = new PracticeScheduler({ loopCount: 3, restSeconds: 2 }, (event) => {
      if (event.type !== 'rest-progress') {
        events.push(event.type === 'play' ? `play:${event.pass}` : event.type === 'rest' ? `rest:${event.durationMs}` : event.type);
      }
    });

    scheduler.start();
    scheduler.completePass();
    vi.advanceTimersByTime(500);
    scheduler.updateSettings({ loopCount: 3, restSeconds: 0 });
    vi.advanceTimersByTime(1_499);

    expect(events).toEqual(['play:1', 'rest:2000']);

    vi.advanceTimersByTime(1);
    scheduler.completePass();

    expect(events).toEqual(['play:1', 'rest:2000', 'play:2', 'rest:0', 'play:3']);
  });

  it('pauses a rest countdown and resumes the same next pass after the remaining time', () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const scheduler = new PracticeScheduler({ loopCount: 2, restSeconds: 2 }, (event) => {
      if (event.type !== 'rest-progress') {
        events.push(event.type === 'play' ? `play:${event.pass}` : event.type);
      }
    });

    scheduler.start();
    scheduler.completePass();
    vi.advanceTimersByTime(700);
    scheduler.pause();
    vi.advanceTimersByTime(2_000);
    scheduler.resume();
    vi.advanceTimersByTime(1_299);

    expect(events).toEqual(['play:1', 'rest', 'paused']);

    vi.advanceTimersByTime(1);

    expect(events).toEqual(['play:1', 'rest', 'paused', 'play:2']);
  });

  // redesign-2026-11.md §6 R3-2: a take saved at a pass end holds the practice at the rest that follows it.
  describe('holding at the next rest', () => {
    const watch = (settings: { loopCount: number; restSeconds: number }, onRest?: (scheduler: PracticeScheduler) => void) => {
      const events: string[] = [];
      let scheduler: PracticeScheduler;
      scheduler = new PracticeScheduler(settings, (event) => {
        if (event.type !== 'rest-progress') {
          events.push(event.type === 'play' ? `play:${event.pass}` : event.type);
        }
        if (event.type === 'rest') {
          onRest?.(scheduler);
        }
      });
      return { scheduler, events };
    };

    it('pauses at the rest after a pass with no rest time and starts no pass until resumed, which then plays the next pass', () => {
      const { scheduler, events } = watch({ loopCount: 3, restSeconds: 0 }, (held) => held.holdAtNextRest());

      scheduler.start();
      scheduler.completePass();

      expect(events).toEqual(['play:1', 'rest', 'paused']);
      expect(scheduler.isResting).toBe(true);
      scheduler.resume();
      expect(events).toEqual(['play:1', 'rest', 'paused', 'play:2']);
    });

    it('keeps the whole rest to run after the resume when the rest has time, and starts nothing while held', () => {
      vi.useFakeTimers();
      const { scheduler, events } = watch({ loopCount: 2, restSeconds: 2 }, (held) => held.holdAtNextRest());

      scheduler.start();
      scheduler.completePass();
      vi.advanceTimersByTime(10_000);

      expect(events).toEqual(['play:1', 'rest', 'paused']);
      scheduler.resume();
      vi.advanceTimersByTime(1_999);
      expect(events).toEqual(['play:1', 'rest', 'paused']);
      vi.advanceTimersByTime(1);
      expect(events).toEqual(['play:1', 'rest', 'paused', 'play:2']);
    });

    it('sends no rest countdown events while held', () => {
      vi.useFakeTimers();
      let countdowns = 0;
      const scheduler = new PracticeScheduler({ loopCount: 2, restSeconds: 2 }, (event) => {
        if (event.type === 'rest-progress') {
          countdowns += 1;
        }
        if (event.type === 'rest') {
          scheduler.holdAtNextRest();
        }
      });

      scheduler.start();
      scheduler.completePass();
      vi.advanceTimersByTime(3_000);

      expect(countdowns).toBe(0);
    });

    it('holds nothing after the last pass, which completes as it does without a hold', () => {
      const { scheduler, events } = watch({ loopCount: 1, restSeconds: 0 });

      scheduler.start();
      expect(scheduler.holdAtNextRest()).toBe(false);
      scheduler.completePass();

      expect(events).toEqual(['play:1', 'complete']);
      expect(scheduler.holdAtNextRest()).toBe(false);
    });

    it('holds only the next rest: the rest after the resumed pass runs as usual', () => {
      const { scheduler, events } = watch({ loopCount: 3, restSeconds: 0 }, (held) => {
        if (!events.includes('paused')) {
          held.holdAtNextRest();
        }
      });

      scheduler.start();
      scheduler.completePass();
      scheduler.resume();
      scheduler.completePass();

      expect(events).toEqual(['play:1', 'rest', 'paused', 'play:2', 'rest', 'play:3']);
    });

    it('is not armed while stopped, not started or already paused, and a stop drops an armed hold', () => {
      const { scheduler, events } = watch({ loopCount: 3, restSeconds: 0 });

      expect(scheduler.holdAtNextRest()).toBe(false);
      scheduler.start();
      scheduler.pause();
      expect(scheduler.holdAtNextRest()).toBe(false);
      scheduler.resume();
      expect(scheduler.holdAtNextRest()).toBe(true);
      scheduler.stop();
      scheduler.start();
      scheduler.completePass();

      expect(events).toEqual(['play:1', 'paused', 'play:1', 'rest', 'play:2']);
    });
  });
});
