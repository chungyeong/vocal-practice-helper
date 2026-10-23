# Changelog

## [Unreleased]

### Added
- 연습·에디터 화면에 피치를 유지하는 50–100% 속도 스테퍼(5%p 단위) 추가 — 재생 중 변경은 다음 반복부터 적용되고, 템플릿에 `tempoRate`로 저장되며, 렌더 실패 시 100%로 안전 강등 (6개 로케일).
- 설정 화면에 오픈소스 라이선스 고지 링크와 이메일 피드백 링크를 추가하고, 서드파티 고지 파일을 정적 자산으로 병합.
- 설정 화면에 저장된 녹음 목록과 개별 삭제, 전체 로컬 데이터 삭제(확인 다이얼로그 포함) 기능 추가.
- nginx 응답 보안 헤더(production 게이트웨이 구성) 추가.
- 전체 데이터 삭제가 다른 탭에 의해 blocked될 때 무한 대기 대신 "다른 탭을 닫아 주세요" 안내로 실패 처리 (6개 로케일).

### Changed
- 빌드·CI 툴체인을 Node 22에서 Node 26(26.12.1, 번들 npm 11.20.0)으로 올림. 10-28에 Active LTS가 되는 라인이며 지원 종료는 2029-04-30이다. `.nvmrc`·`engines`(`26.x`)·`packageManager`(`npm@11.20.0`)·CI의 setup-node 4곳·Docker builder·롤백 검증 이미지를 같은 major로 맞추고, lockfile은 npm 11.20.0으로 다시 생성했다. lockfile만 보안 갱신된 vitest 범위를 `package.json`에도 `^4.1.11`로 반영. Node 26 Linux 바이너리는 `libatomic.so.1`이 필요하므로 CI job image에 libatomic1이 있어야 한다
- Docker base 이미지 고정을 갱신: syntax frontend(`docker/dockerfile:1`)도 multi-arch index digest로 고정하고, runtime nginx를 stable 라인 최신 `1.30.6-alpine3.24`로 올림(Renovate PR #5의 mainline `1.31.x` 대신, 스펙에 "stable(짝수 minor)만 추적" 명시). 계약 테스트가 digest 고정·짝수 minor·Node major 일치·모든 setup-node step을 검사
- `staging-deploy` job에 배포 도구 preflight step 추가. 마운트된 Docker 소켓만으로는 배포가 성립하지 않으므로, 배포 스크립트 실행 전에 job image가 Docker client·Compose v2 plugin·`flock`을 갖췄는지 `docker version` / `docker compose version` / `command -v flock`으로 확인하고 없으면 즉시 실패한다. job image 요구사항을 배포 문서의 신뢰 경계 절에 기록.
- 배포 canary의 `wget`에 `-T 10` 요청 마감을 부여하고 `-q`를 제거. busybox `wget`은 기본 요청 타임아웃이 없어 멈춘 응답에 배포 job이 무기한 매달릴 수 있었고, `-q`가 HTTP 오류 문구를 삼켜 실패 원인을 job 로그에서 알 수 없었다. 실패 메시지에 실패한 경로를 함께 출력.
- `/tmp/vocal-drill-production-deploy.lock` flock이 이제 job 컨테이너 로컬이라 호스트 전역 상호배제가 아님을 스크립트 주석·문서·스펙에 명시. 자동 배포 간 상호배제는 workflow concurrency group `staging-deploy`가 담당하며, 수동 rollback 전에는 workflow를 비활성화하고 job을 drain하도록 절차를 변경.
- 신뢰 경계 기록: 소켓 마운트로 이 러너의 모든 job이 호스트 Docker daemon을 제어할 수 있으므로 개인 저장소 전제에서만 유효하며, 외부 기여 PR을 받으려면 배포 job을 별도 러너로 분리해야 함을 문서화.
- 배포 경로 분리: Docker/nginx 파이프라인을 staging `https://stg.vocal-drill.example.com` 담당으로 재지정(`main` 푸시 자동 배포, dispatch `deploy_production`은 staging 재배포 전용)하고, production `https://vocal-drill.com`은 Cloudflare Pages 배포(`v*` 태그 푸시 시 `web` 게이트 통과 후 자동 업로드, `refs/heads/main`의 수동 dispatch `deploy_pages=true`는 같은 빌드를 다시 올리는 재배포 백업, 버전 고정 wrangler 업로드)로 이전. 기존 배포 스크립트 파일명과 lock 경로의 `production` 명칭은 역사적 이름으로 유지.
- production 공개 오리진을 `https://vocal-drill.com`으로 변경, `vocal-drill.example.com`은 staging으로 전환.
- docker-compose bind 기본값을 `127.0.0.1`로 변경하고, 배포 문서·스펙에서 `0.0.0.0` bind 금지를 명시.
- `DOCKER-USER` 차단 규칙을 외부 수신 인터페이스(`-i <EXT_IFACE>`)로 범위 한정하도록 런북 갱신.
- 사용자 노출 문자열을 i18n 카탈로그(6개 로케일)로 전수 이관.

### Fixed
- `tests/pwa/csp.test.ts`가 production 빌드 전체(`tsc --noEmit` + vite build)를 vitest 기본 5초 timeout 안에서 돌려, CPU를 나눠 쓰는 CI runner에서 간헐적으로 timeout 실패하던 문제를 빌드에 맞는 30초 timeout으로 수정. 단언은 그대로다. 재현: `--cpus=0.2` 컨테이너에서 5초 실패, 30초 통과
- 백그라운드 탭에서 합성 녹화가 마지막 프레임에 멈추는 문제를 hidden 타이머 폴백으로 수정 (브라우저 타이머 스로틀링 시 프레임률 저하는 known limitation으로 문서화).
- 존재하지 않는 녹음 id 삭제가 무음으로 성공 처리되던 문제를 오류 메시지 표시와 목록 재동기화로 수정.
- 전체 데이터 삭제 실패 시 닫힌 IndexedDB 연결로 앱이 방치되던 문제를 안내 후 재시작으로 수정.
- `loopCountLabel`이 반복 1회일 때 en/es에서 복수형으로 표기되던 문제 수정.
- 스페인어 템플릿 삭제 다이얼로그 본문이 앞의 템플릿 이름과 문법적으로 이어지지 않던 문제 수정.
