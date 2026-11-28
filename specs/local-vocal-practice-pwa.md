# Design: Local Vocal Practice PWA

Status: Approved for implementation

## Product boundary

Create a static, installable web app for personal vocal practice. It runs locally
in the browser after the site is loaded. The application never sends a user's
audio file, recording, video, pitch data, or template data in an
application-controlled network request.
(Amended 2026-11-13: a YouTube song's video ID is sent to `www.youtube.com` to load the official IFrame player and to read its title through oEmbed; nothing else about the song leaves the device. `specs/redesign-2026-11.md` §7 "R2-1 구현 기준")

The practice application does not execute third-party ad code in its own origin.
An optional, separately hosted ad frame may make Google AdSense requests only
inside a single launch gate. It appears at most once per browser app session,
before the local library opens. In the web build, ads are excluded from Home,
Template Library, Template Editor, Practice, Recording, and Result screens (the
Android app follows "Native app ads" instead). (From R1-4 the Template Library
and Editor are replaced by the 내 곡 tab, which is also ad-free.)

## Product branding

- The canonical public product name is **Vocal Drill**. It appears unchanged in
  the web document title, web bootstrap state, installed PWA name, in-app
  wordmark, Capacitor app name, Android display resources, iOS display name,
  and iOS native launch screen.
- Localized feature copy may describe the product as vocal practice, but it
  must not replace the canonical product name in a brand surface.
- The existing web origin and native bridge/class file names remain
  unchanged by a visual product rename, which must not create a second
  installed app or break updates for existing users. The one-time identifier
  change below moved the Java package directory with the identifier.
- The native application identifier is `com.vocaldrill.app` on Android
  (`applicationId` and `namespace`) and iOS (bundle identifier), and in the
  Capacitor configuration. Amended 2026-10-29: the identifier was
  `com.vocalpractice.helper`. It changed before the first store release, when
  no store-installed copy existed to update, as the owner decided on
  2026-10-27. From the first Play upload on, it never changes.
- Acceptance: the web, installed PWA, Android, and iOS launch surfaces all
  expose `Vocal Drill`; automated file-level tests protect those surfaces and
  the app identifier.

## Target user and job

An individual vocal student repeatedly practices a full song or a difficult
section of a song using an MP3 they select from their device. They need to lower
or raise the key, set loop and rest rules, see their live pitch, and record a
video with their pitch movement for later review.

## First release

### Main capabilities

1. Local MP3, M4A, or WAV file selection.
2. A reusable local practice template containing:
   - Template name
   - Source file stored only in browser-local storage when capacity allows
   - Optional start and end time, or a full-song mode
   - Semitone shift
   - Loop count and rest duration
   - Recording and pitch-view settings
3. Playback of the selected full song or segment, with loop and rest behavior.
4. Key adjustment with tempo preservation. The app must not market playback-rate
   changes as key adjustment. A separate, explicitly labeled tempo control
   (50–100%, pitch-preserving) is allowed; it is never presented as key
   adjustment.
5. Microphone pitch detection showing the detected note and a scrolling curve.
6. Camera plus microphone recording. The locally exported result contains the
   camera image, the user's microphone, and the pitch overlay; it does not mix
   the source song into the export.
7. A results view where the user can replay a local recording and inspect its
   pitch curve.
8. One optional manual AdSense unit only through the isolated launch-gate frame,
   once per browser app session after explicit consent.
9. Built-in warm-up templates for lip trills and scale exercises. These use
   app-generated reference notes and can therefore show a target-note line.

### Explicitly out of scope

- Accounts, login, cloud sync, backup, teacher sharing, a community feed, and
  any audio-file upload to a product server.
- YouTube links, YouTube downloading, automatic lyric import, or an in-product
  commercial-song catalogue.
- Server-side or cloud-hosted analysis that extracts the lead vocal melody from
  a mixed commercial song. The app may perform the explicitly requested,
  lightweight local dominant-pitch estimate on a user-selected file; this is
  not represented as an isolated or ground-truth vocal transcription.
- Any ad on recording or active-practice screens.

## User flow

(From R1-4 the flow and information architecture below are superseded by
`specs/redesign-2026-11.md` §4: tabs Home / 내 곡, add a song from a file,
그냥 불러 보기, a built-in warm-up, and automatic reference analysis; the
editor is removed in R1-4.)

1. The user opens the local library and chooses an existing template or creates
   a new one.
2. For a new template, they select a source file from their device, name the
   template, choose Full Song or select a time range on a waveform, and set key,
   loop count, and rest time.
3. After selecting a song, the editor exposes an explicit action for lightweight
   local baseline analysis. Analysis starts only after the user selects that
   action and shows progress while it runs. The editor stores the resulting estimated reference
   sequence with the template only when the user saves the template. The user then starts
   practice, hears the processed source in headphones, and sees their live
   pitch and, when available, the estimated reference line. A warm-up template
   instead generates reference notes and a target-note line locally.
4. The loop rest is silent. It includes a visible countdown before the next run.
5. Entering Practice is the explicit action that requests microphone access and
   starts pitch monitoring. The user may later start a camera recording; only
   that camera-inclusive action requests camera permission.
6. The user reviews or exports the local video or audio-only result and can
   delete it at any time.

## Information architecture

- Launch gate: one optional, clearly labeled, isolated ad frame before Home.
  The dismissal action always remains available. It is never shown again in the
  same browser app session.
- Home: resume/start a template, recent templates, and a generated warm-up
  entry. No ad slot in the web build (Android: "Native app ads" item 2).
- Template Library: all templates, filter by Warm-up, Song, and Recent. No ad
  slot in the web build (Android: part of Home, "Native app ads" item 2).
- Template Editor: source file, waveform/segment, key, repeat, rest, local
  storage indicator. No ads.
- Practice: one primary transport control, key control, loop/rest state, live
  pitch and current-note display, optional record action. No ads.
- Result: local recording/video or audio player, pitch curve, export/delete.
  No ad slot.

### Visual-system contract

- The interface is a lesson notebook, not a marketing landing page: compact
  practice lists, editorial hierarchy, high information density, and a focused
  practice mode replace repeated oversized cards and promotional hero copy.
- Light and dark are both first-class themes. Default to the OS preference;
  offer System, Light, and Dark selection and persist the selection locally.
- Light uses a warm paper surface, ink navy text, cobalt as the primary action,
  and restrained terracotta as a secondary accent. Dark uses the same semantic
  hierarchy with deep ink surfaces and desaturated cobalt.
- Every UI color, spacing, radius, border, and motion value resolves from one
  shared semantic token layer. Controls retain visible keyboard focus, textual
  state, and a 44px primary touch target in both themes.

## Local data model

- `Template`: id, name, type (`song` or `warmup`), source metadata, optional
  locally stored Blob key, segment range, semitone shift, loop count, rest
  duration, warm-up note sequence, last practised time (`lastPracticedAt`,
  redesign-2026-11.md §4 R1-4), saved named sections (up to 20: id, name,
  start, end, memo; see redesign-2026-11.md §5-5), and timestamps. Source metadata includes
  detected MIME type, duration, file size, and decode status; it does not rely
  on the file extension alone.
- `Recording`: id, template id (none for a 그냥 불러 보기 take, redesign-2026-11.md
  §4 R1-4), local Blob key, MIME type, `hasVideo`, width,
  height, frame rate, audio bitrate, duration, created time, and pitch-sample
  list. Width, height, and frame rate are `null` for audio-only recordings. An
  audio-only recording is a supported end-to-end result when camera permission
  is unavailable or declined.
- `PitchSample`: timestamp in milliseconds, frequency in Hz, cents from the
  nearest note, detected note label, confidence, voiced flag, and an optional
  target (MIDI note and kind) as defined in practice-reliability-and-ux.md
  "Target-note feedback and take summary".
- `AppSettings`: ad-consent status, selected theme (`system`, `light`, or
  `dark`), microphone calibration, and local launch-gate session state. The
  one-per-session state is session-scoped and is not reused after the browser
  app session ends.
- Last practice: the id of the last song opened in Practice (for "이어서
  연습", redesign-2026-11.md §5-5), stored apart from `AppSettings` so a
  settings save never overwrites it; cleared with that song's deletion. It stays on the device across sessions.

Use IndexedDB for templates, locally retained audio blobs, recordings, and pitch
data. A Blob-backed template can play offline. A settings-only template also
reopens offline but cannot play until the user selects the source file again.
If storage is insufficient, keep the settings and ask the user to select the
file again. The app must never silently delete a user's recording.

## Technical architecture

- Static PWA shell: no product API and no application database.
- Web Audio API for decoding, gain, loop timing, and microphone input.
- A client-side tempo-preserving pitch-shift engine for imported audio. This is
  an implementation gate: the chosen library or algorithm must be verified with
  a tone and a musical sample before it is exposed as a key-control feature.
- An AudioWorklet captures overlapping microphone frames without depending on
  main-thread paint timing. A local YIN-style detector or an audited browser
  pitch-detection dependency processes those frames outside the audio rendering
  callback, publishes visible status at most 25 times per second, and persists
  decimated samples at 10 Hz. It uses A4=440 Hz by default, supports a user
  calibration offset, and applies the benchmarked confidence, noise, range, and
  temporal-continuity gates before treating a sample as voiced.
- The canvas renders camera frames plus the live pitch overlay. The app captures
  that canvas as the video track, combines it with the microphone audio track,
  and records the resulting local `MediaStream`. This makes the overlay part of
  the exported video rather than preview-only decoration.
- If camera access is unavailable, `MediaRecorder` produces a microphone-only
  local result with the same pitch samples and the Result view switches to an
  audio player plus graph.
- Practice already owns the live microphone pitch monitor before recording.
  Recording keeps that monitor running and requests camera permission separately
  only for camera mode. A camera denial therefore continues into the documented
  audio-only recording path rather than failing the recording flow.
- Before recording, select the first supported MIME type in this order:
  `video/webm;codecs=vp9,opus`, `video/webm;codecs=vp8,opus`, then
  `audio/webm;codecs=opus`, using `MediaRecorder.isTypeSupported`. Map WebM
  types to a `.webm` export extension. If no video type is supported, offer an
  audio-only result; if no listed audio type is supported, disable recording
  and explain that the current browser cannot create a local recording.
- Service Worker caches only application assets. It must not proxy or cache user
  media through a network.

## Operating limits and controls

- First supported devices: Chrome 122+ on Android 12+ and Chrome or Edge 122+
  on Windows/macOS. Safari and Firefox remain experimental until each media and
  AudioWorklet path passes the same checks.
- Source files: a browser-decodable MP3, M4A, or WAV of at most 50 MB and 10
  minutes. The app decides support from actual decode success, not extension.
  Key shifting requires a successful device preflight: AudioWorklet available,
  at least 4 GB reported device memory when exposed, and a 15-second local
  processing trial that completes without an engine underrun. If the preflight
  fails, unshifted local playback remains available and key shifting is disabled. (Superseded 2026-11-28: no processing trial runs; key/tempo controls follow the AudioWorklet and memory checks only, and a failed render at play time disables shifting through the render-failed path. See redesign-2026-11.md §4 R1-4 "곡 바로 열기".)
- Video: default maximum 10 minutes at 960×540, 24 fps, target video bitrate
  1.2 Mbps and audio bitrate 128 Kbps. Before recording, reserve 200 MB of
  available browser storage when the browser exposes a storage estimate.
- The recorder persists one-second chunks in IndexedDB and updates an
  `ActiveRecording` record after each successful chunk. On normal finish it
  concatenates the chunks into the final local Blob and marks the record final.
  On reload or a quota error it offers recovery of the available partial chunks,
  then keeps or deletes them only by user choice. If capacity fails during a
  capture, it stops cleanly, keeps the playable partial result, and explains that
  the user must export or delete a prior result before retrying.
- Key range is −12 through +12 semitones. A change queues for the next play or
  loop pass; it never changes an audio graph mid-pass.
- Loop count means total plays, ranges from 1 through 20, and defaults to 3.
  Rest ranges from 0 through 10 seconds in 0.5-second steps and defaults to 2
  seconds. The rest begins after every pass except the last. A song segment must
  be at least 0.5 seconds and end after it starts; invalid ranges cannot save.
  At an end-of-file boundary, the app stops rather than extending the segment.
- A tempo-preserving pitch-shift engine passes release verification only when a
  440 Hz test tone shifted by each supported semitone is within ±20 cents and a
  fixed-duration musical sample finishes within ±2 percent of its unshifted
  duration. It must also play a two-minute stereo music reference at −12, −6,
  +6, and +12 semitones on the minimum Android target without processor
  underruns or audible gaps. The same engine may drive the explicit tempo
  control from 50 through 100 percent; slowed playback must preserve pitch and
  is never labeled as key adjustment. Unsupported devices disable both the key
  control and the tempo control instead of changing speed.

### Piano scale warm-up contract

(Amended 2026-11-10: from R1-4 there is no warm-up editor: Home's 목 풀기 starts one built-in warm-up (C3–C4, 2nd, up-down, 80 BPM, 3 passes, rest 2 s) stored once under a fixed id, and warm-ups made earlier can be opened or deleted from 내 곡 (`specs/redesign-2026-11.md` §4). Items about creating or editing a warm-up describe the removed editor; R4 replaces them with the warm-up program)

1. A warm-up template is a configurable local piano scale, not a fixed
   lip-trill or triangle-wave preset. It stores a start note, a maximum note,
   a diatonic step interval (2nd, 3rd, 4th, 5th, or octave), and a direction:
   ascending, descending, or ascending then descending.
2. The generated notes follow the equal-tempered major scale rooted at the
   selected start note and never exceed the selected maximum note. Ascending
   then descending does not duplicate its turning note. The maximum note must
   be higher than the start note; invalid templates cannot save.
3. The editor supports notes from C2 through C6, 60–120 BPM in 5 BPM steps,
   and 1–20 total passes (the same range Practice offers for every template). Song-only source, segment, and semitone-shift
   controls do not apply.
4. Every generated note plays a real, bundled piano recording selected from a
   local chromatic sample bank. The engine may change its playback rate only to
   reach a neighbouring note; it must not synthesize the reference from
   oscillators, triangle waves, noise bursts, or harmonic partials. The
   target-note lane remains available while it plays.
5. The bundled piano recordings must have a commercial-safe, documented
   license. The initial bank is the Kawai Grand Piano material from the
   Versilian Community Sample Library (VCSL), pinned to source revision
   `dfcf4a4918771eee884b96ad4493de82ef84daf6` and CC0-1.0. A source notice,
   license, source URL, source revision, and conversion details ship with the
   asset. Playback fetches only app-bundled same-origin files: it never loads a
   remote sample, soundfont, or third-party audio at runtime.
6. Existing stored lip-trill and major-scale templates remain playable. They
   are interpreted as the legacy one-octave, ascending-and-descending scale and
   rendered through the local piano sample bank.
7. Warm-up templates use the same loop rest setting and local pitch/recording
   result pipeline as song templates. After saving, both song and warm-up
   templates expose editable repeat and rest settings; the changed values
   persist locally and affect the next playback.
8. Editing a saved warm-up opens the warm-up editor prefilled with its stored
   start note, maximum note, step, direction, tempo, actual pass count, rest,
   and name; saving updates that template in place (same id and creation
   time) and returns to the library. The song editor never opens for a
   warm-up. Legacy lip-trill and major-scale warm-ups open prefilled with
   their legacy interpretation (clause 6). Saving an edit of a warm-up that
   no longer exists fails with a message and never recreates it.
9. The warm-up editor shows the name. When creating a warm-up, while the
   student has not edited the name, it follows the current scale settings and is composed in the current
   locale; an emptied name is regenerated in the current locale. Once saved,
   the name is user text and is not re-translated: editing a saved warm-up
   keeps its stored name unless the student changes or empties it. In every non-ko locale a
   generated name contains no Hangul.

## Advertisements and privacy

- The web build can use an AdSense manual unit only through a cross-origin ad
  frame hosted separately from the PWA, inside the launch gate. The PWA sends
  no media, template, or identifier data to that frame and accepts no
  `postMessage` data from it.
- The PWA origin applies a Content Security Policy that permits application
  network requests only to itself and permits the isolated ad origin only as a
  frame. No AdSense or other third-party script executes in the PWA origin.
  (Amended 2026-11-13, R2-1: the one exception is the official YouTube IFrame
  Player API. The CSP also allows `https://www.youtube.com` and
  `https://s.ytimg.com` scripts, `https://www.youtube.com` and
  `https://www.youtube-nocookie.com` frames, and `https://www.youtube.com` for
  the oEmbed title request. No ad script runs in the PWA origin;
  `specs/redesign-2026-11.md` §7)
- The ad frame integration is a production gate: it must pass AdSense policy
  review. If it does not, the app ships with no embedded ad frame; AdSense may
  instead run only on a separate public information site. The Android app uses
  AdMob as described in "Native app ads" below.
- In the web build, the UI labels the launch-gate ad clearly, keeps its
  dismiss action visually distinct, and never places an ad near Play, Record,
  Export, Delete, or any practice-time control. No later screen contains an ad
  container. The Android app follows "Native app ads" below instead.
- In the web build, on first launch, show a privacy disclosure that app media stays local but the
  advertising provider may process advertising-related device data. The default
  is no ad request until the user accepts. If accepted and an approved frame is
  configured, show the launch gate only once in that browser app session.
  Declining keeps every practice feature available and provides a Settings
  action to change the choice later.
- If an ad request fails or the device is offline, the app continues with no ad.
- Privacy policy page (added 2026-10-29). The production build ships a static
  privacy policy at `/privacy/` (`privacy/index.html`). Google Play links to it
  on the public web origin `https://vocal-drill.pages.dev/privacy/`, and the
  app links to it from Settings next to the open-source notices link. In the
  web build the link is the same-origin `/privacy/`. In the native app the
  link is the public URL and opens in the system browser, because the native
  WebView answers extensionless paths with the app shell and has no back
  navigation out of a static page. The page is one HTML document with a
  Korean and an English section; the Korean section links to the English one
  and the English section links to the Korean one. It runs no script, loads
  only same-origin resources (stylesheets included), carries the production
  CSP as a `<meta>` policy like `index.html`, and is served with the same
  response headers as the rest of the bundle. The service worker never
  answers a navigation to `/privacy`, `/privacy/`, `/privacy/index.html` or
  any of them with a query string with the app shell; offline, it serves the
  cached page and its stylesheet when it has them. The page states, in both
  languages:
  1. who runs the app and the contact address `owner@example.com`;
  2. that source audio, recordings, video, pitch data, templates and settings
     stay on the device, no account exists, and the app has no server that
     receives them;
  3. why the microphone and camera are requested, and that both are used only
     while the student practises or records;
  4. that the Android app shows ads from Google AdMob, and that the Google
     Mobile Ads SDK automatically collects and shares the IP address (used to
     estimate the device's general location), product interactions (app
     launches, taps, video views), diagnostic information (app launch time,
     hang rate, energy usage), and device and account identifiers (the
     Android advertising ID and app set ID) for advertising,
     analytics and fraud prevention, encrypted in transit; that the student
     chooses personalised or non-personalised ads in the app and can change
     the choice in Settings; that users in regions that require it see
     Google's consent form; and that the advertising ID can be reset or deleted
     in Android settings. It links to Google's policy on how Google uses data
     from partner apps;
  5. that the web version shows no ads unless an isolated ad frame is
     configured, and sends no media to it;
  6. how to delete data: the in-app delete-all action, or uninstalling the app
     or clearing the site data; on Android, that data the Google SDKs keep for
     themselves is removed only by uninstalling the app or clearing its storage
     in Android settings (Native app ads item 11);
  7. that the app is not directed to children under 13;
  8. the effective date, and that changes are posted on this page.

### Native app ads (Android, Google AdMob) — added 2026-10-29

Owner decisions of 2026-10-27 and 2026-10-29. This subsection governs the
Capacitor Android app only. The web build behaves as before: it never loads
the AdMob plugin module and keeps the isolated-frame rules above. Validation
criterion 7 below applies to the web build.

1. Plugin: `@capacitor-community/admob` 8.2.1 (MIT), pinned exactly. The app
   loads it with a dynamic import only when the Capacitor bridge reports the
   `android` platform; the web build never requests that chunk.
2. Format and places: an anchored adaptive banner at the bottom of Home
   (including its saved-practice list; from R1-4 Home's recent songs, with the
   tab bar right above the banner, and never on 내 곡). From R1-5
   (`specs/redesign-2026-11.md` §4 "R1-5 구현 기준") Settings no longer shows the banner.
   No other view shows an ad: not onboarding, the startup failure screen, 내 곡,
   Practice, Recording, Result or Settings. Navigation away from Home starts hiding the
   banner before the next view is rendered; returning shows it again. While any
   sheet or confirmation dialog is open on Home (the ad choice sheet included),
   the banner is hidden.
3. Layout: the banner sits in space the page reserves at the bottom (its
   reported height plus the bottom system-bar inset), so no control, fixed
   dialog included, sits under the ad. The reserved space stays until the
   native side confirms the banner is hidden, and a size report that arrives
   after a hide is ignored. When the banner hides, fails or is removed, the
   reserved space returns to 0. Before a full page reload (for example after
   deleting all data) the banner is removed.
4. The app open ad was removed by `specs/redesign-2026-11.md` §8 (2026-11-08).
5. Choice and consent:
   - The existing Settings ad choice is shown on Android as "personalised ads" /
     "non-personalised ads". The stored value `accepted` means personalised and
     `declined` means non-personalised.
   - While the stored choice is `unknown`, the Android app asks with the ad
     choice sheet (S12) the first time Home appears after a Practice visit
     ended (R1-5; the first-launch ad choice screen was removed). The sheet says
     that practice is ad-free and the banner sits only on Home, explains
     personalised and non-personalised ads, links to the privacy policy, and
     offers both choices; it cannot be dismissed without a choice. The choice is
     saved first and the SDK is initialised only after a successful save. Until
     the student chooses, the app neither loads the plugin, requests consent
     information, initialises the SDK nor requests an ad.
   - After the choice, the app requests Google UMP consent information and shows
     Google's consent form when UMP says it is required. It requests ads only
     while UMP reports `canRequestAds`.
   - Every banner request sets `npa: true` when the choice is non-personalised.
   - Changing the choice in Settings applies to the next request: the visible
     banner is reloaded with the new setting. If saving the choice fails and
     Settings rolls back to the stored value, the ads follow the stored value.
   - After the privacy options form closes, the app requests consent
     information again; when `canRequestAds` is no longer true it removes the
     banner and requests nothing more.
   - When UMP reports that privacy options are required, Settings shows a button
     that opens Google's privacy options form.
   - Initialisation sets `tagForChildDirectedTreatment: false` and
     `maxAdContentRating: ParentalGuidance`.
5a. The manifest sets `com.google.android.gms.ads.DELAY_APP_MEASUREMENT_INIT`
   to `true`, so the SDK's measurement does not start before the app
   initialises the SDK after the choice.
6. Failure: an SDK, consent or load failure never blocks practice, shows no
   error to the student and leaves the reserved space at 0. Each failure is
   logged with `console.warn` naming the step.
7. IDs: the AdMob app ID and the banner ad unit ID live in the committed file
   `admob.config.json` (`androidAppId`, `bannerAdUnitId`). Debug builds and
   `npm run build:android` use Google's published test IDs. `npm run bundle:android` builds the web bundle in the
   `android-release` mode, which uses the file's app ID and banner ad unit ID and fails the build
   when either ID is empty, has surrounding whitespace, is a Google test ID (publisher `3940256099942544`), or does not match the SDK's format
   (`ca-app-pub-` + 16 digits, then `~` + 10 digits for the app ID or `/` + 10
   digits for an ad unit ID); Gradle release tasks fail the same way for
   `androidAppId`. The manifest's `com.google.android.gms.ads.APPLICATION_ID`
   comes from that value (the test app ID in debug builds). The web build
   writes its ad mode (`test` or `android-release`) into the bundle, and
   Gradle checks it against the build type: a release task fails unless the
   synced bundle was built in `android-release` mode, and a debug build fails
   if it was, so the bundled banner ad unit ID always matches the build type. The Gradle property
   `vocalDrillAdmobConfig` may point release tasks at another config file; the
   local release gate uses it with placeholder non-test IDs.
8. Permissions and versions: `play-services-ads` and
   `user-messaging-platform` are pinned to exact versions in
   `android/variables.gradle`. The merged release manifest contains exactly
   the app's own permissions plus the permissions those SDK versions add
   (including `com.google.android.gms.permission.AD_ID`); the local release
   gate compares the merged set with a list in the repository, so a dependency
   update cannot add one silently.
9. iOS: the iOS app does not include the AdMob plugin
   (`capacitor.config.json` `ios.includePlugins`), shows no ads, and the web
   code takes the ad path only when the Capacitor bridge reports `android`.
10. Bundling: the web entry chunk does not contain the plugin or
   `@capacitor/core`; only the Android path loads the lazy chunks that hold
   them, and both appear in the third-party notices.
11. Delete all local data: after the database is deleted and before the app
   reloads, the Android app, when the ad plugin is loaded in this app process,
   resets the Google consent information (UMP), so the next launch asks again
   like a first launch (onboarding again, then the ad choice sheet after the
   next Practice visit). It never loads the plugin only to do this: once a choice is
   made the plugin is loaded in every app process, and before the choice the
   plugin was never loaded, so there is no consent information to reset. A consent form already open finishes first, so
   the reset is the last consent write, and a consent flow that started
   before the deletion never opens the form afterwards. A failed reset is
   reported as a warning like any other ad failure and does not stop the
   reload. When the database deletion fails, nothing ad-related is removed.
   Data the Google SDKs keep for themselves is removed only by uninstalling the
   app or clearing its storage in Android settings, and the privacy page says
   so.
- HTTPS is mandatory in production for the PWA, service worker, microphone,
  camera, and AudioWorklet paths. `localhost` is development-only.

## Error and edge behavior

- Unsupported or DRM-protected source: explain that a standard local audio file
  is required and leave the template unmodified.
- Missing source file: retain settings but prompt for the file again.
- No microphone permission: keep Practice behind a microphone-required gate.
  Do not expose playback, key, repeat, pitch, or recording controls until live
  microphone pitch monitoring is ready; provide a retry action after denial or
  startup failure.
- No camera permission: allow an audio-only pitch recording if microphone access
  is granted, and render that result without a video player.
- Camera denial after microphone approval: retain microphone access and continue
  directly into the audio-only recording path.
- Storage full: prevent capture when the available estimate is too small; if
  capacity fails during a capture, preserve the playable partial result and
  offer export or deletion of prior recordings.
- Headphone warning: show before recording to reduce source-song leakage into
  the microphone recording.
- Browser cannot support the tempo-preserving render engine: disable both the
  key control and the tempo control and explain the capability gap rather than
  changing playback speed.

## Validation criteria

1. No network request contains selected source audio, recordings, video, pitch
   samples, or template content.
2. A template can be created, reopened, edited, and deleted entirely offline
   after the app has loaded once.
3. Segment looping respects the configured count and silent rest period.
4. A semitone control changes pitch without intentionally changing tempo. The
   explicit tempo control changes tempo without changing pitch and is never
   labeled as key adjustment.
5. The note label and pitch curve respond to a test tone and microphone input.
6. A recording can be previewed, exported, and deleted locally.
7. In the web build, ad containers are absent from Home, Template Library,
   Template Editor (from R1-4: Home, 내 곡), Practice, Recording, and Result; an approved isolated ad
   frame can appear only once in the launch gate per browser app session. The
   Android app follows "Native app ads" above.
8. Permission-denied, missing-file, and full-storage paths leave existing local
   data intact and tell the user what to do next.
9. An exported video visibly contains the pitch overlay in a sampled frame and
   audibly contains the user's microphone audio; it never contains the source
   song track.
10. A denied camera permission after microphone approval produces a locally
    playable audio-only result, and an unsupported video codec falls back to the
    documented audio-only recording path.
11. The PWA origin runs no third-party script other than the YouTube IFrame
    Player API (amended 2026-11-13, R2-1) and blocks media/template egress by
    policy; the optional ad frame receives no application message or
    user-media data.

## Recommended implementation sequence

1. Static PWA shell, local template storage, file selection, standard playback,
   and minimal generated warm-up exercises.
2. Segment loop and rest scheduler.
3. Live microphone pitch view, note labels, and generated warm-up target notes.
4. Composited camera-and-pitch recording with local result storage; prove this
   export path before polishing Result UI.
5. Tempo-preserving key shift after the engine passes audio verification.
6. Isolated AdSense-frame integration and privacy disclosure after policy review.
