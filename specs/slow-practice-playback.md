# Slow Practice Playback — 느린 연습 재생 SDD

상태: 승인·구현 완료 (2026-07-19)
관련 스펙 개정: `local-vocal-practice-pwa.md` §키 조절(53-54, 217-223, 302-303, 312행 인근), `practice-reliability-and-ux.md` §Key-shift & tempo quality gate(133-157행) — 아래 "스펙 개정" 절 참조.

## 목표

연습 중 원곡 세그먼트를 50–100% 속도로 느리게 재생한다. **피치는 절대 변하지 않는다** — 템포와 피치는 독립이며, 기존 키 조절(±12반음)과 동시 사용 가능하다.

## 원리 (기존 자산 재사용)

- 기존 키 조절과 동일한 오프라인 사전 렌더 경로를 사용한다: `processOffline({ pitchSemitones, playbackRate })` — 라이브러리가 이미 지원(`@soundtouchjs/audio-worklet` processOffline.d.ts:22-45). `playbackRate < 1.0` → 출력 버퍼가 `1/rate`배로 길어지고 피치 불변.
- 회차 완료는 실제 `ended` 이벤트 구동(engine.ts:334-344)이므로 회차 길이는 자동으로 늘어난다. 휴식 카운트다운은 벽시계 기반이라 불변.

## 동작 계약

| # | 항목 | 계약 |
|---|---|---|
| B1 | 범위 | 템포 50%–100%, 5%p 스텝, 기본 100%. UI 표기는 퍼센트("75%") — "키"와 시각적으로 구분되는 별도 컨트롤("속도") |
| B2 | 피치 불변 | 어떤 템포에서도 피치 변화 없음. 템포 컨트롤을 키 조절로 표기·광고하지 않는다 |
| B3 | 적용 시점 | 재생 중 변경은 **다음 회차부터** 적용 (키 조절과 동일한 pending 큐 의미론, mid-pass 그래프 교체 금지). 정지 중 변경은 즉시 반영. 큐 상태 메시지 표시 |
| B4 | 렌더 조건 | `shift ≠ 0 OR rate ≠ 1.0`이면 사전 렌더 경로, 둘 다 기본값이면 기존 무변조 경로 그대로 (rate=1 회귀 0) |
| B5 | 캐시 | 렌더 캐시 키를 (semitoneShift, **rate**, segment)로 확장. 1-엔트리 정책 유지 (practice-reliability-and-ux.md:141-144 준수) |
| B6 | 렌더 검증 | `isUsableShiftRender` 기대 길이 = `round(입력 길이 / rate)` ±2%로 일반화 (현행 ±2% 게이트가 정상 템포 렌더를 무효 판정하는 것 방지) |
| B7 | 위치 매핑 | `playbackPositionSec`/`resolvePlaybackOffset`/pause·resume 오프셋에 rate 반영: `소스시간 = 시작점 + 실경과 × rate`, 렌더 버퍼 내 시작 오프셋 = `소스 오프셋 / rate`. **기준선 차트·뷰포트 정렬의 핵심** — 순수 키시프트(rate=1)와 무변조 경로는 수치 동일성 유지 |
| B8 | 실패 강등 | 렌더 실패/타임아웃/검증 불합격 시 기존 capability 기계 재사용: 컨트롤 비활성화 + **100%(원템포)로 안전 강등**. 피치를 바꾸거나 임의 속도로 재생하는 폴백 금지 |
| B9 | preflight | 기존 15초 시험 렌더를 최악 조합(+12반음, rate 0.5)으로 확장 — 시험 1회로 키·템포 capability 동시 판정 |
| B10 | 영속화 | 템플릿에 `tempoRate` 필드 추가(도메인 검증 0.5–1.0, 기존 레코드는 기본 1.0). 에디터·연습 화면 양쪽 컨트롤 (키 스테퍼와 동일 배치 패턴) |
| B11 | 기준선 | 기준 이벤트는 원곡 소스 시간 고정 불변(reference-analysis/reference-pitch 무수정). 정렬은 오직 B7의 `sourceTimeSec` 정확성으로 보장 |
| B12 | 녹음 | 녹음 경로와 결합 없음(반주는 녹음에 미포함 — 기존 계약 유지). 느린 재생 중 녹음 허용, 이어폰 권고 문구 유지 |
| B13 | i18n | 신규 문자열 전부 카탈로그 6로케일 (app.ts 한글 리터럴 0건 불변식 유지) |

## 엣지케이스

| 케이스 | 요구 동작 |
|---|---|
| rate 0.5 + shift +12 동시 (최악 메모리: 출력 ≈ 세그먼트×2) | preflight/렌더 실패 시 B8 강등. 성공 시 정상 재생 |
| 느린 재생 중 pause → resume | 소스 시간 기준 동일 지점 재개, 렌더 버퍼 오프셋 = 소스 오프셋/rate |
| 재생 중 템포 변경 후 즉시 키도 변경 | 둘 다 큐잉, 다음 회차에 동시 승격 (렌더 1회) |
| 큐된 템포가 있는 상태에서 '연습 끝내기' | 큐 폐기, 잔존 상태 없음 |
| 템포 큐 후 렌더가 다음 회차 시작 전 실패 | B8 강등 + 사용자 메시지 (기존 render-failed 경로) |
| capability 없는 기기(deviceMemory<4GB 등) | 키와 동일하게 템포 컨트롤 비활성화 (속도 변경 대신 — 개정 스펙 문구 유지) |
| 기존 템플릿(tempoRate 부재) 열기 | 1.0으로 동작, 저장 시 필드 기록 |
| rate=1.0 경로 | 무변조/키시프트 기존 동작과 바이트 단위 동일 (회귀 테스트) |

## 스펙 개정 (동시 반영)

1. `local-vocal-practice-pwa.md`: "속도 변경 금지" 문구를 "키 조절은 템포를 바꾸지 않는다. **별도의 명시적 속도 컨트롤(50–100%, 피치 유지)은 허용하되 키 조절로 표기하지 않는다.** 미지원 기기는 속도를 바꾸는 대신 두 컨트롤 모두 비활성화한다"로 개정.
2. `practice-reliability-and-ux.md` §Key-shift quality gate → "Key-shift & tempo quality gate"로 확장: 사전 렌더·1버퍼 캐시·pending·실패 강등 규칙이 템포에 동일 적용됨을 명시.
3. 실기기 체크리스트(`work/evidence/manual-device-e2e-checklist.md`)에 행 추가: rate 0.75에서 440Hz 톤 피치 오차 ±20센트 이내 + 출력 길이 = 원곡/rate ±2%.

## 비목표

- 100% 초과(빠르게 재생) — 요구 없음
- 라이브 워클릿 실시간 템포 조절(사전 렌더로 충분, 아키텍처 불변)
- 워밍업 스케일 템포(이미 BPM 컨트롤 존재 — 대상은 원곡 재생만)
- 녹음 결과물의 템포 후처리

## 수용 기준

1. `tsc --noEmit` / `vitest run` 전체 / `build` PASS, 신규 경고 0
2. 신규 단위 테스트: B5 캐시 키, B6 길이 검증 수식, B7 위치 매핑(rate 0.5·0.75, pause/resume 포함), B3 큐 승격, B8 강등, B10 레거시 기본값, rate=1 회귀 동일성
3. 로케일 매트릭스에 신규 문자열 포함, 한글 스캔 테스트 PASS
4. e2e: 느린 재생 시작 스모크 1건 (기존 :381 shifted playback 테스트 패턴)
5. adversarial-reviewer 오픈 CRITICAL/HIGH 0, plan-auditor conformance PASS
