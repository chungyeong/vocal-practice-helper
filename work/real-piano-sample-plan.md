# Real piano sample replacement — 2026-07-16

Status: complete H-tier corrective feature. The oscillator-based reference did
not satisfy the requirement for an actual piano recording. Evidence on
2026-07-16: 232 unit tests, full Playwright suite, production build, iOS
simulator build, Android Debug APK build with JDK 21, dependency audit, and
diff check. Physical speaker/headphone listening remains a user device gate.

## Source and boundary

- Source: Versilian Community Sample Library (VCSL), Kawai Grand Piano WAV
  recordings, source revision `dfcf4a4918771eee884b96ad4493de82ef84daf6`.
- License: CC0-1.0; the source notice and conversion manifest are bundled with
  the assets. No attribution or royalty is required, but provenance is retained
  for auditability.
- Scope: a compact C2–C6 bank, nearby-note playback-rate adjustment only,
  decoded and played from the app bundle. No remote request or synthesis
  fallback. No new runtime dependency.
- Non-goal: multi-velocity concert-piano realism or a general MIDI soundfont.

## Batches

| Task | SDD ref | Owned files | Tests | Batch |
| --- | --- | --- | --- | --- |
| Sample selection and schedule contract | Piano scale 4–6 | `src/audio/warmup-engine.ts`, `tests/audio/warmup-engine.test.ts` | selected local source, nearest-rate bounds, no synth voice | 1 |
| Licensed compact audio bank | Piano scale 5 | `public/audio/piano/*`, `tests/pwa/pwa.test.ts` | asset/notice presence and no remote URL | 2 |
| Playback and user copy | Piano scale 4–6 | `src/audio/warmup-engine.ts`, `src/ui/app.ts`, `src/i18n/catalog.ts` | mocked decoding/playback and UI copy | 3 |
| Full cross-platform verification | Piano scale 4–7 | native bundles, docs/evidence | unit, build, E2E, iOS, Android | 4 |
