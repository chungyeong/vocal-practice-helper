# Vocal Drill

로컬 파일로 구간 반복, 키 조절, 실시간 피치, 워밍업, 카메라/마이크 녹음을 하는 정적 PWA입니다.

## 실행

```bash
npm install
npm run dev
```

개발 서버 주소는 표시된 `localhost` 주소를 사용합니다. 프로덕션에서는 HTTPS가 필요합니다.

## 제공 기능

- MP3, M4A, WAV를 브라우저에서만 열고 IndexedDB에 로컬 템플릿으로 저장
- 전체 곡 또는 직접 지정한 시작/끝 구간을 1–20회 반복하고, 반복 사이에 0–10초 휴식
- −12~+12반음 키 변경(재생 중 변경은 다음 반복부터 적용)
- 마이크 기반 음명, 센트, 실시간 피치 곡선
- 시작음·최고음·2/3/4/5/8도 간격·상행/하행/왕복을 정하는 로컬 피아노 스케일(C2–C6, 60–120 BPM). CC0 실제 Kawai 피아노 샘플을 앱에 번들해 이 기기에서만 재생
- 카메라+마이크+피치 오버레이 녹화 및 카메라 거부 시 오디오 전용 결과
- 결과의 로컬 재생, `.webm` 내보내기, 삭제

## 로컬/저작권 경계

- 앱은 계정, 서버 API, 업로드, 유튜브 링크/다운로드, 가사·음원 카탈로그를 사용하지 않습니다.
- 선택한 원곡, 녹음, 비디오, 피치, 템플릿은 앱이 제어하는 네트워크 요청으로 전송하지 않습니다.
- 사용자는 해당 원곡을 사용·보관할 권리가 있는지 직접 확인해야 합니다. 이 설계는 저작권에 관한 법률 자문이나 면책 보장이 아닙니다.
- 현재 광고 프레임은 연결되어 있지 않습니다. 향후 광고는 명시적 동의 후 별도 HTTPS 오리진의 샌드박스 프레임으로만 검토하며, 연습·녹음 화면에는 표시하지 않습니다.

## 지원 범위와 권장 사항

- 1차 목표: Android 12+ Chrome 122+, macOS/Windows Chrome 또는 Edge 122+
- 원곡: 50 MB, 10분 이하의 브라우저가 해독 가능한 표준 파일
- 녹음 전 이어폰 사용을 권장합니다. 원곡 스피커 소리가 마이크로 들어갈 수 있습니다.
- 마이크를 거부해도 원곡 재생은 가능하지만 피치 보기는 사용할 수 없습니다. 카메라를 거부하면 오디오 전용 녹음으로 이어집니다.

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

자동 검증과 현재 수동 확인 기록은 [validation.md](work/evidence/validation.md)에 있습니다.
