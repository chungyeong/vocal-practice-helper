# Reference analysis responsiveness fix

## Reported regression

- Expected: clicking `자동 기준선 분석` immediately shows visible progress and
  leaves the editor responsive until local analysis completes.
- Actual: the application appears to stop responding after the click.
- Root-cause evidence:
  - `runReferenceAnalysis` schedules the analyzer in a promise microtask, so
    the busy DOM mutation has no guaranteed browser rendering opportunity
    before CPU work begins.
  - `mixedResampledSample` calls `AudioBuffer.getChannelData()` for every
    sampled value. A 30-second mono browser buffer performs 76,800 calls; a
    normal song therefore crosses the native buffer boundary hundreds of
    thousands of times.
- Regression criterion: the analyzer starts only after a render opportunity,
  exposes a visible accessible busy state, reads each channel view once, and
  yields after at most eight frames.

## Plan

| Task | SDD ref | Owned files | Tests | Batch |
| --- | --- | --- | --- | --- |
| Lock the busy-state and first-render contract | Behaviour 5 | `tests/ui/app.test.ts`, `tests/ui/styles.test.ts` | focused UI/style RED | 1 |
| Lock channel caching and batch bounds | Behaviour 6 | `tests/audio/reference-analysis.test.ts` | focused analyzer RED | 1 |
| Lock cancellation and existing source limits | Behaviour 5; local PWA operating limits | `tests/audio/reference-analysis.test.ts`, `tests/ui/app.test.ts`, `tests/app-runtime.test.ts` | focused cancellation/limit RED | 1 |
| Implement accessible spinner and paint-before-analysis scheduling | Behaviour 5 | `src/ui/app.ts`, `src/styles.css` | focused UI/style GREEN | 2 |
| Cache decoded channel views and tighten the default batch | Behaviour 6 | `src/audio/reference-analysis.ts` | focused analyzer GREEN | 2 |
| Abort stale local analysis and reject over-limit sources before analysis | Behaviour 5; local PWA operating limits | `src/audio/reference-analysis.ts`, `src/app-runtime.ts`, `src/ui/app.ts`, `src/main.ts` | focused cancellation/limit GREEN | 2 |
| Invalidate the cached broken shell for returning PWA clients | Release delivery | `public/sw.js`, `tests/pwa/pwa.test.ts` | service-worker cache RED/GREEN | 2 |
| Run conformance and regression gates | Behaviour 5–6 | read-only review | unit, build, E2E, diff check | 3 |
