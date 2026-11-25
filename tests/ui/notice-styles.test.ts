import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Redesign 2026-11 §4 "같은 역할 컴포넌트 — 안내 문장과 메시지" (owner decision 2026-11-22): every grey hint sentence is
// 13 px and every error or status message 14 px, whatever the screen. Many of the messages show only after something
// fails, so the style sheet is read here: one rule sizes each group, and no other rule may size one of its members.
// work/evidence/playwright-notices.spec.mjs measures the hints a browser can reach.

const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'styles.css'), 'utf8');

const HINTS = [
  'sheet-hint', 'sheet-callout', 'youtube-panel-hint', 'practice-media-hint', 'take-guide-none', 'range-hint', 'range-record-note',
  'warmup-step-hint', 'warmup-stop-hint', 'warmup-earphones', 'onboarding-earphone', 'onboarding-option-note'
] as const;
const MESSAGES = [
  'home-message', 'my-songs-message', 'practice-message', 'sheet-message', 'sheet-pending', 'youtube-panel-message',
  'take-guide-message', 'take-guide-saved', 'practice-range-message', 'range-message', 'range-share-status', 'warmup-message',
  'onboarding-message', 'onboarding-denied', 'result-message', 'settings-message'
] as const;

interface Rule {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

/** Every rule of the sheet, those inside an at-rule included, with its selector list and its declarations. */
function rules(source: string): Rule[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  return Array.from(text.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((match) => ({
    selectors: (match[1] ?? '').split(',').map((part) => part.trim()).filter((part) => part !== ''),
    declarations: new Map(Array.from((match[2] ?? '').matchAll(/([a-z-]+)\s*:\s*([^;]+)(?:;|$)/g))
      .map((declaration) => [declaration[1] ?? '', (declaration[2] ?? '').trim()]))
  }));
}

/** Whether the selector styles an element of the class itself, not one inside it. */
function styles(selector: string, name: string): boolean {
  const subject = selector.split(/\s+|>|\+|~/).filter((part) => part !== '').at(-1) ?? '';
  return new RegExp(`\\.${name}(?![\\w-])`).test(subject) && !/::?(before|after)/.test(subject);
}

/** The rules that set the type size of an element of the class, by `font-size` or by the `font` shorthand. */
function sizing(source: string, name: string): Rule[] {
  return rules(source).filter((rule) => rule.selectors.some((selector) => styles(selector, name))
    && (rule.declarations.has('font-size') || rule.declarations.has('font')));
}

describe('the helpers (the checks below are not blind)', () => {
  it('finds a rule that sizes the class itself, inside an at-rule too, and not one that sizes something inside it', () => {
    const sheet = '.a { font-size: 1px; }\n@media (x) { .b .a { font-size: 2px; } }\n.a span { font-size: 3px; }\n.a::before { font-size: 4px; }\n.ab { font-size: 5px; }\n.c, .a { font: 6px serif; }';

    expect(sizing(sheet, 'a').map((rule) => rule.declarations.get('font-size') ?? rule.declarations.get('font'))).toEqual(['1px', '2px', '6px serif']);
  });
});

describe('hint sentences and messages', () => {
  it('sets hints at 13 px and messages at 14 px with the type tokens', () => {
    expect(rules(css).find((rule) => rule.selectors.includes(':root'))?.declarations.get('--text-hint')).toBe('0.8125rem');
    expect(rules(css).find((rule) => rule.selectors.includes(':root'))?.declarations.get('--text-sm')).toBe('0.875rem');
  });

  it.each(HINTS)('sizes the hint .%s by the one hint rule only', (name) => {
    const found = sizing(css, name);

    expect(found).toHaveLength(1);
    expect(found[0]?.declarations.get('font-size')).toBe('var(--text-hint)');
    expect(found[0]?.selectors.length).toBe(HINTS.length);
  });

  it.each(MESSAGES)('sizes the message .%s by the one message rule only', (name) => {
    const found = sizing(css, name);

    expect(found).toHaveLength(1);
    expect(found[0]?.declarations.get('font-size')).toBe('var(--text-sm)');
    expect(found[0]?.selectors.length).toBe(MESSAGES.length);
  });
});
