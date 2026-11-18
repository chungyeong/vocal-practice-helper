// Redesign 2026-11 §6 R4: the app no longer makes the built-in warm-up, so the specs that need a warm-up in Practice
// seed one a version before left in the store (the C3-C4 up-and-down scale by 2nds, 80 BPM, 3 passes, 2 s rest that the
// built-in one was) and open it from the warm-ups of My songs, as a student with a warm-up made earlier does.

export const SAVED_WARMUP = {
  id: 'saved-warmup',
  name: 'Saved warm-up',
  type: 'warmup',
  source: { name: 'app-generated-reference', mimeType: 'application/x-vocal-warmup', durationSec: 37.75, sizeBytes: 0, decodeStatus: 'ready', blobKey: null },
  segment: null,
  semitoneShift: 0,
  loopCount: 3,
  restSeconds: 2,
  warmup: { kind: 'scale', root: 'C3', startNote: 'C3', highestNote: 'C4', stepDegrees: 2, direction: 'up-down', bpm: 80, passes: 3 },
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000
};

/** Opens the seeded warm-up in Practice from the warm-ups of My songs. */
export async function openSavedWarmup(page) {
  await page.locator('[data-tab-bar] [data-action="open-my-songs"]').click();
  await page.locator(`[data-warmup-row="${SAVED_WARMUP.id}"] [data-action="open-template"]`).click();
}
