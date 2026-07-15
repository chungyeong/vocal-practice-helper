# Piano scale warm-up plan — 2026-07-15

Status: complete H-tier feature. User direction supersedes the former fixed
lip-trill/major-scale preset contract. Final evidence: unit tests, production
build, full Playwright suite (including 320 px and local persistence), and
dependency audit on 2026-07-15. Audible output remains a manual device gate.

## Interaction contract

The editor’s primary path is: choose a starting note, choose the maximum note,
choose a diatonic interval, choose direction, then set tempo/repeats/rest.
Direction is explicit text (`상행`, `하행`, `상행 후 하행`), never an icon-only
choice. A short helper explains that a 3rd moves C→E→G in the selected major
scale. All selects are native, labelled, keyboard accessible, and at least the
existing 44 px control height. The responsive grid collapses to one column.

## Batches

| Task | SDD ref | Owned files | Tests | Batch |
| --- | --- | --- | --- | --- |
| Scale domain and legacy compatibility | Piano scale 1–3, 5 | `src/domain/music.ts`, `src/practice/warmup-template.ts`, `src/storage/local-store.ts` | domain/template tests | 1 |
| Piano synthesis | Piano scale 4 | `src/audio/warmup-engine.ts` | audio schedule tests | 2 |
| Editor and Practice presentation | Interaction contract | `src/ui/app.ts`, `src/styles.css` | UI/style tests | 3 |
| Runtime, full verification, review/audit | Piano scale 6 | `src/main.ts`, docs/evidence | full unit/build/E2E | 4 |

The browser is not presented as a sampled acoustic piano. The feature is a
license-safe, offline piano-reference synthesizer; actual speaker quality
remains a manual device gate.
