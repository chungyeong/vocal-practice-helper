# Validation evidence — 2026-07-12

## Privacy policy page on the production nginx config — 2026-10-29

Setup: the pinned runtime image `nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4…`. The local `npm run build` output (`dist/`) and `docker/nginx.conf` were mounted read-only, and the container was published on `127.0.0.1:4391`. This was uncommitted work on branch `feat/privacy-policy-page`. The full `scripts/verify-docker-production.sh` was not run, because it labels the image with the HEAD commit and the content would not match that commit. Instead, its new privacy checks were extracted and run against the container.

- With main's `nginx.conf`, `/privacy` answered `301 Location: http://127.0.0.1:8080/privacy/`. That is the container port, not the published one.
- With `absolute_redirect off;` it answers `301 Location: /privacy/`, and following that reaches `200` at `127.0.0.1:4391/privacy/`.
- `/privacy/`, `/privacy/index.html` and `/privacy/privacy.css` each answer `200` with:
  - the full `Content-Security-Policy` (PRODUCTION_CSP plus `frame-ancestors 'none'`);
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`;
  - `Cache-Control: no-cache, no-store, must-revalidate`.
- The extracted checks pass on the fixed config. They fail on main's config (wrong-port redirect) and on three mutated configs:
  - `Cache-Control: no-cache` only;
  - an extra `usb=()` in `Permissions-Policy`;
  - a duplicated `X-Frame-Options`.

## Android release build (Play upload) gate — 2026-10-29

`scripts/verify-android-release.sh` ran on Homebrew OpenJDK 21 with Gradle 8.14.3 and AGP 8.13.0. It used only a throwaway PKCS12 keystore created in its own temporary directory, shortened to `<tmp>` below.
- Its passwords were random, and the script checked that no Gradle output contained them.
- Every case named its properties path with `-PvocalDrillKeystoreProperties` or a scoped `VOCAL_DRILL_KEYSTORE_PROPERTIES`.
- Every case started without release outputs, and the script removed the outputs it produced afterwards.

```text
$ scripts/verify-android-release.sh
PASS (a) bundleRelease with the property naming a nonexistent file: failed naming <tmp>/absent/keystore.properties, no release artifact
PASS (b) bundleRelease with keyAlias absent and keyPassword empty: failed naming <tmp>/incomplete/keystore.properties keyAlias keyPassword, no release artifact
PASS (c) bundleRelease with a complete file and a relative storeFile: app-release.aab verified, signer CN=Vocal Drill Release Gate Throwaway
PASS (d) assembleRelease with keyAlias absent and keyPassword empty: failed naming <tmp>/incomplete/keystore.properties keyAlias keyPassword, no release artifact
PASS (e1) bundleRelease with the environment naming a complete file and the property a nonexistent one: failed naming <tmp>/absent/keystore.properties, no release artifact
PASS (e2) bundleRelease with only the environment naming a complete file: app-release.aab verified, signer CN=Vocal Drill Release Gate Throwaway
PASS (f) assembleDebug with an incomplete file: succeeded, no release artifact
PASS (f2) assembleDebug with the property naming a nonexistent file (the CI condition): succeeded, no release artifact
PASS (f3) assembleDebug with an unreadable properties file (debug never opens it): succeeded, no release artifact
PASS (g) abbreviated bundleR task name with a complete file available: failed naming no requested task name selects the release variant, no release artifact
PASS (h1) assemble with keyAlias absent and keyPassword empty: failed naming <tmp>/incomplete/keystore.properties keyAlias keyPassword, no release artifact
PASS (h2) build with keyAlias absent and keyPassword empty: failed naming <tmp>/incomplete/keystore.properties keyAlias keyPassword, no release artifact
PASS (h3) assemble with a complete file: 1 release APK(s) verified, signer CN=Vocal Drill Release Gate Throwaway
PASS (i) test (debug and release unit tests) with no properties file: succeeded, no release artifact
android release verification passed
```

The release guard only fails a build when a release task that signs or packages an artifact is scheduled without loaded signing. Those are the tasks that take the signing config as input (`validateSigningRelease`, `packageRelease`, `signReleaseBundle`, `packageReleaseUniversalApk`). `test`, `check` and `uninstallAll` build their task graphs without a properties file.

The same script was run against broken build files in a scratch copy:
- Guarding on every task named "Release" while signing release with the debug key: (c), (e2), (h3) and (i) failed.
- No guard, with the file read on every build: (a), (b), (d), (e1), (f3), (g), (h1) and (h2) failed.

`aapt2 dump badging` on a debug APK built from the same tree:

```text
package: name='com.vocaldrill.app' versionCode='1' versionName='1.0.0' platformBuildVersionName='16' platformBuildVersionCode='36' compileSdkVersion='36' compileSdkVersionCodename='16'
application-icon-160:'res/mipmap-anydpi-v26/ic_launcher.xml'
launchable-activity: name='com.vocaldrill.app.MainActivity'  label='Vocal Drill' icon=''
```

The manifest sets `android:allowBackup="false"`, `android:dataExtractionRules="@xml/data_extraction_rules"` and `android:fullBackupContent="@xml/backup_rules"`. Both rule files exclude all nine domains with `path="."`. The release `assemble` in case (h3) ran `lintVitalRelease` over them.

`node scripts/generate-android-icons.mjs` was run twice and both runs wrote byte-identical launcher and splash PNGs.

The changed resource folder hit a stale incremental merge once. The vector foreground moved from `drawable-v24/` to `drawable/`, and a tree that had already built the old resources failed to link `@drawable/ic_launcher_foreground` until `android/app/build/intermediates` was removed. A fresh checkout is not affected.

Orchestrator runs (2026-10-29, scratch copy of this branch, owner upload key
read from the default `~/.config/vocal-drill/keystore.properties`):

```text
$ npm run bundle:android                         -> exit 0, app-release.aab 7,011,555 bytes
$ jarsigner -verify -certs app-release.aab       -> jar verified, signer CN=Vocal Drill, O=Vocal Drill
$ ./gradlew assembleRelease; adb install -r app-release.apk   -> Success (AVD vocal-drill-36, Android 16)
$ adb shell dumpsys package com.vocaldrill.app   -> versionName=1.0.0, pkgFlags=[ HAS_CODE ALLOW_CLEAR_USER_DATA ]
```

`pkgFlags` has no `ALLOW_BACKUP` and no `DEBUGGABLE`. Cold-start screenshots
show the system splash with the Vocal Drill mark on `#091827` and the launcher
icon with the new mark; the app then opened on Home. This AAB has no AdMob
and is not the Play upload.

## Android emulator Practice run — 2026-10-28

This was the first emulator run that went past the home and settings screens.

Setup:
- Debug APK built with `npm run verify:android` on Homebrew OpenJDK 21. It uses `@capacitor/android` 8.4.3; `@capacitor/core` and `@capacitor/cli` are 8.4.1.
- The emulator, the APK install and the app data were prepared with `adb`. The app's WebView was then driven with Playwright's Android WebView connection.
- Each capture below starts with its own `adb` setup lines: fresh app data, granted permissions, Android and WebView versions.

```text
openjdk version "21.0.13.0.3" 2026-10-24
abi.type=arm64-v8a
hw.device.name=pixel_7
image.sysdir.1=system-images/android-36/google_apis/arm64-v8a/
tag.id=google_apis
tag.ids=google_apis
```

Two defects were found on main `fde2fc3`. Both are fixed by the "Native app media and bundle packaging" amendment in `specs/maintenance-hardening.md`:

- **Microphone denied.** In the app, `getUserMedia({ audio: true })` failed with `NotAllowedError` although `RECORD_AUDIO` was granted, so Practice never left the microphone gate.
  - Cause: Capacitor's `BridgeWebChromeClient` also requests `MODIFY_AUDIO_SETTINGS` for audio capture, and the manifest did not declare it.
  - This supersedes the 2026-07-14 entry below. The manifest now declares `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `CAMERA` and `INTERNET`, and `aapt2 dump permissions` on the fixed APK lists all four.
- **Key and tempo disabled.** The key and tempo processing chunk was missing from the APK.
  - Cause: the build emitted `assets/.dist-D3-5tpTn.js`, and Android asset packaging (`ignoreAssetsPattern` `.*`) left it out of the APK, so a request for it returned 404.
  - The chunk is now emitted as `assets/dist-D3-5tpTn.js`.
  - A build of `fde2fc3` with only the manifest fix (microphone granted, dot-named chunk still missing) shows the key-adjust preflight failure and disables the key and tempo controls on song Practice:

    ```text
    getUserMedia({audio:true}): track live
    song Practice: key/tempo capability message shown = true; shift-up disabled = true
    ```

Main `fde2fc3` APK:

```text
$ adb install -r <scratch>/apk/android/app/build/outputs/apk/debug/app-debug.apk
Success
$ adb shell pm clear com.vocalpractice.helper
Success
$ adb shell pm grant com.vocalpractice.helper android.permission.RECORD_AUDIO (and CAMERA)
$ adb shell dumpsys package com.vocalpractice.helper | grep granted
android.permission.CAMERA: granted=true, flags=[ USER_SENSITIVE_WHEN_GRANTED|USER_SENSITIVE_WHEN_DENIED]
android.permission.RECORD_AUDIO: granted=true, flags=[ USER_SENSITIVE_WHEN_GRANTED|USER_SENSITIVE_WHEN_DENIED]
$ adb shell dumpsys package com.google.android.webview | grep versionName
versionName=133.0.6943.137
$ adb shell getprop ro.build.version.release / ro.build.version.sdk
16 / 36
$ node <scratch>/android-e2e/evidence-main.cjs
getUserMedia({audio:true}): NotAllowedError: Permission denied
Practice after start: microphone gate shown = true; gate text: Microphone required | Microphone access is required | Allow microphone access to start pitch analysis and practice. | Reconnect microphone
entry https://localhost/assets/index-DqDgVw8M.js; dynamic chunk .dist-D3-5tpTn.js; GET status 404
HTTP 404 https://localhost/assets/.dist-D3-5tpTn.js
```

Fixed APK. The first part runs in the device language (English); the song part runs in Korean:

```text
$ adb install -r <scratch>/pr7-apk/android/app/build/outputs/apk/debug/app-debug.apk
Success
$ adb shell pm clear com.vocalpractice.helper
Success
$ adb shell pm grant com.vocalpractice.helper android.permission.RECORD_AUDIO (and CAMERA)
$ adb shell dumpsys package com.vocalpractice.helper | grep granted
android.permission.CAMERA: granted=true, flags=[ USER_SENSITIVE_WHEN_GRANTED|USER_SENSITIVE_WHEN_DENIED]
android.permission.RECORD_AUDIO: granted=true, flags=[ USER_SENSITIVE_WHEN_GRANTED|USER_SENSITIVE_WHEN_DENIED]
$ adb shell dumpsys package com.google.android.webview | grep versionName
versionName=133.0.6943.137
$ adb shell getprop ro.build.version.release / ro.build.version.sdk
16 / 36
$ node <scratch>/android-e2e/evidence-pr7.cjs
getUserMedia({audio:true}): track live
English warm-up Practice: lang=en scrollWidth=539 clientWidth=412 heading="Not detected"
  widest element: input[class,name,aria-label,maxlength,value] scrollWidth=524 text=""; heading strong scrollWidth=345 white-space=normal font-size=78.3162px
English song editor (empty): scrollWidth=502 clientWidth=412 widest=[fieldset.tempo-stepper, div.key-stepper-controls, button.button]
Korean song editor with source: scrollWidth=464 clientWidth=412
song Practice: key/tempo capability message shown = false; shift-up disabled = false
after range-end-earlier while playing: end=00:11.9 status="바꾼 구간은 다음 반복부터 적용됩니다."
camera take: state=playable video=960x540 summary=not-enough
```

Why English Practice overflows: hiding one element at a time from the Practice page down shows that the pitch heading alone forces the extra width. The 78 px "Not detected" (345 px wide) sits next to the "Waiting for input" status in a row that does not wrap.

```text
base scrollWidth=539 client=412
div.pitch-canvas → hiding gives 412; box w=491 text="Current pitchNot detectedWaiting for inp"
  div.pitch-heading → hiding gives 412; box w=491 text="Current pitchNot detectedWaiting for inp"
    div. → hiding gives 412; box w=345 text="Current pitchNot detected"
      strong. → hiding gives 412; box w=345 text="Not detected"
```

With the fix, a Korean scripted run passed 13 of 13 checks with no page errors:
- Home fits the 412 px CSS viewport.
- Warm-up:
  - plays its first target once the microphone gate passes;
  - survives 10 rapid "기준음 재생" taps;
  - plays again after the app returns from the background.
- Recording:
  - an audio-only take saves and shows a playable result with the "not enough" take summary;
  - that recording reopens as playable from Settings.
- Song Practice, using a generated 12 s WAV chosen through the file input:
  - is created and starts;
  - rapid key changes settle on +3 and playback continues into the next pass;
  - survives 10 rapid pause/resume taps;
  - is still playing after returning from the background;
  - the A-B range moves to 00:00.3–00:11.5 while the key is shifted, keeps playing, and persists on the Home row and after reopening.
- Korean song Practice fits the viewport.

Observed but not changed:
- Horizontal overflow at the 412 px viewport:
  - English Practice, from the pitch heading row above.
    This was fixed later; see "Android emulator Practice pitch heading run — 2026-10-29" below.
  - The English song editor and the Korean song editor, from the key and tempo steppers. In Korean the "원래 속도" reset button is pushed past the right edge.
- Warm-up and song playback keep running while the app is in the background.
  This was then changed: Practice now pauses when the app goes to the background (Playback lifecycle 13). See the run below.

The editor stepper overflow listed above was then fixed by letting each stepper wrap its reset onto its own row. The same emulator, with an APK built from that change, shows no page overflow and no stepper control outside its box in any of the six languages, at the default values and at key +12 with the minimum tempo:

```text
$ node <scratch>/android-e2e/evidence-pr8.cjs
en song editor with source, default: scrollWidth=412 clientWidth=412 values=[Original key | 100%] children outside stepper=none
en song editor with source, key +12 / tempo minimum: scrollWidth=412 clientWidth=412 values=[+12 semitones | 50%] children outside stepper=none
es song editor with source, default: scrollWidth=412 clientWidth=412 values=[Tono original | 100%] children outside stepper=none
es song editor with source, key +12 / tempo minimum: scrollWidth=412 clientWidth=412 values=[+12 semitonos | 50%] children outside stepper=none
ko song editor with source, default: scrollWidth=412 clientWidth=412 values=[원키 | 100%] children outside stepper=none
ko song editor with source, key +12 / tempo minimum: scrollWidth=412 clientWidth=412 values=[+12 반음 | 50%] children outside stepper=none
ja song editor with source, default: scrollWidth=412 clientWidth=412 values=[原キー | 100%] children outside stepper=none
ja song editor with source, key +12 / tempo minimum: scrollWidth=412 clientWidth=412 values=[+12 半音 | 50%] children outside stepper=none
zh-CN song editor with source, default: scrollWidth=412 clientWidth=412 values=[原调 | 100%] children outside stepper=none
zh-CN song editor with source, key +12 / tempo minimum: scrollWidth=412 clientWidth=412 values=[+12 半音 | 50%] children outside stepper=none
zh-TW song editor with source, default: scrollWidth=412 clientWidth=412 values=[原調 | 100%] children outside stepper=none
zh-TW song editor with source, key +12 / tempo minimum: scrollWidth=412 clientWidth=412 values=[+12 半音 | 50%] children outside stepper=none
```

This is emulator evidence only. The emulator gives no sung input: every take reports not enough targeted singing, and the camera is the emulator's virtual scene. The physical-device rows below still apply.

## Android emulator background pause run — 2026-10-29

This run used the same emulator (Android 16, WebView 133) with an APK built from the background-pause change. The app was in Korean. A probe recorded the page's `visibilitychange` events while it pressed a key and then reopened the app. HOME produced `hidden` and then `visible`. The Recents overview (`KEYCODE_APP_SWITCH`) produced no event:

```text
$ AWAY_KEY=KEYCODE_HOME node <scratch>/android-e2e/probe-visibility-key.cjs
KEYCODE_HOME: {"vis":["start visible","visibilitychange hidden at 693039","visibilitychange visible at 696639"],"ticks":66}
$ AWAY_KEY=KEYCODE_APP_SWITCH node <scratch>/android-e2e/probe-visibility-key.cjs
KEYCODE_APP_SWITCH: {"vis":["start visible"],"ticks":133}
```

The song was started and then left in four ways:
- HOME;
- the Recents overview alone;
- Recents, then the system Settings app;
- the screen turned off.

The warm-up was started and then left with HOME. The "app audio players" lines list the app's Android audio streams while it is away. They stay `started` in every case, so they do not show whether anything was audible. In the block below, adb's `Warning:` lines are left out and the scratch path is shortened.

```text
$ node <scratch>/android-e2e/evidence-pr10.cjs
song before HOME: transport="일시정지" state=playing message="1회차 재생 중"
  while away (HOME): app audio players state:started, state:started
song after HOME: transport="이어 재생" state=paused message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다."
song 1.5 s later: transport="이어 재생" state=paused message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다."
song before Recents only: transport="일시정지" state=playing message="1회차 재생 중"
  while away (Recents only): app audio players state:started, state:started
song after Recents only: transport="일시정지" state=playing message="1회차 재생 중"
song 1.5 s later: transport="일시정지" state=playing message="다음 2회차 전 휴식"
song before Recents then Settings app: transport="일시정지" state=playing message="다음 2회차 전 휴식"
  while away (Recents then Settings app): app audio players state:started, state:started
song after Recents then Settings app: transport="이어 재생" state=paused message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다."
song 1.5 s later: transport="이어 재생" state=paused message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다."
song before screen off: transport="일시정지" state=playing message="2회차 재생 중"
  while away (screen off): app audio players state:started, state:started
song after screen off: transport="이어 재생" state=paused message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다."
song 1.5 s later: transport="이어 재생" state=paused message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다."
warm-up before HOME: transport="기준음 재생" state=(none) message="" target="C3"
  while away (HOME): app audio players state:started, state:started, state:started
warm-up after HOME: transport="기준음 재생" state=(none) message="앱이 백그라운드로 전환되어 재생을 일시정지했습니다." target="대기"
warm-up 2 s later: target="대기"
```

Result:
- HOME, switching to another app, and turning the screen off paused the song with the background message, and it stayed paused after returning.
- The warm-up stopped on HOME and its target went back to the waiting placeholder.
- The Recents overview alone does not hide the document (no `visibilitychange`, as the probe above shows). The song kept playing there and moved on into its rest. The background rule applies once another app takes the foreground.

The emulator cannot show whether sound actually stopped. Audible silence, iOS, and real-device behavior still need the physical-device check.

## Android emulator Practice pitch heading run — 2026-10-29

The emulator is the same as before: Android 16 and WebView 133. The APK was built from the pitch-heading change, so its ja and zh text uses Android's own fallback fonts. The test opened warm-up Practice in each locale. It wrote the empty state and the longest statuses into the heading, then measured the heading against the Practice card's content box. It ran at the device's 412 CSS px, then again at 320 CSS px by setting `wm size 840x1868` (density 2.625).

```text
$ node <scratch>/android-e2e/evidence-pr9.cjs
en @ 412 px, column 316 px, note 66.3994px (rendered empty state: No pitch + Listening)
  ok — status below height=132.3: "No pitch" + "Listening"
  ok — status below height=132.3: "A♯4" + "Estimated reference A♯4 · on pitch"
  ok — status below height=132.3: "A♯4" + "Target A♯4 · on pitch"
  ok — status below height=132.3: "A♯4" + "Nearly in tune"
  ok — status below height=132.3: "A♯4" + "Analysing"
es @ 412 px, column 316 px, note 66.3994px (rendered empty state: Sin tono + Esperando)
  ok — status below height=132.3: "Sin tono" + "Esperando"
  ok — status below height=132.3: "A♯4" + "Referencia estimada A♯4 · afinado"
  ok — status below height=132.3: "A♯4" + "Objetivo A♯4 · afinado"
  ok — status below height=132.3: "A♯4" + "Casi afinado"
  ok — status below height=132.3: "A♯4" + "Analizando"
ko @ 412 px, column 316 px, note 66.3994px (rendered empty state: 감지 전 + 입력 대기)
  ok — status below height=132.3: "감지 전" + "입력 대기"
  ok — status below height=132.3: "A♯4" + "추정 기준 A♯4 · 맞음"
  ok — status below height=132.3: "A♯4" + "목표 A♯4 · 맞음"
  ok — status below height=132.3: "A♯4" + "거의 맞음"
  ok — status below height=132.3: "A♯4" + "음높이 분석 중"
ja @ 412 px, column 316 px, note 66.3994px (rendered empty state: 未検出 + 入力待ち)
  ok — status below height=136.5: "未検出" + "入力待ち"
  ok — status below height=136.5: "A♯4" + "推定基準 A♯4 · 合っています"
  ok — status below height=136.5: "A♯4" + "目標 A♯4 · 合っています"
  ok — status below height=136.5: "A♯4" + "ほぼ合っています"
  ok — status below height=136.5: "A♯4" + "ピッチを分析中"
zh-CN @ 412 px, column 316 px, note 66.3994px (rendered empty state: 尚未检测 + 等待输入)
  ok — status below height=136.5: "尚未检测" + "等待输入"
  ok — status below height=136.5: "A♯4" + "估计参考 A♯4 · 准确"
  ok — status below height=136.5: "A♯4" + "目标 A♯4 · 准确"
  ok — status below height=136.5: "A♯4" + "音准接近"
  ok — status below height=136.5: "A♯4" + "正在分析音高"
zh-TW @ 412 px, column 316 px, note 66.3994px (rendered empty state: 尚未偵測 + 等待輸入)
  ok — status below height=136.5: "尚未偵測" + "等待輸入"
  ok — status below height=136.5: "A♯4" + "估計參考 A♯4 · 準確"
  ok — status below height=136.5: "A♯4" + "目標 A♯4 · 準確"
  ok — status below height=136.5: "A♯4" + "音準接近"
  ok — status below height=136.5: "A♯4" + "正在分析音高"

$ adb shell wm size 840x1868   # 320 CSS px at density 2.625
$ node <scratch>/android-e2e/evidence-pr9.cjs
en @ 320 px, column 232 px, note 48.72px (rendered empty state: No pitch + Listening)
  ok — status below height=116.4: "No pitch" + "Listening"
  ok — status below height=135.6: "A♯4" + "Estimated reference A♯4 · on pitch"
  ok — status below height=116.4: "A♯4" + "Target A♯4 · on pitch"
  ok — status below height=116.4: "A♯4" + "Nearly in tune"
  ok — status below height=116.4: "A♯4" + "Analysing"
es @ 320 px, column 232 px, note 48.72px (rendered empty state: Sin tono + Esperando)
  ok — status below height=116.4: "Sin tono" + "Esperando"
  ok — status below height=135.6: "A♯4" + "Referencia estimada A♯4 · afinado"
  ok — status below height=116.4: "A♯4" + "Objetivo A♯4 · afinado"
  ok — status below height=116.4: "A♯4" + "Casi afinado"
  ok — status below height=116.4: "A♯4" + "Analizando"
ko @ 320 px, column 232 px, note 48.72px (rendered empty state: 감지 전 + 입력 대기)
  ok — status below height=116.4: "감지 전" + "입력 대기"
  ok — status below height=116.4: "A♯4" + "추정 기준 A♯4 · 맞음"
  ok — status below height=116.4: "A♯4" + "목표 A♯4 · 맞음"
  ok — status below height=116.4: "A♯4" + "거의 맞음"
  ok — status below height=116.4: "A♯4" + "음높이 분석 중"
ja @ 320 px, column 232 px, note 48.72px (rendered empty state: 未検出 + 入力待ち)
  ok — status below height=120.6: "未検出" + "入力待ち"
  ok — status below height=120.6: "A♯4" + "推定基準 A♯4 · 合っています"
  ok — status below height=120.6: "A♯4" + "目標 A♯4 · 合っています"
  ok — status below height=120.6: "A♯4" + "ほぼ合っています"
  ok — status below height=120.6: "A♯4" + "ピッチを分析中"
zh-CN @ 320 px, column 232 px, note 48.72px (rendered empty state: 尚未检测 + 等待输入)
  ok — status below height=120.6: "尚未检测" + "等待输入"
  ok — status below height=120.6: "A♯4" + "估计参考 A♯4 · 准确"
  ok — status below height=120.6: "A♯4" + "目标 A♯4 · 准确"
  ok — status below height=120.6: "A♯4" + "音准接近"
  ok — status below height=120.6: "A♯4" + "正在分析音高"
zh-TW @ 320 px, column 232 px, note 48.72px (rendered empty state: 尚未偵測 + 等待輸入)
  ok — status below height=120.6: "尚未偵測" + "等待輸入"
  ok — status below height=120.6: "A♯4" + "估計參考 A♯4 · 準確"
  ok — status below height=120.6: "A♯4" + "目標 A♯4 · 準確"
  ok — status below height=120.6: "A♯4" + "音準接近"
  ok — status below height=120.6: "A♯4" + "正在分析音高"
```

Every case stays inside the card's content box. At both phone widths the status is on its own row, and in each locale the heading height is the same for every status. The one exception is the English and Spanish estimated-reference status at 320 px. It is wider than the column, so it wraps inside its pill, as clause 14 allows.

## Practice pitch chart run — 2026-10-28

Executed on the practice pitch chart change (warm-up lane projection, kept
pitch display on re-render, axis rebuilt only on viewport change, localized
axis labels, sorted reference lookups, linear result review). The hard-code
and emoji checks are not part of this repository: they come from the local
`ux-ui-agent-skills` skill at
`~/.codex/skills/ux-ui-agent-skills/scripts/`.

```text
npx tsc --noEmit
exit 0

npx vitest run
Test Files  54 passed (54)
Tests  1022 passed (1022)

npm run build
exit 0

npm run benchmark:pitch
Test Files  2 passed (2)
Tests  4 passed (4)

python3 ~/.codex/skills/ux-ui-agent-skills/scripts/lint_hardcodes.py src/styles.css src/ui/app.ts src/main.ts src/media/pitch-overlay.ts
src/styles.css:391: hardcoded px '2px' — use a token
src/styles.css:391: hardcoded time '0.7s' — use a token
Scanned 4 file(s).
FAIL: 2 hardcoded value(s). (exit 1)

python3 ~/.codex/skills/ux-ui-agent-skills/scripts/lint_hardcodes.py src/ui/app.ts
python3 ~/.codex/skills/ux-ui-agent-skills/scripts/lint_hardcodes.py src/main.ts
python3 ~/.codex/skills/ux-ui-agent-skills/scripts/lint_hardcodes.py src/media/pitch-overlay.ts
OK: no hardcoded values found. (each, exit 0)

python3 ~/.codex/skills/ux-ui-agent-skills/scripts/check_no_emoji.py src/ui/app.ts src/styles.css src/main.ts src/media/pitch-overlay.ts specs/practice-reliability-and-ux.md
Scanned 5 file(s).
OK: no emoji in UI output or taste files.
```

The hard-code failure is pre-existing and outside this change:
`src/styles.css:391` (the reference-analysis busy spinner, from commit 25d313e)
is not touched here. Each TypeScript file in the list, including the new
`src/media/pitch-overlay.ts`, passes on its own. `npm run test:e2e` was not run
locally for this change; it runs in PR CI.

## Reliability and UX run — 2026-07-12 (historical)

Latest execution at that time, after the practice transport, verified-result/export flow,
source preview editor, timestamped pitch charts, manual local reference-pitch
templates, and local offline key-render boundary:

```text
npm test
Test Files  24 passed (24)
Tests  151 passed (151)

npm run typecheck
exit 0

npm run build
exit 0

npm run test:e2e
3 passed (320 px light/dark reflow, fake microphone/camera record and export,
manual local reference entry and legend)

python3 ux-ui-agent-skills/scripts/lint_hardcodes.py src/styles.css src/ui/app.ts src/main.ts
OK: no hardcoded values found.

python3 ux-ui-agent-skills/scripts/check_no_emoji.py src/ui/app.ts src/styles.css src/main.ts specs/practice-reliability-and-ux.md
OK: no emoji in UI output or taste files.
```

The current suite covers result-media verification before controls are shown,
retained-media export failure messaging, browser download export, source
playhead/range loop, saved-source preview restoration, song pause/rest timer,
key-render cancellation, offline shift cache validity, a compact pitch axis with
unvoiced time gaps, manually entered held reference notes, next-pass key
transposition, target-line gaps, reference-priority viewport fitting, recorded
pitch review, and light/dark narrow reflow.

Superseded — manual entry removed (PR0): the manual reference-entry coverage
in this run is historical. Templates saved with `manual` events remain
readable and are drawn like other reference events.

## Manual reference-pitch review and audit

Superseded — manual entry removed (PR0). The review below is kept as history;
reference events now come from local automatic analysis.

- The user enters reference notes from a piano at the local preview playhead;
  the source file is never analysed for melody.
- Repeated entries at the same time replace the previous note. Reference events
  are local template data and old templates without the optional property remain
  readable.
- During practice, the orange dashed stepped path uses the active source-song
  position and the semitone shift that actually started the pass. A queued key
  update does not move it early.
- Sequential SDD review found and corrected one visible risk: a transposed
  target below the previous C4 lower edge could have been clipped. The viewport
  now moves by adjacent natural notes until the target is visible, while keeping
  the compact one-octave range.
- Static UX checks passed: no new hardcoded component values, no blocked
  pictographs, and measured dark-practice contrast is 7.61:1 for the orange
  reference and 7.93:1 for the blue live curve. The plugin's standalone
  real-render script could not load its own Playwright dependency, so that
  particular script did not supply evidence; the project Playwright suite did.

| SDD clause | Code / test evidence |
| --- | --- |
| Local held events and legacy records | `reference-pitch.test.ts`, `local-store.test.ts`, `app-runtime.test.ts` |
| Preview-playhead piano entry and edit safety (superseded — manual entry removed (PR0)) | `app.test.ts` and the local editor state; only the reference fieldset rerenders, so the preview media element remains outside the update boundary |
| Dashed reference versus blue live line | `pitch-chart.test.ts`, `app.test.ts`, `styles.test.ts`, and local-WAV Playwright flow |
| Actual pass key and source position | `engine.test.ts`, `app-runtime.test.ts`, `main.ts` source-time handoff |
| Empty template fallback and viewport edge | warm-up Playwright flow, `pitch-chart.test.ts`, `app.test.ts` |

Sequential read-only review and conformance audit found no remaining
critical/high issue after the viewport correction above. This is not a
physical-device certification.

This evidence is browser and fake-media coverage only. It does not clear the
physical-device, real-audio, iOS/WebView, or deployed HTTPS gates below.

## Historical hardening run

## Automated checks

Executed from the repository root:

```text
npm test
Test Files  18 passed (18)
Tests  78 passed (78)

npm run typecheck
tsc --noEmit
exit 0

npm run build
vite v8.1.4
27 modules transformed
built in 70ms
```

The test suite covers local template and recording storage, interrupted-recording
recovery, song-segment validation, loop/rest scheduling, pitch math and a local
YIN-style microphone frame, pitch-shift capability decisions, microphone-before-
camera requests, audio-only fallback, local recording result UI, generated
warm-up timing, PWA registration, the ad-frame consent boundary, System/Light/Dark
theme persistence, once-per-session launch-gate state, piano-like lip-trill
partials, and the narrow-mobile body-width contract.

## Local network-boundary scan

```text
rg -n "\b(fetch|XMLHttpRequest|sendBeacon|WebSocket)\b" src public --glob '!public/sw.js'
```

Result: no matches. The excluded service worker has the intentional same-origin,
HTTPS-only shell `fetch` handler; it does not read or proxy user media.

## Browser smoke check

### Playwright media flow

`npm run test:e2e` starts a dedicated Vite server at
`http://127.0.0.1:4173`, grants Chromium fake microphone and camera
permissions, then exercises generated warm-up → recording notice → start →
save → verified local result → browser-download export. A second Playwright
flow verifies that the shell has no horizontal overflow at 320 px in dark and
explicit-light themes. They passed on 2026-07-12. This verifies browser UI and
fake-media behavior, but fake devices cannot substitute for the physical-device
checks below.

## Design checks

```text
python3 .../lint_hardcodes.py src/styles.css src/ui/app.ts
OK: no hardcoded values found.

python3 .../check_no_emoji.py src/ui/app.ts src/styles.css specs/lesson-note-redesign.md
OK: no emoji in UI output or taste files.
```

The optional gstack visual-browser binary is not built on this machine. The
available Playwright browser was used for responsive and fake-media evidence.

## Device media release gate still requiring physical-device evidence

These checks need a real Android/desktop browser, headphones, and a test audio
file; they were not represented as passed by this local smoke check:

- Microphone permission, A4 test-tone note/curve response, and denial copy.
- Camera+microphone export: verify sampled video frame includes the pitch
  overlay and exported audio contains microphone only.
- Camera denial and unsupported video codec: verify audio-only output.
- Tempo-preserving pitch shift: 440 Hz at every supported semitone within
  ±20 cents; 15-second musical-duration check; two-minute minimum Android
  playback at −12, −6, +6, and +12 without underruns.
- Offline reload after the HTTPS PWA shell is installed.
- iOS Safari and the chosen iOS/Android WebView container: import, background
  permission recovery, result playback, share/save, and audio-only fallback.
- Manual reference template on Android/iOS: source-preview playback must remain
  active while adding notes; C4 → E4 → G4 must become B-flat3 → D4 → F4 only on
  the next loop after queuing −2; verify the dashed target gap before its first
  event and its distinction from the blue live curve. Superseded — manual entry
  removed (PR0); see the automatic-analysis rows in
  `work/evidence/manual-device-e2e-checklist.md`.

## Native-container verification — 2026-07-14

- Capacitor 8.4.1 wraps the same static `dist/` bundle for iOS and Android;
  there is no separate native media, network, analytics, or advertising path.
- The iOS app declares only the microphone and camera purpose strings, with
  packaged `InfoPlist.strings` resources for Korean, English, Japanese,
  Simplified Chinese, Traditional Chinese, and Spanish. The Android manifest
  declares only `RECORD_AUDIO`, `CAMERA`, and the standard `INTERNET`
  permission; it does not request media-library access.
- `npm run verify:ios` completed with `** BUILD SUCCEEDED **` against the iOS
  26.5 Simulator SDK. The resulting app was freshly installed on the `Vocal QA
  iPhone Clean` Simulator and rendered the Korean local home screen from the
  bundled WebView. The web entry point supplies a visible local preparation
  screen while IndexedDB settings load; the native launch storyboard contains
  the matching branded preparation surface and the bridge WebView uses the
  same light preparation color during its initial transparent state.
- `JAVA_HOME=/Applications/Android Studio.app/Contents/jbr/Contents/Home npm
  run verify:android` completed with `BUILD SUCCESSFUL`. The debug APK was
  installed on the Pixel 8 Android Emulator; its native WebView rendered the
  bundled application home and settings controls.
- The native-container regression test proves bundle synchronization, required
  permission declarations, localized iOS purpose text, the CocoaPods workspace,
  and the non-empty launch/bridge preparation paths. Full automated
  verification on this revision: 26 test files / 175 tests, TypeScript,
  production build, Chromium E2E (4 flows), focused WebKit local-source
  reference flow, token/emoji static UX checks, and `git diff --check` all
  passed.
- `npm audit --omit=dev` reported zero vulnerabilities. The Playwright
  development dependency was updated to 1.61.1, and a full audit then reported
  zero vulnerabilities.

This is simulator and build evidence only. The physical-device rows above
remain mandatory for a public production release; no simulator result is
substituted for microphone, camera, speaker route, share-sheet, or pitch-shift
quality on a real iPhone/Android device. In the iOS 26.5 Simulator, a sampled
first second still shows the OS's black process-transition frame before the
app's launch/WebView surfaces become visible. This did not prevent the bundled
home screen from loading, but a real-device cold-launch visual check remains
open rather than being represented as passed.
