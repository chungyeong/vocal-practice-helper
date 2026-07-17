# Whole-session pitch range — mini-spec

Goal: show the user's full current-practice vocal range below the live chart.
Behaviour: retain voiced low/high notes for the active practice session while the chart retains only its 10-second window.
Edges: silence does not affect the range; entering a new practice session resets it.
Acceptance: a low/high note older than ten seconds still appears in the range summary.
Non-goal: change the graph window, persisted recording range, or reference baseline.
