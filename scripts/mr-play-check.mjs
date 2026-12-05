// The play check of the MR refresh (redesign 2026-11 §7 R2-3d 배치 3, 앱 재생): the app's own player, the official IFrame API with
// the embed address the app builds, runs on a page served as https://localhost in headless Chromium (Playwright), muted. A
// video passes when the player tells PLAYING within 15 seconds and no error 101 or 150 before it. The decision itself is
// interpretPlayerEvents of src/catalog/mr-pick.ts; this file only opens the page and collects the player's events. It reaches
// YouTube, so the tests use buildPlayerPage alone and never open a browser.
import './ts-resolve.mjs';

const { interpretPlayerEvents } = await import('../src/catalog/mr-pick.ts');
const { IFRAME_API_URL, youtubeEmbedUrl } = await import('../src/youtube/player.ts');

/** The origin the app runs on in Android's WebView, and so the origin the embed is told. */
export const PLAYER_ORIGIN = 'https://localhost';
export const PLAY_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 250;
// The page's clock starts a little before the player's, so the last events are read this long after the limit.
const GRACE_MS = 1_000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** The page of one check: the app's iframe, the official API, the events kept in window.__events with the page's own clock. */
export function buildPlayerPage(videoId, origin = PLAYER_ORIGIN) {
  if (!VIDEO_ID.test(videoId)) {
    throw new Error('not a YouTube video id');
  }
  const src = `${youtubeEmbedUrl(videoId, origin)}&mute=1`;
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>play check</title></head>
<body>
<iframe id="player" width="320" height="180" src="${src}" allow="autoplay; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe>
<script>
window.__events = [];
var startedAt = performance.now();
function note(type, value) { window.__events.push({ type: type, value: value, atMs: Math.round(performance.now() - startedAt) }); }
window.onYouTubeIframeAPIReady = function () {
  new YT.Player('player', {
    events: {
      onReady: function (event) { event.target.mute(); event.target.playVideo(); },
      onStateChange: function (event) { note('state', event.data); },
      onError: function (event) { note('error', event.data); }
    }
  });
};
</script>
<script src="${IFRAME_API_URL}"></script>
</body></html>
`;
}

/** The real browser: headless Chromium (Playwright) with the page of every check served on the player's origin. */
async function launchChromium() {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  const context = await browser.newContext();
  await context.route(`${PLAYER_ORIGIN}/**`, async (route) => {
    const videoId = new URL(route.request().url()).pathname.replace(/^\/check\//, '');
    if (!VIDEO_ID.test(videoId)) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildPlayerPage(videoId) });
  });
  return {
    isConnected: () => browser.isConnected(),
    async openPage(videoId, timeoutMs) {
      const page = await context.newPage();
      try {
        await page.goto(`${PLAYER_ORIGIN}/check/${videoId}`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      } catch (error) {
        await page.close().catch(() => undefined);
        throw error;
      }
      return { readEvents: () => page.evaluate(() => window.__events), close: () => page.close() };
    },
    close: () => browser.close()
  };
}

/**
 * Opens the browser once and returns { check(videoId), close() }. check resolves true when the video plays in the app's
 * player and false for a problem of that one video (an error, a time out, a page that did not load). It throws when the
 * browser itself is gone (it disconnected), and so does createPlayChecker when the browser cannot start: every check after
 * that would read "does not play", which says nothing about the videos. `launch`, `now` and `wait` are for the tests.
 */
export async function createPlayChecker({ timeoutMs = PLAY_TIMEOUT_MS, launch = launchChromium, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let browser;
  try {
    browser = await launch();
  } catch (error) {
    throw new Error(`Could not start the play-check browser: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
  return {
    async check(videoId) {
      let page;
      try {
        page = await browser.openPage(videoId, timeoutMs);
        const startedAt = now();
        for (;;) {
          const events = await page.readEvents();
          if (interpretPlayerEvents(events, timeoutMs)) {
            return true;
          }
          if (events.some((event) => event.type === 'error' && (event.value === 101 || event.value === 150))) {
            return false;
          }
          if (now() - startedAt > timeoutMs + GRACE_MS) {
            return false;
          }
          await wait(POLL_INTERVAL_MS);
        }
      } catch (error) {
        if (!browser.isConnected()) {
          throw new Error(`The play-check browser disconnected: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
        return false;
      } finally {
        await page?.close().catch(() => undefined);
      }
    },
    async close() {
      await browser.close();
    }
  };
}
