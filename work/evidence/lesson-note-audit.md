# Lesson Note Refresh Audit — 2026-07-11

## SDD-to-evidence mapping

| Approved criterion | Implementation | Evidence |
| --- | --- | --- |
| System, Light, and Dark use one semantic token layer and persist locally | `src/styles.css`, `src/storage/local-store.ts`, `src/main.ts`, `src/ui/app.ts` | `tests/storage/local-store.test.ts`, `tests/app-settings.test.ts`, `tests/ui/app.test.ts`, browser reload check |
| Only one optional launch ad frame can appear per session | `src/privacy.ts`, `src/app-settings.ts`, `src/ui/app.ts` | `tests/pwa/privacy.test.ts`, `tests/ui/app.test.ts`, source scan |
| Lip trill is piano-like and major scale stays triangle-based | `src/domain/music.ts`, `src/audio/warmup-engine.ts` | `tests/domain/music.test.ts`, `tests/audio/warmup-engine.test.ts` |
| Existing local template, warm-up, pitch, recorder, and result flows remain operable | `src/ui/app.ts`, unchanged media/runtime modules | `tests/ui/app.test.ts` and existing storage/media/pitch suites |
| Both themes and mobile width receive visual QA | `src/styles.css`, browser-local app | Browser dark/light screenshots, 320px `scrollWidth === clientWidth`, `tests/ui/styles.test.ts` |

## Read-only review result

No open critical or high conformance finding remains in the changed scope.
The review added two fixes before this audit: same-origin or malformed ad-frame
configuration is skipped, and the mobile document-width overflow is prevented.

## Residual release risk

Actual microphone/camera recording and pitch-shift playback still need the
physical-device media test described in `validation.md`. No test source file or
user-approved media permission was available for that gate.
