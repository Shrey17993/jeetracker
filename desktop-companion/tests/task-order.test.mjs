import test from "node:test";
import assert from "node:assert/strict";
import { selectNextScheduledTask } from "../src/task-order.ts";

test("a future-dated task does not displace work already due", () => {
  const future = { id: "tomorrow", dueDate: "2026-12-07", done: false };
  const due = { id: "today", dueDate: "2026-12-06", done: false };
  assert.equal(selectNextScheduledTask([future, due], "2026-12-06")?.id, "today");
});

test("source order is preserved among tasks already due", () => {
  const first = { id: "first", dueDate: "2026-12-05", done: false };
  const second = { id: "second", dueDate: "2026-12-06", done: false };
  assert.equal(selectNextScheduledTask([first, second], "2026-12-06")?.id, "first");
});

test("the first future task is used only when no pending task is due", () => {
  const first = { id: "first", dueDate: "2026-12-07", done: false };
  const second = { id: "second", dueDate: "2026-12-08", done: false };
  assert.equal(selectNextScheduledTask([first, second], "2026-12-06")?.id, "first");
});

test("completed tasks are skipped and an empty list returns null", () => {
  const completed = { id: "done", dueDate: "2026-12-06", done: true };
  const pending = { id: "pending", dueDate: "2026-12-06", done: false };
  assert.equal(selectNextScheduledTask([completed, pending], "2026-12-06")?.id, "pending");
  assert.equal(selectNextScheduledTask([completed], "2026-12-06"), null);
});
