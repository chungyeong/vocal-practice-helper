import { expect } from '@playwright/test';

// Redesign 2026-11 §4 R1-4 "자동 기준 분석 제거": the app never makes a reference from a song, so a test that needs a
// reference in the lane, the verdict or a take stores `manual` events with the song itself, as an earlier version
// of the app could, and opens the song again.

/**
 * A reference of one note per `secondsPerNote`, from 0:00, that ends with a rest. The notes are MIDI numbers: 57, 59,
 * 60 and 62 are the A3, B3, C4 and D4 of the melody the layout tests sing.
 */
export function manualReference(midis, secondsPerNote = 1.5) {
  return [
    ...midis.map((midi, index) => ({ timeSec: index * secondsPerNote, midi, origin: 'manual' })),
    { timeSec: midis.length * secondsPerNote, midi: null, origin: 'manual' }
  ];
}

/** The reference of the 220, 247, 262 and 294 Hz melody (1.5 s per note) the layout and tab tests add. */
export const MELODY_REFERENCE = manualReference([57, 59, 60, 62]);

/** The reference events stored for every song, read from the app's own store. */
export function storedReferences(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const all = request.result.transaction('templates', 'readonly').objectStore('templates').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        request.result.close();
        resolve(all.result.filter((template) => template.type === 'song').map((template) => template.referencePitches ?? []));
      };
    };
  }));
}

/** Writes the events as the reference of every song stored, leaving every other field of it as it is. */
export function storeReference(page, events) {
  return page.evaluate((reference) => new Promise((resolve, reject) => {
    const request = indexedDB.open('vocal-practice-helper');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('templates', 'readwrite');
      const store = transaction.objectStore('templates');
      const all = store.getAll();
      all.onsuccess = () => {
        for (const template of all.result) {
          if (template.type === 'song') {
            store.put({ ...template, referencePitches: reference });
          }
        }
      };
      transaction.oncomplete = () => {
        database.close();
        resolve(undefined);
      };
      transaction.onerror = () => reject(transaction.error);
    };
  }), events);
}

/**
 * Gives the song in Practice a manual reference: the events are stored with it, the page is loaded again and the
 * resume row of Home opens the song, so Practice shows the reference as it shows any stored one.
 */
export async function giveSongReference(page, events = MELODY_REFERENCE) {
  await storeReference(page, events);
  await page.reload();
  await page.locator('[data-action="resume-practice"]').click();
  await expect(page.locator('[data-practice-screen]')).toBeVisible();
  await expect(page.locator('[data-microphone-gate]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-action="toggle-playback"]')).toBeEnabled();
}
