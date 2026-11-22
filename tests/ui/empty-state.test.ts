// @vitest-environment jsdom

import { emptyStateMarkup } from '../../src/ui/empty-state';

// Redesign 2026-11 §4 "같은 역할 컴포넌트" (owner feedback 16): the one empty-state card every empty list of the app uses.
function render(markup: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = markup;
  const card = host.firstElementChild;
  if (!(card instanceof HTMLElement)) {
    throw new Error('no card');
  }
  return card;
}

describe('the empty-state card', () => {
  it('puts the icon first and then the text, one paragraph per line, under the marker it is given', () => {
    const card = render(emptyStateMarkup('data-history-empty', 'history', ['아직 녹음한 테이크가 없어요', '연습 화면에서 녹음 버튼을 눌러 보세요']));

    expect(card.className).toBe('empty-state');
    expect(card.hasAttribute('data-history-empty')).toBe(true);
    expect(Array.from(card.children, (child) => child.tagName.toLowerCase())).toEqual(['svg', 'div']);
    expect(card.querySelector(':scope > svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(Array.from(card.querySelectorAll('.empty-state-text > p'), (line) => line.textContent)).toEqual([
      '아직 녹음한 테이크가 없어요',
      '연습 화면에서 녹음 버튼을 눌러 보세요'
    ]);
    expect(card.textContent).toBe('아직 녹음한 테이크가 없어요연습 화면에서 녹음 버튼을 눌러 보세요');
  });

  it('draws a different icon for history than for songs', () => {
    const music = render(emptyStateMarkup('data-my-songs-empty', 'music', ['x'])).querySelector('svg')?.innerHTML;
    const history = render(emptyStateMarkup('data-history-range-empty', 'history', ['x'])).querySelector('svg')?.innerHTML;

    expect(music).not.toBe('');
    expect(history).not.toBe('');
    expect(music).not.toBe(history);
  });

  it('writes a line as text, never as markup', () => {
    const card = render(emptyStateMarkup('data-take-empty', 'music', ['<img src=x onerror=alert(1)> & "quotes"']));

    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.empty-state-text p')?.textContent).toBe('<img src=x onerror=alert(1)> & "quotes"');
  });
});
