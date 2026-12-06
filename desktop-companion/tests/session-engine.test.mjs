import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_SESSION,
  SessionInvariantError,
  applySessionEvent,
  getDisplayedElapsedMs,
  getSessionDailyAllocations,
  makeSessionEvent,
} from "../src/session-engine.ts";

const at = (seconds) => new Date(Date.UTC(2026, 11, 6, 10, 0, seconds)).toISOString();
const event = (kind, sequence, extra = {}) => ({
  eventId: `event-${sequence}-${kind}`,
  sessionId: "session-1",
  sequence,
  kind,
  occurredAt: at(sequence),
  ...extra,
});

test("a complete start/pause/resume/stop cycle excludes paused time", () => {
  let state = applySessionEvent(EMPTY_SESSION, event("START", 1, {
    subject: "Physics", examId: "jee-main", taskId: "task-1",
  }));
  state = applySessionEvent(state, event("PAUSE", 2, { elapsedMs: 25 * 60_000 }));
  assert.equal(state.status, "paused");
  assert.equal(state.elapsedMs, 25 * 60_000);

  state = applySessionEvent(state, event("RESUME", 3));
  state = applySessionEvent(state, event("STOP", 4, { elapsedMs: 42 * 60_000 }));

  assert.equal(state.status, "stopped");
  assert.equal(state.elapsedMs, 42 * 60_000);
  assert.equal(state.subject, "Physics");
  assert.equal(state.taskId, "task-1");
});

test("duplicate event delivery is idempotent", () => {
  const start = event("START", 1, { subject: "Chemistry" });
  const once = applySessionEvent(EMPTY_SESSION, start);
  const twice = applySessionEvent(once, start);
  assert.equal(twice, once);
  assert.equal(twice.sequence, 1);
});

test("stale sequences and backwards duration are rejected", () => {
  const state = applySessionEvent(EMPTY_SESSION, event("START", 1, { subject: "Maths" }));
  assert.throws(
    () => applySessionEvent(state, event("PAUSE", 3, { elapsedMs: 60_000 })),
    SessionInvariantError,
  );
  assert.throws(
    () => applySessionEvent(state, event("PAUSE", 2, { elapsedMs: -1 })),
    SessionInvariantError,
  );
});

test("wall-clock changes do not affect duration accounting", () => {
  let state = applySessionEvent(EMPTY_SESSION, event("START", 1, {
    subject: "Physics", occurredAt: "2026-12-06T10:00:00.000Z",
  }));
  state = applySessionEvent(state, event("PAUSE", 2, {
    // Deliberately earlier wall-clock timestamp. Duration remains native-monotonic.
    occurredAt: "2026-12-06T09:50:00.000Z",
    elapsedMs: 12 * 60_000,
  }));
  assert.equal(state.elapsedMs, 12 * 60_000);
});

test("interrupted sessions are paused and require explicit resume", () => {
  let state = applySessionEvent(EMPTY_SESSION, event("START", 1, { subject: "Physics" }));
  state = applySessionEvent(state, event("INTERRUPT", 2, {
    elapsedMs: 7 * 60_000, reason: "computer-locked",
  }));
  assert.equal(state.status, "interrupted");
  assert.equal(getDisplayedElapsedMs(state, 99_000), 7 * 60_000);
  state = applySessionEvent(state, event("RESUME", 3));
  assert.equal(state.status, "running");
});

test("manual correction requires a reason and cannot run during focus", () => {
  let state = applySessionEvent(EMPTY_SESSION, event("START", 1, { subject: "Chemistry" }));
  assert.throws(
    () => applySessionEvent(state, event("ADJUST", 2, { elapsedMs: 5_000, reason: "correction" })),
    SessionInvariantError,
  );
  state = applySessionEvent(state, event("PAUSE", 2, { elapsedMs: 5_000 }));
  assert.throws(
    () => applySessionEvent(state, event("ADJUST", 3, { elapsedMs: 10_000 })),
    SessionInvariantError,
  );
  state = applySessionEvent(state, event("ADJUST", 3, {
    elapsedMs: 10_000, reason: "Student corrected an interrupted session.",
  }));
  assert.equal(state.elapsedMs, 10_000);
  state = applySessionEvent(state, event("ADJUST", 4, {
    elapsedMs: 3_000, reason: "Removed a mistakenly counted break.",
  }));
  assert.equal(state.elapsedMs, 3_000);
});

test("a second active session cannot be started", () => {
  const state = applySessionEvent(EMPTY_SESSION, event("START", 1, { subject: "Physics" }));
  assert.throws(
    () => applySessionEvent(state, {
      ...event("START", 1, { subject: "Maths" }), sessionId: "session-2", eventId: "event-session-2-start",
    }),
    SessionInvariantError,
  );
});

test("duplicate start delivery is idempotent but a distinct concurrent start is rejected", () => {
  const first = event("START", 1, { subject: "Physics" });
  const state = applySessionEvent(EMPTY_SESSION, first);
  assert.equal(applySessionEvent(state, first), state);
  assert.throws(
    () => applySessionEvent(state, {
      ...event("START", 1, { subject: "Maths" }),
      sessionId: "session-2",
      eventId: "event-session-2-start",
    }),
    SessionInvariantError,
  );
});

test("session time is split across local dates while paused time is excluded", () => {
  const start = {
    ...event("START", 1, { subject: "Physics" }),
    occurredAt: "2026-12-06T18:27:00.000Z",
    localDate: "2026-12-06",
    utcOffsetMinutes: 330,
  };
  const pause = {
    ...event("PAUSE", 2, { elapsedMs: 120_000 }),
    occurredAt: "2026-12-06T18:29:00.000Z",
    localDate: "2026-12-06",
    utcOffsetMinutes: 330,
  };
  const resume = {
    ...event("RESUME", 3),
    occurredAt: "2026-12-06T18:29:30.000Z",
    localDate: "2026-12-06",
    utcOffsetMinutes: 330,
  };
  const stop = {
    ...event("STOP", 4, { elapsedMs: 240_000 }),
    occurredAt: "2026-12-06T18:31:30.000Z",
    localDate: "2026-12-07",
    utcOffsetMinutes: 330,
  };

  const allocations = getSessionDailyAllocations([start, pause, resume, stop]);
  assert.equal(allocations["2026-12-06"], 150);
  assert.equal(allocations["2026-12-07"], 90);
  assert.equal(Object.values(allocations).reduce((sum, seconds) => sum + seconds, 0), 240);
});

test("date allocation falls back to the recorded ending date after a wall-clock discontinuity", () => {
  const start = {
    ...event("START", 1, { subject: "Chemistry" }),
    occurredAt: "2026-12-06T10:00:00.000Z",
    localDate: "2026-12-06", utcOffsetMinutes: 0,
  };
  const checkpoint = {
    ...event("CHECKPOINT", 2, { elapsedMs: 5 * 60_000 }),
    occurredAt: "2026-12-06T09:50:00.000Z",
    localDate: "2026-12-06", utcOffsetMinutes: 0,
  };
  const stop = {
    ...event("STOP", 3, { elapsedMs: 8 * 60_000 }),
    occurredAt: "2026-12-07T00:05:00.000Z",
    localDate: "2026-12-07", utcOffsetMinutes: 0,
  };
  const allocations = getSessionDailyAllocations([start, checkpoint, stop]);
  assert.equal(allocations["2026-12-06"], 300);
  assert.equal(allocations["2026-12-07"], 180);
});

test("the idle-threshold guard removes checkpointed inactive time without permitting arbitrary rollback", () => {
  const start = {
    ...event("START", 1, { subject: "Maths" }),
    occurredAt: "2026-12-06T10:00:00.000Z", localDate: "2026-12-06", utcOffsetMinutes: 0,
  };
  const activeCheckpoint = {
    ...event("CHECKPOINT", 2, { elapsedMs: 5 * 60_000 }),
    occurredAt: "2026-12-06T10:05:00.000Z", localDate: "2026-12-06", utcOffsetMinutes: 0,
  };
  const idleCheckpoint = {
    ...event("CHECKPOINT", 3, { elapsedMs: 9 * 60_000 + 45_000 }),
    occurredAt: "2026-12-06T10:09:45.000Z", localDate: "2026-12-06", utcOffsetMinutes: 0,
  };
  const idleInterrupt = {
    ...event("INTERRUPT", 4, { elapsedMs: 5 * 60_000, reason: "idle-threshold" }),
    occurredAt: "2026-12-06T10:10:00.000Z", localDate: "2026-12-06", utcOffsetMinutes: 0,
  };

  let state = applySessionEvent(EMPTY_SESSION, start);
  state = applySessionEvent(state, activeCheckpoint);
  state = applySessionEvent(state, idleCheckpoint);
  state = applySessionEvent(state, idleInterrupt);
  assert.equal(state.status, "interrupted");
  assert.equal(state.elapsedMs, 5 * 60_000);
  const allocations = getSessionDailyAllocations([start, activeCheckpoint, idleCheckpoint, idleInterrupt]);
  assert.equal(allocations["2026-12-06"], 300);

  assert.throws(
    () => applySessionEvent(
      { ...state, status: "running" },
      { ...event("INTERRUPT", 5, { elapsedMs: 1_000, reason: "manual" }), sessionId: "session-1" },
    ),
    SessionInvariantError,
  );
});

test("Asia/Kolkata local-date allocation uses the recorded UTC offset", () => {
  const start = {
    ...event("START", 1, { subject: "Physics" }),
    occurredAt: "2026-12-06T18:27:00.000Z",
    localDate: "2026-12-06",
    utcOffsetMinutes: 330,
  };
  const stop = {
    ...event("STOP", 2, { elapsedMs: 240_000 }),
    occurredAt: "2026-12-06T18:31:00.000Z",
    localDate: "2026-12-07",
    utcOffsetMinutes: 330,
  };
  const allocations = getSessionDailyAllocations([start, stop]);
  assert.equal(allocations["2026-12-06"], 180);
  assert.equal(allocations["2026-12-07"], 60);
});

test("local-date allocation rejects impossible UTC offsets", () => {
  const start = event("START", 1, { subject: "Physics", utcOffsetMinutes: 900 });
  assert.throws(() => applySessionEvent(EMPTY_SESSION, start), SessionInvariantError);
});

test("session events retain their origin for unified website analytics", () => {
  const desktopEvent = makeSessionEvent("START", "session-origin-desktop", 1);
  const websiteEvent = makeSessionEvent("START", "session-origin-website", 1, {
    origin: "website",
  });
  assert.equal(desktopEvent.origin, "desktop");
  assert.equal(websiteEvent.origin, "website");
});
