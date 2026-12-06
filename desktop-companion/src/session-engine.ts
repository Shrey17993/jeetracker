/**
 * Canonical, transport-independent study-session contract for Exam Tracker Desktop.
 *
 * Duration is accumulated from a monotonic clock supplied by the native runtime.
 * Wall-clock timestamps are metadata only; they are never subtracted to produce
 * study duration. Persist every event before attempting a network sync.
 */

export type SessionStatus = "idle" | "running" | "paused" | "interrupted" | "stopped";
export type SessionEventKind =
  | "START"
  | "PAUSE"
  | "RESUME"
  | "CHECKPOINT"
  | "STOP"
  | "INTERRUPT"
  | "ADJUST";

export interface SessionEvent {
  /** Globally unique idempotency key generated once and retained across retries. */
  eventId: string;
  /** One id per focus session. */
  sessionId: string;
  /** Strictly increasing within a session, starting at 1. */
  sequence: number;
  kind: SessionEventKind;
  /** UTC ISO timestamp for audit/display only, not elapsed-time arithmetic. */
  occurredAt: string;
  /** Accumulated active milliseconds, measured by a monotonic clock. */
  elapsedMs?: number;
  examId?: string | null;
  taskId?: string | null;
  subject?: string | null;
  label?: string | null;
  reason?: string | null;
}

export interface SessionSnapshot {
  sessionId: string | null;
  status: SessionStatus;
  sequence: number;
  elapsedMs: number;
  startedAt: string | null;
  lastEventAt: string | null;
  pausedAt: string | null;
  stoppedAt: string | null;
  examId: string | null;
  taskId: string | null;
  subject: string | null;
  label: string;
  interruptionReason: string | null;
  /** Persisted with the snapshot so retries are harmless after a restart. */
  appliedEventIds: string[];
}

export const EMPTY_SESSION: SessionSnapshot = {
  sessionId: null,
  status: "idle",
  sequence: 0,
  elapsedMs: 0,
  startedAt: null,
  lastEventAt: null,
  pausedAt: null,
  stoppedAt: null,
  examId: null,
  taskId: null,
  subject: null,
  label: "Focus session",
  interruptionReason: null,
  appliedEventIds: [],
};

export class SessionInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionInvariantError";
  }
}

function assertValidEvent(event: SessionEvent): void {
  if (!event.eventId.trim()) throw new SessionInvariantError("eventId is required.");
  if (!event.sessionId.trim()) throw new SessionInvariantError("sessionId is required.");
  if (!Number.isSafeInteger(event.sequence) || event.sequence < 1) {
    throw new SessionInvariantError("sequence must be a positive safe integer.");
  }
  if (!Number.isFinite(Date.parse(event.occurredAt))) {
    throw new SessionInvariantError("occurredAt must be a valid timestamp.");
  }
  if (event.elapsedMs !== undefined &&
      (!Number.isSafeInteger(event.elapsedMs) || event.elapsedMs < 0)) {
    throw new SessionInvariantError("elapsedMs must be a non-negative safe integer.");
  }
}

function elapsedAtLeast(event: SessionEvent, current: number): number {
  if (event.elapsedMs === undefined) {
    throw new SessionInvariantError(`${event.kind} requires a monotonic elapsedMs checkpoint.`);
  }
  if (event.elapsedMs < current) {
    throw new SessionInvariantError("Elapsed study time cannot move backwards.");
  }
  return event.elapsedMs;
}

/**
 * Deterministic event reducer. It does not mutate the supplied snapshot.
 * The transport/database layer must additionally enforce uniqueness on eventId.
 */
export function applySessionEvent(
  current: SessionSnapshot,
  event: SessionEvent,
): SessionSnapshot {
  assertValidEvent(event);

  if (current.appliedEventIds.includes(event.eventId)) return current;

  if (event.kind === "START") {
    if (current.status !== "idle" && current.status !== "stopped") {
      throw new SessionInvariantError("Stop the current session before starting another.");
    }
    if (event.sequence !== 1) {
      throw new SessionInvariantError("A new session must start at sequence 1.");
    }
    if (!event.subject?.trim()) {
      throw new SessionInvariantError("A session must have a subject.");
    }

    return {
      sessionId: event.sessionId,
      status: "running",
      sequence: 1,
      elapsedMs: 0,
      startedAt: event.occurredAt,
      lastEventAt: event.occurredAt,
      pausedAt: null,
      stoppedAt: null,
      examId: event.examId ?? null,
      taskId: event.taskId ?? null,
      subject: event.subject.trim(),
      label: event.label?.trim() || "Focus session",
      interruptionReason: null,
      appliedEventIds: [event.eventId],
    };
  }

  if (!current.sessionId || current.sessionId !== event.sessionId) {
    throw new SessionInvariantError("Event belongs to a different or inactive session.");
  }
  if (event.sequence !== current.sequence + 1) {
    throw new SessionInvariantError("Session event sequence is stale or has a gap.");
  }

  const common = {
    ...current,
    sequence: event.sequence,
    lastEventAt: event.occurredAt,
    appliedEventIds: [...current.appliedEventIds, event.eventId],
  };

  switch (event.kind) {
    case "PAUSE":
      if (current.status !== "running") {
        throw new SessionInvariantError("Only a running session can be paused.");
      }
      return {
        ...common,
        status: "paused",
        elapsedMs: elapsedAtLeast(event, current.elapsedMs),
        pausedAt: event.occurredAt,
        interruptionReason: null,
      };

    case "RESUME":
      if (current.status !== "paused" && current.status !== "interrupted") {
        throw new SessionInvariantError("Only a paused or interrupted session can resume.");
      }
      if (event.elapsedMs !== undefined && event.elapsedMs < current.elapsedMs) {
        throw new SessionInvariantError("Elapsed study time cannot move backwards.");
      }
      return {
        ...common,
        status: "running",
        elapsedMs: event.elapsedMs ?? current.elapsedMs,
        pausedAt: null,
        stoppedAt: null,
        interruptionReason: null,
      };

    case "CHECKPOINT":
      if (current.status !== "running") {
        throw new SessionInvariantError("Only a running session can be checkpointed.");
      }
      return { ...common, elapsedMs: elapsedAtLeast(event, current.elapsedMs) };

    case "STOP": {
      if (current.status === "stopped" || current.status === "idle") {
        throw new SessionInvariantError("This session is already stopped.");
      }
      const finalElapsed = current.status === "running"
        ? elapsedAtLeast(event, current.elapsedMs)
        : (event.elapsedMs === undefined
          ? current.elapsedMs
          : elapsedAtLeast(event, current.elapsedMs));
      return {
        ...common,
        status: "stopped",
        elapsedMs: finalElapsed,
        stoppedAt: event.occurredAt,
        pausedAt: null,
      };
    }

    case "INTERRUPT":
      if (current.status !== "running") {
        throw new SessionInvariantError("Only a running session can be interrupted.");
      }
      if (!event.reason?.trim()) {
        throw new SessionInvariantError("An interruption must include a reason.");
      }
      return {
        ...common,
        status: "interrupted",
        elapsedMs: elapsedAtLeast(event, current.elapsedMs),
        pausedAt: event.occurredAt,
        interruptionReason: event.reason.trim(),
      };

    case "ADJUST":
      if (current.status === "running") {
        throw new SessionInvariantError("Pause a running session before correcting its time.");
      }
      if (!event.reason?.trim()) {
        throw new SessionInvariantError("A manual time correction must include an audit reason.");
      }
      if (event.elapsedMs === undefined) {
        throw new SessionInvariantError("A manual time correction must include the corrected duration.");
      }
      // ADJUST is the one deliberate exception to monotonic accumulation:
      // the student is correcting an audited historical value, not adding time.
      return {
        ...common,
        elapsedMs: event.elapsedMs,
      };

    default: {
      const exhaustive: never = event.kind;
      throw new SessionInvariantError(`Unsupported event: ${String(exhaustive)}`);
    }
  }
}

/**
 * The native layer passes liveMonotonicDeltaMs from Instant/performance.now.
 * Never calculate productive time using Date.now() - startedAt.
 */
export function getDisplayedElapsedMs(
  session: SessionSnapshot,
  liveMonotonicDeltaMs = 0,
): number {
  const live = session.status === "running"
    ? Math.max(0, Math.floor(liveMonotonicDeltaMs))
    : 0;
  return Math.max(0, session.elapsedMs + live);
}

export function makeSessionEvent(
  kind: SessionEventKind,
  sessionId: string,
  sequence: number,
  fields: Omit<SessionEvent, "eventId" | "sessionId" | "sequence" | "kind" | "occurredAt"> & {
    occurredAt?: string;
  } = {},
): SessionEvent {
  return {
    ...fields,
    eventId: globalThis.crypto.randomUUID(),
    sessionId,
    sequence,
    kind,
    occurredAt: fields.occurredAt ?? new Date().toISOString(),
  };
}
