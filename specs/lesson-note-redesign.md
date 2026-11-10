# Design: Lesson Note Interface Refresh

Status: Approved by product direction on 2026-07-11

## Goal

Turn the local vocal-practice PWA from a generic dark card stack into a focused,
credible vocal-lesson tool that supports System, Light, and Dark themes without
changing local-only media behavior.

## Direction and references

The design combines compact progress-oriented music practice with an editorial
lesson notebook. Real-time feedback remains central, as in the pitch-monitor
references, but the interface avoids gamification and copied product styling.

| Area | Decision |
| --- | --- |
| Mood | Quiet, precise, encouraging, and studio-ready |
| Light theme | Warm paper, ink navy, cobalt action, terracotta detail |
| Dark theme | Deep ink, muted cobalt graph, warm-white type |
| Type | Self-hosted NanumSquare Neo variable WOFF2 throughout, including page titles and live-note display; no remote font or device-dependent serif fallback |
| Layout | Editorial list for library; single-purpose focus canvas for practice |
| Motion | Short feedback only; no decorative movement; respect reduced motion |

## Audit of the current interface

| Severity | Finding | Resolution |
| --- | --- | --- |
| Major | Repeated rounded dark cards and radial gradient create a generic generated-app look | Replace with semantic theme tokens, hairline dividers, and mixed list/focus layouts |
| Major | Home is a marketing hero rather than a practice launcher | Make resume/new practice and recent templates the primary visual hierarchy |
| Major | Ads occupy later screens despite a focus-first product | Move the isolated ad boundary to one dismissible launch gate only |
| Major | Theme is hardcoded dark | Add System, Light, Dark settings with local persistence |
| Minor | Transport uses symbolic glyphs and lacks a clear lesson-state hierarchy | Use text-first controls, compact pass/rest status, and an uncluttered pitch canvas |

## Screen contracts

### Launch gate

The launch gate is the only ad-capable surface. It has a plainly labeled frame,
one local privacy statement, and an always-available Continue button. It uses
session-scoped state; closing it prevents a second appearance during that app
session. If consent/configuration/network is absent, it is skipped.
From R1-5 onboarding (`specs/redesign-2026-11.md` §4 "R1-5 구현 기준") opens
after the launch gate on a first run.

### Home and library

(Superseded from R1-4 by `specs/redesign-2026-11.md` §4: Home with the
이어서 연습 card, 새로 시작 tiles and recent songs; the library moves to the 내 곡
tab.)

Home starts with a small “continue practice” action, then a dense chronological
list. Each row shows title, source/segment context, key, and loop count.
Warm-up is a visually distinct reference-note row with a restrained piano-key
motif. It is not a tiled feature-card grid.

### Practice

Practice is a focus canvas. Header: exit, name, pass progress. Center: current
note and one large pitch graph. Bottom: key controls for songs or reference-note
controls for warm-ups, plus text-labeled record/pitch actions. Ads, secondary
navigation, and promotional copy are absent.

### Theme settings

The visible setting is a three-option control: System, Light, Dark. It applies
to the launch gate and every screen without an intermediate flash. The stored
choice never leaves the browser.

## Piano scale reference

(From R1-4 the explicit warm-up controls are gone with the warm-up editor; Home starts one built-in warm-up, `specs/redesign-2026-11.md` §4 "R1-4 구현 기준". R4 brings the warm-up program.)

Warm-up is a configurable piano scale: start note, maximum note, interval, and
direction are explicit controls rather than hidden behind a routine label.
Every scale uses a local bank of real CC0 Kawai piano recordings, with only a
nearby-note playback-rate adjustment. The samples are bundled with the app;
there is no network download or third-party runtime soundfont.

## Acceptance criteria

1. System, Light, and Dark apply through one semantic CSS token layer and the
   choice persists locally.
2. A launch gate appears no more than once per browser app session and no
   later view renders an ad container.
3. The scale schedule follows the chosen range, interval, and direction and
   plays locally bundled real piano recordings.
4. Existing local template, song, warm-up, pitch, recorder, and result flows
   remain operable with keyboard focus and mobile touch targets.
5. Visual QA covers both themes and mobile widths; behavior tests cover theme
   persistence, launch-gate one-time state, and warm-up voice scheduling.
