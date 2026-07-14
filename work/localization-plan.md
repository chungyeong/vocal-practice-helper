# Local interface localization implementation plan

**Goal:** Add a local, typed six-language interface to the vocal practice PWA
and verify it in browser, iOS Simulator Safari, and Android Emulator Chrome.

**Scope:** Korean, English, Japanese, Simplified Chinese, Traditional Chinese,
and Spanish UI copy only. User-created names and imported filenames remain
unchanged. No translation service, account, network request, or source-audio
analysis is introduced.

| Batch | SDD reference | Owned files | Tests | Dependency |
| --- | --- | --- | --- | --- |
| A | Localized interface 1, 4, 6 | `src/i18n/*`, `src/storage/local-store.ts`, `src/app-settings.ts` | `tests/i18n/*`, storage/settings tests | none |
| B | Localized interface 2, 3, 5 | `src/ui/app.ts`, `src/main.ts`, `index.html` | `tests/ui/app.test.ts` | A |
| C | Acceptance 4, 5 | `work/evidence/*`, Playwright smoke spec | E2E and simulator evidence | B |

## Batch A — locale and persisted preference

- [ ] Add failing tests for locale normalization, ordered browser-language
  resolution, Korean fallback, and locale-specific note-label helpers.
- [ ] Implement a dependency-free typed catalog with exactly `ko`, `en`, `ja`,
  `zh-CN`, `zh-TW`, and `es`; require every key in every catalog at compile
  time.
- [ ] Add failing storage and launch-state tests for `language: 'system'` and
  each supported explicit locale, including legacy settings without the field.
- [ ] Extend local settings persistence and launch state without changing any
  template, source, MIDI, or recording record.
- [ ] Run focused tests, then the full unit suite before Batch B.

## Batch B — immediate UI switching

- [ ] Add failing UI tests that select English and Japanese from settings,
  assert translated app-owned copy and `document.documentElement.lang`, and
  assert a Korean user-authored template name remains exactly unchanged.
- [ ] Thread the locale and translator through application bootstrap and the
  UI render boundary; replace static app-owned copy and ARIA labels with typed
  catalog calls.
- [ ] Add an accessible language selector to Settings. It exposes device
  language and six named language choices, updates immediately, preserves the
  active view/state, and persists through the existing local-settings callback.
- [ ] Localize only display notation helpers; preserve stored MIDI values and
  always retain ASCII letter-plus-octave notation alongside supplemental
  solfege.
- [ ] Run focused UI tests, typecheck, full unit suite, and production build.

## Batch C — browser and simulator verification

- [ ] Extend Playwright to select all six locales, reload, and assert persisted
  localized UI text plus unchanged template metadata.
- [ ] Run responsive light/dark checks for every locale at 320 px and desktop
  width; record exact results in validation evidence.
- [ ] Start the Vite server on a host-reachable local port. Test Safari in an
  iOS Simulator and Chrome in an Android Emulator with local port forwarding;
  record device/runtime, locale matrix, and any failures.
- [ ] Keep microphone, camera, local media export, and shifted-audio quality as
  explicitly pending physical-device checks if simulator capability differs.

## Review and audit checklist

- [ ] Verify every localized-interface clause maps to code and at least one
  unit or E2E test.
- [ ] Inspect the diff for hardcoded app copy introduced outside the catalog,
  unsafe `innerHTML` interpolation, and locale changes that alter saved data.
- [ ] Audit six-locale reflow, keyboard names, theme token use, and document
  language metadata; fix confirmed findings and rerun the changed checks.
