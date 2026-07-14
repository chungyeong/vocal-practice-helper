# iOS WebKit Source Persistence Implementation Plan

> **For agentic workers:** execute the steps inline with RED → GREEN checks.

**Goal:** Save local source audio in a WebKit-compatible IndexedDB representation.

**Architecture:** Persist a source file's bytes as an `ArrayBuffer` plus MIME type; rebuild a `Blob` at the storage boundary. Read legacy direct-Blob records unchanged.

**Tech Stack:** TypeScript, IndexedDB, Vitest/fake-indexeddb, Playwright WebKit.

---

### Task 1: Define the compatibility contract

**Files:**

- Modify: `specs/practice-reliability-and-ux.md`
- Create: `work/ios-webkit-storage-plan.md`

- [x] Record source-byte persistence, legacy Blob read compatibility, and WebKit acceptance criteria.

### Task 2: Add the storage regression

**Files:**

- Modify: `tests/storage/local-store.test.ts`

- [ ] Write a test that saves a local source, inspects its record, expects `ArrayBuffer` bytes and no direct Blob, then verifies `getSourceBlob` returns the original bytes and MIME type.
- [ ] Run `npx vitest run tests/storage/local-store.test.ts` and observe failure against the existing Blob representation.

### Task 3: Store source bytes and retain legacy reads

**Files:**

- Modify: `src/storage/local-store.ts`

- [ ] Convert the selected source to `ArrayBuffer` before opening the write transaction.
- [ ] Reconstruct a Blob from new byte records and return legacy Blob records unchanged.
- [ ] Run the focused storage tests until green.

### Task 4: Verify the browser boundary

**Files:**

- Test: `work/evidence/playwright-media-smoke.spec.mjs`

- [ ] Run the manual-reference flow in Playwright WebKit and confirm it reaches Practice with the reference legend.
- [ ] Run the Chromium suite, TypeScript check, production build, and existing E2E suite.
