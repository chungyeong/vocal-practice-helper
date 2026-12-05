# Google Play 출시 런북 (Android)

Vocal Drill Android 앱(`com.vocaldrill.app`)을 Google Play에 처음 올리고 업데이트하는
절차입니다. 저장소가 자동화하는 부분과 소유자가 콘솔에서 직접 하는 부분을 나눠 적습니다.
빌드·서명 규칙은 `specs/delivery-automation.md`의 "Android release build (Play upload)",
광고 규칙은 `specs/local-vocal-practice-pwa.md`의 "Native app ads"가 기준입니다.

확인 기준일: 2026-10-29. 콘솔 화면 이름과 정책은 바뀔 수 있으니 진행할 때 콘솔 안내를
우선합니다.

## 1. 한 번만 하는 준비

### 1-1. 계정

1. Google Play Console 개발자 계정을 만들고 본인 인증을 마칩니다(등록비 1회).
2. 2023-11-13 이후 만든 **개인** 계정은 프로덕션 출시 전에 비공개 테스트를 해야 합니다.
   Play Console 고객센터 기준 요건은 "테스터 12명 이상이 **연속 14일** 동안 비공개 테스트에
   참여한 상태"입니다. 조직 계정은 이 요건이 없습니다.
3. AdMob 계정을 만들고 Play Console과 같은 Google 계정으로 결제·세금 정보를 입력합니다.

### 1-2. AdMob 설정

1. AdMob → 앱 → 앱 추가 → Android → "앱이 지원되는 스토어에 등록되어 있나요?"에
   아직 아니오로 등록합니다. 앱 ID(`ca-app-pub-…~…`)가 발급됩니다. Play에 공개된 뒤
   AdMob에서 스토어 등록 정보를 연결합니다.
2. 배너 광고 단위를 한 개 만듭니다(적응형 배너로 사용, 홈 화면 하단에만 표시).
   앱 ID와 이 배너 광고 단위 ID, 두 값을 저장소에 넣습니다.
3. 저장소 루트의 `admob.config.json`에 값을 넣고 커밋합니다. 이 값들은 비밀이 아닙니다
   (앱 바이너리에 그대로 들어갑니다).

   ```json
   {
     "androidAppId": "ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY",
     "bannerAdUnitId": "ca-app-pub-XXXXXXXXXXXXXXXX/ZZZZZZZZZZ"
   }
   ```

   값이 비어 있거나 Google 테스트 ID이면 `npm run bundle:android`가 실패합니다.
   디버그 빌드는 항상 Google 테스트 ID를 씁니다. 개발 중 실제 광고를 누르면 계정이
   정지될 수 있으니 실제 ID는 릴리스 빌드에만 들어가게 둡니다.
4. 개인정보 보호 및 메시지 → GDPR(유럽 규정) 메시지를 만들어 게시합니다. 앱은 Google
   UMP로 이 메시지를 띄우며, 게시된 메시지가 없으면 EEA·영국 사용자에게 광고를 요청하지
   못합니다.
5. app-ads.txt: AdMob이 보여 주는 한 줄(`google.com, pub-…, DIRECT, f08c47fec0942fa0`)을
   `public/app-ads.txt`로 커밋하고 Pages에 배포합니다. Play 스토어 등록 정보의
   "웹사이트"는 `https://vocal-drill.pages.dev`로 적습니다(app-ads.txt는 그 도메인 루트에서
   읽힙니다). vocal-drill.com DNS를 Cloudflare로 옮기면 두 곳을 함께 바꿉니다.

### 1-3. 업로드 키

- 업로드 키는 `~/.config/vocal-drill/upload-keystore.jks`, 비밀번호는 같은 폴더의
  `keystore.properties`에 있습니다(권한 600, 저장소 밖).
- **두 파일을 함께** 비밀번호 관리자나 암호화한 외장 저장소에 백업합니다.
- Play App Signing을 사용합니다(신규 앱 기본값). Google이 앱 서명 키를 보관하고, 업로드 키를
  잃어버리면 Play Console 지원으로 업로드 키 재설정을 요청할 수 있습니다.

### 1-4. 개인정보처리방침 공개

Play는 마이크·카메라 권한과 광고 때문에 공개된 개인정보처리방침 URL을 요구합니다.

- URL: `https://vocal-drill.pages.dev/privacy/`
- Cloudflare Pages 프로젝트 `vocal-drill`은 만들어져 있습니다. Gitea CI의 Pages 배포 잡은
  `v*` 태그나 수동 실행에서만 돌고 `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` 시크릿이
  필요합니다. 시크릿을 넣기 전에는 main을 받은 저장소 루트에서 직접 배포합니다.

  ```bash
  npm ci && npm run build
  npx --yes wrangler@4.112.0 pages deploy dist --project-name vocal-drill --branch main \
    --commit-hash "$(git rev-parse HEAD)"
  curl -sI https://vocal-drill.pages.dev/privacy/ | head -1   # HTTP/2 200 확인
  ```

## 2. 릴리스 빌드

```bash
npm ci
JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home \
ANDROID_HOME=/opt/homebrew/share/android-commandlinetools \
npm run bundle:android
# 결과: android/app/build/outputs/bundle/release/app-release.aab
```

`android`의 `assemble`/`build` 태스크는 실패하는 것이 정상입니다. 동기화된 웹 번들 하나에는
광고 모드(테스트/릴리스)가 하나만 들어가므로, 디버그는 `npm run verify:android`
(`assembleDebug`), 릴리스는 위 `bundle:android`처럼 변형마다 따로 빌드합니다.

업로드 전 확인:

1. `scripts/verify-android-release.sh`가 모두 PASS인지(서명 규칙, 광고 ID 검사, 권한 목록).
2. `jarsigner -verify -certs app-release.aab`의 서명자가 `CN=Vocal Drill`인지.
3. 두 번째 업로드부터는 `android/app/build.gradle`의 `versionCode`를 1 올리고
   `versionName`을 의미 있는 버전으로 바꿉니다. Play는 같은 `versionCode`를 다시 받지
   않습니다.

## 3. Play Console 입력값

### 3-1. 앱 만들기

- 앱 이름: Vocal Drill / 기본 언어: 한국어(ko-KR) / 앱 / 무료
- 선언: 개발자 프로그램 정책, 미국 수출법 동의

### 3-2. 앱 콘텐츠

| 항목 | 입력 |
|---|---|
| 개인정보처리방침 | `https://vocal-drill.pages.dev/privacy/` |
| 광고 | 예, 앱에 광고가 있습니다 |
| 앱 액세스 | 모든 기능을 제한 없이 사용 가능(로그인 없음) |
| 광고 ID | 예, 사용합니다 — 목적: 광고 또는 마케팅 (AdMob SDK가 `AD_ID` 권한을 추가합니다) |
| 타겟층 | 13세 이상 연령대만 선택(13–15, 16–17, 18+). 13세 미만은 선택하지 않습니다. 방침에 "13세 미만 아동 대상이 아님"이 적혀 있고, 광고 요청은 아동 대상이 아님(`tagForChildDirectedTreatment: false`)으로 보냅니다 |
| 콘텐츠 등급 | IARC 설문: 카테고리 "유틸리티, 생산성, 커뮤니케이션 또는 기타". 폭력·성적 콘텐츠·욕설·약물·도박 없음, 사용자 간 상호작용·콘텐츠 공유 없음, 위치 공유 없음, 디지털 상품 구매 없음. 광고 콘텐츠 상한은 `ParentalGuidance`로 요청합니다 |
| 뉴스 앱 / 정부 앱 / 금융 기능 / 건강 앱 | 해당 없음 |
| 포그라운드 서비스(콘솔이 물을 때) | 앱은 포그라운드 서비스를 시작하지 않습니다. 병합 매니페스트의 서비스는 AdMob SDK 의존성(WorkManager)의 `SystemForegroundService` 하나이며 서비스 유형이 없습니다 |

### 3-3. 데이터 보안(Data safety)

앱 자체는 서버가 없고 원곡·녹음·피치·템플릿을 기기 밖으로 보내지 않습니다. 마이크·카메라
입력은 기기 안에서만 처리합니다. 따라서 아래 표의 수집·공유 항목은 **Google Mobile Ads SDK가 하는 것만**
적습니다. YouTube 곡의 데이터 흐름은 표 아래 문단에 따로 적습니다(동의 관리용 UMP SDK와 측정 API도 같은 Google 광고 스택에 속합니다). 아래 데이터
유형 매핑은 Google의 "Play 데이터 공개" 페이지
(developers.google.com/admob/android/privacy/play-data-disclosure) 설명을 Play 양식 항목에
맞춘 것으로, 페이지에 직접 매핑표가 있는 것은 아닙니다. 제출 전에 그 페이지와 UMP SDK의
데이터 공개 안내를 다시 확인합니다.

- 데이터를 수집하거나 공유합니까? → 예
- 전송 중 암호화 → 예 (SDK가 TLS 사용)
- 사용자가 데이터 삭제를 요청할 수 있습니까? → 앱이 개발자 서버에 저장하는 사용자 데이터는
  없습니다. 기기 안의 앱 데이터는 설정 → 「모든 로컬 데이터 삭제」로 지우며, 이때 광고 동의도
  초기화됩니다. 광고 ID는 Android 설정에서 재설정·삭제할 수 있습니다.

| Play 항목 | 수집 | 공유 | 목적 | 필수/선택 |
|---|---|---|---|---|
| 위치 > 대략적인 위치 (IP 주소로 추정) | 예 | 예 | 광고 또는 마케팅, 분석, 사기 방지·보안·규정 준수 | 필수 |
| 앱 활동 > 앱 상호작용 (실행, 탭, 동영상 조회) | 예 | 예 | 광고 또는 마케팅, 분석, 사기 방지·보안·규정 준수 | 필수 |
| 앱 정보 및 성능 > 진단 | 예 | 예 | 광고 또는 마케팅, 분석, 사기 방지·보안·규정 준수 | 필수 |
| 기기 또는 기타 ID (광고 ID, 앱 세트 ID) | 예 | 예 | 광고 또는 마케팅, 분석, 사기 방지·보안·규정 준수 | 필수 |

오디오(음성·녹음), 사진·동영상은 기기 안에서만 처리하고 전송하지 않으므로 수집 항목에
넣지 않습니다.

YouTube 곡(R2): 학생이 YouTube 곡을 열면 앱의 WebView가 공식 IFrame 플레이어
(`www.youtube.com`)를 불러오고, 제목은 oEmbed(`www.youtube.com/oembed`)로 가져옵니다(못 가져오면 다음에 열 때 다시 시도).
홈의 최근 곡과 내 곡이 YouTube 곡을 보이면 앱은 그 영상 ID로 `i.ytimg.com`(Google 이미지 서버)에서 썸네일도 받아 오며(리퍼러 없음, 기기에 저장하지 않음), 이 요청에서 Google은 기기의 IP 주소와 브라우저 정보를 받습니다. YouTube(Google)는 영상 재생에 필요한 데이터를 받습니다(어떤 항목인지는 Google 개인정보처리방침과
YouTube API 서비스 안내를 기준으로 제출 전에 확인합니다). 앱은 영상 ID·제목·길이·구간만 기기에 저장하고 영상·썸네일·오디오는 저장하지
않으며, 영상 소리를 녹음하지 않습니다. 이 데이터 흐름은 위 표의 대략적인 위치, 앱 상호작용,
진단 항목과 겹친다고 보지만, 임베드 플레이어가 Data safety 양식에서 어떻게 다뤄지는지는
제출 전에 Play 고객센터의 데이터 보안 안내와 YouTube API 서비스 개발자 정책을 다시 확인합니다.
개인정보처리방침에는 YouTube 서비스 약관과 Google 개인정보처리방침 링크를 둡니다.
썸네일 요청(2026-11-29 추가)이 생겼으므로 소유자가 Play Console의 데이터 보안 양식을 다시 검토해 필요하면 고칩니다.

인기곡 MR 목록(2026-12-05 추가, R2-3d): 곡 추가 시트의 목록 화면을 열면 앱은 `vocal-drill-catalog.pages.dev`(Cloudflare Pages)에서
목록 파일을 받아 옵니다(쿠키·자격 증명 없음, 받기만 하고 사용자 데이터는 보내지 않음). 이 요청에서 Cloudflare는 기기의 IP 주소와 브라우저
정보를 받습니다. 개인정보처리방침과 앱 설정의 안내에 적었고, 목록은 앱·APK에 들어 있지 않습니다. 소유자가 Play Console의 데이터
보안 양식(대략적인 위치로 쓰이는 IP 주소 등)을 다시 검토해 필요하면 고칩니다.

### 3-4. 스토어 등록 정보

- 짧은 설명(80자 이하)
  - ko: `구간 반복·키 조절·실시간 음정 그래프로 하는 보컬 연습`
  - en: `Loop a section, change the key and watch your live pitch as you sing.`
- 자세한 설명(4000자 이하) — ko 초안:

  ```text
  Vocal Drill은 내 기기에 있는 음원으로 노래를 연습하는 앱입니다.

  • 곡 전체나 원하는 구간을 1–20회 반복하고, 반복 사이에 쉬는 시간을 둘 수 있습니다.
  • 키를 −12~+12반음 바꾸고, 음높이는 그대로 둔 채 50–100% 속도로 느리게 들을 수 있습니다.
  • 마이크로 부르는 음의 음명·센트와 실시간 음정 곡선을 보여 줍니다.
  • 시작음·최고음·간격·방향을 정하는 피아노 스케일로 워밍업할 수 있습니다.
  • 카메라와 음정 그래프를 함께 녹화하고, 기기 안에서 다시 보거나 내보낼 수 있습니다.

  음원, 녹음, 음정 기록은 기기에만 저장되며 서버로 보내지 않습니다. 계정이 필요 없습니다.
  앱은 홈 화면에만 광고를 표시하며, 연습·녹음 화면에는 광고가 없습니다.
  ```

- 자세한 설명 — en 초안:

  ```text
  Vocal Drill helps you practise singing with audio files on your own device.

  • Loop a whole song or a section 1–20 times, with a rest between passes.
  • Change the key by −12 to +12 semitones and slow down to 50–100% without changing pitch.
  • See the note name, cents and a live pitch curve of your voice from the microphone.
  • Warm up with piano scales: choose the start note, top note, interval and direction.
  • Record camera video with the pitch graph, then replay or export it on the device.

  Your audio files, recordings and pitch data stay on your device and are never sent to a server. No account is needed.
  The app shows ads only on the Home screen; practice and recording screens have no ads.
  ```

- 그래픽(`docs/play-store/`):
  - 앱 아이콘 `icon-512.png` (512×512, `public/icon.svg`에서 렌더, 모서리는 Play가 둥글게 처리)
  - 그래픽 이미지 `feature-graphic-ko-1024x500.png` / `feature-graphic-en-1024x500.png`
  - 휴대전화 스크린샷 `screenshots/ko/`, `screenshots/en/` 각 3장(1080×1920, 9:16):
    편집기의 자동 기준선, 피아노 스케일 워밍업, 홈. 광고가 없는 웹 빌드를 같은
    UI로 캡처했고, 마이크 입력은 합성한 멜로디입니다. Play는 긴 변이 짧은 변의 2배를 넘는
    이미지를 받지 않으므로 1080×2400 캡처는 쓰지 않습니다.
- 카테고리: 음악 및 오디오 / 연락처 이메일: owner@example.com /
  웹사이트: `https://vocal-drill.pages.dev`

## 4. 출시 단계

1. **내부 테스트**: AAB 업로드 → 본인 기기에 설치 → 아래 실기기 체크를 확인합니다.
2. **비공개 테스트**(개인 계정 필수): 테스터 12명 이상이 opt-in한 상태로 연속 14일 유지.
   테스터 목록은 이메일 목록 또는 Google 그룹으로 관리합니다. 14일 동안 테스터 수가
   12명 아래로 내려가지 않게 합니다.
3. **프로덕션 액세스 신청**: 콘솔의 질문(테스트 방식, 받은 피드백, 출시 준비 상태)에 답합니다.
4. **프로덕션 출시**: 처음에는 단계적 출시(예: 20%)로 시작해 비정상 종료·ANR을 확인합니다.

### 실기기 체크(내부 테스트 빌드)

- 첫 실행: 온보딩 → 홈. 첫 연습을 마치고 홈으로 돌아오면 광고 선택 시트(맞춤/비맞춤)가 열립니다.
  선택 전에는 광고가 나오지 않습니다.
- 설정 → 모든 로컬 데이터 삭제 후 다시 온보딩이 나오고, 다음 연습 뒤에 광고 선택 시트가 다시 열립니다.
- 홈 하단 배너가 버튼을 가리지 않고, 홈에서 시트나 확인 창이 열려 있는 동안에는 숨겨집니다.
  내 곡·연습·결과·설정 화면에는 배너가 없습니다.
- 백그라운드에 갔다가 돌아와도 전면 광고는 나오지 않습니다. 앱의 광고는 홈 하단 배너뿐입니다.
- 마이크·카메라 권한, 구간 반복·키 변경·녹음·내보내기, 백그라운드 전환 시 재생 일시정지.
- 음정 검출: 연습 화면에서 낮은·중간·높은 음 지속, 비브라토, 글리산도, 옥타브 도약을 불러 보면 음이름과 곡선이
  따라 바뀌고(도약은 바로 보임), 갱신이 끊기지 않습니다. PC의 `chrome://inspect`로 앱 WebView에서
  `document.documentElement.dataset.pitchPipeline`을 보면 `worklet`입니다(`yin`이면 Worklet 폴백이 일어난 것).
- 설정 → 개인정보처리방침 링크가 시스템 브라우저에서 열립니다.
- 음역 카드 공유: 음역 측정 결과 화면에서 "공유"를 누르면 시스템 공유 창이 열리고, 음역 카드 이미지와 문구가 함께 보입니다.
- 새로 설치한 직후(캐시 `share/` 폴더가 아직 없을 때)의 첫 공유도 성공합니다.
- 공유 창을 닫으면(취소) 상태 줄에 아무것도 나타나지 않고 버튼이 원래대로 돌아옵니다.
- 받는 앱(예: 메시지, 메일)에 이미지와 함께 문구가 도착하고, 문구에 Play 스토어 링크가 한 번 들어 있습니다.
  이미지·문구 중 하나를 버리는 앱이 있으면 기록해 둡니다(알려진 제한). 링크는 Play 출시 전에는 열리지 않습니다.
- 일본어·중국어 화면에서 만든 음역 카드의 글자가 깨지지 않고 보입니다(기기 글꼴로 그립니다).
- 테이크 영상 공유: 결과 시트·지난 테이크 화면·결과 페이지에서 "공유"를 누르면 "영상 만드는 중 n%"가 테이크 길이만큼 올라가고,
  끝나면 시스템 공유 창이 열립니다. 받는 앱(예: 메시지, 카카오톡)에서 만들어진 MP4가 재생되고(세로 화면, 소리 있음, 끝 화면 1.5초),
  문구에 Play 스토어 링크가 한 번 들어 있습니다. 기기가 MP4를 못 만들어 WebM이 나오면 받는 앱에서 재생되는지 기록해 둡니다.
- 60초가 넘는 테이크: 공유 버튼 아래에 "처음 60초만 공유해요"가 보이고, 만들어진 영상은 60초 + 끝 화면 1.5초입니다.
- 영상을 만드는 중 "취소"를 누르면 아무 안내 없이 버튼이 원래대로 돌아오고 공유 창이 열리지 않습니다. 다시 누르면 새로 만들어집니다.
- 영상을 만드는 중 앱을 백그라운드로 보냈다가 돌아오면 만들기가 멈춰 있고 안내가 없으며, 공유 창이 열리지 않습니다. 다시 누르면 새로 만들어집니다.
- 영상을 만드는 동안 화면이 꺼지지 않고(테이크 길이만 한 시간 동안 손대지 않아 확인), 끝나거나 취소하면 다시 꺼질 수 있게 됩니다.
