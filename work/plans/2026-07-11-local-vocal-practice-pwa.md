# Local Vocal Practice PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a static Korean-language PWA that keeps song files and practice data in the browser while providing reusable templates, looping, live pitch, local recording, warm-ups, and an isolated future-ad boundary.

**Architecture:** Vite and TypeScript provide a static PWA shell. Pure domain modules own validation, loop scheduling, musical-note conversion, and warm-up generation; IndexedDB owns all local persistence. Browser-only adapters own Web Audio, media capture, and canvas composition, while the UI composes those adapters without sending media to a network.

**Tech Stack:** TypeScript, Vite 8.1.4, Vitest 4.1.10, fake-indexeddb 6.2.5, `@soundtouchjs/audio-worklet` 2.1.0, Web Audio API, MediaRecorder, IndexedDB, Service Worker.

---

## H-phase dependency plan

| Task | SDD reference | Owned files | Tests | Batch |
| --- | --- | --- | --- | --- |
| 1. Toolchain and domain contracts | Product boundary, Local data model | package/config, `src/domain/*`, `tests/domain/*` | domain validation | 1 |
| 2. Local repository | Local data model, Error behavior | `src/storage/*`, `tests/storage/*` | IndexedDB CRUD/recovery | 2 |
| 3. Scheduler and warm-ups | User flow, Operating limits, Warm-up contract | `src/practice/*`, `tests/practice/*` | play/rest events and note sequences | 2 |
| 4. Pitch analysis | Main capabilities, Local data model | `src/audio/pitch.ts`, `tests/audio/pitch.test.ts` | Hz/note/confidence math | 2 |
| 5. Browser audio engine | Technical architecture, Operating limits | `src/audio/engine.ts`, `src/audio/pitch-shift.ts`, `tests/audio/engine.test.ts` | capability and shift gate | 3 |
| 6. Recording adapter | Technical architecture, Error behavior | `src/media/*`, `tests/media/*` | permission order, MIME fallback, recovery | 3 |
| 7. PWA UI integration | Information architecture, User flow | `src/main.ts`, `src/styles.css`, `tests/ui/*` | navigation and local-only states | 4 |
| 8. PWA and privacy boundary | Product boundary, Advertisements and privacy | `public/*`, `src/pwa.ts`, `src/privacy.ts`, `tests/pwa/*` | manifest, no app ad script, offline behavior | 4 |
| 9. Conformance and manual media gate | Validation criteria | `README.md`, `work/evidence/*` | full suite and device checklist | 5 |

All batches run sequentially in this new repository because media and UI integration
share the same application entry point. No worker may touch files outside its row.

## File map

- `src/domain/models.ts`: template, recording, pitch-sample, and validation types.
- `src/domain/music.ts`: semitone, note, and warm-up sequence helpers.
- `src/storage/local-store.ts`: IndexedDB stores, Blob chunks, and recovery.
- `src/practice/scheduler.ts`: deterministic segment loop/rest schedule.
- `src/audio/pitch.ts`: local frequency-to-note mapping and YIN detector façade.
- `src/audio/engine.ts`: decoded source playback and segment controls.
- `src/audio/pitch-shift.ts`: AudioWorklet capability gate and pitch-shift adapter.
- `src/media/recording.ts`: microphone-first permission, canvas stream composition,
  codec negotiation, and local chunk writer.
- `src/main.ts`: UI state and browser-adapter composition only.
- `src/styles.css`: mobile-first UI using semantic CSS variables.
- `src/pwa.ts`: service worker registration and offline state.
- `src/privacy.ts`: ad-consent state and isolated-ad-frame policy.

### Task 1: Toolchain and domain contracts

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`
- Create: `src/domain/models.ts`, `src/domain/music.ts`, `tests/domain/models.test.ts`, `tests/domain/music.test.ts`

- [ ] Write failing tests for invalid song segments, 1–20 total loops, 0–10 second rests in 0.5-second steps, and −12–12 semitone shifts.
- [ ] Run `npm test -- tests/domain` and verify the tests fail because the domain modules do not exist.
- [ ] Implement typed validators returning `{ ok: true, value }` or `{ ok: false, message }`; reject zero-length and reversed segments.
- [ ] Implement `frequencyToNote(440)` → `A4`, cent offset calculation, and major-scale warm-up generation from a C3–C5 root.
- [ ] Run `npm test -- tests/domain` and `npm run typecheck`; both must pass.

### Task 2: IndexedDB local repository

**Files:**
- Create: `src/storage/local-store.ts`, `tests/storage/local-store.test.ts`

- [ ] Write failing tests that save/reload a Blob-backed template, reopen a settings-only template without playback, persist one-second recording chunks, finalize a recording, and preserve recoverable chunks after an interrupted recording.
- [ ] Run `npm test -- tests/storage/local-store.test.ts` and verify RED.
- [ ] Implement an IndexedDB database with `templates`, `recordings`, `recordingChunks`, and `activeRecordings` stores. Store every source/recording Blob locally and never serialize it to a request body.
- [ ] Implement `startRecordingDraft`, `appendRecordingChunk`, `finalizeRecording`, and `recoverRecording` with an `isFinal` flag.
- [ ] Run the storage test file and then `npm test`; both must pass.

### Task 3: Practice scheduler and warm-ups

**Files:**
- Create: `src/practice/scheduler.ts`, `src/practice/warmups.ts`, `tests/practice/scheduler.test.ts`, `tests/practice/warmups.test.ts`

- [ ] Write failing fake-timer tests asserting three total plays create two rests, no rest follows the last play, a 0-second rest advances immediately, and a full-song segment ends at source duration.
- [ ] Write failing tests for lip-trill and major-scale presets: octave up/down sequence, 80 BPM default, 80 ms fade metadata, and root/BPM/pass bounds.
- [ ] Run `npm test -- tests/practice` and verify RED.
- [ ] Implement a scheduler that emits `play`, `rest`, `countdown`, and `complete` events without invoking browser APIs.
- [ ] Implement generated warm-up presets and run the practice test files plus `npm test`.

### Task 4: Local pitch analysis primitives

**Files:**
- Create: `src/audio/pitch.ts`, `tests/audio/pitch.test.ts`

- [ ] Write failing tests for 440 Hz → A4/0 cents, 466.16 Hz → A♯4 within 5 cents, 220 Hz → A3, confidence threshold 0.80, and 10 Hz persistence decimation from a 60 Hz stream.
- [ ] Run `npm test -- tests/audio/pitch.test.ts` and verify RED.
- [ ] Implement pure note conversion, confidence filtering, pitch-sample timestamping, and decimation.
- [ ] Run the pitch test file and `npm run typecheck`.

### Task 5: Browser audio engine and pitch-shift gate

**Files:**
- Create: `src/audio/engine.ts`, `src/audio/pitch-shift.ts`, `tests/audio/engine.test.ts`
- Modify: `package.json`, `THIRD_PARTY_NOTICES.md`

- [ ] Write failing tests for source capability detection, a missing AudioWorklet disabling key shift while retaining standard playback, and key changes queuing for the next loop pass.
- [ ] Run `npm test -- tests/audio/engine.test.ts` and verify RED.
- [ ] Add `@soundtouchjs/audio-worklet` without modifying its source, document its MPL-2.0 notice, and register its processor as a static asset.
- [ ] Implement local decode/playback, segment clamping, worklet preflight, and pitch-shift availability state. The UI may not relabel playback-rate as a key shift.
- [ ] Run the audio tests, full suite, and a manual two-minute Chrome Android reference playback at −12, −6, +6, and +12 semitones before marking key shift release-ready.

### Task 6: Local recorder and composed export

**Files:**
- Create: `src/media/recording.ts`, `tests/media/recording.test.ts`

- [ ] Write failing adapter tests with mocked browser media APIs for microphone-before-camera requests, camera-denied audio-only fallback, codec order, one-second chunk persistence, quota-error stop, and no source-song audio track in the export stream.
- [ ] Run `npm test -- tests/media/recording.test.ts` and verify RED.
- [ ] Implement recorder MIME selection through `MediaRecorder.isTypeSupported`, canvas `captureStream`, microphone track composition, and IndexedDB chunk callbacks.
- [ ] Implement a final result contract with nullable video fields for audio-only recordings.
- [ ] Run media tests, full tests, and a manual export check that visually contains the pitch overlay and audibly contains microphone audio only.

### Task 7: Mobile-first local practice UI

**Files:**
- Create: `src/main.ts`, `src/styles.css`, `tests/ui/app.test.ts`

- [ ] Write failing DOM tests for template creation, settings-only missing-file state, loop/rest status, audio-only result state, permission errors, and absence of an ad container in Practice and Recording views.
- [ ] Run `npm test -- tests/ui/app.test.ts` and verify RED.
- [ ] Implement Home, Template Library, Template Editor, Practice, and Result views. Use browser adapters only behind user actions and retain all media references locally.
- [ ] Add keyboard-visible focus states, 44px primary tap targets, textual status alongside color, and no automatic media playback.
- [ ] Run UI tests, full tests, `npm run build`, and a local mobile-width browser check.

### Task 8: PWA, consent, and network boundary

**Files:**
- Create: `public/manifest.webmanifest`, `public/sw.js`, `src/pwa.ts`, `src/privacy.ts`, `tests/pwa/privacy.test.ts`, `tests/pwa/pwa.test.ts`
- Modify: `index.html`

- [ ] Write failing tests for no ad request before consent, decline retaining all practice features, an ad frame accepting no app message, and service-worker registration failure leaving the app usable.
- [ ] Run `npm test -- tests/pwa` and verify RED.
- [ ] Implement local ad-consent settings, a disabled-by-default cross-origin frame configuration, PWA manifest/service-worker registration, and offline fallback state. Do not include an AdSense script or publisher ID in the PWA origin.
- [ ] Run PWA/privacy tests, full tests, production build, and inspect browser network logs to confirm no selected media leaves the app origin.

### Task 9: Completion evidence

**Files:**
- Create: `README.md`, `work/evidence/validation.md`

- [ ] Document setup, supported browser matrix, local-only limits, license notice, consent behavior, and manual device validation steps.
- [ ] Run `npm test`, `npm run typecheck`, and `npm run build`; record exact output and Chrome Android manual media results in the evidence file.
- [ ] Review the final diff against `specs/local-vocal-practice-pwa.md`; do not add features outside the SDD.

## Plan self-review

- Spec coverage: Tasks 1–9 map every acceptance criterion in the SDD, including
  offline templates, warm-ups, pitch display, video/audio fallback, pitch-shift
  gate, consent, and no-ad practice screens.
- Placeholder scan: no task relies on unspecified error handling or undefined
  file ownership.
- Type consistency: `Template`, `Recording`, and `PitchSample` originate in Task
  1 and are used by later tasks without alternate names.
