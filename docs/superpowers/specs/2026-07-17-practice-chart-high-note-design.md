# Practice chart high-note design

## Goal

Make the selected practice high note the actual top of the live pitch chart,
and make scientific note names understandable to Korean users.

## Behaviour

- Selecting a fixed high note sets that exact natural note as the chart's
  `highMidi`. For example, selecting C5 produces a C4–C5 viewport.
- Automatic chart movement remains unchanged when no fixed high note is
  selected.
- Korean controls and status copy pair the scientific note with the familiar
  Korean vocal-range name, for example `C5 (3옥 도)`.
- Non-Korean locales continue to show the scientific note only, for example
  `C5`.
- Fixed mode remains an active-practice display preference and is not saved in
  a template.

## Korean note naming

Natural notes use `도, 레, 미, 파, 솔, 라, 시`. The Korean octave number is
the scientific octave minus two, so C5 is `3옥 도`, D5 is `3옥 레`, and B4 is
`2옥 시`. The fixed-height selector contains natural notes only, so accidental
wording is outside this change.

## UI copy

- Field label: `연습 최고음`
- Option example: `C5 (3옥 도)`
- Fixed status: `그래프 상단 C5 (3옥 도)에 고정됩니다.`
- Automatic status remains: `현재 음에 맞춰 자동으로 움직입니다.`

## Testing

- The fixed viewport helper maps C5 to C4–C5.
- Korean option and status text include `C5 (3옥 도)`.
- A non-Korean locale continues to show `C5` without Korean octave copy.
- Later out-of-range pitches do not move a fixed viewport.

## M-tier mini-spec

- Goal: make the selected highest note the chart top and explain it in Korean notation.
- Behaviour: C5 selects a C4–C5 fixed viewport; automatic mode is unchanged.
- Edge: Korean adds `3옥 도`; other locales retain scientific note names only.
- Acceptance: focused viewport, Korean UI, and non-Korean UI tests pass.
- Non-goal: saving this display preference or adding accidental-note choices.
