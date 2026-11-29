// @vitest-environment jsdom

import { APP_LOCALES, historyCopy, keyLabel, libraryCopy, rangeTestCopy, type AppLocale } from '../../src/i18n/catalog';
import { historyRowOf, type HistorySummary } from '../../src/practice/history-list';
import { FREE_TAKE, type HistoryRecord, type TakeInfo } from '../../src/storage/local-store';
import { historyScreenMarkup, type HistoryEntry, type HistoryScreenState } from '../../src/ui/history-screen';

// redesign-2026-11.md §6 R3-3 "기록 탭" (S8): the title, the day groups, a row's two lines and the empty state.
const NOW = new Date(2026, 10, 16, 15, 0).getTime();
const at = (month: number, day: number, hour: number, minute: number) => new Date(2026, month - 1, day, hour, minute).getTime();
const SECTION: TakeInfo = { mode: 'section', section: { startSec: 40, endSec: 50 }, semitones: -2, tempoRate: 1, source: 'file', reference: [{ timeSec: 40, midi: 60 }], passStartAudioMs: 250 };
const SONG = { name: 'My song', kind: 'song' as const, sections: [{ id: 's', name: '후렴', startSec: 40, endSec: 50, memo: '' }] };

function record(overrides: Partial<HistoryRecord> = {}): HistoryRecord {
  return { id: 'r1', templateId: 'song-1', createdAt: at(11, 16, 14, 5), durationMs: 65_000, hasVideo: false, take: SECTION, pitchSamples: [], template: SONG, ...overrides };
}

function entry(overrides: Partial<HistoryRecord> = {}, summary: HistorySummary | null = { kind: 'spots', count: 2 }): HistoryEntry {
  return { row: historyRowOf(record(overrides)), summary };
}

function state(shown: HistoryEntry[], overrides: Partial<HistoryScreenState> = {}, locale: AppLocale = 'ko'): HistoryScreenState {
  return { locale, now: NOW, notation: 'both', ranges: [], load: 'ready', total: shown.length, shown, hasMore: false, ...overrides };
}

function render(model: HistoryScreenState): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = historyScreenMarkup(model);
  return host;
}

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

describe('the History tab screen', () => {
  // Redesign §12-6: the title is "History" with the number of all stored takes as a small meta beside it, like My songs.
  it('titles it with the number of all stored takes, not of the shown rows', () => {
    const root = render(state([entry()], { total: 137, hasMore: true }));
    expect(text(root, '[data-history-title]')).toBe('기록 테이크 137개');
    expect(text(root, '[data-history-title] > span:first-child')).toBe('기록');
    expect(text(root, '[data-history-title] > .tab-title-meta')).toBe('테이크 137개');
  });

  it('groups the rows by day, newest first, labelled as My songs labels a day', () => {
    const root = render(state([
      entry({ id: 'a', createdAt: at(11, 16, 14, 5) }),
      entry({ id: 'b', createdAt: at(11, 16, 9, 30) }),
      entry({ id: 'c', createdAt: at(11, 15, 20, 0) }),
      entry({ id: 'd', createdAt: at(11, 13, 20, 0) }),
      entry({ id: 'e', createdAt: at(11, 1, 8, 0) })
    ]));
    expect(Array.from(root.querySelectorAll('.history-day')).map((node) => node.textContent)).toEqual(['오늘', '어제', '3일 전', '2026년 11월 1일']);
    expect(Array.from(root.querySelectorAll('[data-history-row]')).map((node) => node.getAttribute('data-recording-id'))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(Array.from(root.querySelectorAll('.history-time')).map((node) => node.textContent)).toEqual(['14:05', '09:30', '20:00', '20:00', '08:00']);
  });

  it('writes a section take as the song, then section, key and number of spots, with the time on the right', () => {
    const root = render(state([entry()]));
    expect(text(root, '.history-first')).toBe('My song');
    expect(text(root, '.history-second')).toBe('후렴 · −2키 · 벗어난 곳 2곳');
    expect(text(root, '.history-time')).toBe('14:05');
  });

  it('writes the range as A–B when no saved section has it, and the original key as such', () => {
    const root = render(state([entry({ take: { ...SECTION, section: { startSec: 41, endSec: 55.4 }, semitones: 0 } })]));
    expect(text(root, '.history-second')).toBe('0:41–0:55 · 원키 · 벗어난 곳 2곳');
  });

  it.each([
    [{ kind: 'no-reference' } as const, '기준선 없음'],
    [{ kind: 'short-voice' } as const, '목소리 짧음'],
    [{ kind: 'spots', count: 0 } as const, '벗어난 곳 0곳']
  ])('ends the second line of a section take with %j', (summary, words) => {
    expect(text(render(state([entry({}, summary)])), '.history-second')).toBe(`후렴 · −2키 · ${words}`);
  });

  it('names a warm-up, a free take and a deleted song, and writes a whole take and a free take with their length', () => {
    const root = render(state([
      entry({ id: 'w', take: FREE_TAKE, template: { name: 'Warm-up', kind: 'warmup', sections: [] } }, null),
      entry({ id: 'f', templateId: null, template: null, take: FREE_TAKE }, null),
      entry({ id: 'd', template: null, take: { ...SECTION, mode: 'whole', section: null } }, null),
      entry({ id: 'h', take: { ...SECTION, mode: 'whole', section: null } }, null)
    ]));
    const rows = Array.from(root.querySelectorAll('[data-history-row]')).map((row) => [text(row, '.history-first'), text(row, '.history-second')]);
    expect(rows).toEqual([['목 풀기', '그냥 불러 보기 · 1:05'], ['그냥 불러 보기', '그냥 불러 보기 · 1:05'], ['지운 곡', '곡 전체 · 1:05'], ['My song', '곡 전체 · 1:05']]);
  });

  it('opens a row through the take action with its recording id, as a labelled button', () => {
    const button = render(state([entry({ id: 'take-7' })])).querySelector<HTMLButtonElement>('[data-history-row]');
    expect(button?.tagName).toBe('BUTTON');
    expect(button?.dataset.action).toBe('open-take');
    expect(button?.dataset.recordingId).toBe('take-7');
    expect(button?.getAttribute('aria-label')).toBe('My song, 후렴 · −2키 · 벗어난 곳 2곳, 14:05');
  });

  it('escapes the name of a song and keeps it as the user\'s own text', () => {
    const root = render(state([entry({ template: { ...SONG, name: '<img src=x onerror=alert(1)>' } })]));
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.history-first')?.hasAttribute('data-user-copy')).toBe(true);
    expect(text(root, '.history-first')).toBe('<img src=x onerror=alert(1)>');
  });

  it('shows "more" only when rows are left, and says so in the language', () => {
    expect(render(state([entry()])).querySelector('[data-action="history-more"]')).toBeNull();
    expect(text(render(state([entry()], { hasMore: true })), '[data-action="history-more"]')).toBe('더 보기');
  });

  it('says there are no takes yet and where to make one, with no list and no more button', () => {
    const root = render(state([], { total: 0 }));
    expect(Array.from(root.querySelectorAll('[data-history-empty] p')).map((line) => line.textContent)).toEqual(['아직 녹음·녹화한 테이크가 없어요', '연습 화면에서 녹음 버튼을 눌러 보세요']);
    expect(text(root, '[data-history-title]')).toBe('기록 테이크 0개');
    expect(root.querySelector('[data-history-row]')).toBeNull();
  });

  it('shows no count and no empty state while the list is read or when it could not be read', () => {
    for (const load of ['loading', 'failed'] as const) {
      const root = render(state([], { load, total: 0 }));
      expect(text(root, '[data-history-title]')).toBe('기록');
      expect(root.querySelector('[data-history-empty]')).toBeNull();
      expect(root.querySelector('.history-message')).not.toBeNull();
    }
  });

  it.each(APP_LOCALES)('is in %s: the title, the empty state and the rows come from the language', (locale) => {
    const copy = historyCopy(locale);
    const library = libraryCopy(locale);
    const title = render(state([entry()], { total: 3 }, locale));
    // Redesign §12-6 shows the History title's own words in a new shape (adversarial review C2: zh-TW counts with 筆).
    const [head, meta] = copy.title(3).split(' · ');
    expect(text(title, '[data-history-title] > span:first-child')).toBe(head);
    expect(text(title, '[data-history-title] > .tab-title-meta')).toBe(meta);
    expect(head).toBe(library.historyTab);
    expect(Array.from(render(state([], { total: 0 }, locale)).querySelectorAll('[data-history-empty] p')).map((line) => line.textContent)).toEqual([copy.empty, copy.emptyHint]);
    const row = render(state([entry()], {}, locale));
    expect(text(row, '.history-second')).toBe(copy.sectionLine('후렴', keyLabel(locale, -2), copy.spots(2)));
    expect(row.querySelector('[data-tab-bar]')).toBeNull();
    expect(libraryCopy(locale).historyTab.length).toBeGreaterThan(0);
  });
});

// redesign-2026-11.md §6 R3-4 "기록 탭(S8) 음역 묶음": above the takes, the latest five ranges, or the empty line, with the button.
describe('the range group of the History tab', () => {
  const range = (day: number, extra: Partial<{ comfortLow: number; comfortHigh: number; strainHigh: number | null }> = {}) => ({
    comfortLow: 55, comfortHigh: 67, strainHigh: null, measuredAt: at(11, day, 10, 0), ...extra
  });

  it('says no range was found with the button to find it, also with no takes, and has no list', () => {
    const root = render(state([], { total: 0 }));
    expect(text(root, '[data-history-ranges] h2')).toBe('음역');
    expect(text(root, '[data-history-range-empty]')).toBe('아직 음역을 찾지 않았어요');
    expect(text(root, '[data-history-ranges] [data-action="open-range-test"]')).toBe('음역 찾기');
    expect(root.querySelector('[data-history-range]')).toBeNull();
    expect(root.querySelector('[data-history-empty]')).not.toBeNull();
  });

  /** Each range row as its main line (the comfortable range) and its supporting line (the date and the effort note). */
  const rangeLines = (root: ParentNode) => Array.from(root.querySelectorAll('[data-history-range]'), (row) => [text(row, '[data-history-range-main]'), text(row, '[data-history-range-sub]')]);

  it('lists one range as the comfortable range over its date, and the button to find again', () => {
    const root = render(state([entry()], { ranges: [range(16)] }));
    expect(rangeLines(root)).toEqual([['1옥 솔 · G3 ~ 2옥 솔 · G4', '11월 16일']]);
    expect(root.querySelector('[data-history-range-empty]')).toBeNull();
    expect(text(root, '[data-history-ranges] [data-action="open-range-test"]')).toBe('다시 찾기');
  });

  it('adds the strain note only when the range has one', () => {
    const root = render(state([], { total: 0, ranges: [range(16, { strainHigh: 69 }), range(15)] }));
    expect(rangeLines(root)).toEqual([
      ['1옥 솔 · G3 ~ 2옥 솔 · G4', '11월 16일 · 힘주면 ~2옥 라 · A4'],
      ['1옥 솔 · G3 ~ 2옥 솔 · G4', '11월 15일']
    ]);
  });

  it.each([[5, 5], [6, 5], [7, 5]])('shows the latest five of %i ranges: %i rows, the newest first', (count, rows) => {
    const ranges = Array.from({ length: count }, (_value, index) => range(16 - index));
    const root = render(state([], { total: 0, ranges }));
    const shown = rangeLines(root).map(([, date]) => date?.slice(0, 7));
    expect(shown).toHaveLength(rows);
    expect(shown[0]).toBe('11월 16일');
    expect(shown.at(-1)).toBe('11월 12일');
  });

  it('writes the names with the notation of the setting, and says the year of another year but never today or yesterday', () => {
    const lines = (notation: 'korean' | 'scientific') => rangeLines(render(state([], { total: 0, notation, ranges: [range(16, { strainHigh: 69 }), { ...range(16), measuredAt: new Date(2025, 10, 16, 10).getTime() }] })));
    expect(lines('korean')).toEqual([['1옥 솔 ~ 2옥 솔', '11월 16일 · 힘주면 ~2옥 라'], ['1옥 솔 ~ 2옥 솔', '2025년 11월 16일']]);
    expect(lines('scientific')).toEqual([['G3 ~ G4', '11월 16일 · 힘주면 ~A4'], ['G3 ~ G4', '2025년 11월 16일']]);
  });

  it('is shown also when the takes could not be read', () => {
    const root = render(state([], { total: 0, load: 'failed', ranges: [range(16)] }));
    expect(root.querySelector('[data-history-range]')).not.toBeNull();
    expect(text(root, '[data-history-ranges] [data-action="open-range-test"]')).toBe('다시 찾기');
  });

  it.each(APP_LOCALES)('keeps the words of the range line in %s: the range as the main line, the date and effort note under it', (locale) => {
    const copy = rangeTestCopy(locale);
    const root = render(state([], { total: 0, notation: 'scientific', ranges: [range(16, { strainHigh: 69 })] }, locale));
    const [[main, sub]] = rangeLines(root);
    expect(main).toBe(copy.range('G3', 'G4'));
    // Everything the one-line wording said after the range is still said, word for word, after the date.
    const afterRange = copy.historyLine('\u0001', '\u0002', 'A4').split('\u0002')[1];
    expect(afterRange).toContain('A4');
    expect(sub?.endsWith(afterRange)).toBe(true);
  });

  it('is above the rows of the takes', () => {
    const root = render(state([entry()], { ranges: [range(16)] }));
    const group = root.querySelector('[data-history-ranges]');
    const row = root.querySelector('[data-history-row]');
    expect(group && row && (group.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  });

  it.each(APP_LOCALES)('is written in %s with its own words', (locale) => {
    const copy = historyCopy(locale);
    const root = render(state([], { total: 0, ranges: [] }, locale));
    expect(text(root, '[data-history-range-empty]')).not.toBe('');
    expect(text(root, '[data-history-range-empty]')).not.toBeNull();
    if (locale !== 'ko') {
      expect(text(root, '[data-history-range-empty]')).not.toBe('아직 음역을 찾지 않았어요');
    }
    expect(copy.title(0).length).toBeGreaterThan(0);
  });
});
