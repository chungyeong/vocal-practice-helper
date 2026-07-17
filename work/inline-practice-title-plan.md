# Inline Practice-title plan

## SDD reference

`specs/practice-reliability-and-ux.md` — Playback lifecycle, clause 8.

## Behavior

| Trigger | Expected result |
| --- | --- |
| Click/focus Practice title | The title is directly editable, without a separate edit action. |
| Enter or blur after valid change | Persist the new title, update the open template, and retain playback/rest state. |
| Empty or failed save | Restore the last saved title and show the actionable error. |

## Batches

| Batch | Owned files | Tests |
| --- | --- | --- |
| RED + UI state | `src/ui/app.ts`, `tests/ui/app.test.ts` | In-place input, valid save, empty/failure recovery |
| Runtime consistency | `src/main.ts` | Active template is updated without calling `session.setTemplate()` |
| Presentation + gate | `src/styles.css` | Focus/320px checks, full test/build/E2E |

## Non-goals

No new template schema, rename modal, navigation, or playback restart.
