import test from "node:test";
import assert from "node:assert/strict";
import { shouldRestoreNativeSnapshot } from "../src/workspace-recovery.ts";

test("missing or malformed browser data prefers a valid native recovery snapshot", () => {
  assert.equal(shouldRestoreNativeSnapshot(false, null, "2026-12-06T09:00:00.000Z"), true);
  assert.equal(shouldRestoreNativeSnapshot(true, "invalid", "2026-12-06T09:00:00.000Z"), true);
});

test("a strictly newer browser snapshot is retained", () => {
  assert.equal(shouldRestoreNativeSnapshot(
    true,
    "2026-12-06T10:00:00.000Z",
    "2026-12-06T09:59:59.000Z",
  ), false);
});

test("a strictly newer native snapshot is restored", () => {
  assert.equal(shouldRestoreNativeSnapshot(
    true,
    "2026-12-06T09:00:00.000Z",
    "2026-12-06T10:00:00.000Z",
  ), true);
});

test("an invalid native timestamp cannot overwrite valid browser data", () => {
  assert.equal(shouldRestoreNativeSnapshot(
    true,
    "2026-12-06T10:00:00.000Z",
    "invalid",
  ), false);
});
