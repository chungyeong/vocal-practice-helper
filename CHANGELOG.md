# Changelog

## [Unreleased]

### Added
- 연습·에디터 화면에 피치를 유지하는 50–100% 속도 스테퍼(5%p 단위) 추가 — 재생 중 변경은 다음 반복부터 적용되고, 템플릿에 `tempoRate`로 저장되며, 렌더 실패 시 100%로 안전 강등 (6개 로케일).
- 설정 화면에 오픈소스 라이선스 고지 링크와 이메일 피드백 링크를 추가하고, 서드파티 고지 파일을 정적 자산으로 병합.
- 설정 화면에 저장된 녹음 목록과 개별 삭제, 전체 로컬 데이터 삭제(확인 다이얼로그 포함) 기능 추가.
- nginx 응답 보안 헤더(production 게이트웨이 구성) 추가.
- 전체 데이터 삭제가 다른 탭에 의해 blocked될 때 무한 대기 대신 "다른 탭을 닫아 주세요" 안내로 실패 처리 (6개 로케일).

### Changed
- 배포 경로 분리: Docker/nginx 파이프라인을 staging `https://stg.vocal-drill.example.com` 담당으로 재지정(`main` 푸시 자동 배포, dispatch `deploy_production`은 staging 재배포 전용)하고, production `https://vocal-drill.com`은 Cloudflare Pages 배포(`v*` 태그 푸시 시 `web` 게이트 통과 후 자동 업로드, `refs/heads/main`의 수동 dispatch `deploy_pages=true`는 같은 빌드를 다시 올리는 재배포 백업, 버전 고정 wrangler 업로드)로 이전. 기존 배포 스크립트 파일명과 lock 경로의 `production` 명칭은 역사적 이름으로 유지.
- production 공개 오리진을 `https://vocal-drill.com`으로 변경, `vocal-drill.example.com`은 staging으로 전환.
- docker-compose bind 기본값을 `127.0.0.1`로 변경하고, 배포 문서·스펙에서 `0.0.0.0` bind 금지를 명시.
- `DOCKER-USER` 차단 규칙을 외부 수신 인터페이스(`-i <EXT_IFACE>`)로 범위 한정하도록 런북 갱신.
- 사용자 노출 문자열을 i18n 카탈로그(6개 로케일)로 전수 이관.

### Fixed
- 백그라운드 탭에서 합성 녹화가 마지막 프레임에 멈추는 문제를 hidden 타이머 폴백으로 수정 (브라우저 타이머 스로틀링 시 프레임률 저하는 known limitation으로 문서화).
- 존재하지 않는 녹음 id 삭제가 무음으로 성공 처리되던 문제를 오류 메시지 표시와 목록 재동기화로 수정.
- 전체 데이터 삭제 실패 시 닫힌 IndexedDB 연결로 앱이 방치되던 문제를 안내 후 재시작으로 수정.
- `loopCountLabel`이 반복 1회일 때 en/es에서 복수형으로 표기되던 문제 수정.
- 스페인어 템플릿 삭제 다이얼로그 본문이 앞의 템플릿 이름과 문법적으로 이어지지 않던 문제 수정.
