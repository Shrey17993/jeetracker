import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_TASK_EXECUTION,
  TaskExecutionInvariantError,
  applyTaskExecutionEvent,
} from "../src/task-execution.ts";

function event(kind, fields = {}) {
  return {
    eventId: `evt-${kind}-${fields.suffix || "1"}`,
    taskId: "task-1",
    kind,
    occurredAt: "2026-12-06T10:00:00.000Z",
    origin: "desktop",
    ...fields,
  };
}

test("partial completion preserves the task as open work and records progress", () => {
  const partial = event("TASK_PARTIAL", { note: "Completed 12 of 20 questions." });
  const snapshot = applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, partial);
  assert.equal(snapshot.status, "partial");
  assert.equal(snapshot.partialNote, "Completed 12 of 20 questions.");
  assert.equal(snapshot.completedAt, null);
});

test("completion is idempotent and a separate reopen is an explicit event", () => {
  const completed = event("TASK_COMPLETED");
  const once = applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, completed);
  const twice = applyTaskExecutionEvent(once, completed);
  assert.equal(twice, once);
  assert.equal(twice.status, "completed");
  assert.equal(twice.completedAt, completed.occurredAt);

  const reopened = event("TASK_REOPENED", { suffix: "reopen" });
  const next = applyTaskExecutionEvent(twice, reopened);
  assert.equal(next.status, "open");
  assert.equal(next.completedAt, null);
});

test("deferral records the new schedule and is idempotent", () => {
  const deferred = event("TASK_DEFERRED", {
    fromDate: "2026-12-06",
    toDate: "2026-12-07",
  });
  const once = applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, deferred);
  const twice = applyTaskExecutionEvent(once, deferred);
  assert.equal(twice, once);
  assert.equal(twice.status, "deferred");
  assert.equal(twice.deferredTo, "2026-12-07");
});

test("invalid partial completion and invalid deferral are rejected", () => {
  assert.throws(
    () => applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, event("TASK_PARTIAL")),
    TaskExecutionInvariantError,
  );
  assert.throws(
    () => applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, event("TASK_DEFERRED")),
    TaskExecutionInvariantError,
  );
});

test("starting a task again does not erase saved partial progress", () => {
  const partial = applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, event("TASK_PARTIAL", {
    note: "Solved 8 questions.",
  }));
  const started = applyTaskExecutionEvent(partial, event("TASK_STARTED", {
    suffix: "second-session",
  }));
  assert.equal(started.status, "partial");
  assert.equal(started.partialNote, "Solved 8 questions.");
});


test("starting a deferred task clears its old deferred date", () => {
  const deferred = applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, event("TASK_DEFERRED", {
    fromDate: "2026-12-06",
    toDate: "2026-12-07",
  }));
  const started = applyTaskExecutionEvent(deferred, event("TASK_STARTED", {
    suffix: "after-deferral",
  }));
  assert.equal(started.status, "open");
  assert.equal(started.deferredTo, null);
});

test("partial work after a deferral clears the obsolete deferred date", () => {
  const deferred = applyTaskExecutionEvent(EMPTY_TASK_EXECUTION, event("TASK_DEFERRED", {
    fromDate: "2026-12-06",
    toDate: "2026-12-07",
  }));
  const partial = applyTaskExecutionEvent(deferred, event("TASK_PARTIAL", {
    suffix: "partial-after-deferral",
    note: "Solved the first half.",
  }));
  assert.equal(partial.status, "partial");
  assert.equal(partial.partialNote, "Solved the first half.");
  assert.equal(partial.deferredTo, null);
});
