# Localization simulator evidence

Date: 2026-07-13

## Automated web verification

- `npm test`: 25 files / 169 tests passed.
- `npm run typecheck`: passed.
- `npm run build`: passed.
- `npm run test:e2e`: 4 passed, including all six locale choices and persisted preference after reload.

## WebKit source-persistence verification

- Playwright WebKit reproduced a source-template save failure when IndexedDB
  received a direct `Blob`/`File`: `UnknownError: Error preparing Blob/File
  data to be stored in object store`.
- Source files now persist as `ArrayBuffer` bytes plus MIME type and are rebuilt
  as a `Blob` at the local playback boundary; prior direct-Blob entries remain
  readable.
- The focused Playwright WebKit manual-reference flow passed after the change:
  a local WAV source, manually entered `E4` reference, and saved template reach
  the Practice chart with its reference legend. Superseded — manual entry
  removed (PR0); this flow is kept as history.

## Android simulator verification

Device: Android Emulator, Pixel 8, Chrome, connected to `http://localhost:5173` through `adb reverse`.

The following language-control results were read from the rendered Android DOM:

| Selected preference | `html[lang]` | Settings page label |
| --- | --- | --- |
| Korean | `ko` | `설정` |
| English | `en` | `Settings` |
| Japanese | `ja` | `設定` |
| Simplified Chinese | `zh-CN` | `设置` |
| Traditional Chinese | `zh-TW` | `設定` |
| Spanish | `es` | `Configuración` |

After a reload, the selected Spanish preference remained active and the home wordmark rendered as `Práctica vocal`.

## iOS simulator status

Xcode 26.6 and the iOS 26.5 arm64 Simulator runtime are installed and the
runtime is available to CoreSimulator. A new iPhone 17 Simulator loaded
`http://127.0.0.1:4173` in Safari successfully.

- Korean home and Settings rendered in Safari.
- English rendered immediately after language selection and persisted after a
  Safari reload.
- Japanese, Simplified Chinese, Traditional Chinese, and Spanish Settings
  rendered in Safari.
- Spanish persisted after a Safari reload and rendered the translated home
  wordmark, hero, category labels, and localized item count.

Device microphone, camera, speaker routing, and local-file permissions remain physical-device release gates and cannot be proven by either simulator.

## Pitch chart axis labels (2026-10-28)

The Practice live chart, the result-page pitch review, and the video recording
overlay now name their axis notes in the current locale (`도 C4`, `C C4`,
`ド C4`, `Do C4`, ...), with the letter-octave note in every locale, including
after the chart viewport moves. This changed copy is covered by unit tests,
not by new simulator screenshots:

- `tests/ui/pitch-chart.test.ts`: the C4-C5 label table for all six locales.
- `tests/ui/pitch-display.test.ts`: the Practice axis after an automatic move
  and after a fixed-highest change, and the result-review axis, in all six
  locales, with no Hangul outside Korean.
- `tests/media/pitch-overlay.test.ts`: the overlay's drawn axis text in all six
  locales, at rest and after an automatic move.

Waiver: Practice is behind the microphone gate, which the simulators cannot
pass with a real microphone, so the Practice and overlay axis localisation is
not captured as simulator evidence. Whether longer localized labels fit the
axis gutter is a visual check on a physical device.
