# Vocal Drill

**A local-first vocal practice PWA (web + Android).** Loop any section of a song from a local file or a YouTube link, see your pitch in real time, warm up with a piano scale, and record yourself with a pitch overlay — all on-device, no account, no server API.

- Section looping (1–20 reps, rest between reps), 0.1 s boundary nudging, 50–100% time-stretch with pitch preserved
- ±12 semitone key shift for local audio files
- Real-time pitch detection (note, cents, pitch curve) in a Web Worker
- Piano warm-up scales (C2–C6, 60–120 BPM) with bundled CC0 Kawai samples
- Camera + mic recording with pitch overlay, `.webm` export
- Android app (Capacitor): share a YouTube link or audio/video file into the app to start practicing
- TypeScript, Vite, Vitest, Playwright; CI/CD with Docker deploys and automated catalog refresh

```bash
npm install
npm run dev     # local dev server
npm test        # unit tests
```

License: MIT (see `LICENSE`). Third-party notices: `THIRD_PARTY_NOTICES.md`.

---

## 한국어

로컬 파일이나 YouTube 영상 링크로 구간 반복, 실시간 피치, 워밍업, 카메라/마이크 녹음을 하는 정적 PWA입니다. 로컬 파일 곡은 키 조절도 됩니다.

## 실행

```bash
npm install
npm run dev
```

개발 서버 주소는 표시된 `localhost` 주소를 사용합니다. 프로덕션에서는 HTTPS가 필요합니다.

## 제공 기능

- MP3, M4A, WAV를 브라우저에서만 열고 IndexedDB에 로컬 템플릿으로 저장
- YouTube 영상 링크로 곡 추가: 공식 IFrame 플레이어로 재생하고 구간 반복·휴식·0.5–1배 속도를 씁니다. 키 조절은 없습니다(자동 기준 분석은 2026-11-28 파일 곡에서도 없앴습니다). 영상 ID·제목(oEmbed)·길이·구간만 기기에 저장하고 영상·썸네일·오디오는 저장하지 않습니다. 홈 최근 곡과 내 곡의 곡 줄은 `i.ytimg.com`에서 썸네일을 받아 아이콘 칸에 보이고(리퍼러 없음, 실패하면 아이콘만), 기기에 저장하지 않습니다. 다른 앱 재생을 막아 둔 영상은 안내와 "MR 영상 찾기" 검색을 보입니다
- Android 앱: YouTube 앱 등의 공유 메뉴에서 Vocal Drill을 고르면 홈의 곡 추가 시트가 공유한 링크를 채운 채 열립니다("열기" 한 번으로 연습). 다운로드·파일 앱에서 오디오·영상 파일을 공유하면 그 파일이 곡으로 추가되고 바로 연습이 열립니다(50MB를 넘는 영상은 소리만 가져옵니다). 곡 추가 시트는 클립보드에 글자가 있을 때 "복사한 링크로 열기" 버튼을 보이며, 버튼을 누를 때만 클립보드를 읽습니다
- 인기곡 MR 목록: 곡 추가 시트의 "인기곡 MR에서 고르기"는 빌드 조건 없이 늘 보입니다(웹·Android). 목록 화면을 처음 열 때 Cloudflare Pages의 목록 파일(`https://vocal-drill-catalog.pages.dev/mr-catalog.json`)을 한 번 받아 찾아 고릅니다. 목록은 앱·APK에 들어 있지 않아 인터넷이 없으면 "목록을 불러오지 못했어요"가 보입니다. MR 링크가 있는 곡(앱 안에서 재생되는 것을 확인한 영상)만 목록에 보이고, 바로 연습합니다. 영상 ID를 확인한 날짜(`checked`)가 기기 날짜보다 30일을 넘게 지난 목록은 쓰지 않습니다
- 전체 곡 또는 직접 지정한 시작/끝 구간을 1–20회 반복하고, 반복 사이에 0–10초 휴식
- 연습 화면에서 구간 시작/끝을 0.1초씩 미세 조정(재생 중 조정은 다음 반복부터 적용, 템플릿에 바로 저장)
- −12~+12반음 키 변경(재생 중 변경은 다음 반복부터 적용)
- 피치를 유지한 50–100% 느린 재생(5%p 단위, 키 조절과 동시 사용 가능, 재생 중 변경은 다음 반복부터 적용)
- 마이크 기반 음명, 센트, 실시간 피치 곡선
- 시작음·최고음·2/3/4/5/8도 간격·상행/하행/왕복을 정하는 로컬 피아노 스케일(C2–C6, 60–120 BPM). CC0 실제 Kawai 피아노 샘플을 앱에 번들해 이 기기에서만 재생
- 카메라+마이크+피치 오버레이 녹화 및 카메라 거부 시 오디오 전용 결과
- 결과의 로컬 재생, `.webm` 내보내기, 삭제

## 로컬/저작권 경계

- 앱은 계정, 서버 API, 업로드, 유튜브 다운로드, 가사·음원 카탈로그를 사용하지 않습니다.
- 선택한 원곡, 녹음, 비디오, 피치, 템플릿은 앱이 제어하는 네트워크 요청으로 전송하지 않습니다. 예외는 YouTube 곡의 영상 ID 하나로, 플레이어를 불러오고 oEmbed로 제목을 읽기 위해 `www.youtube.com`에, 홈과 내 곡의 썸네일을 받기 위해 `i.ytimg.com`에 보냅니다(리퍼러 없음). 인기곡 MR 목록 화면을 열면 `vocal-drill-catalog.pages.dev`(Cloudflare Pages)에서 목록 파일을 받습니다(쿠키·자격 증명 없이 받기만 하며, 이때 Cloudflare가 기기의 IP 주소와 브라우저 정보를 받습니다).
- YouTube 곡을 열면 YouTube(Google)가 영상 재생에 필요한 데이터를 받고, 앱은 oEmbed로 영상 제목을 가져옵니다(못 가져오면 다음에 열 때 한 번 더 시도). 홈이나 내 곡이 YouTube 곡을 보이면 `i.ytimg.com`(Google 이미지 서버)에서 썸네일을 받아 와 Google이 기기의 IP 주소와 브라우저 정보를 받지만, 썸네일은 저장하지 않습니다(브라우저 HTTP 캐시만). 영상 소리는 녹음하지 않습니다.
- 사용자는 해당 원곡을 사용·보관할 권리가 있는지 직접 확인해야 합니다. 이 설계는 저작권에 관한 법률 자문이나 면책 보장이 아닙니다.
- 웹 버전에는 광고 프레임이 연결되어 있지 않습니다. 웹 광고는 명시적 동의 후 별도 HTTPS 오리진의 샌드박스 프레임으로만 검토하며, 연습·녹음 화면에는 표시하지 않습니다. 웹 버전은 AdMob 플러그인을 불러오지 않습니다.
- Android 앱은 Google AdMob(`@capacitor-community/admob` 8.2.1)으로 홈 화면 하단의 배너만 표시합니다. 첫 연습을 마치고 홈으로 돌아오면 광고 선택 시트가 열리고, 맞춤형/비맞춤형 광고를 고르기 전까지 SDK를 초기화하지도, 광고를 요청하지도 않습니다. 온보딩·내 곡·연습·녹음·결과·설정 화면에는 광고가 없습니다. Android 앱에서 기기 데이터를 보내는 네이티브 구성 요소는 Google Mobile Ads SDK와 User Messaging Platform(UMP) SDK, 그리고 이들이 의존하는 Google 측정 API뿐입니다. iOS 앱은 AdMob 플러그인을 포함하지 않습니다.

## 문의/버그 신고

버그 신고나 기능 제안은 이메일로 보내주세요: [owner@example.com](mailto:owner@example.com)

앱의 설정 화면 하단에도 같은 주소로 연결되는 문의 링크가 있습니다. 녹음이나
로컬 파일은 자동으로 첨부되지 않으며, 사용자가 직접 첨부한 내용만 전송됩니다.

## 개인정보처리방침

개인정보처리방침은 스크립트가 없는 정적 페이지 `public/privacy/index.html`이며,
빌드 결과에서는 `/privacy/`로 제공됩니다. 한 문서 안에 한국어와 영어 섹션이
함께 있습니다. 웹 앱의 설정 화면은 오픈소스 고지 링크 옆에서 같은 오리진의
`/privacy/`를 엽니다. 네이티브 앱은 공개 주소
`https://vocal-drill.pages.dev/privacy/`를 시스템 브라우저로 엽니다. 네이티브
WebView는 확장자 없는 경로에 앱 셸을 응답하기 때문입니다. Google Play에도 이
공개 주소를 등록합니다. `vocal-drill.com` DNS가 아직 Cloudflare Pages를
가리키지 않아 Pages 기본 도메인을 씁니다. 배포와 검증은
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)의 "개인정보처리방침 페이지"를 참고하세요.

## 인기곡 MR 목록

목록(`mr-catalog.json`)은 앱 저장소에도 앱 빌드에도 없습니다. 매월 1일·15일 배치(`.gitea/workflows/mr-catalog-refresh.yml`)가 TJ미디어 차트에서 목록을 다시 만들어, 별도 Cloudflare Pages 프로젝트 `vocal-drill-catalog`에만 올립니다. 목록은 `{"version": 1, "updated", "checked", "items"}` 모양이고, `checked`는 영상 ID를 YouTube Data API로 마지막으로 확인한 날짜입니다(API 데이터 30일 저장 한도). 배치가 멈춰도 30일이 지나면 앱이 그 목록을 쓰지 않습니다. 배치의 동작, 비밀값, 첫 배포, 수동 실행은 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)와 `specs/redesign-2026-11.md` §7 "R2-3d"를 보세요.

앱의 e2e는 목록 주소를 가로채(route) `tests/fixtures/mr-catalog.json`의 시험용 목록을 줍니다. 그 파일에는 `checked`가 없고, 시험이 실행하는 날짜로 채웁니다.

## 지원 범위와 권장 사항

- 1차 목표: Android 12+ Chrome 122+, macOS/Windows Chrome 또는 Edge 122+
- 원곡: 50 MB, 10분 이하의 브라우저가 해독 가능한 표준 파일
- 녹음 전 이어폰 사용을 권장합니다. 원곡 스피커 소리가 마이크로 들어갈 수 있습니다.
- 연습은 마이크 준비가 끝나야 재생과 녹음을 할 수 있습니다. 마이크를 거부하면 연습 화면에서 다시 시도 안내가 보입니다. 카메라를 거부하면 오디오 전용 녹음으로 이어집니다.

## 검증

```bash
npm test
npm run typecheck
npm run build
npm run test:e2e
npm run verify:ios
```

Android Debug APK 검증은 JDK 21이 필요합니다. Android Studio를 설치했다면
다음처럼 내장 JDK를 사용할 수 있습니다.

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
npm run verify:android
```

## Android release (Play upload)

Play 업로드용 AAB는 업로드 키가 필요하므로 소유자 컴퓨터에서만 만들고, Gitea CI는
release 작업을 실행하지 않습니다. 앱 식별자는 `com.vocaldrill.app`입니다. 이전
식별자로 설치한 Debug 앱은 별도 앱으로 남고, 그 앱의 로컬 데이터는 새 앱으로
옮겨지지 않습니다.

```bash
npm run bundle:android
# 결과: android/app/build/outputs/bundle/release/app-release.aab
```

`npm run bundle:android`는 웹 번들을 `android-release` 모드로 빌드한 뒤 Android
프로젝트에 동기화하고 `bundleRelease`를 실행합니다. AdMob ID는 커밋된
`admob.config.json`(`androidAppId`, `bannerAdUnitId`)에서 읽습니다.

- Debug 빌드와 `npm run build:android`는 Google이 공개한 테스트 ID를 씁니다.
- `android-release` 웹 빌드는 두 ID 중 하나라도 비어 있거나, 앞뒤에 공백이 있거나,
  Google 테스트 ID(게시자 `3940256099942544`)이거나, SDK 형식(`ca-app-pub-` + 숫자
  16자리, 앱 ID는 `~` + 숫자 10자리, 광고 단위 ID는 `/` + 숫자 10자리)이 아니면
  실패합니다. Gradle release 작업은 `androidAppId`에 대해 같은 이유로 실패하고,
  그 값이 매니페스트의 `com.google.android.gms.ads.APPLICATION_ID`가 됩니다.
- 웹 빌드는 번들에 광고 모드(`admob-mode.txt`: `test` 또는 `android-release`)를
  씁니다. Gradle release 작업은 동기화된 번들이 `android-release` 모드가 아니면
  실패하고, Debug 빌드는 `android-release` 모드이면 실패합니다. 그래서 두 변형을
  한꺼번에 만드는 `assemble`은 항상 실패합니다.
- Gradle 속성 `-PvocalDrillAdmobConfig=/절대/경로/admob.config.json`으로 release
  작업이 다른 설정 파일을 읽게 할 수 있습니다. 릴리스 게이트는 이 속성으로
  테스트 ID가 아닌 자리표시 ID를 넘깁니다.
- `play-services-ads`(25.4.0)와 `user-messaging-platform`(4.0.0)은
  `android/variables.gradle`에 정확한 버전으로 고정합니다. 병합된 release
  매니페스트의 권한 목록은 `android/merged-permissions.txt`에 있고, 릴리스
  게이트가 release APK의 `aapt2 dump permissions` 결과와 비교합니다. SDK를
  올릴 때는 게이트가 보여 주는 차이를 검토한 뒤 이 파일을 갱신합니다.

서명 값은 저장소 밖의 Java properties 파일에서 읽습니다. 키는 `storeFile`,
`storePassword`, `keyAlias`, `keyPassword` 네 개입니다. 상대 경로 `storeFile`은
properties 파일이 있는 디렉터리를 기준으로 해석합니다. 파일 경로는 다음 순서로
정합니다.

1. Gradle 속성 `-PvocalDrillKeystoreProperties=/절대/경로/keystore.properties`
   (상대 경로는 `android/app` 기준으로 해석되므로 절대 경로를 씁니다)
2. 환경 변수 `VOCAL_DRILL_KEYSTORE_PROPERTIES`
3. 기본값 `~/.config/vocal-drill/keystore.properties`

```properties
storeFile=upload.jks
storePassword=...
keyAlias=upload
keyPassword=...
```

- 파일이 없거나 키가 없거나 비어 있으면 release 빌드는 실패하고, 읽은 경로와
  문제 키 이름을 알려 줍니다. 값(비밀번호)은 출력하지 않습니다. 서명되지 않거나
  Debug 키로 서명된 산출물로 대신하지 않습니다.
- `assembleDebug`와 CI의 `android-debug` 작업은 이 파일을 읽지 않습니다.
- release 산출물을 만드는 작업은 `bundleRelease`, `assembleRelease`처럼 이름 전체로
  요청합니다. `assemble`, `build`, `bundle`도 서명 파일을 읽습니다. 축약 이름
  (`bundleR`)이나 `buildNeeded` 같은 묶음 작업으로 release 산출물을
  서명·패키징하려 하면 서명을 불러오지 않은 채 실패합니다. 산출물을 만들지 않는 작업(`test`, `check`, `testReleaseUnitTest`,
  `uninstallAll` 등)은 서명 파일 없이 동작합니다.
- 앱은 Android 자동 백업과 기기 간 이전에서 모든 데이터를 제외합니다
  (`android:allowBackup="false"`, `res/xml/data_extraction_rules.xml`,
  `res/xml/backup_rules.xml`). 템플릿·녹음·설정은 기기 밖으로 복사되지 않습니다.
- `*.jks`, `*.keystore`, `keystore.properties`는 git이 무시합니다. 키 파일과
  비밀번호는 커밋하지 않습니다.

키와 버전 관리:

- 앱 서명 키는 Play App Signing이 보관합니다. 소유자는 업로드 키(`.jks`)와
  properties 파일을 저장소 밖 안전한 곳에 백업합니다.
- 업로드 키를 잃어버리면 Play Console 지원을 통해 업로드 키 재설정을 요청합니다.
- 버전은 `android/app/build.gradle`에 있습니다. Play에 올릴 때마다 `versionCode`를
  1 이상 증가시키고, `versionName`은 시맨틱 버전으로 올립니다. 첫 업로드는
  `versionCode 1`, `versionName "1.0.0"`입니다.

릴리스 게이트는 임시 디렉터리에 만든 일회용 키스토어와 자리표시 AdMob 설정만
사용하고, 소유자의 키와 properties 파일은 읽지 않으며, 만든 release 산출물을
지웁니다. 기존 release 산출물이 있으면 덮어쓰지 않고 중단합니다. `androidAppId`가
비어 있거나, 테스트·샘플 ID이거나, 광고 단위 ID이거나, 공백이 붙은 release 빌드가
실패하는지, 광고 모드가 빌드 유형과 맞지 않으면 실패하는지, 병합 권한 목록도
확인합니다. 케이스마다 동기화된 번들의 광고 모드 표시를 바꾸고, 끝나면 원래대로
되돌립니다.

```bash
export JAVA_HOME=/path/to/jdk-21 ANDROID_HOME=/path/to/android-sdk
scripts/verify-android-release.sh
```

런처 아이콘과 스플래시 PNG는 `public/icon.svg`에서 생성합니다. 적응형 아이콘
전경은 손으로 옮긴 벡터 `android/app/src/main/res/drawable/ic_launcher_foreground.xml`
입니다.

```bash
node scripts/generate-android-icons.mjs
```

