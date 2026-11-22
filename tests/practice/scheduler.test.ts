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

  // redesign-2026-11.md §6 "R3-1 개정: 녹음 모드": with the record mode on, a pass in its middle starts again from A.
  describe('playing the current pass again', () => {
    const watch = (settings: { loopCount: number; restSeconds: number }) => {
      const events: string[] = [];
      const scheduler = new PracticeScheduler(settings, (event) => {
        if (event.type !== 'rest-progress') {
          events.push(event.type === 'play' ? `play:${event.pass}` : event.type);
        }
      });
      return { scheduler, events };
    };

    it('plays the pass that plays again with the same number, and the run goes on from it', () => {
      const { scheduler, events } = watch({ loopCount: 2, restSeconds: 0 });
      scheduler.start();

      expect(scheduler.restartPass()).toBe(true);
      scheduler.completePass();
      scheduler.completePass();

      expect(events).toEqual(['play:1', 'play:1', 'rest', 'play:2', 'complete']);
    });

    it('plays a pass paused in its middle again and is no longer paused, so a later pause is reported', () => {
      const { scheduler, events } = watch({ loopCount: 3, restSeconds: 0 });
      scheduler.start();
      scheduler.completePass();
      scheduler.pause();

      expect(scheduler.restartPass()).toBe(true);
      scheduler.pause();

      expect(events).toEqual(['play:1', 'rest', 'play:2', 'paused', 'play:2', 'paused']);
    });

    it('does nothing during a rest, playing or paused there, nor while stopped or after the last pass', () => {
      vi.useFakeTimers();
      const { scheduler, events } = watch({ loopCount: 2, restSeconds: 2 });

      expect(scheduler.restartPass()).toBe(false);
      scheduler.start();
      scheduler.completePass();
      expect(scheduler.restartPass()).toBe(false);
      scheduler.pause();
      expect(scheduler.restartPass()).toBe(false);
      scheduler.resume();
      vi.advanceTimersByTime(2_000);
      scheduler.completePass();
      expect(scheduler.restartPass()).toBe(false);

      expect(events).toEqual(['play:1', 'rest', 'paused', 'play:2', 'complete']);
    });
  });
});
