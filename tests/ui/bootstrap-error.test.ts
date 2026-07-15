// @vitest-environment jsdom

import { renderBootstrapFailure } from '../../src/ui/bootstrap-error';

describe('bootstrap failure view', () => {
  it('replaces the preparation shell with a visible local-storage error and retry action', () => {
    const root = document.createElement('div');
    const retry = vi.fn();

    renderBootstrapFailure(root, retry, 'en');

    expect(root.textContent).toContain('We could not open local storage.');
    expect(document.documentElement.lang).toBe('en');
    const button = root.querySelector<HTMLButtonElement>('[data-action="retry-bootstrap"]');
    expect(button?.textContent).toContain('Try again');
    button?.click();
    expect(retry).toHaveBeenCalledOnce();
  });
});
