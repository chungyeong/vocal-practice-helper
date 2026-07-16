# Automatic local reference analysis — implementation plan

Status: implementation complete; Android native verification awaits JDK 21

1. Complete — extend persisted reference events with origin, confidence, and
   explicit gaps while retaining legacy manual templates.
2. Complete — add a pure, bounded local dominant-pitch analyzer with
   synthetic-tone and silence regression tests.
3. Complete — expose the analyzer through `LocalAudioEngine` and an explicit
   source-editor action with progress/error state. Replace only old analysis
   events and block saving while analysis is active.
4. Complete — render gaps in the source lane and practice reference line; label
   automatic and manual reference data accurately in every supported locale.
5. Complete — focused RED/GREEN tests, all 254 unit tests, production build,
   Playwright browser E2E, and iOS simulator compilation pass without
   controlling the existing development server. Android compile is blocked by
   the host having only JDK 17 while the checked-in Capacitor/AGP setup requires
   JDK 21 (`invalid source release: 21`).
