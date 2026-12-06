import test from "node:test";
import assert from "node:assert/strict";
import { adaptWebsiteTask, isNewerWebsiteSnapshot } from "../src/website-task-adapter.ts";

test("website task adapter preserves stable ID and maps existing website fields", () => {
  const task = adaptWebsiteTask({
    id: "website-task-42",
    date: "2026-12-06",
    subject: "Physics",
    kind: "Revision",
    title: "Revise Electrostatics",
    minutes: 45,
    priority: "high",
    done: false,
    notes: "Created by the adaptive planner",
    actualSeconds: 1200,
    updatedAt: "2026-12-06T09:00:00.000Z",
    recommendationReason: "Revision due today",
  }, "jee-main", "2026-12-06T10:00:00.000Z");

  assert.equal(task.id, "website-task-42");
  assert.equal(task.examId, "jee-main");
  assert.equal(task.dueDate, "2026-12-06");
  assert.equal(task.kind, "Revision");
  assert.equal(task.notes, "Created by the adaptive planner");
  assert.equal(task.recommendationReason, "Revision due today");
  assert.equal(task.origin, "website");
  assert.equal(task.syncState, "synced");
  assert.equal(task.actualSeconds, 1200);
});

test("website task adapter refuses to invent an exam profile ID", () => {
  assert.throws(() => adaptWebsiteTask({
    id: "website-task-43",
    date: "2026-12-06",
    subject: "Chemistry",
    title: "Chemical Bonding",
  }, "", "rev-1"), /exam-profile ID/);
});

test("website task adapter refuses records without stable IDs or valid dates", () => {
  assert.throws(() => adaptWebsiteTask({
    id: "", date: "2026-12-06", subject: "Physics", title: "A task",
  }, "jee-main", "rev-1"), /stable task ID/);
  assert.throws(() => adaptWebsiteTask({
    id: "task", date: "2026-02-31", subject: "Physics", title: "A task",
  }, "jee-main", "rev-1"), /YYYY-MM-DD/);
});

test("website snapshot adapter rejects stale and invalid revisions", () => {
  assert.equal(isNewerWebsiteSnapshot(null, "2026-12-06T10:00:00.000Z"), true);
  assert.equal(isNewerWebsiteSnapshot("2026-12-06T10:00:00.000Z", "2026-12-06T10:00:01.000Z"), true);
  assert.equal(isNewerWebsiteSnapshot("2026-12-06T10:00:01.000Z", "2026-12-06T10:00:00.000Z"), false);
  assert.equal(isNewerWebsiteSnapshot("2026-12-06T10:00:00.000Z", "invalid"), false);
});
