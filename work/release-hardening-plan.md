# Release-hardening implementation plan

| Batch | SDD | Owned code | Test evidence | Dependency |
| --- | --- | --- | --- | --- |
| A | Template workflow | `src/audio/engine.ts`, `src/app-runtime.ts`, `src/storage/local-store.ts`, `src/main.ts`, `src/ui/app.ts`, `src/styles.css` | waveform/range helpers, local-store CRUD, UI filter/edit/confirmation tests | none |
| B | Recording durability | `src/media/recording.ts`, `src/storage/local-store.ts`, `src/main.ts`, `src/ui/app.ts`, `src/styles.css` | storage preflight, timed stop, quota recovery, result-confirmation tests | A UI state conventions |
| C | Vocal feedback and preflight | `src/audio/pitch.ts`, `src/audio/pitch-shift.ts`, `src/audio/engine.ts`, `src/app-settings.ts`, `src/main.ts`, `src/ui/app.ts` | calibration, target lane, preflight decision tests | A/B practice UI state |
| D | Release gate | `index.html`, deployment policy documentation, browser tests, `work/evidence/` | CSP/static egress checks, fixture-browser flow, manual device checklist | A–C |
| E | Native delivery | `capacitor.config.json`, `ios/`, `android/`, package scripts, container tests/evidence | config regression test, iOS simulator build, Android debug build | D |

Each batch uses RED → GREEN → focused suite → adversarial review/audit. Batch D
cannot mark the product production-ready without user-run Android/desktop media
evidence and a chosen production host for HTTP response headers.

Batch E adds a thin Capacitor delivery wrapper only. It reuses the static PWA
bundle and the browser media implementation; it does not add native media
processing, cloud transport, analytics, or advertisements.
