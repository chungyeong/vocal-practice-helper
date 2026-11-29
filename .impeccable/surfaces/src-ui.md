---
version: 1
slug: "src-ui"
primary_target: "src/ui"
related_targets: ["src/styles.css"]
---

# Surface brief: Vocal Drill app UI (all screens)

Scope: every screen of the app (Home, 내 곡, 기록, Settings, add-song sheet, onboarding, warm-up, range test, result/compare sheets, Practice). Mode: Operate.
Audience and job: see PRODUCT.md (Korean hobby singer, phone, loops two lines over an MR and checks pitch).
Constraints: behaviour, copy, IA, ad placement, no-scroll Practice, 44 px targets, six locales stay as they are; the 2026-11-28 owner decision replaces the visual language only, then reshapes Home and Practice screen by screen.
Owner choices 2026-11-28: Toss-style clean light, played straight (canon path; craft bar Toss + Melon/Spotify); Practice stays dark; rollout = one foundation PR (type, colour, shared components) then per-screen PRs.

## Direction contract

THESIS: A singing practice app that looks like the best Korean consumer apps — big confident Korean type, grey-and-white planes, one blue action — and owns one thing: your pitch line. Refuses the template look (2×2 icon tiles, bordered cards, dark hero card, uniform heavy weights).

OWN-WORLD: Light screens on a cool grey ground (#F2F4F6) with white grouped planes, no borders or hairlines between groups; ink #191F28, secondary #4E5968, tertiary #8B95A1. One action blue for primary buttons and links. Pitch green is reserved for the voice line and "in tune" states. Pretendard Variable, weights 400/600/700 only, a real scale (13/15/17/20/26/32). Radii 12 (controls) / 20 (planes). Practice: near-black stage (#0E1116) with the same type and blue.

STORY: The student sees what to sing next, starts in one tap, and every screen afterwards reads like a calm, trusted app rather than a web form.

FIRST VIEWPORT: Home — 26 px bold title row; a white resume plane with song title at 20 px, section and key in secondary ink, full-width blue 56 px button; then song list rows (48 px artwork well, 17 px title, 13 px meta) on one white plane; start actions as quiet text rows, not tiles; tab bar white with blue active label.

FORM: canon path (category standard played straight), user-pinned; position n/a. seed: none (not rolled — the structure was user-pinned to the canon path before any roll; a later roll was not used)

Signature move: the pitch line — the live voice curve in pitch green on the dark stage, and the same line motif as the only graphic accent elsewhere (resume plane, result sheet).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
