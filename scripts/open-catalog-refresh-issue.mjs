#!/usr/bin/env node
// The last step of the monthly refresh of the popular-song MR list (redesign 2026-11 §7 "R2-3 구현 기준", 월 1회 갱신,
// 이슈로 알리기):
//   node scripts/open-catalog-refresh-issue.mjs <earlier list file> <chart file> <left-out songs file> [--dry-run]
// The list file in the checkout has just been made again; nothing of it is committed. When it holds the same songs and video
// ids as the earlier list (the date apart) the script ends. Otherwise it opens the issue "인기곡 MR 목록 갱신 YYYY-MM", or
// changes the body of the open issue with that title: the period, the counts, the songs that came and went, the songs left
// out, and the whole new list file in a collapsed block. It pushes no branch or tag and opens no pull request: the token
// (MR_CATALOG_REFRESH_TOKEN) is a read-only bot's, with the right to write issues. It reaches the API in a header only,
// and no message holds it. It runs on main only. A dry run writes the issue to stdout and needs no token.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './ts-resolve.mjs';

const { checkMrCatalogStrict, parseMrCatalog, sameCatalogContent, songKey } = await import('../src/catalog/mr-catalog.ts');

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const LIST_PATH = resolve(dirname(SCRIPT_PATH), '..', 'public', 'catalog', 'mr-catalog.json');
const TOKEN_NAME = 'MR_CATALOG_REFRESH_TOKEN';
const KOREA_OFFSET_MS = 9 * 60 * 60 * 1000;
const ISSUE_PAGE_SIZE = 50;
const MAX_ISSUE_PAGES = 40;
const MAX_NAMED_SONGS = 100;
const MAX_LEFT_OUT_LINES = 60;
const MAX_BODY_LENGTH = 60_000;

/** A fault the script reports and stops for; its message is safe to print once the token is taken out. */
class RefreshError extends Error {}

/** The title of the issue of the month the moment is in, in Korea time. */
export function issueTitle(now) {
  const korea = new Date(now.getTime() + KOREA_OFFSET_MS);
  return `인기곡 MR 목록 갱신 ${korea.getUTCFullYear()}-${String(korea.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The text with the token, and its base64 form, taken out. */
function withoutToken(text, token) {
  if (token === '') {
    return text;
  }
  return [token, Buffer.from(token).toString('base64')].reduce((rest, secret) => rest.split(secret).join('***'), text);
}

function readSettings(env, dryRun) {
  if ((env.REFRESH_REF ?? '').trim() !== 'refs/heads/main') {
    throw new RefreshError(`The refresh runs on refs/heads/main only, not on ${JSON.stringify(env.REFRESH_REF ?? '')}`);
  }
  if (dryRun) {
    return null;
  }
  const setting = (name) => {
    const value = (env[name] ?? '').trim();
    if (value === '') {
      throw new RefreshError(`${name} is not set`);
    }
    return value;
  };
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

function readFileText(readText, path, what) {
  try {
    return readText(path);
  } catch (error) {
    throw new RefreshError(`Could not read the ${what} ${path}: ${error.message}`);
  }
}

function readList(text, path) {
  let value;
  try {
    value = JSON.parse(text.replace(/^﻿/, ''));
  } catch (error) {
    throw new RefreshError(`Could not read the list ${path}: ${error.message}`);
  }
  const problems = checkMrCatalogStrict(value);
  if (problems.length > 0) {
    throw new RefreshError(`The list ${path} does not pass the check: ${problems.join('; ')}`);
  }
  return parseMrCatalog(value);
}

function readLeftOut(text, path) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new RefreshError(`Could not read the left-out songs ${path}: ${error.message}`);
  }
  const isSong = (song) => typeof song === 'object' && song !== null && ['chart', 'title', 'artist', 'reason'].every((key) => typeof song[key] === 'string');
  if (!Array.isArray(value) || !value.every(isSong)) {
    throw new RefreshError(`The left-out songs ${path} are not a list of songs`);
  }
  return value;
}

/** The period the chart's first line names, as "start ~ end". */
function chartPeriod(chartText) {
  const first = chartText.split(/\r\n|\r|\n/)[0] ?? '';
  const match = /\((\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\)/.exec(first);
  return match ? `${match[1]} ~ ${match[2]}` : '차트에 기간이 없음';
}

/** A word of the page as markdown text that can break nothing: one line, at most 80 characters, in a code span, with no backtick. */
const codeSpan = (text) => `\`${Array.from(text.replace(/[\u0000-\u001F\u007F`]/g, (char) => (char === '`' ? "'" : ' '))).slice(0, 80).join('')}\``;

const songLine = (item) => `- ${codeSpan(item.title)} — ${codeSpan(item.artist)}`;

function namedSongs(heading, items, withNames) {
  const lines = [`## ${heading} (${items.length})`];
  if (items.length === 0) {
    lines.push('- 없음');
  } else if (!withNames) {
    lines.push('- 이름은 적지 않았다(본문이 너무 길어진다). 새 목록 파일에서 찾는다.');
  } else {
    lines.push(...items.slice(0, MAX_NAMED_SONGS).map(songLine));
    if (items.length > MAX_NAMED_SONGS) {
      lines.push(`- 외 ${items.length - MAX_NAMED_SONGS}곡`);
    }
  }
  return lines.join('\n');
}

/** The new list file in a block whose fence is longer than any run of backticks in it, so that no song can close it. */
function listBlock(listText) {
  const longest = Math.max(0, ...(listText.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `<details>\n<summary>새 목록 파일 (public/catalog/mr-catalog.json)</summary>\n\n${fence}json\n${listText.trimEnd()}\n${fence}\n\n</details>`;
}

function composeBody({ before, after, afterText, chartText, leftOut, withNames }) {
  const was = new Set(before.items.map(songKey));
  const is = new Set(after.items.map(songKey));
  const added = after.items.filter((item) => !was.has(songKey(item)));
  const removed = before.items.filter((item) => !is.has(songKey(item)));
  const withVideo = after.items.filter((item) => item.videoId !== undefined).length;
  const skippedLines = leftOut.slice(0, MAX_LEFT_OUT_LINES).map((song) => `- [${song.chart}] ${codeSpan(song.title)} — ${codeSpan(song.artist)}: ${song.reason}`);
  const leftOutBlock = [`## 뺀 곡 (${leftOut.length})`];
  leftOutBlock.push(...(leftOut.length === 0 ? ['- 없음'] : skippedLines));
  if (leftOut.length > MAX_LEFT_OUT_LINES) {
    leftOutBlock.push(`- 외 ${leftOut.length - MAX_LEFT_OUT_LINES}곡`);
  }
  return [
    '매달 TJ미디어 차트에서 다시 만든 인기곡 MR 목록이 지금 main의 목록과 다릅니다.',
    '',
    `기간: ${chartPeriod(chartText)} (TJ미디어 TOP100, 이어서 HOT100)`,
    `곡 수: ${after.items.length}곡 (이전 ${before.items.length}곡), 새로 ${added.length}곡, 빠진 ${removed.length}곡, 영상 ID가 있는 곡 ${withVideo}곡`,
    '',
    namedSongs('새로 들어온 곡', added, withNames),
    '',
    namedSongs('빠진 곡', removed, withNames),
    '',
    leftOutBlock.join('\n'),
    '',
    '## 반영하는 방법',
    '아래 새 목록 파일 전체로 `public/catalog/mr-catalog.json`을 바꾸는 PR을 만들어 반영합니다. 차트에서 빠진 곡은 붙여 둔 영상 ID도 함께 빠집니다.',
    '',
    listBlock(afterText)
  ].join('\n');
}

/** The body of the issue; the names of the songs that came and went are left out when they would make it too long. */
function issueBody(parts) {
  const full = composeBody({ ...parts, withNames: true });
  if (full.length < MAX_BODY_LENGTH) {
    return full;
  }
  const short = composeBody({ ...parts, withNames: false });
  if (short.length < MAX_BODY_LENGTH) {
    return short;
  }
  throw new RefreshError(`The issue body would be ${short.length} characters, over the ${MAX_BODY_LENGTH} the script allows: nothing was sent`);
}

async function callApi(fetchFunction, settings, method, path, body) {
  const response = await fetchFunction(`${settings.server}/api/v1/repos/${settings.repository}${path}`, {
    method,
    headers: { Authorization: `token ${settings.token}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, json: async () => response.json() };
}

/**
 * The number of the open issue (not a pull request) with exactly this title, or null. Every page of the open issues is read.
 */
async function findOpenIssue(fetchFunction, settings, title) {
  for (let page = 1; page <= MAX_ISSUE_PAGES; page += 1) {
    const response = await callApi(fetchFunction, settings, 'GET', `/issues?state=open&type=issues&limit=${ISSUE_PAGE_SIZE}&page=${page}`);
    if (response.status !== 200) {
      throw new RefreshError(`Listing the open issues answered ${response.status}`);
    }
    const issues = await response.json().catch(() => null);
    if (!Array.isArray(issues)) {
      throw new RefreshError('The open issues came back in a form that is no list');
    }
    const found = issues.find((issue) => issue?.title === title && !issue.pull_request);
    if (found) {
      return found.number;
    }
    if (issues.length < ISSUE_PAGE_SIZE) {
      return null;
    }
  }
  throw new RefreshError(`The open issues run over ${MAX_ISSUE_PAGES} pages of ${ISSUE_PAGE_SIZE}; none of them is the bot's`);
}

async function writeIssue(fetchFunction, settings, title, body) {
  const open = await findOpenIssue(fetchFunction, settings, title);
  if (open !== null) {
    const response = await callApi(fetchFunction, settings, 'PATCH', `/issues/${open}`, { body });
    if (response.status !== 200 && response.status !== 201) {
      throw new RefreshError(`Changing the body of the issue #${open} answered ${response.status}`);
    }
    return `Updated the body of the issue #${open}: ${title}`;
  }
  const response = await callApi(fetchFunction, settings, 'POST', '/issues', { title, body });
  if (response.status !== 201) {
    throw new RefreshError(`Opening the issue answered ${response.status}, not 201`);
  }
  const created = await response.json().catch(() => ({}));
  return `Opened the issue #${created?.number}: ${title}`;
}

/** Runs the script for its arguments and returns the exit code. */
export async function main(args, deps = {}) {
  const {
    env = process.env,
    fetch: fetchFunction = globalThis.fetch,
    readText = (path) => readFileSync(path, 'utf8'),
    listPath = LIST_PATH,
    now = new Date(),
    stdout = process.stdout,
    stderr = process.stderr
  } = deps;
  const dryRun = args.includes('--dry-run');
  const files = args.filter((arg) => arg !== '--dry-run');
  if (files.length !== 3 || args.length - files.length > 1) {
    stderr.write('Usage: node scripts/open-catalog-refresh-issue.mjs <earlier list file> <chart file> <left-out songs file> [--dry-run]\n');
    return 2;
  }
  const token = (env[TOKEN_NAME] ?? '').trim();
  try {
    const settings = readSettings(env, dryRun);
    const before = readList(readFileText(readText, files[0], 'list'), files[0]);
    const afterText = readFileText(readText, listPath, 'list');
    const after = readList(afterText, listPath);
    const chartText = readFileText(readText, files[1], 'chart');
    const leftOut = readLeftOut(readFileText(readText, files[2], 'left-out songs'), files[2]);
    if (sameCatalogContent(before, after)) {
      stdout.write('The list is unchanged (the date apart): no issue.\n');
      return 0;
    }
    const title = issueTitle(now);
    const body = issueBody({ before, after, afterText, chartText, leftOut });
    if (dryRun) {
      stdout.write(`Dry run: would write the issue "${title}" (${body.length} characters):\n\n${body}\n`);
      return 0;
    }
    stdout.write(`${await writeIssue(fetchFunction, settings, title, body)} (${body.length} characters)\n`);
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
