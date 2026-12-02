---
name: Vocal Drill
description: Section-loop singing practice with a live pitch line, in a clean light Korean consumer-app manner and a dark practice stage.
colors:
  page: "#f2f4f6"
  surface: "#f2f4f6"
  surface-raised: "#ffffff"
  ink: "#191f28"
  ink-muted: "#4e5968"
  ink-tertiary: "#8b95a1"
  line: "#e5e8eb"
  line-strong: "#b0b8c1"
  primary: "#2068e8"
  primary-hover: "#1b5bd0"
  on-primary: "#ffffff"
  secondary: "#e8f3ff"
  secondary-hover: "#d6e8ff"
  on-secondary: "#1b64da"
  record: "#d92b3a"
  record-hover: "#bd2231"
  danger: "#c9252f"
  danger-hover: "#a91e27"
  caution-surface: "#fff4e6"
  review-high: "#a86a00"
  review-better: "#0b7a5c"
  range-comfort: "#0f8a6a"
  range-strain: "#b6e0d2"
  scrim: "#10161f"
  dark-page: "#17171c"
  dark-surface: "#2c2c35"
  dark-surface-raised: "#202027"
  dark-ink: "#f2f2f4"
  dark-ink-muted: "#a8a8b3"
  dark-ink-tertiary: "#8b8b96"
  dark-line: "#33333d"
  dark-line-strong: "#6b6b78"
  dark-primary: "#7ea8ff"
  dark-primary-hover: "#a6c3ff"
  dark-on-primary: "#0b1a33"
  dark-secondary: "#23324d"
  dark-on-secondary: "#c9dbff"
  dark-record: "#ef9975"
  dark-danger: "#e7868a"
  dark-review-high: "#f0b13e"
  dark-review-better: "#5ccf8e"
  dark-caution-surface: "#3a2e22"
  focus-surface: "#0e1116"
  focus-card: "#18202b"
  focus-bar: "#151c26"
  focus-well: "#222b38"
  focus-lit: "#2f3a4b"
  focus-chosen: "#22304a"
  focus-play: "#5b84f0"
  focus-text: "#f7f8fa"
  focus-muted: "#bdc9d7"
  focus-line: "#5c7591"
  focus-graph: "#90b7ff"
  focus-record: "#efa07a"
  focus-status: "#254362"
  focus-status-text: "#e0eeff"
  focus-curve-on: "#4cc38a"
  focus-curve-off: "#f0b13e"
  focus-reference: "#8f98a3"
typography:
  display:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "clamp(2.75rem, 11vw, 4.8rem)"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.03em"
  note:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  headline:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.3
  title-sm:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  row-title:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.35
  body:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1
  hint:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.6
  caption:
    fontFamily: "Pretendard Variable, -apple-system, BlinkMacSystemFont, Apple SD Gothic Neo, Noto Sans KR, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: "0.5rem"
  md: "0.75rem"
  control-lg: "1rem"
  lg: "1.25rem"
  xl: "1.5rem"
  round: "62.5rem"
spacing:
  "1": "0.25rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.25rem"
  "6": "1.5rem"
  "7": "1.75rem"
  "8": "2rem"
  "10": "2.5rem"
  "12": "3rem"
  "16": "4rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 1rem"
    height: "2.75rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-primary-wide:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control-lg}"
    height: "3.25rem"
    width: "100%"
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.on-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 1rem"
    height: "2.75rem"
  button-secondary-hover:
    backgroundColor: "{colors.secondary-hover}"
  button-quiet:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "2.75rem"
  button-quiet-hover:
    backgroundColor: "{colors.secondary}"
  button-record:
    backgroundColor: "{colors.record}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
    height: "2.75rem"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
    height: "2.75rem"
  icon-button:
    textColor: "{colors.ink}"
    rounded: "{rounded.round}"
    size: "2.75rem"
  input-field:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 0.75rem"
    height: "2.75rem"
  plane:
    backgroundColor: "{colors.surface-raised}"
    rounded: "{rounded.lg}"
  list-row:
    textColor: "{colors.ink}"
    typography: "{typography.row-title}"
    padding: "0.5rem 0.75rem 0.5rem 0.875rem"
    height: "4rem"
  resume-card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "1.125rem 1.125rem 1rem"
  segmented-track:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "0.25rem"
  segmented-option-selected:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "2.75rem"
  source-badge-youtube:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.primary}"
    rounded: "{rounded.round}"
    padding: "0.0625rem 0.4375rem"
  empty-state:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.lg}"
    padding: "1rem"
  tab-bar:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink-muted}"
    height: "3.75rem"
  tab-button-active:
    textColor: "{colors.primary}"
  bottom-sheet:
    backgroundColor: "{colors.surface-raised}"
    rounded: "{rounded.xl}"
  stage-lane:
    backgroundColor: "{colors.focus-card}"
    textColor: "{colors.focus-text}"
    rounded: "{rounded.lg}"
    padding: "0.75rem"
  stage-play:
    backgroundColor: "{colors.focus-play}"
    textColor: "{colors.focus-surface}"
    rounded: "{rounded.round}"
    size: "3.5rem"
  stage-transport:
    backgroundColor: "{colors.focus-bar}"
    textColor: "{colors.focus-text}"
  status-pill:
    backgroundColor: "{colors.focus-status}"
    textColor: "{colors.focus-status-text}"
    typography: "{typography.caption}"
    rounded: "{rounded.round}"
    padding: "0.5rem 0.75rem"
---

# Design System: Vocal Drill

## Overview

**Creative North Star: "The Quiet Practice Room"**

Every screen outside the stage reads like a trusted Korean consumer app: a cool grey ground, white planes laid on it without drawn edges, big confident Korean type, and one blue that marks what can be pressed. Nothing decorates. The screens are calm, dense enough to be useful on a 320 px phone, and fixed to the height of the device: titles stay at the top, bars stay at the bottom, only the content between them scrolls.

Practice and the warm-up program are a near-black stage that keeps the same type, the same shapes and its own fixed blue. There the subject is the student's pitch line, drawn live against the music, green where it is in tune and amber where it is not. The same line appears once more off stage, thin and green, on the Home resume card, as the record of the latest take.

The system rejects the template look it replaced: no 2×2 icon tiles, no bordered cards, no dark hero card on a light screen, no coloured icon wells, no kicker lines above headings, no heavy uniform weights.

**Key Characteristics:**
- Grey ground, white planes, no drawn plane edges; hairlines only between rows inside a plane.
- Pretendard Variable in three weights (400, 600, 700), with Korean set tighter and broken only between words.
- One action blue per theme; green belongs to pitch; amber says "high" or "stop".
- Rounded but not soft: 12 px controls, 20 px planes, 16 px main button, 24 px sheet tops, round icon buttons.
- Flat by default; a soft shadow only on what floats (sheets, dialogs).
- 44 px minimum touch targets everywhere; the main button is the one 52 px button of a screen.
- A full light, dark and system app theme; the stage is dark in every theme.

## Colors

A cool neutral grey-and-white palette with one saturated blue, a pitch green and a warm amber, and a separate near-black stage palette.

### Primary
- **Action Blue** (`primary`): primary buttons, the wide main button, links, the active tab label, the play triangle of a song row, chosen states (switch on, current warm-up step, focus ring). In the dark app theme it becomes **Soft Action Blue** (`dark-primary`) with dark navy text (`dark-on-primary`).
- **Pressed Blue** (`primary-hover`): hover and press of a primary button.

### Secondary
- **Ice Blue Wash** (`secondary`) with **Deep Link Blue** text (`on-secondary`): the secondary button, the hover ground of quiet buttons and rows, and the YouTube source pill and status ground. It never carries a visible border on light screens.

### Tertiary
- **Pitch Green** (`review-better`, stage `focus-curve-on`): the voice line and in-tune states only: the in-tune stretch of the live curve, the resume card's pitch line, a steady long note, "fewer spots than last time", a fixed spot in the comparison.
- **Range Greens** (`range-comfort`, `range-strain`): the comfortable and the strained notes of the range ladder and its legend dots.
- **Warm Amber** (`review-high`, stage `focus-curve-off`): off-target curve, spots sung high, the warm-up "stop here" action, the range test's safety icon on **Caution Cream** (`caution-surface`).
- **Record Red** (`record`) and **Danger Red** (`danger`): the record button and destructive buttons, error and failure lines. On the stage, record and failure lines use **Stage Coral** (`focus-record`).

### Neutral
- **Cool Grey Ground** (`page`): the page of every light screen, and also the well colour (`surface`) of fields' grounds, icon wells and segmented tracks.
- **Paper White** (`surface-raised`): every plane: lists, resume card, settings groups, sheets, tab bar.
- **Ink** (`ink`), **Slate** (`ink-muted`), **Mist** (`ink-tertiary`): text in three steps; Mist is for bare line icons in start rows, sheet rows, the onboarding reasons and earphone card, and the empty-state icon.
- **Hairline** (`line`): the divider between rows inside a plane and the top edge of the tab bar. **Strong Hairline** (`line-strong`): field borders, the sheet grab line, the "then" curve in the comparison.
- **Scrim** (`scrim`): the sheet backdrop at 48 % in every theme.
- Dark app theme: **Charcoal** (`dark-page`), **Graphite Plane** (`dark-surface-raised`), **Graphite Well** (`dark-surface`), with the `dark-` text, line and accent values.

### Stage
- **Stage Black** (`focus-surface`): Practice and warm-up page, and the text colour on the stage's blue.
- **Stage Card** (`focus-card`) for the lane, sheets and the YouTube panel; **Stage Bar** (`focus-bar`) for the transport; **Stage Well** (`focus-well`) for fields, steppers and secondary buttons; **Stage Lit** (`focus-lit`) for the chosen part of a segmented strip; **Stage Chosen** (`focus-chosen`) for the ground of the chosen section chip, the same in every app theme.
- **Stage Blue** (`focus-play`): the play circle, the pause circle and every primary button on the stage, identical in every app theme.
- **Stage Text** / **Stage Muted** (also the finished steps of the warm-up progress bar, never green) / **Stage Line**, **Graph Blue** (`focus-graph`) for axes, playhead and untargeted pitch, **Reference Grey** (`focus-reference`) for the dashed reference lines, **Stage Status** for the status pill.

### Named Rules
**The One Blue Rule.** Blue marks what you can press, what is chosen, or a YouTube source. It is never a decorative fill and never an icon tint on a non-interactive element.

**The Pitch Green Rule.** Green means pitch: the voice line, in-tune and steadier states, comfortable range. It is never a brand accent, a success toast or a decorative icon colour.

**The Fixed Stage Rule.** The stage palette does not follow the app theme: Stage Black, Stage Card and Stage Blue are the same in light, dark and system.

## Typography

**Display Font:** Pretendard Variable (with -apple-system, Apple SD Gothic Neo, Noto Sans KR, sans-serif)
**Body Font:** Pretendard Variable (same stack)
**Label/Mono Font:** ui-monospace only for the open-source notices text

**Character:** One Korean grotesque for everything, carried by size and weight rather than by a second face; tight titles, plain body, tabular numerals wherever a time, count or note changes in place.

### Hierarchy
- **Display** (700, clamp(2.75rem, 11vw, 4.8rem), 1.05): the boot screen and launch gate only.
- **Note** (700, 40 px, 1.15, -0.02em, tabular): a sung or target note set large: take-result figure, warm-up target note, range-test note (48 px there), live lane note (clamp 24–40 px).
- **Headline** (700, 26 px, 1.25, -0.02em): tab titles (Home, My songs, History), the Settings title, onboarding titles, the newest range in History.
- **Title** (700, 20 px, 1.3): resume song name, sheet titles, step and section titles of warm-up and range test (22 px there, scaling down to 17 px at 320 px).
- **Title Small** (700, 18 px, 1.3): Practice, warm-up and range-test screen titles, stepper values, summary values.
- **Row Title** (700, 15 px): every list-row title, the group title over a plane, settings field titles, the language row.
- **Body** (400, 16 px, 1.6, about 37ch): explanatory copy.
- **Label** (600, 14 px): button text, error and status messages, field labels.
- **Hint** (400, 13 px, 1.6): grey hint sentences, the meta line beside a tab title, the resume card meta.
- **Caption** (400–600, 12 px): row second lines and times, tab labels, status pill, sheet field names.

### Named Rules
**The Three Weights Rule.** Only 400, 600 and 700. Bold `<strong>` is 700, never the browser's `bolder`.

**The Same Role, Same Size Rule.** A row title is 15/700, its second line 12; a hint is 13; a message is 14, on every screen. A context changes colour, weight or place, not size.

**The Korean Setting Rule.** Korean text is set at -0.02em and breaks only between words (keep-all); Korean titles tighten to -0.025em; small labels never get extra tracking.

## Layout

One centred column no wider than 720 px (45rem). Side padding is 20 px (16 px below 400 px, 40 px from 704 px) and always at least the safe-area inset; the app draws edge to edge under the system bars. Spacing runs on a 4 px base (4, 8, 12, 16, 20, 24, 28, 32, 40, 48, 64); content stacks with 20 px between blocks on tab screens and 24 px between Settings groups.

Every main screen is exactly the device height and the page never scrolls: the title line stays at the top, the tab bar (60 px plus a hairline) or the transport stays at the bottom above the ad reserve and the bottom gap (at most 12 px), and only the content box between them scrolls. Practice stacks header, media (16:9 YouTube slot of at least 200 px or a 44 px waveform track), the lane (taking all remaining height, never under 140–200 px), status line and a sticky four-column transport. Warm-up and range test shrink their spacing and ladder rows by container height (at 720, 660 and 600 px left) rather than scrolling.

Lists are one column of 64 px rows (52 px inside an opened song); long names ellipsize on one line so every row keeps its height in six locales at 320 px.

## Elevation & Depth

Flat by default. Depth on light screens comes from tone: white planes on a grey ground. Shadows appear only on things that float above the page, and as the focus ring.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 0.5rem 1.5rem rgb(0 23 51 / 8%)`; dark theme `0 0.75rem 2rem rgb(0 0 0 / 22%)`): bottom sheets, the confirm dialog, the launch ad frame.
- **Chip Lift** (`box-shadow: 0 1px 3px rgb(0 23 51 / 12%)`): the chosen part of a Settings segmented strip, like a native segmented control.
- **Focus Ring** (`box-shadow: 0 0 0 0.125rem <surface-raised>, 0 0 0 0.25rem <primary>`): every focusable control; rows inside a clipped plane draw an inset 2 px primary ring instead.

### Named Rules
**The Lift Only What Floats Rule.** Planes, cards and buttons have no shadow at rest or on hover. A shadow means "this is above the page".

## Shapes

Gently rounded, consistent by role: controls, fields, wells and small cards 12 px (`md`); planes, the resume card, the lane card, empty states and warm-up cards 20 px (`lg`); the screen's wide main button 16 px (`control-lg`); bottom sheets 24 px on top only (`xl`); the parts of a segmented strip 8 px (`sm`); icon buttons, play circles, pills, switches and step bars fully round. On light screens plane edges are transparent but keep their 1 px width, so forced-colors mode still draws them and nothing shifts. On the stage the edge is drawn in Stage Line. Line icons are authored SVG on a 24 px grid with a 2 px round-capped stroke.

## Components

### Buttons
Confident and plain: solid colour, no outline, no lift.
- **Shape:** 12 px corners (`md`), 44 px tall, 16 px side padding, 14/600 text.
- **Primary:** Action Blue with white text; the screen's main button is full width, 52 px, 16 px corners, 16/700 (auto width, at least 208 px, from 704 px).
- **Hover / Focus / Press:** hover darkens to Pressed Blue (hover-capable devices only); focus draws the double ring; press scales to 98 % (not with reduced motion); disabled is 55 % opacity.
- **Secondary:** Ice Blue Wash with Deep Link Blue text, no visible border. **Quiet:** transparent with ink text, Ice Blue Wash on hover; a blue quiet link ("전체 보기") darkens its text on hover to keep 4.5:1. **Record / Danger:** red grounds with white text.
- **Icon button:** a 44 px circle with a 24 px icon in the centre; context changes only colour and place.

### Chips
- **Source pill:** 11/700 in a full pill; YouTube in Ice Blue Wash with Action Blue text, a file in the well grey with Slate text.
- **Status pill (stage):** 12/600 in Stage Status with Stage Status Text, one line high even when empty.
- **Section chip (stage):** 44 px, 12 px corners, Stage Well; the chosen chip is outlined in Stage Blue.

### Cards / Containers
- **Corner Style:** 20 px (`lg`).
- **Background:** Paper White on the grey ground; on a white sheet a plane flips to the page grey so it still reads.
- **Shadow Strategy:** none (see Elevation).
- **Border:** none visible; rows inside are divided by a 1 px Hairline.
- **Internal Padding:** rows carry their own 12–16 px insets; settings parts 16 × 12 px.
- **Resume card:** song name 20/700, meta 13 px Slate, the latest take's real pitch line (32 px, Pitch Green, only when a take exists), then the wide primary button.
- **Empty state:** one card for every empty list, a 24 px Mist icon left of left-aligned 14 px text, at least two lines tall; Paper White on the page grey, and the page grey on a white sheet or plane so it still reads.

### Inputs / Fields
- **Style:** 44 px tall, 12 px corners, 1 px Strong Hairline border on Paper White, 15/400 text, 12 px side padding. In the add-song sheet the field sits on the page grey with a Hairline border; on the stage fields are borderless Stage Well.
- **Focus:** the double focus ring (white gap, blue ring), no border colour change.
- **Error / Disabled:** errors are a 14 px Danger line below; disabled is reduced opacity.

### Navigation
- **Tab bar:** three equal tabs on Paper White with a top Hairline, 60 px tall, each a 24 px line icon over a 12/600 label in Slate; the current tab is Action Blue. It sits above the ad reserve and the bottom inset.
- **Screen header:** a 44 px back chevron followed by the page name (17/700; 26 px on Settings); full screens use a 22 px close cross instead.

### Segmented Strip
A choice of a few is one strip on the well grey with 4 px padding and 4 px gaps. In Settings the chosen part is a white chip in Ink, 700, with Chip Lift; unchosen parts are Slate 400. On the stage the strip is Stage Black and the chosen part is Stage Lit.

### Rows (signature list pattern)
64 px rows inside one plane: a 48 px icon or thumbnail well (12 px corners) or a bare 24 px Mist line icon, a 15/700 title over a 12 px Slate second line, then a chevron, a blue play triangle or a time. Hover grounds the row in Ice Blue Wash (or the page grey in lists of takes).

### Bottom Sheet
Paper White, 24 px top corners, a 40 × 4 px grab line in Strong Hairline at 50 %, a 20/700 title with a close icon button, Float shadow, over a 48 % Scrim. Rises in 260 ms on `cubic-bezier(0.2, 0, 0, 1)`; closing is instant.

### Practice Stage (signature)
The lane is a borderless 20 px Stage Card filling the remaining height: a large note (or a muted dash before singing) and a status pill above a pitch chart with note-name axis labels in 10 px Stage Muted. The live curve is green within ±30 cents of a target, amber outside it, Graph Blue without a target; reference lines are dashed Reference Grey. The transport is a Stage Bar row: section and repeat count, a 56 px Stage Blue play circle, record (a coral dot that becomes a rounded square and blinks while recording) and settings. A/B range handles are small white tags on the waveform track.

## Do's and Don'ts

### Do:
- **Do** lay white planes (`surface-raised`) on the grey ground (`page`) with transparent edges, and divide rows inside a plane with 1 px Hairline (`line`).
- **Do** keep every touch target at least 44 px, and give a screen exactly one 52 px wide primary button.
- **Do** use only weights 400, 600 and 700, and the fixed role sizes: row titles 15/700, second lines 12, hints 13, messages 14.
- **Do** use authored 24 px SVG line icons with a 2 px round stroke; bare icons in rows are Mist (`ink-tertiary`).
- **Do** keep Practice and the warm-up on the stage palette in every app theme, with Stage Blue (`focus-play`) as their one primary colour.
- **Do** pair every pitch colour with text or direction; colour is never the only signal.
- **Do** make screens exactly the device height and scroll only the content box between the fixed header and bottom bar.
- **Do** respect reduced motion: no press scale, no entrances, no blink.

### Don't:
- **Don't** draw borders around light planes, cards or secondary buttons.
- **Don't** use 2×2 icon tiles or coloured icon wells for start actions; they are rows with bare line icons.
- **Don't** put a kicker or eyebrow line above a heading; a section's name that is not shown lives in its aria-label.
- **Don't** use Unicode glyphs or emoji as icons.
- **Don't** use a dark hero card on a light screen.
- **Don't** use weights 500 or 800, or the browser's `bolder`.
- **Don't** use blue as decoration or green for anything but pitch.
- **Don't** give planes or buttons a shadow at rest or on hover.
- **Exception:** the range share card (`src/share/range-card.ts`, spec 12-9) is a share graphic outside the app, so it may use gradients, glow and a violet accent; none of that enters an app screen.
