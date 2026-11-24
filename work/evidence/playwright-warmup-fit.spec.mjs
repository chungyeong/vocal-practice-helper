import { test, expect } from '@playwright/test';
import { warmupProgramCopy } from '../../src/i18n/catalog.ts';
import { entrancesEnded } from './entrances.mjs';
import { bottomGapProblems, PHONE_BARS, setBottomInset, setSystemBars } from './bottom-inset.mjs';

// Redesign 2026-11 §6 R4 "화면 높이·자리 개정" (owner feedback 1, 1-a, 2, 4, 5, 6) in the production build: a key of the
// warm-up program fits the screen at every checked size with neither the page nor its body scrolling; no part moves
// between the call, the response, the rest and the pause; the verdict chip and the phase chip keep the room of their
// longest word; the target, the note sung, the chips and the key count stay on one line in every language at 320 px.

const SIZES = [[360, 800], [390, 844], [412, 915], [360, 700], [360, 640], [360, 568], [320, 568]];
const LOCALES = [['ko', 'ko-KR'], ['en', 'en-US'], ['ja', 'ja-JP'], ['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['es', 'es-ES']];
const WIDE_RANGE = { comfortLow: 48, comfortHigh: 72, strainHigh: null, measuredAt: 1 };
// The first note of the first key (A3); the fake microphone sings it.
const A3 = 220;
const STEPS = ['breathing', 'lip-trill', 'humming', 'siren', 'five-tone', 'cooldown'];
const VERDICTS = ['', 'on', 'high', 'low', 'octave-above', 'octave-below'];
// The parts of a key that must not move: everything from the header to the footer.
const PARTS = ['.warmup-header', '.warmup-steps', '.warmup-title-row', '.warmup-step-hint', '.warmup-card', '.warmup-card-status', '.warmup-phase-chip', '.warmup-verdict', '.warmup-card .warmup-target', '.warmup-sung', '.warmup-ladder', '.warmup-notes', '.warmup-footer'];

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

/** The microphone: an oscillator behind getUserMedia, set with window.__tone(hz). */
function fakeMicrophone(page) {
  return page.addInitScript(() => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0;
    oscillator.connect(gain);
    oscillator.start();
    window.__tone = (hz) => {
      gain.gain.setValueAtTime(hz > 0 ? 0.4 : 0, context.currentTime);
      if (hz > 0) {
        oscillator.frequency.setValueAtTime(hz, context.currentTime);
      }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      await context.resume();
      const destination = context.createMediaStreamDestination();
      gain.connect(destination);
      return destination.stream;
    };
  });
}

function seed(page, locale, tag) {
  return page.addInitScript(({ language, value, range }) => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [value] });
    if (location.protocol === 'about:' || window.__seeded) {
      return;
    }
    window.__seeded = true;
    const request = indexedDB.open('vocal-practice-helper', 3);
    request.addEventListener('upgradeneeded', () => {
      const database = request.result;
      for (const [name, keyPath] of [['templates', 'id'], ['blobs', 'key'], ['recordings', 'id'], ['activeRecordings', 'id'], ['appSettings', 'id']]) {
        database.createObjectStore(name, { keyPath });
      }
      request.transaction.objectStore('recordings').createIndex('byTemplateId', 'templateId');
      database.createObjectStore('recordingChunks', { keyPath: 'id' }).createIndex('byRecordingId', 'recordingId');
      request.transaction.objectStore('appSettings').put({ id: 'app-settings', onboardingCompleted: true, language, rangeTests: [range] });
    });
    request.addEventListener('success', () => request.result.close());
  }, { language: locale, value: tag, range: WIDE_RANGE });
}

const program = (page) => page.locator('[data-warmup-program]');
const phase = (page, expected, timeout = 15_000) => expect(program(page)).toHaveAttribute('data-warmup-phase', expected, { timeout });

async function intoFirstKey(page) {
  await page.goto('/');
  await page.locator('[data-action="open-warmup-program"]').click();
  await page.locator('[data-action="warmup-start"]').click();
  await phase(page, 'breathing');
  await page.locator('[data-action="warmup-skip"]').click();
  await phase(page, 'call');
  await entrancesEnded(page);
}

/** Where every part of the key is, whether the page or the body would scroll, and which part pokes out of its place. */
function layout(page) {
  return page.evaluate((parts) => {
    const body = document.querySelector('.warmup-body');
    const boxes = {};
    for (const part of parts) {
      const box = document.querySelector(part)?.getBoundingClientRect();
      boxes[part] = box ? [box.left, box.top, box.width, box.height].map((value) => Math.round(value * 2) / 2).join(',') : 'missing';
    }
    const card = document.querySelector('.warmup-card').getBoundingClientRect();
    const notes = document.querySelector('.warmup-notes').getBoundingClientRect();
    const footer = document.querySelector('.warmup-footer').getBoundingClientRect();
    const inCard = ['.warmup-card-status', '.warmup-card .warmup-target', '.warmup-sung', '.warmup-ladder'].filter((part) => {
      const box = document.querySelector(part).getBoundingClientRect();
      return box.top < card.top - 0.5 || box.bottom > card.bottom + 0.5 || box.left < card.left - 0.5 || box.right > card.right + 0.5;
    });
    return {
      boxes,
      pageOverflow: document.scrollingElement.scrollHeight - innerHeight,
      bodyScroll: body.scrollHeight - body.clientHeight,
      outOfCard: inCard,
      cardOverNotes: card.bottom > notes.top + 0.5,
      notesOverFooter: notes.bottom > footer.top + 0.5,
      footerBottom: footer.bottom
    };
  }, PARTS);
}

for (const [width, height] of SIZES) {
  test(`keeps a key whole on a ${width}×${height} screen and moves nothing through the call, the response, the rest and the pause`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height });
    await fakeMicrophone(page);
    await seed(page, 'ko', 'ko-KR');
    await intoFirstKey(page);
    await page.evaluate((hz) => window.__tone(hz), A3);

    const seen = { call: await layout(page) };
    const call = seen.call;
    expect(call.pageOverflow, 'the page does not scroll').toBeLessThanOrEqual(0.5);
    expect(call.bodyScroll, 'the body does not scroll').toBeLessThanOrEqual(0.5);
    expect(call.outOfCard, 'the parts of the card stay inside it').toEqual([]);
    expect(call.cardOverNotes || call.notesOverFooter, 'the card, the notes and the footer do not overlap').toBe(false);
    expect(call.footerBottom).toBeLessThanOrEqual(height + 0.5);
    // Owner feedback 4: the count of the key is on the title line; the card of the next key is gone.
    await expect(page.locator('.warmup-title-row [data-warmup-key-count]')).toHaveText('키 1/11');
    await expect(page.locator('[data-warmup-keyline], [data-warmup-next]')).toHaveCount(0);

    // The verdict chip takes the same room whatever it says (owner feedback 1 and 6).
    const chipBoxes = await page.evaluate((states) => {
      const chip = document.querySelector('[data-warmup-verdict]');
      const was = chip.dataset.state;
      const boxes = states.map((state) => {
        chip.dataset.state = state;
        const box = chip.getBoundingClientRect();
        return `${box.left},${box.top},${box.width},${box.height}`;
      });
      chip.dataset.state = was;
      return boxes;
    }, VERDICTS);
    expect(new Set(chipBoxes).size, `the verdict chip keeps one box: ${chipBoxes.join(' / ')}`).toBe(1);

    await phase(page, 'response');
    await expect(page.locator('[data-warmup-verdict]')).not.toHaveAttribute('data-state', '', { timeout: 5_000 });
    seen.response = await layout(page);
    await phase(page, 'rest', 5_000);
    seen.rest = await layout(page);
    // Owner feedback 5: the rest names nothing.
    await expect(page.locator('[data-warmup-phase-chip]')).toHaveAttribute('data-state', '');
    await expect(program(page)).not.toContainText('잠깐 쉬어요');

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await phase(page, 'paused');
    await entrancesEnded(page);
    seen.paused = await layout(page);

    for (const [name, shown] of Object.entries(seen)) {
      expect(shown.pageOverflow, `${name}: the page does not scroll`).toBeLessThanOrEqual(0.5);
      expect(shown.bodyScroll, `${name}: the body does not scroll`).toBeLessThanOrEqual(0.5);
      expect(shown.boxes, `${name}: every part is where it was in the call`).toEqual(call.boxes);
    }
  });
}

for (const [locale, tag] of LOCALES) {
  for (const width of [320, 360]) {
  test(`fits the title line, the target, the note sung and both chips on one line each at ${width} px in ${locale}`, async ({ page }) => {
    test.setTimeout(60_000);
    const copy = warmupProgramCopy(locale);
    await page.setViewportSize({ width, height: 640 });
    await fakeMicrophone(page);
    await seed(page, locale, tag);
    await intoFirstKey(page);

    // Every step title with the widest count of a key, every target with a sharp in the both notation, every verdict:
    // each written into its place must stay on one line and uncut, so no step, note or verdict can break the layout.
    const problems = await page.evaluate(({ titles, verdicts }) => {
      const found = [];
      // Text of two sizes on one line has two tops: a box whose middle is inside the line before is on that line.
      const oneLine = (element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        let lines = 0;
        let lineBottom = -Infinity;
        for (const rect of [...range.getClientRects()].filter((box) => box.width > 0).sort((a, b) => a.top - b.top)) {
          if (rect.top + rect.height / 2 > lineBottom) {
            lines += 1;
            lineBottom = rect.bottom;
          } else {
            lineBottom = Math.max(lineBottom, rect.bottom);
          }
        }
        return lines <= 1;
      };
      const cut = (element) => element.scrollWidth > element.clientWidth + 0.5;
      const title = document.querySelector('.warmup-step-title');
      const count = document.querySelector('[data-warmup-key-count]');
      const titleRow = document.querySelector('.warmup-title-row');
      const rowHeight = titleRow.getBoundingClientRect().height;
      count.textContent = count.textContent.replace(/\d+\/\d+/, '11/11');
      for (const text of titles) {
        title.textContent = text;
        if (!oneLine(title) || titleRow.getBoundingClientRect().height > rowHeight + 0.5 || cut(title) || !oneLine(count)) {
          found.push(`the title line "${text} · ${count.textContent}" does not fit on one line`);
        }
      }
      const note = document.querySelector('[data-warmup-target-note]');
      const alt = document.querySelector('[data-warmup-target-alt]');
      for (const [primary, secondary] of [['1옥 솔♯', 'G♯3'], ['G♯3', ''], ['2옥 솔♯', ''], ['F♯4', '']]) {
        note.textContent = primary;
        alt.textContent = secondary;
        const shown = document.querySelector('.warmup-target-note');
        if (!oneLine(shown) || cut(shown)) {
          found.push(`the target "${primary} ${secondary}" does not fit on one line (${oneLine(shown) ? 'cut' : 'wraps'}: ${shown.scrollWidth} in ${shown.clientWidth})`);
        }
      }
      const sung = document.querySelector('[data-live-note]');
      sung.textContent = '2옥 라♯ · A♯4';
      if (!oneLine(document.querySelector('.warmup-sung')) || cut(document.querySelector('.warmup-sung'))) {
        found.push('the note sung "2옥 라♯ · A♯4" does not fit on one line');
      }
      const status = document.querySelector('.warmup-card-status').getBoundingClientRect();
      for (const chip of document.querySelectorAll('.warmup-phase-chip, .warmup-verdict')) {
        const box = chip.getBoundingClientRect();
        if (!oneLine(chip) || box.right > status.right + 0.5 || box.left < status.left - 0.5) {
          found.push(`a chip with "${[...chip.querySelectorAll('[data-word]')].map((word) => word.textContent).join(' / ')}" does not fit on its line (${oneLine(chip) ? 'one line' : 'wraps'}, ${box.left}–${box.right} in ${status.left}–${status.right})`);
        }
      }
      const [phaseChip, verdictChip] = [document.querySelector('.warmup-phase-chip'), document.querySelector('.warmup-verdict')].map((chip) => chip.getBoundingClientRect());
      if (phaseChip.right > verdictChip.left + 0.5) {
        found.push('the phase chip and the verdict chip overlap');
      }
      if (document.querySelectorAll('.warmup-verdict [data-word]').length !== verdicts.length) {
        found.push('the verdict chip does not hold every verdict');
      }
      return found;
    }, { titles: STEPS.slice(1).map((id) => copy.steps[id].title), verdicts: Object.values(copy.verdict) });
    expect(problems).toEqual([]);
  });
  }
}

// Redesign 2026-11 §5-1 하단 여백 개정 (owner feedback 17): the bar under a key keeps its buttons 12 px above a bottom
// system bar, and a key still fits 360×640 with a 48 px one.
test('keeps the buttons under a key 12 px above a bottom system bar, and the key whole at 360×640 above a 48 px one', async ({ page }) => {
  await seed(page, 'ko', 'ko-KR');
  await page.setViewportSize({ width: 360, height: 800 });
  await intoFirstKey(page);
  const problems = [...await bottomGapProblems(page, '.warmup-footer', 24)];
  await page.setViewportSize({ width: 360, height: 640 });
  await setBottomInset(page, 48);
  const fit = await page.evaluate(() => {
    const body = document.querySelector('.warmup-body');
    return { pageOverflow: document.scrollingElement.scrollHeight - innerHeight, bodyScroll: body.scrollHeight - body.clientHeight };
  });
  if (fit.pageOverflow > 0.5 || fit.bodyScroll > 0.5) {
    problems.push(`360×640 above a 48 px system bar: ${JSON.stringify(fit)}`);
  }
  expect(problems).toEqual([]);
});

// Redesign 2026-11 §6 R4 "화면 높이·자리 개정" with §5-1 하단 여백 개정: on a phone with its status bar and bottom bar
// a key fits whole in every language, as the short-screen rules measure the height left between the bars.
for (const [locale, tag] of LOCALES) {
  test(`keeps a key whole on phones with their system bars in ${locale}`, async ({ page }) => {
    test.setTimeout(60_000);
    await seed(page, locale, tag);
    await page.setViewportSize({ width: 360, height: 800 });
    await intoFirstKey(page);
    const problems = [];
    for (const shown of ['call', 'response']) {
      await phase(page, shown);
      for (const { width, height, top, bottom } of PHONE_BARS) {
        await page.setViewportSize({ width, height });
        await setSystemBars(page, { top, bottom });
        const fit = await layout(page);
        if (fit.pageOverflow > 0.5 || fit.bodyScroll > 0.5 || fit.outOfCard.length > 0 || fit.cardOverNotes || fit.notesOverFooter) {
          problems.push(`${shown} at ${width}×${height} with bars of ${top} and ${bottom} px: ${JSON.stringify({ ...fit, boxes: undefined })}`);
        }
      }
      await setSystemBars(page);
      await page.setViewportSize({ width: 360, height: 800 });
    }
    expect(problems).toEqual([]);
  });
}
