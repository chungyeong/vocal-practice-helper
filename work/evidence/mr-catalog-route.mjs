import { readFileSync } from 'node:fs';
import { MR_CATALOG_URL } from '../../src/catalog/mr-catalog.ts';

// The popular-song list of the e2e (redesign 2026-11 §7 "R2-3d"): the build holds no list and the app reads it from its own
// Pages project, so a spec answers that address by a route. A list is never dated by a fixed date: its `checked` is the
// day the spec runs, as the device's calendar day, the day the app counts its 30 days from.

export const CATALOG_URL = MR_CATALOG_URL;

/** The device's calendar date, `days` from today, as YYYY-MM-DD. */
export function dateInDays(days = 0) {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}

/** The list of tests/fixtures/mr-catalog.json with `checked` filled in; the fixture file itself carries none. */
export function fixtureCatalogText(checked = dateInDays()) {
  const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/mr-catalog.json', import.meta.url), 'utf8'));
  return JSON.stringify({ ...fixture, checked });
}

/**
 * Answers the list's address with the body, counting every request of it. The answer allows any origin, as the Pages
 * project's headers do, since the page of the e2e is on another origin.
 */
export async function serveCatalog(page, body = fixtureCatalogText(), status = 200) {
  const served = { requests: 0 };
  await page.route(CATALOG_URL, (route) => {
    served.requests += 1;
    return route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body });
  });
  return served;
}
