# Third-party notices

The canonical notice file that ships with the deployed application is
[`public/THIRD_PARTY_NOTICES.txt`](public/THIRD_PARTY_NOTICES.txt) (Vite
copies `public/` verbatim into `dist/`, so it is served at
`/THIRD_PARTY_NOTICES.txt`). This document is the developer-facing summary.
Both files must cover the same set of components; this is enforced by
`tests/ci/third-party-notices.test.ts`.

## Pitchy 4.1.0

MIT. Copyright 2018-2021 Ian Johnson. Runtime pitch-detection library
(`pitchy` in `package.json` dependencies). Full license text is in the
deployed notice file.

## fft.js 4.0.4

MIT. Copyright Fedor Indutny, 2017. Transitive runtime dependency of
`pitchy`, bundled into the deployed application. Full license text is in the
deployed notice file.

## @capacitor/core 8.4.1

MIT. Copyright (c) 2017-present Drifty Co. Bundled into a lazy chunk
together with the AdMob plugin's shared enums (`assets/consent-status.enum-*.js`),
which only the Android ads path loads (Native app ads 10); the web entry chunk
does not contain it and the web build never requests it. Full license text is
in the deployed notice file.

## @capacitor-community/admob 8.2.1

MIT. Copyright (c) 2021 Capacitor Community. The AdMob plugin of the Android
app, pinned exactly in `package.json`. Its code is split over three lazy
chunks the Android ads path loads: the plugin chunk (`assets/esm-*.js`, which
registers the plugin), the shared core and enums chunk above, and the plugin's
web fallback (`assets/web-*.js`), which Capacitor loads only where no native
plugin is present. Full license text is in the deployed notice file.

## @capacitor/share 8.0.3

MIT. Copyright 2020-present Ionic. The share plugin of the Android app, pinned
exactly in `package.json`. Only its native code ships (in the APK); the web
bundle does not contain its JavaScript, because the app calls it through the
Capacitor bridge. Full license text is in the deployed notice file.

## @capacitor/filesystem 8.1.5

MIT. Copyright (c) 2025 Ionic. The filesystem plugin of the Android app, pinned
exactly in `package.json`, used to write the shared file into the app's cache
folder. Only its native code ships (in the APK); the web bundle does not
contain its JavaScript. Full license text is in the deployed notice file.

## ionfilesystem-android 1.1.1

MIT. Copyright (c) 2025 Ionic. The Android library
`io.ionic.libs:ionfilesystem-android` that the filesystem plugin depends on.
Full license text is in the deployed notice file.

## Kotlin, AndroidX and kotlinx libraries (Apache-2.0)

Apache-2.0. The two plugins bring these unmodified libraries into the APK:
kotlin-stdlib 2.2.20, androidx core-ktx 1.17.0 (and `androidx.core:core`),
activity-ktx 1.11.0, and kotlinx-coroutines-core and kotlinx-coroutines-android
1.10.2. The full Apache License 2.0 text is in the deployed notice file.

## @soundtouchjs/audio-worklet 2.1.0

This project uses `@soundtouchjs/audio-worklet` as an unmodified dependency
for local tempo-preserving pitch shift, together with its companion packages
`@soundtouchjs/core`, `@soundtouchjs/worklet-base`, and
`@soundtouchjs/interpolation-strategy-lanczos` (all version 2.1.0). The
packages are distributed under MPL-2.0. As required by MPL-2.0 Section
3.2(a), the deployed notice file states that the complete Source Code Form
is available from the package publisher at
https://github.com/cutterbl/SoundTouchJS and includes the full MPL-2.0
license text.

## NanumSquare Neo Variable

This project bundles the unmodified `NanumSquareNeo-Variable.woff2` webfont
from NAVER's official NanumSquare Neo distribution.

Copyright © NAVER Corp. The font is provided under NAVER's open font license.
Commercial use and redistribution with the license notice are permitted; selling
the font file itself is not permitted. Official source and license information:
https://campaign.naver.com/nanumsquare_neo/

## Pretendard Variable

This project bundles the unmodified `PretendardVariable.woff2` webfont from the
Pretendard 1.3.9 release (https://github.com/orioncactus/pretendard). It is the
typeface of the app UI, the privacy page and the shared take video and range card.

Copyright (c) 2021, Kil Hyung-jin, with Reserved Font Name Pretendard. Licensed
under the SIL Open Font License, Version 1.1; the full license text ships in
`public/THIRD_PARTY_NOTICES.txt`.

## Kawai piano sample bank (VCSL)

CC0-1.0 public domain dedication. The nine bundled MP3 files under
`public/audio/piano/` are a compact derivative bank made from the
"Grand Piano, Kawai" sustain recordings in the Versilian Community Sample
Library (VCSL), https://github.com/sgossner/VCSL/tree/sfz. The full
provenance record (source revision, conversion settings, SHA-256 integrity
table) is in `public/audio/piano/NOTICE.md`, and the complete CC0 1.0
Universal legal code is bundled as `public/audio/piano/LICENSE-CC0-1.0.txt`.
