import { describe, expect, it } from 'vitest';
import { createRuntimeLocale } from '../../src/i18n/runtime-locale';

describe('runtime locale', () => {
  it('uses a newly selected language for status messages without requiring a reload', () => {
    const locale = createRuntimeLocale('system', ['ko-KR']);

    expect(locale.current()).toBe('ko');

    locale.update('en');

    expect(locale.current()).toBe('en');
  });
});
