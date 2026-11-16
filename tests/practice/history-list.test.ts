import { afterEach, describe, expect, it } from 'vitest';
import { clockTime, groupByDay, HISTORY_PAGE, historyRowOf, historySummaryOf, visibleRows, type HistoryRow } from '../../src/practice/history-list';
import { FREE_TAKE, type HistoryRecord, type TakeInfo } from '../../src/storage/local-store';
import { TakeRig } from './fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-3 "기록 탭": first line, second line, the day groups and the pages.
const A = 10;
const SECTION_TAKE: TakeInfo = { mode: 'section', section: { startSec: A, endSec: 20 }, semitones: -2, tempoRate: 1, source: 'file', reference: [{ timeSec: A, midi: 60 }], passStartAudioMs: 250 };
const SONG = { name: 'My song', kind: 'song' as const, sections: [{ id: 's1', name: '후렴', startSec: A, endSec: 20, memo: '' }] };

function record(overrides: Partial<HistoryRecord> = {}): HistoryRecord {
  return { id: 'r1', templateId: 'song-1', createdAt: 1_000, durationMs: 12_000, hasVideo: false, take: SECTION_TAKE, pitchSamples: [], template: SONG, ...overrides };
}

const originalTz = process.env.TZ;
afterEach(() => {
  if (originalTz === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTz;
  }
});

describe('the first line and the kind of a row', () => {
  it('names a song by its name, with the saved section that has the take\'s range and the key of the take', () => {
    expect(historyRowOf(record())).toMatchObject({ first: { kind: 'song', name: 'My song' }, mode: 'section', semitones: -2, section: { startSec: A, endSec: 20, name: '후렴' } });
  });

  it('keeps the A–B range without a name when no saved section has it (0.05 s on each end)', () => {
    const far = record({ take: { ...SECTION_TAKE, section: { startSec: A, endSec: 20.2 } } });
    expect(historyRowOf(far).section).toEqual({ startSec: A, endSec: 20.2, name: null });
    const near = record({ take: { ...SECTION_TAKE, section: { startSec: A, endSec: 20.05 } } });
    expect(historyRowOf(near).section?.name).toBe('후렴');
  });

  it('calls a recording of a deleted song "deleted" and one without a song "free"', () => {
    expect(historyRowOf(record({ template: null })).first).toEqual({ kind: 'deleted' });
    expect(historyRowOf(record({ templateId: null, template: null, take: FREE_TAKE })).first).toEqual({ kind: 'free' });
  });

  it('knows a warm-up by the kind of its template, whatever its name is called', () => {
    const warmup = record({ take: FREE_TAKE, template: { name: '基本のウォームアップ', kind: 'warmup', sections: [] } });
    expect(historyRowOf(warmup)).toMatchObject({ first: { kind: 'warmup' }, mode: 'free' });
    const renamedSong = record({ template: { name: '목 풀기', kind: 'song', sections: [] } });
    expect(historyRowOf(renamedSong).first).toEqual({ kind: 'song', name: '목 풀기' });
  });

  it('reads whole, free and legacy recordings as such, and a section take without a readable section as free', () => {
    expect(historyRowOf(record({ take: { ...SECTION_TAKE, mode: 'whole', section: null } })).mode).toBe('whole');
    expect(historyRowOf(record({ take: FREE_TAKE })).mode).toBe('free');
    expect(historyRowOf(record({ take: { ...SECTION_TAKE, section: null } })).mode).toBe('free');
    expect(historyRowOf(record({ take: FREE_TAKE })).section).toBeNull();
  });
});

describe('the summary of a section take', () => {
  const sung = (reference: TakeInfo['reference'], deviation: number, seconds: number) => {
    const rig = new TakeRig({ reference });
    rig.sing(A, A + seconds, 60, deviation).mark(A + seconds);
    const take = rig.take();
    return record({ take: take.take, pitchSamples: [...take.pitchSamples] });
  };

  it('counts the spots', () => {
    expect(historySummaryOf(sung([{ timeSec: A, midi: 60 }], 90, 1.5))).toEqual({ kind: 'spots', count: 1 });
    expect(historySummaryOf(sung([{ timeSec: A, midi: 60 }], 0, 1.5))).toEqual({ kind: 'spots', count: 0 });
  });

  it('says there is no reference, also for a reference of only rests', () => {
    expect(historySummaryOf(sung([], 0, 1.5))).toEqual({ kind: 'no-reference' });
    expect(historySummaryOf(sung([{ timeSec: A, midi: null }], 0, 1.5))).toEqual({ kind: 'no-reference' });
  });

  it('says the voice was short before anything else, whether or not there is a reference', () => {
    expect(historySummaryOf(sung([{ timeSec: A, midi: 60 }], 0, 0.5))).toEqual({ kind: 'short-voice' });
    expect(historySummaryOf(sung([], 0, 0.5))).toEqual({ kind: 'short-voice' });
    expect(historySummaryOf(sung([{ timeSec: A, midi: 60 }], 0, 1))).toEqual({ kind: 'spots', count: 0 });
  });
});

describe('the days', () => {
  const row = (createdAt: number, id = String(createdAt)): HistoryRow => historyRowOf(record({ id, createdAt }));
  const local = (month: number, day: number, hour = 12, minute = 0, second = 0, ms = 0) => new Date(2026, month - 1, day, hour, minute, second, ms).getTime();

  it.each(['Asia/Seoul', 'America/Los_Angeles', 'Europe/Madrid'])('splits at the local midnight, 23:59:59.999 and 00:00:00.000, in %s', (zone) => {
    process.env.TZ = zone;
    const now = local(11, 16, 9);
    const groups = groupByDay([row(local(11, 16, 0, 0, 0, 0)), row(local(11, 15, 23, 59, 59, 999)), row(local(11, 15, 0, 0, 0, 0)), row(local(11, 14, 23, 59, 59, 999))], now);
    expect(groups.map((group) => [group.dayKey, group.rows.length])).toEqual([['2026-11-16', 1], ['2026-11-15', 2], ['2026-11-14', 1]]);
    expect(groups.map((group) => group.label)).toEqual([{ kind: 'today' }, { kind: 'yesterday' }, { kind: 'days', n: 2 }]);
  });

  it('labels today, yesterday, 2 to 6 days ago and a date after that, as My songs does', () => {
    process.env.TZ = 'Asia/Seoul';
    const now = local(11, 16, 9);
    const labels = [16, 15, 14, 10, 9, 1].map((day) => groupByDay([row(local(11, day, 8))], now)[0].label);
    expect(labels).toEqual([{ kind: 'today' }, { kind: 'yesterday' }, { kind: 'days', n: 2 }, { kind: 'days', n: 6 }, { kind: 'date', year: 2026, month: 11, day: 9 }, { kind: 'date', year: 2026, month: 11, day: 1 }]);
  });

  it('keeps the days of a 25-hour day (the end of daylight saving time) and the day before apart', () => {
    process.env.TZ = 'Europe/Madrid';
    const now = local(10, 26, 10);
    const groups = groupByDay([row(local(10, 25, 23, 30)), row(local(10, 25, 0, 30)), row(local(10, 24, 23, 30))], now);
    expect(groups.map((group) => [group.dayKey, group.rows.length, group.label.kind])).toEqual([['2026-10-25', 2, 'yesterday'], ['2026-10-24', 1, 'days']]);
  });

  it('keeps one group for rows of one day that are not next to each other in the input only when they are adjacent (newest first)', () => {
    process.env.TZ = 'Asia/Seoul';
    const groups = groupByDay([row(local(11, 16, 20)), row(local(11, 16, 8))], local(11, 16, 21));
    expect(groups).toHaveLength(1);
    expect(groups[0].rows.map((entry) => entry.createdAt)).toEqual([local(11, 16, 20), local(11, 16, 8)]);
  });

  it('writes the clock time of a row as two digits and two digits in the local zone', () => {
    process.env.TZ = 'Asia/Seoul';
    expect(clockTime(new Date(2026, 10, 16, 14, 5).getTime())).toBe('14:05');
    expect(clockTime(new Date(2026, 10, 16, 0, 9).getTime())).toBe('00:09');
    process.env.TZ = 'America/Los_Angeles';
    expect(clockTime(new Date(2026, 10, 16, 23, 59).getTime())).toBe('23:59');
  });

  it('gives no group for no rows', () => {
    expect(groupByDay([], 1_000)).toEqual([]);
  });
});

describe('the pages', () => {
  const rows = Array.from({ length: 205 }, (_, index) => index);

  it('shows the newest 100 first and 100 more each time', () => {
    expect(HISTORY_PAGE).toBe(100);
    expect(visibleRows(rows, 1)).toMatchObject({ hasMore: true });
    expect(visibleRows(rows, 1).shown).toHaveLength(100);
    expect(visibleRows(rows, 2).shown).toHaveLength(200);
    expect(visibleRows(rows, 3)).toEqual({ shown: rows, hasMore: false });
  });

  it('has no more when the rows fit exactly, and one more row makes a "more"', () => {
    expect(visibleRows(rows.slice(0, 100), 1)).toEqual({ shown: rows.slice(0, 100), hasMore: false });
    expect(visibleRows(rows.slice(0, 101), 1)).toMatchObject({ hasMore: true });
    expect(visibleRows(rows.slice(0, 101), 1).shown).toHaveLength(100);
    expect(visibleRows([], 1)).toEqual({ shown: [], hasMore: false });
  });
});
