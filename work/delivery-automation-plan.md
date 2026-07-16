# Delivery automation plan

Status: complete — 2026-07-16

| Batch | SDD reference | Owned files | RED evidence | Completion check |
| --- | --- | --- | --- | --- |
| 1 | Workflow contract | `tests/ci/delivery-workflow.test.ts` | Missing workflow/script assertions fail | Tests describe all four delivery paths |
| 2 | Workflow + deployment path | `.gitea/workflows/delivery.yml`, `scripts/deploy-static-preview.sh` | Batch 1 | Workflow and script satisfy the contract without remote side effects on push |
| 3 | Maintainer hand-off | `README.md` | Documentation assertions if needed | Prerequisites and manual dispatch inputs are actionable |
| 4 | Gate | all changed scope | full suite + production build | No workflow contract or application regression |

The macOS/iOS runner and SSH preview host are external infrastructure. The
repository can configure and validate their contract, but cannot fabricate an
iOS runner, a deployment secret, a signed IPA, or a hosted URL.

## Gate evidence

- RED: `tests/ci/delivery-workflow.test.ts` initially failed because the
  workflow file did not exist.
- GREEN: the workflow contract has seven focused tests, including absent-secret,
  unsafe-path, manual-only dispatch, artifact, and immutable-action checks.
- Verification: 30 test files / 238 tests, production web build, and six
  Playwright checks passed locally; the deployment script passes `bash -n` and
  `git diff --check`.
- Audit: the web job has no secrets and cannot deploy; the only secret-consuming
  job is manual-only and uses `StrictHostKeyChecking=yes`. Android remains a
  Debug APK and iOS remains an unsigned Simulator bundle by design.
