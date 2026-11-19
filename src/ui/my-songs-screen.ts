import { catalogSearchUrl, filterMrCatalog, type MrCatalogItem } from '../catalog/mr-catalog';
import { recentOrder, relativeDayLabel } from '../domain/library';
import { BUILTIN_WARMUP_ID } from '../practice/warmup-template';
import { libraryCopy, mrCatalogCopy, practiceScreenCopy, youtubeCopy, type AppLocale, type LibraryCopy } from '../i18n/catalog';
import { isYouTubeTemplate, type PracticeTemplate, type RecordingSummary } from '../storage/local-store';
import { bottomSheetMarkup } from './bottom-sheet';
import { songFileInputMarkup, sourceBadgeText } from './home-screen';
import { escapeAttribute, escapeHtml, rangeText } from './practice-screen';

/**
 * Markup of My songs (S7) and the add-song sheet (S3) (redesign §4 R1-4): the title line with the add button, the
 * songs in recent practice order, one of them open with its sections, the whole song, its takes and its menu, and
 * the warm-ups made earlier. Rows carry `data-patch-key`, so a redraw of the list keeps the row and the name being
 * typed in place.
 */

/** The takes of every song: the list read, null while it is read, or 'failed' when it could not be read. */
export type SongTakes = readonly RecordingSummary[] | null | 'failed';

export interface MySongsScreenState {
  locale: AppLocale;
  templates: readonly PracticeTemplate[];
  takes: SongTakes;
  /** The song row that is open; one at a time. */
  expandedTemplateId: string | null;
  /** The song whose name is being typed in its row, and the name typed so far. */
  renaming: { templateId: string; draft: string } | null;
  /** The time the recent practice days count from. */
  now: number;
}

const ICONS = {
  youtube: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>',
  play: '<svg class="detail-row-play" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  forward: '<svg class="sheet-option-chevron" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  add: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  chevron: '<svg class="song-row-chevron" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
} as const;

export function mySongsScreenMarkup(state: MySongsScreenState): string {
  const copy = libraryCopy(state.locale);
  const songs = recentOrder(state.templates.filter((template) => template.type === 'song'));
  const header = `<header class="tab-header"><h1 id="my-songs-title" class="tab-title"><span>${escapeHtml(copy.mySongsTitle)}</span> <span class="tab-title-meta">${escapeHtml(copy.mySongsMeta(songs.length))}</span></h1><button class="button button-quiet icon-button" type="button" data-action="open-add-song-sheet" aria-haspopup="dialog" aria-label="${escapeAttribute(copy.addSong)}">${ICONS.add}</button></header>`;
  const message = '<p class="my-songs-message" role="status"></p>';
  // Without songs only the empty hint shows where the songs are; warm-ups made earlier stay reachable below it.
  const songsPart = songs.length === 0
    ? `<p class="empty-state" data-my-songs-empty>${escapeHtml(copy.mySongsEmpty)}</p>`
    : `<ul class="song-list" data-song-list>${songs.map((song) => songRowMarkup(song, state, copy)).join('')}</ul>`;
  return `<div class="tab-screen my-songs-screen" data-tab-screen data-my-songs-screen>${header}${message}${songsPart}${warmupGroupMarkup(state.templates, copy)}</div>`;
}

/** The popular-song MR list of the add-song sheet (redesign §7 R2-3): the screen it shows and what the list screen holds. */
export interface CatalogSheetState {
  /** The sheet shows the list screen in place of the link screen. */
  screen: 'link' | 'list';
  /** The words typed in the search field. */
  query: string;
  /** The list is being read, could not be read, or is read. */
  load: 'loading' | 'failed' | 'ready';
  items: readonly MrCatalogItem[];
  /** A song is being prepared: the rows take no press. */
  busy: boolean;
  /** How a song without a video is opened once its video was found on YouTube: shared (Android) or pasted. */
  hint: 'android' | 'web';
}

/** What the add-song sheet offers to open from the clipboard in one tap. */
export type CopiedLink = 'video' | 'text';

export interface AddSongSheetState {
  locale: AppLocale;
  /** Says why a file was not added, or that a song is prepared; '' when there is nothing to say. */
  message: string;
  /** The link typed in the link row, kept across redraws. */
  linkDraft: string;
  /** Why the link typed opens no video, said under the link row; '' when there is nothing to say. */
  linkMessage: string;
  /**
   * The one-tap open of the clipboard the sheet offers: 'video' for the YouTube video link the web build read from it,
   * 'text' for the text the Android app's clipboard holds, read only when tapped (redesign §7 R2-2); null for none.
   */
  copiedLink: CopiedLink | null;
  /** The Android clipboard is being read for the tap: its open takes no other tap. */
  copiedLinkReading: boolean;
  /** Whether the sheet holds the page's one file input; Home's is beside its file tile. */
  fileInput: boolean;
  /** The popular-song MR list; null when the build bundled none, and the sheet has no entry to it. */
  catalog: CatalogSheetState | null;
}

/**
 * The add-song sheet (S3, redesign §4 R1-4, §7 R2-1, entry): the copied video in one tap when the clipboard holds one,
 * the link row with why a link opens no video, the karaoke channel hint, the entry to the popular-song MR list (R2-3)
 * where the build has one, and the file row; its line says why a file was not added, or that a song is prepared. The
 * list screen takes the place of all of these while it is shown.
 */
export function addSongSheetMarkup(state: AddSongSheetState): string {
  const copy = libraryCopy(state.locale);
  const youtube = youtubeCopy(state.locale);
  const fileInput = state.fileInput ? songFileInputMarkup() : '';
  const listScreen = state.catalog?.screen === 'list' ? mrCatalogScreenMarkup(state.locale, state.catalog, state.message) : null;
  const copied = state.copiedLink ? copiedLinkButtonMarkup(state.locale, state.copiedLink, state.copiedLinkReading) : '';
  const link = `<div class="youtube-link-row" data-youtube-link-row><label class="youtube-link-field"><span class="visually-hidden">${escapeHtml(youtube.linkLabel)}</span><input name="youtube-link" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="${escapeAttribute(youtube.linkPlaceholder)}" value="${escapeAttribute(state.linkDraft)}" data-sheet-control="youtube-link"></label>`
    + `<button class="button button-secondary" type="button" data-action="open-youtube-link" data-sheet-control="open-youtube-link">${escapeHtml(youtube.openLink)}</button></div>`
    + `<p class="sheet-message" data-youtube-link-message role="alert">${escapeHtml(state.linkMessage)}</p>`
    + `<p class="sheet-hint sheet-callout" data-karaoke-hint>${ICONS.info}<span>${escapeHtml(youtube.karaokeHint)}</span></p>`;
  const entry = state.catalog
    ? `<button class="sheet-option" type="button" data-patch-key="mr-entry" data-action="open-mr-catalog" data-sheet-control="mr-entry"><span class="song-icon">${ICONS.list}</span><span class="sheet-option-label">${escapeHtml(mrCatalogCopy(state.locale).entry)}</span>${ICONS.forward}</button>`
    : '';
  return bottomSheetMarkup({
    id: 'add-song',
    title: escapeHtml(copy.addSong),
    closeLabel: escapeAttribute(practiceScreenCopy(state.locale).closeSheet),
    body: listScreen !== null
      ? listScreen
      : `<p class="sheet-message" data-add-song-message role="status">${escapeHtml(state.message)}</p>${copied}${link}<div class="sheet-options">${entry}<button class="sheet-option" type="button" data-action="pick-song-file" data-sheet-control="pick-song-file"><span class="song-icon">${ICONS.file}</span><span class="sheet-option-label">${escapeHtml(copy.pickFile)}</span>${ICONS.forward}</button></div>${fileInput}`
  });
}

/**
 * The list screen of the popular-song MR list (redesign §7 R2-3): back to the link screen, the search field,
 * the songs, and under them the hint and the line that says why a song could not be opened. Only the part under the
 * field is drawn again as the words change, so the field keeps its focus and a Korean composition.
 */
function mrCatalogScreenMarkup(locale: AppLocale, catalog: CatalogSheetState, message: string): string {
  const copy = mrCatalogCopy(locale);
  return `<div class="mr-catalog" data-patch-key="mr-catalog" data-mr-catalog>`
    + `<button class="button button-quiet mr-catalog-back" type="button" data-action="close-mr-catalog" data-sheet-control="mr-back">${escapeHtml(copy.back)}</button>`
    + `<label class="mr-catalog-search"><span class="visually-hidden">${escapeHtml(copy.searchLabel)}</span><input name="mr-search" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" placeholder="${escapeAttribute(copy.searchLabel)}" value="${escapeAttribute(catalog.query)}" data-sheet-control="mr-search"></label>`
    + `<div class="mr-catalog-body" data-mr-catalog-body>${mrCatalogBodyMarkup(locale, catalog)}</div>`
    + `<div class="mr-catalog-footer"><p class="sheet-hint" data-mr-catalog-hint>${escapeHtml(catalog.hint === 'android' ? copy.hintAndroid : copy.hintWeb)}</p>`
    + `<p class="sheet-message" data-add-song-message role="status">${escapeHtml(message)}</p></div></div>`;
}

/**
 * What the list screen shows under its search field: the loading line, the failure line with its retry, the line for no
 * song found, or the songs whose title or artist hold the words typed. A song with a video is a button that opens it as
 * S3's Open does; one without is a link to its YouTube search, opened outside the app as the MR search of a blocked video is.
 */
export function mrCatalogBodyMarkup(locale: AppLocale, catalog: CatalogSheetState): string {
  const copy = mrCatalogCopy(locale);
  if (catalog.load === 'loading') {
    return `<p class="sheet-hint" data-mr-catalog-status role="status">${escapeHtml(copy.loading)}</p>`;
  }
  if (catalog.load === 'failed') {
    return `<p class="sheet-message" data-mr-catalog-status role="alert">${escapeHtml(copy.loadFailed)}</p>`
      + `<button class="button button-secondary" type="button" data-action="retry-mr-catalog" data-sheet-control="mr-retry">${escapeHtml(copy.retry)}</button>`;
  }
  const found = new Set(filterMrCatalog(catalog.items, catalog.query));
  if (found.size === 0) {
    return `<p class="detail-empty" data-mr-catalog-empty>${escapeHtml(copy.noMatch)}</p>`;
  }
  const rows = catalog.items.flatMap((item, index) => (found.has(item) ? [mrCatalogRowMarkup(locale, item, index, catalog.busy)] : []));
  return `<ul class="mr-catalog-list" data-mr-catalog-list>${rows.join('')}</ul>`;
}

function mrCatalogRowMarkup(locale: AppLocale, item: MrCatalogItem, index: number, busy: boolean): string {
  const text = `<span class="row-main"><strong class="mr-catalog-title" data-mr-catalog-title data-user-copy>${escapeHtml(item.title)}</strong><small class="mr-catalog-artist" data-mr-catalog-artist data-user-copy>${escapeHtml(item.artist)}</small></span>`;
  if (item.videoId === undefined) {
    // The search opens outside the app as the MR search of a blocked video does; Android hands it to the YouTube app.
    const searchName = `<span class="visually-hidden">${escapeHtml(youtubeCopy(locale).searchMr)}</span>`;
    return `<li data-patch-key="mr-row-${index}"><a class="mr-catalog-row" href="${escapeAttribute(catalogSearchUrl(item))}" target="_blank" rel="noopener noreferrer" data-mr-catalog-row="${index}" data-sheet-control="mr-row-${index}">${text}${searchName}</a></li>`;
  }
  const badge = `<span class="source-badge" data-mr-catalog-badge>${escapeHtml(mrCatalogCopy(locale).badge)}</span>`;
  return `<li data-patch-key="mr-row-${index}"><button class="mr-catalog-row" type="button" data-action="open-mr-song" data-mr-catalog-row="${index}" data-sheet-control="mr-row-${index}"${busy ? ' aria-disabled="true"' : ''}>${text}${badge}</button></li>`;
}

/**
 * The add-song sheet's one-tap open of the clipboard: the YouTube video whose link the web build read from it, or the
 * text the Android clipboard holds, disabled while it is read.
 */
export function copiedLinkButtonMarkup(locale: AppLocale, copied: CopiedLink, reading = false): string {
  const copy = youtubeCopy(locale);
  return copied === 'video'
    ? `<button class="button button-primary button-wide" type="button" data-action="open-copied-youtube-link" data-sheet-control="open-copied-link">${escapeHtml(copy.openCopied)}</button>`
    : `<button class="button button-primary button-wide" type="button" data-action="open-copied-text" data-sheet-control="open-copied-link"${reading ? ' aria-busy="true" disabled' : ''}>${escapeHtml(copy.openCopiedText)}</button>`;
}

function songRowMarkup(song: PracticeTemplate, state: MySongsScreenState, copy: LibraryCopy): string {
  const id = escapeAttribute(song.id);
  const expanded = state.expandedTemplateId === song.id;
  const takes = Array.isArray(state.takes) ? state.takes.filter((take) => take.templateId === song.id) : null;
  const takeCount = takes ? copy.takeCount(takes.length) : copy.takeCountUnknown;
  const summary = `${copy.sectionCount(song.sections?.length ?? 0)} · ${takeCount} · ${dayLabel(song.lastPracticedAt, state.now, state.locale, copy)}`;
  const badge = `<span class="source-badge${isYouTubeTemplate(song) ? ' source-badge-youtube' : ''}" data-source-badge>${escapeHtml(sourceBadgeText(song, state.locale))}</span>`;
  const meta = `<span class="song-row-meta"><span data-song-summary>${escapeHtml(summary)}</span></span>`;
  const icon = `<span class="song-icon" aria-hidden="true">${isYouTubeTemplate(song) ? ICONS.youtube : ICONS.file}</span>`;
  const head = state.renaming?.templateId === song.id
    ? `<div class="song-row-head song-row-renaming"><label class="song-rename"><span class="visually-hidden">${escapeHtml(copy.renameLabel)}</span><input name="song-name" value="${escapeAttribute(state.renaming.draft)}" autocomplete="off" enterkeyhint="done"></label><span class="song-row-meta">${badge}<span data-song-summary>${escapeHtml(summary)}</span></span></div>`
    : `<button class="song-row-head song-row-toggle" type="button" data-action="toggle-song-row" aria-expanded="${expanded}">${icon}<span class="row-main"><span class="song-row-title"><strong data-song-name data-user-copy>${escapeHtml(song.name)}</strong>${badge}</span>${meta}</span>${ICONS.chevron}</button>`;
  return `<li class="song-row" data-song-row="${id}" data-patch-key="song-${id}">${head}${expanded ? songDetailMarkup(song, takes, state.locale, copy) : ''}</li>`;
}

/** The open song: its saved sections, the whole song, its takes newest first and its menu. */
function songDetailMarkup(song: PracticeTemplate, takes: readonly RecordingSummary[] | null, locale: AppLocale, copy: LibraryCopy): string {
  const id = escapeAttribute(song.id);
  const sections = song.sections ?? [];
  const sectionRows = sections.length === 0
    ? `<p class="detail-empty" data-no-sections>${escapeHtml(copy.noSections)}</p>`
    : `<ul class="detail-list">${sections.map((section) => `<li><button class="detail-row" type="button" data-action="open-section" data-template-id="${id}" data-section-id="${escapeAttribute(section.id)}"><span class="detail-row-bar" aria-hidden="true"></span><span class="detail-row-text"><span class="detail-row-line"><strong data-section-name data-user-copy>${escapeHtml(section.name)}</strong><span class="detail-time" data-section-times>${rangeText(section)}</span></span>${section.memo ? `<small data-section-memo data-user-copy>${escapeHtml(section.memo)}</small>` : ''}</span>${ICONS.play}</button></li>`).join('')}</ul>`;
  return `<div class="song-detail" data-song-detail>`
    + `<section class="detail-group"><h3>${escapeHtml(copy.sectionsTitle)}</h3>${sectionRows}<button class="button button-secondary button-wide" type="button" data-action="open-whole-song" data-template-id="${id}">${escapeHtml(copy.wholeSongAction)}</button></section>`
    + `<section class="detail-group"><h3>${escapeHtml(copy.takesTitle)}</h3>${takeRowsMarkup(takes, locale, copy)}</section>`
    + `<div class="song-menu"><button class="button button-quiet" type="button" data-action="rename-song" data-template-id="${id}">${escapeHtml(copy.renameAction)}</button><button class="button button-quiet" type="button" data-action="request-delete-template" data-template-id="${id}">${escapeHtml(copy.deleteAction)}</button></div>`
    + '</div>';
}

// Takes that could not be read show nothing here: My songs says so on its line, never that there are none.
function takeRowsMarkup(takes: readonly RecordingSummary[] | null, locale: AppLocale, copy: LibraryCopy): string {
  if (takes === null) {
    return '';
  }
  if (takes.length === 0) {
    return `<p class="detail-empty" data-take-empty>${escapeHtml(copy.noTakes)}</p>`;
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const rows = [...takes].sort((left, right) => right.createdAt - left.createdAt).map((take) => `<li><button class="detail-row" type="button" data-action="open-take" data-recording-id="${escapeAttribute(take.id)}"><span class="detail-row-text"><span class="detail-row-line"><span>${escapeHtml(date.format(new Date(take.createdAt)))}</span><span class="detail-time">${takeDuration(take.durationMs)} · ${escapeHtml(take.hasVideo ? copy.takeVideo : copy.takeAudio)}</span></span></span>${ICONS.play}</button></li>`).join('');
  return `<ul class="detail-list">${rows}</ul>`;
}

/** The warm-ups made earlier, to open or delete; the built-in one is not among them. None, no group. */
function warmupGroupMarkup(templates: readonly PracticeTemplate[], copy: LibraryCopy): string {
  const warmups = recentOrder(templates.filter((template) => template.type === 'warmup' && template.id !== BUILTIN_WARMUP_ID));
  if (warmups.length === 0) {
    return '';
  }
  const rows = warmups.map((warmup) => {
    const id = escapeAttribute(warmup.id);
    return `<li class="warmup-row" data-warmup-row="${id}" data-patch-key="warmup-${id}"><button class="warmup-row-open" type="button" data-action="open-template" data-template-id="${id}"><strong data-user-copy>${escapeHtml(warmup.name)}</strong></button><button class="button button-quiet" type="button" data-action="request-delete-template" data-template-id="${id}">${escapeHtml(copy.deleteAction)}</button></li>`;
  }).join('');
  return `<section class="warmup-group" data-warmup-group aria-labelledby="warmup-group-title"><h2 id="warmup-group-title" class="tab-section-title">${escapeHtml(copy.warmupGroupTitle)}</h2><ul class="song-list">${rows}</ul></section>`;
}

export function dayLabel(at: number | undefined, now: number, locale: AppLocale, copy: LibraryCopy): string {
  const label = relativeDayLabel(at, now);
  switch (label.kind) {
    case 'today':
      return copy.today;
    case 'yesterday':
      return copy.yesterday;
    case 'never':
      return copy.neverPractised;
    case 'days':
      return copy.daysAgo(label.n);
    case 'date':
      return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(label.year, label.month - 1, label.day));
  }
}

export function takeDuration(durationMs: number): string {
  const wholeSeconds = Math.round(Math.max(0, durationMs) / 1_000);
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}
