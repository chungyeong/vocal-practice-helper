# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(One web UI layer shipped as a static PWA and wrapped by Capacitor for Android, which is the first release target. The design language is the app's own, not Material or iOS. iOS release is out of scope for the 2026-11 redesign.)

## Users

Korean hobby singers in their 20s and 30s who practise songs they want to sing at a karaoke room (노래방). They practise alone, on a phone, with a YouTube MR (backing track) or an audio file they already have, and without a coach. Their job: "Is my pitch right on this part?" — find the two lines they cannot sing, loop them, hear and see where they drift, and sing them again until they hold. Owner decision 2026-11-28: this hobby singer is the primary user; vocal-lesson students are welcome but secondary.

They use polished Korean consumer apps daily (Toss, Spotify, Melon, Smule) and judge an app's trust by that standard.

## Product Purpose

Vocal Drill makes solo song practice measurable: loop a section of a song over its MR, see your live pitch against the music, record takes of the same section, and compare them. Success is a student who opens the app, is singing over their song within a few taps, and leaves knowing which spot improved.

## Positioning

Section looping plus pitch checking, as practice rather than performance (owner decision 2026-11-28). Not a karaoke scoring game and not a social singing app: no score headline ("72점"), no rankings, no feed, no praise without evidence. A neighbouring karaoke or social app cannot truthfully claim the loop → see pitch → retake → compare cycle on the exact two lines a student struggles with.

## Operating Context

- Phone in one hand or propped up, earphones in, singing out loud; often at night, alone, in a room.
- Hands are mostly off the screen while singing; the practice screen must work without scrolling and with large thumb-reach controls at the bottom.
- Songs come from a YouTube MR link (shared from the YouTube app, pasted, or picked from the popular-song MR list from the TJ chart, read from its own Cloudflare Pages project) or a local audio file.
- Typical session: resume the last song → loop a section → sing several repeats → record a take → review where pitch drifted → sing again; occasionally a warm-up program or a range test.

## Capabilities and Constraints

- Features: YouTube MR source (official IFrame player only), local file source (key −12…+12, 50–100 % tempo), A–B section loop with named sections (up to 20 per song), live pitch lane with a four-step live verdict, takes per section with a result sheet and take comparison, history tab, vocal range test with a recommended key, built-in warm-up program, onboarding, settings (theme, language, note notation, calibration, ad choice, data deletion).
- Information architecture: three tabs (홈 / 내 곡 / 기록) plus settings, a single-screen practice view, bottom sheets for add-song, sections, and results.
- YouTube: no key change, no audio-only or background playback, no downloading; official karaoke channels refuse embedding (onError 150) and the app must explain this and offer an MR search or a local file. No thumbnails, video, or audio are stored; only video id, title, duration, and sections.
- The app must never guide users to download audio from other sites.
- Local only: no account, no server, no upload, no cloud sync; recordings stay on the device.
- Ads (Android): Home banner only, never on screens that show YouTube content, practice, recording, results, onboarding, or settings; no ad requests before the user's ad choice, which is offered after the first practice. A one-time ad-removal purchase is planned but needs owner approval.
- Android behaviours: native back handling, keep-screen-on while practising, no text selection, 44 px minimum touch targets, edge-to-edge insets.
- Locales: ko (primary), en, ja, zh-CN, zh-TW, es. Copy must fit in every locale; Linux CI fonts render CJK wider than macOS.
- Terminology in Korean UI: 곡, 구간, 테이크, 키, MR, 목 풀기, 음역. Note notation "2옥 미 · E4" by default, switchable in settings.

## Brand Commitments

- Name: "Vocal Drill" stays (owner decision 2026-11-28).
- The app icon, colours, typeface, and the earlier R1 mockups are not binding; the 2026-11-28 decision replaces the whole visual language.
- Standing visual preference (owner, 2026-11-28): the familiar path, played straight — a clean light app in the manner of Toss, with the craft bar set by Toss and Melon/Spotify side by side. Practice stays a dark screen; everything else is light.
- Voice: Korean 해요체, plain and concrete; feedback says where, how much, and what to do, never empty praise.

## Evidence on Hand

- Real content: the popular-song MR list (TJ TOP100 + HOT100, about 196 songs), rebuilt twice a month by a batch with each video checked to play in the app and published to `https://vocal-drill-catalog.pages.dev/mr-catalog.json`; the app bundles none and uses no list checked more than 30 days ago.
- No testimonials, user counts, ratings, press, or benchmarks exist; future work must not invent them.
- Design review of the current UI: `.impeccable/critique/2026-11-28T10-48-45Z__src-ui.md` (23/40; template-like home, dated type and card style, empty practice lane).

## Product Principles

1. The practice screen is the product: whatever the student needs while singing is visible on one screen, reachable by thumb, without scrolling.
2. Fast to the first note: resume or start singing within two or three taps.
3. Feedback with evidence: show where and how much the pitch drifted, never a vanity score.
4. Practice, not performance: no social layer, rankings, or pressure; the student's own takes are the comparison.
5. The student's data stays on the device, and the app is honest about what YouTube can and cannot do.

## Accessibility & Inclusion

- Minimum 44 px touch targets; one-handed use; reduce-motion respected.
- Pitch state is never shown by colour alone (the live verdict pairs colour with text and direction).
- Copy fits six locales including CJK at default and large system font sizes.
