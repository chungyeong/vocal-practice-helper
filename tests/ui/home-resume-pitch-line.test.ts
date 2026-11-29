// @vitest-environment jsdom

import { readFile } from 'node:fs/promises';
import { URL as NodeURL } from 'node:url';
import type { DetectedPitch } from '../../src/audio/pitch';
import { FREE_TAKE, type HistoryRecord, type LocalRecording, type PracticeTemplate, type RecordingSummary } from '../../src/storage/local-store';
import { homeScreenMarkup, resumePitchLineMarkup } from '../../src/ui/home-screen';
import { renderApp as renderProductionApp, type LocalPracticeApp, type RenderAppOptions } from '../../src/ui/app';

// Redesign 2026-11 §12-7 (H5b): the resume card of Home draws the real pitch line of the newest take of the section it
// resumes (the whole song when it has no section), as a decorative 32 px line under the song name, and nothing without one.

// Node's URL: jsdom's URL is no file URL for readFile.
const STYLES_URL = new NodeURL('../../src/styles.css', import.meta.url);

const CHORUS = { startSec: 95, endSec: 112 };
const VERSE = { startSec: 10, endSec: 40 };

function song(overrides: Partial<PracticeTemplate> = {}): PracticeTemplate {
  return {
    id: 'song-1',
    name: 'Chorus song',
    type: 'song',
    source: { name: 'chorus.mp3', mimeType: 'audio/mpeg', durationSec: 180, sizeBytes: 10, decodeStatus: 'ready', blobKey: 'song-1:source' },
    segment: { startSec: CHORUS.startSec, endSec: CHORUS.endSec, sourceDurationSec: 180 },
    semitoneShift: 0,
    loopCount: 3,
    restSeconds: 2,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

const wholeSong = () => song({ segment: null });

/** One frame sung at a MIDI-like pitch: `note` names the semitone below and `cents` the rest, so the pitch is exact. */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function frame(timestampMs: number, midi: number | null): DetectedPitch {
  if (midi === null) {
    return { timestampMs, frequencyHz: 0, note: '', cents: 0, confidence: 0, voiced: false };
  }
  const whole = Math.floor(midi);
  return {
    timestampMs,
    frequencyHz: 440 * 2 ** ((midi - 69) / 12),
    note: `${NOTE_NAMES[whole % 12]}${Math.floor(whole / 12) - 1}`,
    cents: Math.round((midi - whole) * 100),
    confidence: 0.9,
    voiced: true
  };
}

/** A rising take: `pitches` are the MIDI numbers of the frames, 100 ms apart; null is an unvoiced frame. */
function samples(pitches: readonly (number | null)[]): DetectedPitch[] {
  return pitches.map((midi, index) => frame(index * 100, midi));
}

const RISING = samples([60, 62, 64, 65, 67]);

function take(id: string, createdAt: number, options: { section?: { startSec: number; endSec: number } | null; templateId?: string | null; pitchSamples?: DetectedPitch[] } = {}): HistoryRecord {
  const section = options.section ?? null;
  return {
    id,
    templateId: options.templateId === undefined ? 'song-1' : options.templateId,
    createdAt,
    durationMs: 12_000,
    hasVideo: false,
    take: { ...FREE_TAKE, mode: section ? 'section' : 'whole', section, passStartAudioMs: section ? 0 : null },
    pitchSamples: options.pitchSamples ?? RISING,
    template: null
  };
}

const line = (root: ParentNode) => root.querySelector<SVGSVGElement>('[data-resume-pitch-line]');
const lineTakeId = (root: ParentNode) => line(root)?.getAttribute('data-resume-pitch-line') ?? null;
const pathOf = (root: ParentNode) => root.querySelector('[data-resume-pitch-line] path')?.getAttribute('d') ?? '';

function pointsOf(d: string): { x: number; y: number }[] {
  return Array.from(d.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g), (match) => ({ x: Number(match[1]), y: Number(match[2]) }));
}

function markupOf(template: PracticeTemplate, takes: readonly HistoryRecord[] | null): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = homeScreenMarkup({
    locale: 'ko',
    templates: [template],
    lastPractice: { lastPracticeTemplateId: template.id, lastPracticeReadFailed: false },
    recovery: '',
    addingSong: false,
    takes
  });
  return host;
}

describe('which take the resume card draws (redesign §12-7)', () => {
  it('draws the newest take of the section the card resumes, not a newer take of another section', () => {
    const takes = [
      take('chorus-old', 100, { section: CHORUS }),
      take('chorus-new', 300, { section: CHORUS }),
      take('verse-newest', 900, { section: VERSE })
    ];
    expect(lineTakeId(markupOf(song(), takes))).toBe('chorus-new');
  });

  it('matches the section at millisecond precision, as the card names a saved section', () => {
    const takes = [take('near', 100, { section: { startSec: CHORUS.startSec, endSec: CHORUS.endSec + 0.0004 } })];
    expect(lineTakeId(markupOf(song(), takes))).toBe('near');
    expect(line(markupOf(song(), [take('off', 100, { section: { startSec: CHORUS.startSec, endSec: CHORUS.endSec + 0.01 } })]))).toBeNull();
  });

  it('draws the newest take without a section for a card that resumes the whole song, not a newer section take', () => {
    const takes = [
      take('whole-old', 100),
      take('whole-new', 300),
      take('section-newest', 900, { section: CHORUS })
    ];
    expect(lineTakeId(markupOf(wholeSong(), takes))).toBe('whole-new');
  });

  // A take of a song with no range is stored as a section take over the whole song (src/main.ts takeSection).
  it('draws the newest take over the whole song, as stored, on a card that resumes the whole song, with the takes of no section', () => {
    const whole = { startSec: 0, endSec: 180 };
    expect(lineTakeId(markupOf(wholeSong(), [take('legacy', 100), take('stored-whole', 300, { section: whole }), take('chorus', 900, { section: CHORUS })]))).toBe('stored-whole');
    expect(lineTakeId(markupOf(wholeSong(), [take('legacy', 500), take('stored-whole', 300, { section: whole })]))).toBe('legacy');
    // Millisecond precision, like the section match.
    expect(lineTakeId(markupOf(wholeSong(), [take('near', 100, { section: { startSec: 0, endSec: 180.0004 } })]))).toBe('near');
  });

  it('does not draw a take of a part of the song, or of the whole of a longer or shorter one, on a card that resumes the whole song', () => {
    expect(line(markupOf(wholeSong(), [take('part', 100, { section: { startSec: 0, endSec: 179 } }), take('late-start', 200, { section: { startSec: 1, endSec: 180 } }), take('longer', 300, { section: { startSec: 0, endSec: 181 } })]))).toBeNull();
  });

  it('does not draw a take over the whole song on a card that resumes a section', () => {
    expect(line(markupOf(song(), [take('stored-whole', 900, { section: { startSec: 0, endSec: 180 } })]))).toBeNull();
  });

  it('does not draw a whole-song take on a card that resumes a section', () => {
    expect(line(markupOf(song(), [take('whole', 100)]))).toBeNull();
  });

  it('ignores the takes of other songs, of free sing and of a deleted song', () => {
    const takes = [take('other', 900, { section: CHORUS, templateId: 'song-2' }), take('free', 800, { templateId: null }), take('mine', 100, { section: CHORUS })];
    expect(lineTakeId(markupOf(song(), takes))).toBe('mine');
    expect(line(markupOf(song(), takes.slice(0, 2)))).toBeNull();
  });

  it('draws no line without a take, before the takes are read, or when they could not be read', () => {
    expect(line(markupOf(song(), []))).toBeNull();
    expect(line(markupOf(song(), null))).toBeNull();
  });

  it('draws no line for a newest take with fewer than two voiced frames, and does not fall back to an older take', () => {
    const lone = take('lone', 300, { section: CHORUS, pitchSamples: samples([null, 62, null, null]) });
    const older = take('older', 100, { section: CHORUS });
    expect(line(markupOf(song(), [lone]))).toBeNull();
    expect(line(markupOf(song(), [lone, older]))).toBeNull();
    expect(line(markupOf(song(), [take('empty', 300, { section: CHORUS, pitchSamples: [] })]))).toBeNull();
  });

  it('draws a take of two voiced frames', () => {
    expect(line(markupOf(song(), [take('two', 300, { section: CHORUS, pitchSamples: samples([null, 60, null, 62]) })]))).not.toBeNull();
  });
});

describe('the line itself (redesign §12-7)', () => {
  const draw = (pitches: readonly (number | null)[]) => markupOf(song(), [take('t', 100, { section: CHORUS, pitchSamples: samples(pitches) })]);

  it('is an aria-hidden 32 px SVG under the song name, inside the card and before its button', () => {
    const host = draw([60, 62, 64, 65, 67]);
    const svg = line(host);
    const card = host.querySelector('[data-resume-card]');
    expect(svg?.tagName.toLowerCase()).toBe('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(svg?.getAttribute('height')).toBe('32');
    expect(svg?.getAttribute('role')).toBeNull();
    expect(card?.contains(svg ?? null)).toBe(true);
    expect(host.querySelector('[data-resume-name]')?.compareDocumentPosition(svg as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(svg?.compareDocumentPosition(host.querySelector('[data-action="resume-practice"]') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is one path with a 2 px round stroke in the pitch green and no fill', () => {
    const host = draw([60, 62, 64]);
    const paths = host.querySelectorAll('[data-resume-pitch-line] path');
    expect(paths).toHaveLength(1);
    expect(host.querySelectorAll('[data-resume-pitch-line] *')).toHaveLength(1);
    const path = paths[0];
    expect(path.getAttribute('fill')).toBe('none');
    expect(path.getAttribute('stroke')).toBe('currentColor');
    expect(path.getAttribute('stroke-width')).toBe('2');
    expect(path.getAttribute('stroke-linecap')).toBe('round');
    expect(path.getAttribute('stroke-linejoin')).toBe('round');
    expect(path.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  });

  it('scales the take between its own lowest and highest pitch with a little padding, high pitch up', () => {
    const points = pointsOf(pathOf(draw([60, 64, 72, 66])));
    const ys = points.map((point) => point.y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ys)).toBeLessThanOrEqual(30);
    expect(Math.min(...ys)).toBeLessThan(6);
    expect(Math.max(...ys)).toBeGreaterThan(26);
    // The highest frame (72) is the top of the line and the lowest (60) its bottom.
    expect(points[2]?.y).toBe(Math.min(...ys));
    expect(points[0]?.y).toBe(Math.max(...ys));
    // Time runs left to right over the whole width of the view box.
    const width = Number(line(draw([60, 64, 72, 66]))?.getAttribute('viewBox')?.split(' ')[2]);
    expect(points[0]?.x).toBe(0);
    expect(points.at(-1)?.x).toBe(width);
    expect(points.map((point) => point.x)).toEqual([...points.map((point) => point.x)].sort((a, b) => a - b));
  });

  it('draws a take sung on one pitch as a flat line in the middle, not a division by zero', () => {
    const ys = pointsOf(pathOf(draw([62, 62, 62]))).map((point) => point.y);
    expect(ys).toHaveLength(3);
    expect(new Set(ys).size).toBe(1);
    expect(ys[0]).toBe(16);
    expect(pathOf(draw([62, 62, 62]))).not.toMatch(/NaN|Infinity/);
  });

  it('leaves a gap where the take was unvoiced, as separate parts of the one path', () => {
    const d = pathOf(draw([60, 62, null, null, 64, 65]));
    expect(d.match(/M/g)).toHaveLength(2);
    const [first, second] = d.split('M').filter(Boolean).map((part) => pointsOf(`M${part}`));
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    // The gap keeps its width: 3 frames of 100 ms lie between the two parts.
    expect((second?.[0]?.x ?? 0) - (first?.[1]?.x ?? 0)).toBeGreaterThan((first?.[1]?.x ?? 0) - (first?.[0]?.x ?? 0));
  });

  it('draws a lone voiced frame between gaps as a dot of the round cap, never as nothing', () => {
    const d = pathOf(draw([60, 62, null, 64, null, 65, 67]));
    expect(d.match(/M/g)).toHaveLength(3);
    const dot = d.split('M').filter(Boolean)[1] ?? '';
    const [from, to] = pointsOf(`M${dot}`);
    expect(from).toEqual(to);
  });

  it('counts only voiced frames that name a pitch', () => {
    const noNote: DetectedPitch = { ...frame(0, 60), note: '' };
    const onlyOneNamed = take('t', 100, { section: CHORUS, pitchSamples: [noNote, frame(100, 62)] });
    expect(line(markupOf(song(), [onlyOneNamed]))).toBeNull();
  });
});

describe('the card without a line (redesign §12-7: the card keeps its height)', () => {
  it('has the same children as before, in the same order', () => {
    const card = markupOf(song(), []).querySelector('[data-resume-card]');
    expect(Array.from(card?.children ?? [], (child) => child.tagName.toLowerCase())).toEqual(['strong', 'p', 'button']);
    const withLine = markupOf(song(), [take('t', 1, { section: CHORUS })]).querySelector('[data-resume-card]');
    expect(Array.from(withLine?.children ?? [], (child) => child.tagName.toLowerCase())).toEqual(['strong', 'p', 'svg', 'button']);
  });

  it('exports an empty string for no take', () => {
    expect(resumePitchLineMarkup(song(), [])).toBe('');
    expect(resumePitchLineMarkup(song(), null)).toBe('');
  });
});

describe('loading the takes for the resume card through the app (redesign §12-7)', () => {
  let root: HTMLDivElement;
  let apps: LocalPracticeApp[] = [];

  beforeEach(() => {
    window.history.replaceState(null, '');
    root = document.createElement('div');
    document.body.append(root);
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    URL.createObjectURL = vi.fn(() => 'blob:take');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    apps.forEach((app) => app.destroy());
    apps = [];
    root.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount(options: RenderAppOptions = {}, template: PracticeTemplate = song()): LocalPracticeApp {
    const app = renderProductionApp(root, { locale: 'ko', languagePreference: 'ko', onStartPitchMonitor: () => undefined, lastPracticeTemplateId: 'song-1', ...options });
    apps.push(app);
    app.setTemplates([template]);
    return app;
  }

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    return { promise, resolve, reject };
  }

  const card = () => root.querySelector<HTMLElement>('[data-resume-card]');
  const recording = (id: string): LocalRecording => ({
    id, templateId: 'song-1', mimeType: 'audio/webm', hasVideo: false, width: null, height: null, frameRate: null, audioBitrate: 128_000,
    durationMs: 1_000, createdAt: 1, isFinal: true, blob: new Blob(['take'], { type: 'audio/webm' }), pitchSamples: []
  });
  const summary = (id: string): RecordingSummary => ({ id, templateId: 'song-1', templateName: 'Chorus song', hasVideo: false, durationMs: 65_000, sizeBytes: 10, createdAt: 1 });

  it('renders the card at once without a line and adds the line when the takes arrive, without rendering the page again', async () => {
    const read = deferred<readonly HistoryRecord[]>();
    mount({ onListTemplateTakes: () => read.promise });
    const before = card();
    const name = before?.querySelector('[data-resume-name]');
    const button = before?.querySelector('[data-action="resume-practice"]');
    expect(before).not.toBeNull();
    expect(line(root)).toBeNull();

    read.resolve([take('mine', 100, { section: CHORUS })]);
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('mine'));

    // The same nodes: the card was patched, not replaced, so focus, scroll and entrance animations are left alone.
    expect(card()).toBe(before);
    expect(card()?.querySelector('[data-resume-name]')).toBe(name);
    expect(card()?.querySelector('[data-action="resume-practice"]')).toBe(button);
    expect(root.querySelectorAll('[data-resume-pitch-line]')).toHaveLength(1);
    expect(name?.compareDocumentPosition(line(root) as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('does not start the read inside the render of the first paint', async () => {
    const onListTemplateTakes = vi.fn(async () => [take('mine', 100, { section: CHORUS })]);
    mount({ onListTemplateTakes });
    expect(card()).not.toBeNull();
    expect(onListTemplateTakes).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledOnce());
  });

  it('reads once, however often Home renders again', async () => {
    const onListTemplateTakes = vi.fn(async () => [take('mine', 100, { section: CHORUS })]);
    const app = mount({ onListTemplateTakes, onListRecordings: async () => [], onReadSongTakes: async () => [] });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('mine'));

    app.setTemplates([song(), song({ id: 'song-2', name: 'Other' })]);
    app.setLastPracticeTemplateId('song-1');
    root.querySelector<HTMLButtonElement>('[data-tab-bar] [data-action="open-my-songs"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-tab-bar] [data-action="open-home"]')?.click();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(lineTakeId(root)).toBe('mine');
    // My songs reads its own takes; History is not entered, so its read is the only other one this would count.
    expect(onListTemplateTakes).toHaveBeenCalledOnce();
  });

  it('does not read the takes while Home has no resume card', async () => {
    const onListTemplateTakes = vi.fn(async () => []);
    mount({ onListTemplateTakes, lastPracticeTemplateId: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onListTemplateTakes).not.toHaveBeenCalled();
  });

  it('reads when the resume song becomes known later', async () => {
    const onListTemplateTakes = vi.fn(async () => [take('mine', 100, { section: CHORUS })]);
    const app = mount({ onListTemplateTakes, lastPracticeTemplateId: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onListTemplateTakes).not.toHaveBeenCalled();

    app.setLastPracticeTemplateId('song-1');
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('mine'));
    expect(onListTemplateTakes).toHaveBeenCalledOnce();
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('read failed'))],
    ['throws', () => { throw new Error('read failed'); }]
  ])('shows no line and no message when the read %s, and does not retry on the next render', async (_case, read) => {
    const onListTemplateTakes = vi.fn(read as () => Promise<readonly HistoryRecord[]>);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(line(root)).toBeNull();
    expect(root.querySelector('.home-message')?.textContent).toBe('');
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(card()).not.toBeNull();
    app.setTemplates([song()]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onListTemplateTakes).toHaveBeenCalledOnce();
  });

  it('draws no line for a take that is not of the card and leaves no placeholder', async () => {
    const onListTemplateTakes = vi.fn(async () => [take('verse', 100, { section: VERSE })]);
    mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(card()?.querySelector(':scope > svg')).toBeNull();
  });

  it('draws the whole-song take on a card that resumes the whole song', async () => {
    mount({ onListTemplateTakes: async () => [take('section', 900, { section: CHORUS }), take('whole', 100), take('stored-whole', 50, { section: { startSec: 0, endSec: 180 } })] }, wholeSong());
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('whole'));
  });

  it('reads again after a take is saved and moves the line to it', async () => {
    let stored = [take('old', 100, { section: CHORUS })];
    const onListTemplateTakes = vi.fn(async () => stored);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('old'));

    // The take is saved while Practice is shown; Home is entered afterwards.
    app.navigate('practice');
    stored = [take('old', 100, { section: CHORUS }), take('new', 500, { section: CHORUS, pitchSamples: samples([70, 72, 71]) })];
    app.showRecording(recording('new'));
    app.navigate('home');

    await vi.waitFor(() => expect(lineTakeId(root)).toBe('new'));
    expect(onListTemplateTakes).toHaveBeenCalledTimes(2);
    expect(root.querySelectorAll('[data-resume-pitch-line]')).toHaveLength(1);
  });

  it('shows no line of the stale read while the new one runs and adds the new line in place when it arrives', async () => {
    let stored = [take('old', 100, { section: CHORUS })];
    const second = deferred<readonly HistoryRecord[]>();
    const onListTemplateTakes = vi.fn()
      .mockImplementationOnce(async () => stored)
      .mockImplementationOnce(() => second.promise);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('old'));

    app.showRecording(recording('new'));
    app.navigate('home');
    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledTimes(2));
    // The line of the take that was replaced is not shown again while the new read is out.
    expect(lineTakeId(root)).toBeNull();

    stored = [take('new', 500, { section: CHORUS })];
    second.resolve(stored);
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('new'));
  });

  it('ignores the answer of a read that a newer one replaced', async () => {
    const first = deferred<readonly HistoryRecord[]>();
    const second = deferred<readonly HistoryRecord[]>();
    const onListTemplateTakes = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledOnce());

    app.showRecording(recording('new'));
    app.navigate('home');
    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledTimes(2));
    second.resolve([take('new', 500, { section: CHORUS })]);
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('new'));
    first.resolve([take('old', 100, { section: CHORUS })]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lineTakeId(root)).toBe('new');
  });

  it('reads again after a saved recording is deleted in Settings and the line goes with its take', async () => {
    let stored = [take('mine', 100, { section: CHORUS })];
    const onListTemplateTakes = vi.fn(async () => stored);
    mount({ onListTemplateTakes, onListRecordings: async () => [summary('mine')], onDeleteRecording: async () => { stored = []; } });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('mine'));

    root.querySelector<HTMLButtonElement>('[data-action="open-settings"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-action="request-delete-saved-recording"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-saved-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-saved-recording"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-saved-recordings-empty]')).not.toBeNull());
    window.dispatchEvent(new CustomEvent('vocaldrill:back'));
    await vi.waitFor(() => expect(root.querySelector('[data-resume-card]')).not.toBeNull());

    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(line(root)).toBeNull();
  });

  it('reads again after the result of a take is deleted', async () => {
    let stored = [take('mine', 100, { section: CHORUS })];
    const onListTemplateTakes = vi.fn(async () => stored);
    const app = mount({ onListTemplateTakes, onDeleteRecording: async () => { stored = []; } });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('mine'));

    app.showRecording(recording('mine'));
    root.querySelector<HTMLButtonElement>('[data-action="request-delete-recording"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-action="confirm-delete-recording"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-resume-card]')).not.toBeNull());

    await vi.waitFor(() => expect(onListTemplateTakes).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(line(root)).toBeNull();
  });

  it('reads only the takes of the resume song, never the history of every take', async () => {
    const onListTemplateTakes = vi.fn(async () => [take('mine', 100, { section: CHORUS })]);
    const onListHistory = vi.fn(async () => []);
    mount({ onListTemplateTakes, onListHistory });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('mine'));
    expect(onListTemplateTakes).toHaveBeenCalledWith('song-1');
    expect(onListHistory).not.toHaveBeenCalled();
  });

  it('reads again when the card resumes another section of the song, and draws that section', async () => {
    const stored = [take('chorus', 100, { section: CHORUS }), take('verse', 200, { section: VERSE })];
    const onListTemplateTakes = vi.fn(async () => stored);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('chorus'));

    app.setTemplates([song({ segment: { startSec: VERSE.startSec, endSec: VERSE.endSec, sourceDurationSec: 180 } })]);
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('verse'));
    expect(onListTemplateTakes).toHaveBeenCalledTimes(2);
  });

  it('keeps no other take than the one the card draws', async () => {
    // A second Home render with the same card reads nothing again, and the line is still the newest take's.
    const onListTemplateTakes = vi.fn(async () => [take('old', 100, { section: CHORUS }), take('new', 300, { section: CHORUS }), take('verse', 900, { section: VERSE })]);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('new'));
    app.setTemplates([song()]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onListTemplateTakes).toHaveBeenCalledOnce();
    expect(lineTakeId(root)).toBe('new');
  });

  it('reads again at once on Home when a take was stored, and the line moves to it', async () => {
    let stored = [take('old', 100, { section: CHORUS })];
    const onListTemplateTakes = vi.fn(async () => stored);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('old'));

    stored = [...stored, take('new', 500, { section: CHORUS })];
    app.takesChanged();
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('new'));
    expect(onListTemplateTakes).toHaveBeenCalledTimes(2);
  });

  it('reads again on the next Home when a take was stored while Practice was shown, and not before', async () => {
    let stored = [take('old', 100, { section: CHORUS })];
    const onListTemplateTakes = vi.fn(async () => stored);
    const app = mount({ onListTemplateTakes });
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('old'));

    app.navigate('practice');
    stored = [...stored, take('new', 500, { section: CHORUS })];
    app.takesChanged();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onListTemplateTakes).toHaveBeenCalledOnce();

    app.navigate('home');
    await vi.waitFor(() => expect(lineTakeId(root)).toBe('new'));
    expect(onListTemplateTakes).toHaveBeenCalledTimes(2);
  });

  it('draws the line in the pitch green of the light and the dark theme, each at least 3:1 on the card', async () => {
    const css = (await readFile(STYLES_URL, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /\.resume-pitch-line\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/color:\s*var\(--color-review-better\)/);
    expect(rule).toMatch(/block-size:\s*32px|height:\s*32px/);
    expect(rule).toMatch(/inline-size:\s*100%|width:\s*100%/);

    const value = (body: string, token: string) => new RegExp(`${token}:\\s*(#[0-9a-f]{6});`).exec(body)?.[1];
    const light = /(?:^|\})\s*:root\s*\{([^}]*--color-focus-surface[^}]*)\}/.exec(css)?.[1] ?? '';
    const dark = /\.app-shell\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const systemDark = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*\.app-shell\[data-theme="system"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255).map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const contrast = (a: string, b: string) => {
      const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
    };
    for (const [name, block] of [['light', light], ['dark', dark], ['system-dark', systemDark]] as const) {
      const green = value(block, '--color-review-better');
      const ground = value(block, '--color-hero') ?? value(light, '--color-hero');
      expect(green, name).toBeDefined();
      expect(contrast(green ?? '#000000', ground ?? '#000000'), name).toBeGreaterThanOrEqual(3);
    }
    // The dark green is the live curve's own pitch green.
    expect(value(dark, '--color-review-better')).toBe(value(dark, '--color-focus-curve-on'));
  });
});
