// Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): lays a page out as on a phone with a bottom system bar
// and, when given, the banner above it, and reads where a bottom bar leaves its controls.

// The DevTools session of each page, which keeps its safe area override for as long as it is open.
const sessions = new WeakMap();

/**
 * Lays the page out as on a phone with a status bar of top px and a bottom system bar of bottom px (the safe area
 * insets the browser reports through env(), emulated through the DevTools protocol), and a banner of banner px above
 * the bottom bar, as the Android app reports it. A desktop browser reports none of them.
 */
export async function setSystemBars(page, { top = 0, bottom = 0, banner = 0 } = {}) {
  if (!sessions.has(page)) {
    sessions.set(page, await page.context().newCDPSession(page));
  }
  await sessions.get(page).send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom, left: 0, right: 0 } });
  await page.evaluate((height) => {
    const root = document.documentElement;
    root.style.setProperty('--native-ad-inset', `${height}px`);
    root.toggleAttribute('data-native-ad-visible', height > 0);
  }, banner);
}

/** Lays the page out as on a phone with a bottom system bar of insetPx and a banner of bannerPx above it. */
export function setBottomInset(page, insetPx, bannerPx = 0) {
  return setSystemBars(page, { bottom: insetPx, banner: bannerPx });
}

/** Phone screens with their status bar and bottom bar: a gesture bar, three-button navigation, a punch-hole camera. */
export const PHONE_BARS = [
  { width: 360, height: 740, top: 24, bottom: 24 },
  { width: 360, height: 640, top: 24, bottom: 48 },
  { width: 360, height: 800, top: 24, bottom: 48 },
  { width: 412, height: 915, top: 32, bottom: 48 }
];

/**
 * Where the bar the selector names ends its controls: the bottom of its content box, the lowest bottom edge of the
 * buttons shown in it, and the height of the screen.
 */
export function barBottom(page, selector) {
  return page.evaluate((within) => {
    const bar = document.querySelector(within);
    const rect = bar.getBoundingClientRect();
    const buttons = [...bar.querySelectorAll('button')].filter((button) => button.getClientRects().length > 0);
    return {
      content: rect.bottom - parseFloat(getComputedStyle(bar).paddingBlockEnd),
      lowestButton: Math.max(...buttons.map((button) => button.getBoundingClientRect().bottom)),
      innerHeight
    };
  }, selector);
}

/**
 * What is wrong with the bar's bottom for a system bar of insetPx and a banner of bannerPx: its controls end 12 px
 * above whatever is under them, and none of its buttons reaches below that (not checked for a sheet, whose buttons
 * scroll inside its body).
 */
export async function bottomGapProblems(page, selector, insetPx, bannerPx = 0, { buttons = true } = {}) {
  await setBottomInset(page, insetPx, bannerPx);
  const bottom = await barBottom(page, selector);
  const under = bannerPx > 0 ? bannerPx + insetPx : insetPx;
  const expected = bottom.innerHeight - under - 12;
  const problems = [];
  if (Math.abs(bottom.content - expected) > 0.5) {
    problems.push(`${selector} with a ${insetPx} px system bar and a ${bannerPx} px banner: its controls end at ${bottom.content}, not ${expected}`);
  }
  if (buttons && bottom.lowestButton > bottom.content + 0.5) {
    problems.push(`${selector} with a ${insetPx} px system bar and a ${bannerPx} px banner: a button ends at ${bottom.lowestButton}, below ${bottom.content}`);
  }
  return problems;
}
