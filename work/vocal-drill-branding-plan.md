# Vocal Drill branding plan

| Batch | SDD ref | Owned files | Verification |
| --- | --- | --- | --- |
| 1 | Product branding | `tests/pwa/pwa.test.ts`, `tests/pwa/native-container.test.ts` | New canonical-name assertions fail before branding changes. |
| 2 | Product branding | `index.html`, `public/manifest.webmanifest`, `src/ui/app.ts`, `capacitor.config.json`, `android/app/src/main/res/values/strings.xml`, `ios/App/App/Info.plist`, `ios/App/App/Base.lproj/LaunchScreen.storyboard` | Focused PWA/native tests pass. |
| 3 | Product branding | no source changes | Typecheck, lint, full tests, web build, and native project checks remain green. |

Non-goals: changing `com.vocalpractice.helper`, the published web origin,
native bridge filenames, or user-created practice-template names.
