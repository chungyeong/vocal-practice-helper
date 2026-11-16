// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { guideCopy } from '../../src/i18n/catalog';
import { guideMarkup } from '../../src/ui/take-guide-markup';

// redesign-2026-11.md §6 R3-5: what the button area of a take shows in each phase.
function render(view: Parameters<typeof guideMarkup>[1], locale: Parameters<typeof guideMarkup>[0] = 'ko', surface: Parameters<typeof guideMarkup>[2] = 'review'): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = guideMarkup(locale, view, surface);
  return host;
}

describe('the guide area of a take', () => {
  it('shows nothing without an offer', () => {
    expect(guideMarkup('ko', null, 'review')).toBe('');
  });

  it('shows the one line instead of the button when no note was held long enough', () => {
    const host = render({ offer: 'no-notes', phase: 'idle' });
    expect(host.querySelector('[data-guide-none]')?.textContent).toBe('기준으로 쓸 만큼 길게 머문 음이 없었어요');
    expect(host.querySelector('button')).toBeNull();
  });

  it('shows the button, enabled, with nothing else when idle', () => {
    const host = render({ offer: 'button', phase: 'idle' });
    const button = host.querySelector<HTMLButtonElement>('[data-action="review-use-as-guide"]');
    expect(button?.textContent).toBe('이 테이크를 기준으로');
    expect(button?.disabled).toBe(false);
    expect(host.querySelector('[data-guide-message]')?.textContent).toBe('');
    expect(host.querySelector('[data-guide-dialog]')).toBeNull();
    expect(host.querySelector('[data-guide-saved]')).toBeNull();
  });

  it('disables the button while it saves', () => {
    expect(render({ offer: 'button', phase: 'saving' }).querySelector<HTMLButtonElement>('[data-action="review-use-as-guide"]')?.disabled).toBe(true);
  });

  it('says it was not saved and keeps the button usable after a failure', () => {
    const host = render({ offer: 'button', phase: 'failed' });
    expect(host.querySelector('[data-guide-message]')?.textContent).toBe('기준을 저장하지 못했어요');
    expect(host.querySelector<HTMLButtonElement>('[data-action="review-use-as-guide"]')?.disabled).toBe(false);
  });

  it('puts a line that cannot be pressed in place of the button once saved', () => {
    const host = render({ offer: 'button', phase: 'saved' });
    expect(host.querySelector('[data-guide-saved]')?.textContent).toBe('이 구간의 기준으로 저장했어요');
    expect(host.querySelector('button')).toBeNull();
  });

  it('asks in a dialog with a cancel and a replace button while the button waits', () => {
    const host = render({ offer: 'button', phase: 'confirm' });
    const dialog = host.querySelector('[data-guide-dialog]');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.querySelector('h2')?.textContent).toBe('이 구간의 기준을 이 테이크로 바꿀까요?');
    expect(dialog?.querySelector('[data-action="cancel-guide-replace"]')?.textContent).toBe('취소');
    expect(dialog?.querySelector('[data-action="confirm-guide-replace"]')?.textContent).toBe('바꾸기');
    expect(dialog?.getAttribute('aria-labelledby')).toBe(dialog?.querySelector('h2')?.id);
  });

  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('words the button for the current take only in the comparison, in %s', (locale) => {
    const copy = guideCopy(locale);
    const button = (surface: 'review' | 'compare') => render({ offer: 'button', phase: 'idle' }, locale, surface).querySelector('[data-action="review-use-as-guide"]')?.textContent;
    expect(button('compare')).toBe(copy.useCurrentAsGuide);
    expect(button('review')).toBe(copy.useAsGuide);
  });

  it.each(['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'es'] as const)('writes the lines in %s', (locale) => {
    const copy = guideCopy(locale);
    expect(render({ offer: 'button', phase: 'idle' }, locale).querySelector('[data-action="review-use-as-guide"]')?.textContent).toBe(copy.useAsGuide);
    expect(render({ offer: 'no-notes', phase: 'idle' }, locale).querySelector('[data-guide-none]')?.textContent).toBe(copy.noNotes);
    expect(render({ offer: 'button', phase: 'confirm' }, locale).querySelector('[data-guide-dialog] h2')?.textContent).toBe(copy.replaceQuestion);
  });
});
