// Renders the Android launcher and splash PNGs from public/icon.svg with Playwright's Chromium
// (specs/delivery-automation.md, "Android release build (Play upload)", clause 7).
// Run from the repository root: node scripts/generate-android-icons.mjs
// The adaptive icon foreground is the hand-written vector res/drawable/ic_launcher_foreground.xml.

import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const ICON = new URL('../public/icon.svg', import.meta.url);
const RES = new URL('../android/app/src/main/res/', import.meta.url);
const MARK_BACKGROUND = '#091827';
const LAUNCHER_SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
// Splash slots of the Capacitor Android template, as [width, height].
const SPLASH_SIZES = {
  drawable: [480, 320],
  'drawable-land-mdpi': [480, 320],
  'drawable-land-hdpi': [800, 480],
  'drawable-land-xhdpi': [1280, 720],
  'drawable-land-xxhdpi': [1600, 960],
  'drawable-land-xxxhdpi': [1920, 1280],
  'drawable-port-mdpi': [320, 480],
  'drawable-port-hdpi': [480, 800],
  'drawable-port-xhdpi': [720, 1280],
  'drawable-port-xxhdpi': [960, 1600],
  'drawable-port-xxxhdpi': [1280, 1920]
};
// Share of the shorter splash side given to the icon square. The mark spans 312 of the icon's 512
// units, so it ends up about 46 % of the shorter side wide, close to the Android 12+ system splash
// icon on a 320 dp wide phone.
const SPLASH_ICON_SHARE = 0.75;

function page(width, height, background, image) {
  return `<!doctype html><html><body style="margin:0;width:${width}px;height:${height}px;`
    + `background:${background};display:flex;align-items:center;justify-content:center">`
    + `${image}</body></html>`;
}

async function render(browserPage, html, width, height, transparent) {
  await browserPage.setViewportSize({ width, height });
  await browserPage.setContent(html);
  await browserPage.locator('img').evaluate((image) => image.decode());
  return browserPage.screenshot({ omitBackground: transparent });
}

const svg = await readFile(ICON);
const source = `data:image/svg+xml;base64,${svg.toString('base64')}`;
const browser = await chromium.launch();
try {
  const browserPage = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [density, size] of Object.entries(LAUNCHER_SIZES)) {
    const square = `<img src="${source}" width="${size}" height="${size}" style="display:block">`;
    const round = `<img src="${source}" width="${size}" height="${size}" style="display:block;clip-path:circle(50%)">`;
    await writeFile(
      new URL(`mipmap-${density}/ic_launcher.png`, RES),
      await render(browserPage, page(size, size, 'transparent', square), size, size, true)
    );
    await writeFile(
      new URL(`mipmap-${density}/ic_launcher_round.png`, RES),
      await render(browserPage, page(size, size, 'transparent', round), size, size, true)
    );
  }
  for (const [slot, [width, height]] of Object.entries(SPLASH_SIZES)) {
    const iconSize = Math.round(Math.min(width, height) * SPLASH_ICON_SHARE);
    const image = `<img src="${source}" width="${iconSize}" height="${iconSize}" style="display:block">`;
    await writeFile(
      new URL(`${slot}/splash.png`, RES),
      await render(browserPage, page(width, height, MARK_BACKGROUND, image), width, height, false)
    );
  }
} finally {
  await browser.close();
}
