import { findMatchingSection } from '../domain/sections';
import { isUnplayableTemplate, recentSongs } from '../domain/library';
import { practiceRange } from '../domain/models';
import { libraryCopy, nativeAdCopy, sectionCopy, uiFeedbackMessage, youtubeCopy, type AppLocale, type LibraryCopy } from '../i18n/catalog';
import { isYouTubeTemplate, type PracticeTemplate, type StoredTake } from '../storage/local-store';
import { bottomSheetMarkup } from './bottom-sheet';
import { emptyStateMarkup } from './empty-state';
import { noteToMidi, projectPitchWindow, type PitchChartSample } from './pitch-chart';
import { escapeAttribute, escapeHtml, rangeText } from './practice-screen';
import { songArtworkMarkup } from './song-artwork';

/**
 * Markup of Home (S2) and of the tab bar of the tab screens (redesign §4 R1-4): from the top the title line with
 * the settings gear, the resume card, the new start tiles, the recent songs and the recovery area the app builds.
 * Copy is written for the locale; names the student gave are user copy.
 */

export type TabView = 'home' | 'my-songs' | 'history';

/** The audio files a song can be added from (redesign §4 R1-4, adding a song). */
export const SONG_FILE_ACCEPT = 'audio/mpeg,audio/mp4,audio/wav';

export interface LastPracticeState {
  lastPracticeTemplateId: string | null;
  lastPracticeReadFailed: boolean;
}

export interface HomeScreenState {
  locale: AppLocale;
  templates: readonly PracticeTemplate[];
  lastPractice: LastPracticeState;
  /** The recovery area of interrupted recordings, already built by the app; '' when there is none. */
  recovery: string;
  /** A song is being prepared from a picked file: the file tile shows it is busy. */
  addingSong: boolean;
  /** The stored takes the resume card's pitch line is drawn from; null until they are read or when they could not be. */
  takes: readonly ResumeTake[] | null;
}

/** What the resume card needs of a stored take (redesign §12-7). */
export type ResumeTake = StoredTake;

const ICONS = {
  settings: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  warmup: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0"/><path d="M2 17c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0" opacity=".45"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  freeSing: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  youtube: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  resume: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
  fileSmall: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  youtubeSmall: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
  history: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7.5V12l3 2"/></svg>',
  songs: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>'
} as const;

export function homeScreenMarkup(state: HomeScreenState): string {
  const copy = libraryCopy(state.locale);
  return `<div class="tab-screen home-screen" data-tab-screen data-home-screen>`
    + `<header class="tab-header"><h1 id="home-title" class="tab-title">${escapeHtml(copy.homeTitle)}</h1><button class="button button-quiet icon-button" type="button" data-action="open-settings" aria-label="${escapeAttribute(copy.settingsAction)}">${ICONS.settings}</button></header>`
    // Redesign 2026-11 §4 screen height amendment: only the content box under the title line scrolls.
    + '<div class="tab-scroll" data-tab-scroll>'
    + '<p class="home-message" role="status"></p>'
    + resumeCardMarkup(state.templates, state.lastPractice, state.locale, state.takes)
    // Redesign §12-2: the songs the student comes back to come before the ways to start a new one.
    + recentSongsMarkup(state.templates, state.locale, copy)
    + newStartMarkup(copy, state.locale, state.addingSong)
    + state.recovery
    + '</div></div>';
}

/** The tab bar of Home, My songs and History; the current tab is marked as the page. */
export function tabBarMarkup(locale: AppLocale, current: TabView): string {
  const copy = libraryCopy(locale);
  const tab = (view: TabView, action: string, icon: string, label: string) => `<button class="tab-button" type="button" data-action="${action}"${view === current ? ' aria-current="page"' : ''}>${icon}<span>${escapeHtml(label)}</span></button>`;
  return `<nav class="tab-bar" data-tab-bar aria-label="${escapeAttribute(copy.tabBarLabel)}">${tab('home', 'open-home', ICONS.home, copy.homeTab)}${tab('my-songs', 'open-my-songs', ICONS.songs, copy.mySongsTab)}${tab('history', 'open-history', ICONS.history, copy.historyTab)}</nav>`;
}

/**
 * The hidden file input the file tile and the add-song sheet open; a picked file adds a song. It is not rendered, so
 * it is no touch target of its own; a click from its control still opens the system file picker.
 */
export function songFileInputMarkup(): string {
  return `<input type="file" accept="${SONG_FILE_ACCEPT}" data-song-file-input hidden>`;
}

/** The key of a song and its tempo when it is not 100% (redesign §4 R1-4, the resume card). */
export function keyAndTempoSummary(template: PracticeTemplate, copy: LibraryCopy): string {
  const tempoPercent = Math.round((template.tempoRate ?? 1) * 100);
  const key = copy.keySummary(template.semitoneShift);
  return tempoPercent === 100 ? key : `${key} · ${copy.tempoSummary(tempoPercent)}`;
}

/**
 * The song of the resume card: the last practice song when it is listed and the player can play it, none when it could
 * not be read.
 */
export function resumeSongOf(templates: readonly PracticeTemplate[], lastPractice: LastPracticeState): PracticeTemplate | null {
  if (lastPractice.lastPracticeReadFailed) {
    return null;
  }
  return templates.find((listed) => listed.id === lastPractice.lastPracticeTemplateId && listed.type === 'song' && !isUnplayableTemplate(listed)) ?? null;
}

/** The resume card's summary: a YouTube song has no key, only its tempo when it is not 100% (redesign §7 R2-1). */
function resumeSummary(template: PracticeTemplate, copy: LibraryCopy): string {
  if (!isYouTubeTemplate(template)) {
    return keyAndTempoSummary(template, copy);
  }
  const tempoPercent = Math.round((template.tempoRate ?? 1) * 100);
  return tempoPercent === 100 ? '' : copy.tempoSummary(tempoPercent);
}

/** The source badge of a song in My songs and on Home: YouTube or a file (redesign §7 R2-1, My songs and Home). */
export function sourceBadgeText(song: PracticeTemplate, locale: AppLocale): string {
  return isYouTubeTemplate(song) ? youtubeCopy(locale).badge : libraryCopy(locale).fileBadge;
}

/**
 * Whether Home shows the title of a YouTube song, in the resume card or a recent row (redesign §8, §7 R2-1): that
 * Home has no banner. Before the song list was read it may show one, so it counts as shown.
 */
export function homeShowsYouTubeTitle(templates: readonly PracticeTemplate[] | null, lastPractice: LastPracticeState): boolean {
  if (templates === null) {
    return true;
  }
  const resume = resumeSongOf(templates, lastPractice);
  return (resume !== null && isYouTubeTemplate(resume)) || recentSongs(templates, 3).some(isYouTubeTemplate);
}

/**
 * The resume card: the last practice song with its current range, named by the saved section equal to it, as the
 * whole song, or by its times, its key and tempo, and the button that opens it. Without such a song a short hint
 * takes its place; a last practice song that could not be read is said there instead.
 */
function resumeCardMarkup(templates: readonly PracticeTemplate[], lastPractice: LastPracticeState, locale: AppLocale, takes: readonly ResumeTake[] | null): string {
  if (lastPractice.lastPracticeReadFailed) {
    return `<p class="resume-card resume-card-failure" data-resume-read-failure role="status">${escapeHtml(uiFeedbackMessage(locale, 'last-practice-read-failed'))}</p>`;
  }
  const copy = libraryCopy(locale);
  const template = resumeSongOf(templates, lastPractice);
  if (!template) {
    return emptyStateMarkup('data-resume-empty', 'music', [copy.resumeEmpty]);
  }
  const durationSec = template.source.durationSec;
  const section = findMatchingSection(template.sections ?? [], template.segment, durationSec);
  const range = section ? section.name : template.segment === null ? sectionCopy(locale).wholeSong : rangeText(practiceRange(template.segment, durationSec));
  // Redesign §12-2: no kicker line over the name; the resume title names the card for assistive technology only.
  return `<section class="resume-card" data-resume-card aria-label="${escapeAttribute(copy.resumeTitle)}">`
    + `<strong class="resume-name" data-resume-name data-user-copy>${escapeHtml(template.name)}</strong>`
    + `<p class="resume-meta"><span data-resume-range data-user-copy>${escapeHtml(range)}</span><span data-resume-summary>${escapeHtml(resumeSummary(template, copy))}</span></p>`
    + resumePitchLineMarkup(template, takes)
    + `<button class="button button-primary button-wide" type="button" data-action="resume-practice" data-resume-template-id="${escapeAttribute(template.id)}">${ICONS.resume}${escapeHtml(copy.resumeAction)}</button></section>`;
}

const toMs = (seconds: number): number => Math.round(seconds * 1000);

/**
 * The take the resume card draws (redesign §12-7): the newest take of the song sung over the section the card
 * resumes at millisecond precision. A card that resumes the whole song draws the newest take that has no section or
 * one over the whole song, which is how a take of a song with no range is stored.
 */
export function resumeTakeOf(template: PracticeTemplate, takes: readonly ResumeTake[]): ResumeTake | null {
  const range = template.segment ?? { startSec: 0, endSec: template.source.durationSec };
  let newest: ResumeTake | null = null;
  for (const candidate of takes) {
    const section = candidate.take.section;
    const overRange = section !== null && toMs(section.startSec) === toMs(range.startSec) && toMs(section.endSec) === toMs(range.endSec);
    const sungOver = candidate.templateId === template.id && (overRange || (template.segment === null && section === null));
    if (sungOver && (newest === null || candidate.createdAt > newest.createdAt)) {
      newest = candidate;
    }
  }
  return newest;
}

const PITCH_LINE_WIDTH = 300;
const PITCH_LINE_HEIGHT = 32;
/** Room kept above and below the line so its 2 px stroke is never cut at the lowest and highest pitch. */
const PITCH_LINE_PADDING = 3;

/**
 * The real pitch line of the newest take of the resume card's section (redesign §12-7): one decorative path of the
 * voiced frames, with a gap where the take was unvoiced, scaled to the take's own lowest and highest pitch. Empty
 * without a take and for a take with fewer than two voiced frames: no placeholder curve is ever drawn.
 */
export function resumePitchLineMarkup(template: PracticeTemplate, takes: readonly ResumeTake[] | null): string {
  const take = takes === null ? null : resumeTakeOf(template, takes);
  if (take === null) {
    return '';
  }
  const frames: PitchChartSample[] = take.pitchSamples.map((sample) => ({ timestampMs: sample.timestampMs, note: sample.note, cents: sample.cents, voiced: sample.voiced }));
  const voiced = frames.flatMap((frame) => {
    const midi = frame.voiced ? noteToMidi(frame.note) : null;
    return midi === null ? [] : [{ timestampMs: frame.timestampMs, midi: midi + frame.cents / 100 }];
  });
  if (voiced.length < 2) {
    return '';
  }
  const lowest = Math.min(...voiced.map((frame) => frame.midi));
  const highest = Math.max(...voiced.map((frame) => frame.midi));
  // A take sung on one pitch is a flat line in the middle.
  const viewport = lowest === highest ? { lowMidi: lowest - 1, highMidi: highest + 1 } : { lowMidi: lowest, highMidi: highest };
  const firstMs = voiced[0].timestampMs;
  const lastMs = voiced[voiced.length - 1].timestampMs;
  const { segments } = projectPitchWindow(frames, {
    viewport,
    nowMs: lastMs,
    windowMs: Math.max(1, lastMs - firstMs),
    width: PITCH_LINE_WIDTH,
    height: PITCH_LINE_HEIGHT - 2 * PITCH_LINE_PADDING,
    left: 0,
    top: PITCH_LINE_PADDING
  });
  const point = (frame: { x: number; y: number }, command: 'M' | 'L') => `${command} ${frame.x.toFixed(1)} ${frame.y.toFixed(1)}`;
  // A lone frame is drawn as a zero-length stroke, which the round cap makes a dot.
  const path = segments
    .map(({ points }) => (points.length === 1 ? `${point(points[0], 'M')} ${point(points[0], 'L')}` : points.map((frame, index) => point(frame, index === 0 ? 'M' : 'L')).join(' ')))
    .join(' ');
  return `<svg class="resume-pitch-line" data-resume-pitch-line="${escapeAttribute(take.id)}" viewBox="0 0 ${PITCH_LINE_WIDTH} ${PITCH_LINE_HEIGHT}" width="${PITCH_LINE_WIDTH}" height="${PITCH_LINE_HEIGHT}" preserveAspectRatio="none" aria-hidden="true" focusable="false">`
    + `<path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

/**
 * The four new start rows in one list (redesign §12-2): a YouTube link opens the add-song sheet at its link row
 * (redesign §7 R2-1, entry), a file opens the system file picker at once, a warm-up or free sing opens Practice. Each
 * row has a bare line icon in tertiary ink, no colour well (§12-6).
 */
function newStartMarkup(copy: LibraryCopy, locale: AppLocale, addingSong: boolean): string {
  const row = (action: string, icon: string, label: string, busy = false) => `<li><button class="start-row" type="button" data-action="${action}"${busy ? ' aria-busy="true"' : ''}>`
    + `<span class="start-row-icon" aria-hidden="true">${icon}</span><span class="start-row-label">${escapeHtml(label)}</span><span class="start-row-chevron" aria-hidden="true">${ICONS.chevron}</span></button></li>`;
  return `<section class="new-start" data-new-start aria-labelledby="new-start-title"><h2 id="new-start-title" class="tab-section-title">${escapeHtml(copy.newStartTitle)}</h2><ul class="start-rows">`
    + row('open-youtube-link-sheet', ICONS.youtube, youtubeCopy(locale).linkTile)
    + row('pick-song-file', ICONS.file, copy.fileTile, addingSong)
    + row('open-warmup-program', ICONS.warmup, copy.warmupTile)
    + row('start-free-sing', ICONS.freeSing, copy.freeSingTile)
    + `</ul>${songFileInputMarkup()}</section>`;
}

/** The three most recently practised songs, each with its summary and a play button that opens it; none without songs. */
function recentSongsMarkup(templates: readonly PracticeTemplate[], locale: AppLocale, copy: LibraryCopy): string {
  const songs = recentSongs(templates, 3);
  if (songs.length === 0) {
    return '';
  }
  const rows = songs.map((song) => {
    // A YouTube song has no key to sum up (redesign §7 R2-1, My songs and Home).
    const parts = [sourceBadgeText(song, locale), copy.sectionCount(song.sections?.length ?? 0)];
    const summary = (isYouTubeTemplate(song) ? parts : [...parts, copy.keySummary(song.semitoneShift)]).join(' · ');
    const icon = isYouTubeTemplate(song) ? ICONS.youtubeSmall : ICONS.fileSmall;
    return `<li class="recent-song" data-recent-song>${songArtworkMarkup(song, icon)}<span class="row-main"><strong data-recent-name data-user-copy>${escapeHtml(song.name)}</strong><small data-recent-summary>${escapeHtml(summary)}</small></span>`
      + `<button class="round-play" type="button" data-action="open-template" data-template-id="${escapeAttribute(song.id)}" aria-label="${escapeAttribute(copy.openSong(song.name))}">${ICONS.play}</button></li>`;
  }).join('');
  return `<section class="recent-songs" data-recent-songs aria-labelledby="recent-title"><div class="tab-section-heading"><h2 id="recent-title" class="tab-section-title">${escapeHtml(copy.recentTitle)}</h2><button class="button button-quiet" type="button" data-action="open-my-songs">${escapeHtml(copy.seeAll)}</button></div><ul class="song-list">${rows}</ul></section>`;
}

export interface AdChoiceSheetState {
  locale: AppLocale;
  /** The choice is being saved: neither button takes a press. */
  saving: boolean;
  /** Why the last choice was not saved; '' when there is none. */
  message: string;
  /** The privacy policy link, built by the app for the platform. */
  privacyLink: string;
}

/**
 * The Android ad choice sheet over Home after the first practice (S12, redesign §4 R1-5): the first practice, how
 * the app is free, the two choices told apart, the privacy policy and where the choice can be changed. It has no
 * close button and its backdrop closes nothing; the app shows its layer while it asks.
 */
export function adChoiceSheetMarkup(state: AdChoiceSheetState): string {
  const copy = nativeAdCopy(state.locale);
  const disabled = state.saving ? ' disabled' : '';
  const choice = (consent: 'accepted' | 'declined', label: string, style: string) => `<button class="button ${style} button-wide" type="button" data-action="choose-ad-consent" data-ad-consent="${consent}" data-sheet-control="${consent}"${disabled}>${escapeHtml(label)}</button>`;
  return bottomSheetMarkup({
    id: 'ad-choice',
    title: escapeHtml(copy.sheetTitle),
    closeLabel: '',
    dismissible: false,
    // Redesign §4 S12 mockup: what the two choices mean sits in a quiet well, and the two choices are equal buttons.
    body: `<p class="sheet-copy">${escapeHtml(copy.sheetFreeBody)}</p><p class="sheet-copy ad-choice-explain">${escapeHtml(copy.sheetChoiceBody)}</p>`
      + `<div class="ad-choice-actions" role="group" aria-label="${escapeAttribute(copy.choiceGroupLabel)}">${choice('accepted', copy.personalisedOption, 'button-primary')}${choice('declined', copy.nonPersonalisedOption, 'button-primary')}</div>`
      + `<p class="sheet-message" data-ad-choice-message role="alert">${escapeHtml(state.message)}</p>`
      + state.privacyLink
      + `<p class="sheet-hint">${escapeHtml(copy.sheetChangeLater)}</p>`
  });
}
