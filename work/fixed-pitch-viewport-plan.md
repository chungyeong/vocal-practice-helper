# Fixed live-pitch viewport — implementation plan

## Scope

Add an active-practice chart control that fixes a one-octave natural-note window from the selected highest note; C5 must produce an E4–E5 viewport.

## Batches

| Batch | Files | Verification |
| --- | --- | --- |
| Projection | `src/ui/pitch-chart.ts`, `tests/ui/pitch-chart.test.ts` | C5 maps to E4–E5 and preserves eight natural labels. |
| Practice UI | `src/ui/app.ts`, `src/styles.css`, `src/i18n/catalog.ts`, UI/i18n tests | Selecting C5 freezes the axis through later out-of-range voice/reference updates; automatic remains available. |

## Constraints

The selected range lasts only for the active practice. Fixed mode never repositions the Y-axis; projected out-of-range paths stay at chart edges.
