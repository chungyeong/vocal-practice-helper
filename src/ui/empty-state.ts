import { escapeHtml } from './practice-screen';

// Redesign 2026-11 §4 "같은 역할 컴포넌트" (owner feedback 16, 2026-11-22): every empty state of the app is this one
// card, a 24 px icon on the left and left-aligned text, so the seven of them share one look and cannot drift apart.
const ICONS = {
  music: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  history: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7.5V12l3 2"/></svg>'
} as const;

export type EmptyStateIcon = keyof typeof ICONS;

/**
 * The empty-state card. `marker` is the bare data attribute that names the card (as `data-my-songs-empty`); each line
 * is one paragraph of the text, in order.
 */
export function emptyStateMarkup(marker: string, icon: EmptyStateIcon, lines: readonly string[]): string {
  const text = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  return `<div class="empty-state" ${marker}>${ICONS[icon]}<div class="empty-state-text">${text}</div></div>`;
}
