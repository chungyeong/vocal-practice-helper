#!/usr/bin/env node
// The last step of the monthly refresh of the popular-song MR list (redesign 2026-11 §7 "R2-3 구현 기준", 월 1회 갱신):
//   node scripts/open-catalog-refresh-pr.mjs <earlier list file> <left-out songs file> [--dry-run]
// The list file in the checkout has just been made again. When it holds the same songs and video ids as the earlier list
// (the date apart) the script puts the earlier file back and ends. Otherwise it commits that one file to the branch
// chore/mr-catalog-YYYY-MM, pushes the branch over any earlier push of it, and opens a pull request into main unless one is
// open for the branch. It runs on main only. The token (MR_CATALOG_REFRESH_TOKEN) reaches git through environment
// settings and the API in a header, never in an argument or a URL, and no message holds it.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './ts-resolve.mjs';

const { checkMrCatalogStrict, parseMrCatalog, sameCatalogContent, songKey } = await import('../src/catalog/mr-catalog.ts');

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const LIST_PATH = resolve(dirname(SCRIPT_PATH), '..', 'public', 'catalog', 'mr-catalog.json');
const LIST_PATH_IN_REPOSITORY = 'public/catalog/mr-catalog.json';
const TOKEN_NAME = 'MR_CATALOG_REFRESH_TOKEN';
const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const MAX_LEFT_OUT_LINES = 60;
const BOT_NAME = 'Vocal Drill catalog bot';
const BOT_EMAIL = 'catalog-bot@users.noreply.invalid';

/** A fault the script reports and stops for; its message is safe to print once the token is taken out. */
class RefreshError extends Error {}

/** The branch of the month the moment is in, in Korea time. */
export function refreshBranchName(now) {
  const korea = new Date(now.getTime() + KOREA_OFFSET_MS);
  return `chore/mr-catalog-${korea.getUTCFullYear()}-${String(korea.getUTCMonth() + 1).padStart(2, '0')}`;
}

function runGit(args, env) {
  const result = spawnSync('git', args, { env, encoding: 'utf8', timeout: 120_000 });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr || (result.error ? result.error.message : '') };
}

/** The text with the token, and its base64 form, taken out. */
function withoutToken(text, token) {
  if (token === '') {
    return text;
  }
  return [token, Buffer.from(token).toString('base64')].reduce((rest, secret) => rest.split(secret).join('***'), text);
}

function readSettings(env) {
  const setting = (name) => {
    const value = (env[name] ?? '').trim();
    if (value === '') {
      throw new RefreshError(`${name} is not set`);
    }
    return value;
  };
  if ((env.REFRESH_REF ?? '').trim() !== 'refs/heads/main') {
    throw new RefreshError(`The refresh runs on refs/heads/main only, not on ${JSON.stringify(env.REFRESH_REF ?? '')}`);
  }
  const token = setting(TOKEN_NAME);
  let server;
  try {
    const url = new URL(setting('REFRESH_SERVER_URL'));
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error('protocol');
    }
    server = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    throw new RefreshError('REFRESH_SERVER_URL is not an http or https address');
  }
  const repository = setting('REFRESH_REPOSITORY');
  const parts = repository.split('/');
  if (parts.length !== 2 || parts.some((part) => !/^[A-Za-z0-9_.-]+$/.test(part) || part === '.' || part === '..')) {
    throw new RefreshError('REFRESH_REPOSITORY is not owner/name');
  }
  return { token, server, repository };
}

function readList(readText, path) {
  let value;
  try {
    value = JSON.parse(readText(path));
  } catch (error) {
    throw new RefreshError(`Could not read the list ${path}: ${error.message}`);
  }
  const problems = checkMrCatalogStrict(value);
  if (problems.length > 0) {
    throw new RefreshError(`The list ${path} does not pass the check: ${problems.join('; ')}`);
  }
  return parseMrCatalog(value);
}

function readLeftOut(readText, path) {
  let value;
  try {
    value = JSON.parse(readText(path));
  } catch (error) {
    throw new RefreshError(`Could not read the left-out songs ${path}: ${error.message}`);
  }
  const isSong = (song) => typeof song === 'object' && song !== null && ['chart', 'title', 'artist', 'reason'].every((key) => typeof song[key] === 'string');
  if (!Array.isArray(value) || !value.every(isSong)) {
    throw new RefreshError(`The left-out songs ${path} are not a list of songs`);
  }
  return value;
}

function describeChange(before, after) {
  const was = new Set(before.items.map(songKey));
  const is = new Set(after.items.map(songKey));
  return {
    songs: after.items.length,
    was: before.items.length,
    added: after.items.filter((item) => !was.has(songKey(item))).length,
    removed: before.items.filter((item) => !is.has(songKey(item))).length,
    withVideo: after.items.filter((item) => item.videoId !== undefined).length
  };
}

const summaryLine = (change) => `${change.songs} songs (was ${change.was}): ${change.added} added, ${change.removed} removed, ${change.withVideo} with a video id`;

/** A word of the page as markdown text that can break nothing: one line, in a code span, with no backtick. */
const codeSpan = (text) => `\`${text.replace(/[\u0000-\u001F\u007F`]/g, (char) => (char === '`' ? "'" : ' ')).slice(0, 80)}\``;

function pullRequestBody(change, leftOut) {
  const lines = ['Monthly refresh of the popular-song MR list from the TJ Media TOP100 and HOT100 charts.', '', `- ${summaryLine(change)}`, ''];
  if (leftOut.length === 0) {
    lines.push('Left out: none');
  } else {
    lines.push(`Left out (${leftOut.length}), because the list would refuse them:`);
    for (const song of leftOut.slice(0, MAX_LEFT_OUT_LINES)) {
      lines.push(`- [${song.chart}] ${codeSpan(song.title)} - ${codeSpan(song.artist)}: ${song.reason}`);
    }
    if (leftOut.length > MAX_LEFT_OUT_LINES) {
      lines.push(`- and ${leftOut.length - MAX_LEFT_OUT_LINES} more`);
    }
  }
  lines.push('', 'A song that left the chart also loses the video id it carried. Merge to ship the list with the next deploy.');
  return lines.join('\n');
}

function pushBranch(git, settings, env, branch, month, change) {
  const clean = { ...env, GIT_TERMINAL_PROMPT: '0' };
  delete clean[TOKEN_NAME];
  const authenticated = {
    ...clean,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${settings.server}/.extraheader`,
    GIT_CONFIG_VALUE_0: `Authorization: token ${settings.token}`
  };
  const message = `chore(catalog): refresh the popular-song MR list ${month}\n\n${summaryLine(change)}`;
  const steps = [
    [['checkout', '-B', branch], clean],
    [['add', LIST_PATH_IN_REPOSITORY], clean],
    [['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'commit', '-m', message], clean],
    [['push', '--force', `${settings.server}/${settings.repository}.git`, `HEAD:refs/heads/${branch}`], authenticated]
  ];
  for (const [args, stepEnv] of steps) {
    const result = git(args, stepEnv);
    if (result.status !== 0) {
      const subcommand = args.find((arg) => !arg.startsWith('-') && !arg.includes('=')) ?? args[0];
      const detail = result.stderr.trim().split('\n').slice(0, 3).join(' ');
      throw new RefreshError(`git ${subcommand} failed${detail === '' ? '' : `: ${detail}`}`);
    }
  }
}

async function callApi(fetchFunction, settings, method, path, body) {
  const response = await fetchFunction(`${settings.server}/api/v1/repos/${settings.repository}${path}`, {
    method,
    headers: { Authorization: `token ${settings.token}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, json: async () => response.json() };
}

/** The number of the open pull request from the branch into main, or null. */
async function findOpenPullRequest(fetchFunction, settings, branch) {
  const response = await callApi(fetchFunction, settings, 'GET', '/pulls?state=open&limit=50');
  if (response.status !== 200) {
    throw new RefreshError(`Listing the open pull requests answered ${response.status}`);
  }
  const pulls = await response.json().catch(() => null);
  if (!Array.isArray(pulls)) {
    throw new RefreshError('The open pull requests came back in a form that is no list');
  }
  const found = pulls.find((pull) => pull?.head?.ref === branch && pull?.base?.ref === 'main');
  return found ? found.number : null;
}

async function openPullRequest(fetchFunction, settings, branch, month, change, leftOut) {
  const response = await callApi(fetchFunction, settings, 'POST', '/pulls', {
    head: branch,
    base: 'main',
    title: `chore(catalog): refresh the popular-song MR list ${month}`,
    body: pullRequestBody(change, leftOut)
  });
  if (response.status !== 201) {
    throw new RefreshError(`Opening the pull request answered ${response.status}, not 201`);
  }
  const created = await response.json().catch(() => ({}));
  return created?.number;
}

/** Runs the script for its arguments and returns the exit code. */
export async function main(args, deps = {}) {
  const {
    env = process.env,
    git = runGit,
    fetch: fetchFunction = globalThis.fetch,
    readText = (path) => readFileSync(path, 'utf8'),
    writeText = (path, text) => writeFileSync(path, text),
    listPath = LIST_PATH,
    now = new Date(),
    stdout = process.stdout,
    stderr = process.stderr
  } = deps;
  const dryRun = args.includes('--dry-run');
  const files = args.filter((arg) => arg !== '--dry-run');
  if (files.length !== 2 || args.length - files.length > 1) {
    stderr.write('Usage: node scripts/open-catalog-refresh-pr.mjs <earlier list file> <left-out songs file> [--dry-run]\n');
    return 2;
  }
  const token = (env[TOKEN_NAME] ?? '').trim();
  try {
    const settings = readSettings(env);
    const beforeText = readText(files[0]);
    const before = readList(readText, files[0]);
    const after = readList(readText, listPath);
    const leftOut = readLeftOut(readText, files[1]);
    if (sameCatalogContent(before, after)) {
      writeText(listPath, beforeText);
      stdout.write('The list is unchanged (the date apart): no branch, no pull request.\n');
      return 0;
    }
    const branch = refreshBranchName(now);
    const month = branch.slice(-7);
    const change = describeChange(before, after);
    if (dryRun) {
      writeText(listPath, beforeText);
      stdout.write(`Dry run: would push ${branch} and open a pull request: ${summaryLine(change)}.\n`);
      for (const song of leftOut) {
        stdout.write(`left out: [${song.chart}] ${JSON.stringify(song.title)} - ${JSON.stringify(song.artist)}: ${song.reason}\n`);
      }
      return 0;
    }
    pushBranch(git, settings, env, branch, month, change);
    const open = await findOpenPullRequest(fetchFunction, settings, branch);
    if (open !== null) {
      stdout.write(`Pushed ${branch}; the pull request #${open} is open for it and shows the new list.\n`);
      return 0;
    }
    const number = await openPullRequest(fetchFunction, settings, branch, month, change, leftOut);
    stdout.write(`Pushed ${branch} and opened the pull request #${number}.\n`);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    stderr.write(`${withoutToken(message, token)}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  process.exitCode = await main(process.argv.slice(2));
}
