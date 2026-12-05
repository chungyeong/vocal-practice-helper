import { afterEach, describe, expect, it } from 'vitest';
import { checkMrCatalogStrict, isMrCatalogFresh, MR_CATALOG_MAX_AGE_DAYS, MR_CATALOG_URL, parseMrCatalog, type MrCatalog } from '../../src/catalog/mr-catalog';

// Redesign 2026-11 §7 "R2-3d": the list lives on its own Cloudflare Pages project, carries the date its video ids were
// last checked against the YouTube Data API, and the app uses no list checked more than 30 calendar days ago (policy III.E.4).

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
});

const file = (checked: unknown) => ({ version: 1, updated: '2026-12-01', checked, items: [{ title: '밤편지', artist: '아이유', videoId: '9bZkp7q19f0' }] });
const catalogChecked = (checked: string): MrCatalog => {
  const catalog = parseMrCatalog(file(checked));
  if (catalog === null) {
    throw new Error('the test list did not parse');
  }
  return catalog;
};

describe('the remote list', () => {
  it('is read from the catalog Pages project, and kept 30 days', () => {
    expect(MR_CATALOG_URL).toBe('https://vocal-drill-catalog.pages.dev/mr-catalog.json');
    expect(MR_CATALOG_MAX_AGE_DAYS).toBe(30);
  });
});

describe('checked: the whole-list check', () => {
  it('keeps the date the ids were checked', () => {
    expect(parseMrCatalog(file('2026-12-01'))?.checked).toBe('2026-12-01');
    expect(checkMrCatalogStrict(file('2026-12-01'))).toEqual([]);
  });

  it.each([undefined, null, '', '2026-13-01', '2026-02-30', '2026-12-1', 20261201, '2026-12-01T00:00:00Z'])('refuses the whole list when checked is %j', (checked) => {
    expect(parseMrCatalog(file(checked))).toBeNull();
    expect(checkMrCatalogStrict(file(checked)).some((problem) => problem.includes('checked'))).toBe(true);
  });
});

describe('isMrCatalogFresh', () => {
  const local = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute);

  it.each(['Asia/Seoul', 'America/Los_Angeles', 'Europe/Madrid', 'UTC'])('uses a list checked 30 calendar days ago and not 31, in %s', (zone) => {
    process.env.TZ = zone;
    const catalog = catalogChecked('2026-11-01');
    expect(isMrCatalogFresh(catalog, local(2026, 12, 1, 0, 0))).toBe(true);
    expect(isMrCatalogFresh(catalog, local(2026, 12, 1, 23, 59))).toBe(true);
    expect(isMrCatalogFresh(catalog, local(2026, 12, 2, 0, 0))).toBe(false);
  });

  it('counts calendar days across a daylight-saving change (Los Angeles, 2026-11-01)', () => {
    process.env.TZ = 'America/Los_Angeles';
    const catalog = catalogChecked('2026-10-15');
    expect(isMrCatalogFresh(catalog, local(2026, 11, 14, 0, 30))).toBe(true);
    expect(isMrCatalogFresh(catalog, local(2026, 11, 15, 0, 30))).toBe(false);
  });

  it('counts by the device date, not the UTC date, near midnight in Seoul', () => {
    process.env.TZ = 'Asia/Seoul';
    const catalog = catalogChecked('2026-11-01');
    // 2026-12-01 08:30 in Seoul is still 2026-11-30 in UTC; 2026-12-02 00:30 in Seoul is 2026-12-01 in UTC.
    expect(isMrCatalogFresh(catalog, local(2026, 12, 1, 8, 30))).toBe(true);
    expect(isMrCatalogFresh(catalog, local(2026, 12, 2, 0, 30))).toBe(false);
  });

  it('crosses a month of 31 days and a year', () => {
    process.env.TZ = 'Asia/Seoul';
    expect(isMrCatalogFresh(catalogChecked('2026-12-15'), local(2027, 1, 14))).toBe(true);
    expect(isMrCatalogFresh(catalogChecked('2026-12-15'), local(2027, 1, 15))).toBe(false);
  });

  it('uses a list checked today or on a date still to come', () => {
    process.env.TZ = 'Asia/Seoul';
    expect(isMrCatalogFresh(catalogChecked('2026-12-05'), local(2026, 12, 5))).toBe(true);
    expect(isMrCatalogFresh(catalogChecked('2027-03-01'), local(2026, 12, 5))).toBe(true);
  });
});
