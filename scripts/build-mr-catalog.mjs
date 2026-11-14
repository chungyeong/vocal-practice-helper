#!/usr/bin/env node
// Builds the popular-song MR list from a hand-copied karaoke chart (redesign 2026-11 §7 "R2-3 구현 기준" 스크립트):
//   node scripts/build-mr-catalog.mjs <chart file> [output file]
// The output defaults to public/catalog/mr-catalog.json. The owner runs it on the development PC; the app's build and
// CI never do, and the tests run it only in a temporary folder with an output path there. It reads the chart and writes
// the file, and uses no network.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(import.meta.url);

/** Where the app's build looks for the list, from the repository root, whatever the working folder is. */
export const DEFAULT_OUTPUT = resolve(dirname(SCRIPT_PATH), '..', 'public', 'catalog', 'mr-catalog.json');

// The list's rules live in TypeScript the app shares (and the R2-1 link check with them). Node strips the types, but
// resolves no extensionless import, so a relative one is looked up as a .ts file.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  }
});

const { checkMrCatalogStrict, parseChartText } = await import('../src/catalog/mr-catalog.ts');

/** The date of the PC the script runs on, as YYYY-MM-DD. */
export function localDate(now) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function fail(code, lines) {
  for (const line of lines) {
    process.stderr.write(`${line}\n`);
  }
  return code;
}

/**
 * Whether two paths are one file, by the file system's own identity (device and inode) and not by their spelling: on a
 * case-insensitive or normalizing file system, and through a link, one file has several spellings. A path that is not
 * there is no file yet, so it is not the other.
 */
function isSameFile(first, second) {
  if (!existsSync(first) || !existsSync(second)) {
    return false;
  }
  const a = statSync(first, { bigint: true });
  const b = statSync(second, { bigint: true });
  return a.dev === b.dev && a.ino === b.ino;
}

/** Writes the file whole or not at all: to a temporary file in the same folder, which then takes the output's name. */
function writeWhole(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Runs the script for its arguments and returns the exit code. */
export function main(args) {
  if (args.length < 1 || args.length > 2) {
    return fail(2, ['Usage: node scripts/build-mr-catalog.mjs <chart file> [output file]']);
  }
  const chartPath = resolve(args[0]);
  const outputPath = args[1] ? resolve(args[1]) : DEFAULT_OUTPUT;
  if (isSameFile(chartPath, outputPath)) {
    return fail(1, [`The output ${outputPath} and the chart ${chartPath} are the same file: nothing was written.`]);
  }
  let text;
  try {
    // A BOM is dropped; any byte that is not UTF-8 (an Excel CP949 or UTF-16 file) is an error, not a broken title.
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(chartPath));
  } catch (error) {
    return fail(1, [`Could not read the chart ${chartPath} as UTF-8: ${error.message}`]);
  }
  if (/^\s*[{[]/.test(text)) {
    return fail(1, [`The chart ${chartPath} starts with { or [: it looks like a list file, not a chart. Nothing was written.`]);
  }
  const { items, errors } = parseChartText(text);
  if (errors.length > 0) {
    return fail(1, [...errors.map((error) => `${chartPath}:${error.line}: ${error.reason}`), `${errors.length} bad line(s): nothing was written.`]);
  }
  if (items.length === 0) {
    return fail(1, [`The chart ${chartPath} has no songs: nothing was written.`]);
  }
  const catalog = { version: 1, updated: localDate(new Date()), items };
  const problems = checkMrCatalogStrict(catalog);
  if (problems.length > 0) {
    return fail(1, [...problems, 'The list does not pass the check: nothing was written.']);
  }
  try {
    writeWhole(outputPath, `${JSON.stringify(catalog, null, 2)}\n`);
  } catch (error) {
    return fail(1, [`Could not write ${outputPath}: ${error.message}`]);
  }
  const withVideo = items.filter((item) => item.videoId !== undefined).length;
  process.stdout.write(`Wrote ${items.length} songs (${withVideo} with a video) to ${outputPath}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  process.exitCode = main(process.argv.slice(2));
}
