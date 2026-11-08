import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// specs/redesign-2026-11.md §8: the app open ad and its specs and notices are removed.
// That spec records the removal decision itself, so it is the one document not scanned.
const DECISION_SPEC = 'specs/redesign-2026-11.md';
const NATIVE_ADS_SPEC = 'specs/local-vocal-practice-pwa.md';
// The single sentence allowed to name the removed format: the removal note in the native ads spec.
const REMOVAL_NOTE = 'The app open ad was removed by `specs/redesign-2026-11.md` §8 (2026-11-08).';
// Whitespace in a pattern stands for any run of whitespace, so a phrase wrapped across lines still matches.
// Besides the format's names, the phrases that describe it: a full-screen ad shown when the user returns to the app.
const APP_OPEN_MENTION =
  /app[-_]open|appOpen|app\s+open\s+ads?\b|full[-\s]?screen\s+ads?\b|when\s+you\s+return\s+to\s+the\s+app|앱\s*오프닝|앱\s*오픈|오프닝\s*광고/gi;

function markdownFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith('.md'))
    .map((entry) => join(directory, entry));
}

const scannedFiles = [
  'README.md',
  'THIRD_PARTY_NOTICES.md',
  'public/privacy/index.html',
  ...markdownFiles('docs'),
  ...markdownFiles('specs').filter((file) => file !== DECISION_SPEC)
];

function mentions(file: string): string[] {
  let text = readFileSync(file, 'utf8');
  if (file === NATIVE_ADS_SPEC) {
    text = text.replace(REMOVAL_NOTE, '');
  }
  return [...text.matchAll(APP_OPEN_MENTION)].map((match) => {
    const line = text.slice(0, match.index).split('\n').length;
    return `${file}:${line}: ${match[0]}`;
  });
}

describe('app open ad documentation removal', () => {
  it('scans the README, the third-party notices, the privacy page, every doc and every spec except the decision record', () => {
    expect(scannedFiles).toEqual(expect.arrayContaining([
      'README.md',
      'THIRD_PARTY_NOTICES.md',
      'public/privacy/index.html',
      'docs/PLAY-RELEASE.md',
      NATIVE_ADS_SPEC,
      'specs/release-hardening.md'
    ]));
    expect(scannedFiles).not.toContain(DECISION_SPEC);
  });

  it('mentions the app open ad nowhere', () => {
    expect(scannedFiles.flatMap(mentions)).toEqual([]);
  });

  it('records the removal once in the native ads spec', () => {
    const spec = readFileSync(NATIVE_ADS_SPEC, 'utf8');
    expect(spec.split(REMOVAL_NOTE)).toHaveLength(2);
  });
});
