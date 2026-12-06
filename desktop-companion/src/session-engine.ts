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
  /** Origin is used for unified usage analytics; no unrelated computer activity is collected. */
  origin?: "desktop" | "website";
  /** Local calendar date captured when the event is created. */
  localDate?: string;
  /** Minutes east of UTC at event creation (India Standard Time = +330). */
  utcOffsetMinutes?: number;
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
  if (event.localDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(event.localDate)) {
    throw new SessionInvariantError("localDate must use YYYY-MM-DD.");
  }
  if (event.utcOffsetMinutes !== undefined &&
      (!Number.isSafeInteger(event.utcOffsetMinutes) ||
       event.utcOffsetMinutes < -14 * 60 || event.utcOffsetMinutes > 14 * 60)) {
    throw new SessionInvariantError("utcOffsetMinutes must be an integer between -840 and 840.");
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
      if (event.elapsedMs === undefined) {
        throw new SessionInvariantError("An interruption must include a monotonic elapsed checkpoint.");
      }
      if (event.elapsedMs < current.elapsedMs && event.reason !== "idle-threshold") {
        throw new SessionInvariantError("Only the explicit idle-threshold guard may subtract idle time automatically.");
      }
      return {
        ...common,
        status: "interrupted",
        elapsedMs: event.elapsedMs,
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

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function eventUtcOffset(event: SessionEvent): number {
  return event.utcOffsetMinutes ?? -new Date(event.occurredAt).getTimezoneOffset();
}

function eventLocalDate(event: SessionEvent): string {
  const localTimestamp = Date.parse(event.occurredAt) + eventUtcOffset(event) * 60_000;
  return event.localDate || localDateKey(new Date(localTimestamp));
}

/**
 * Allocate active milliseconds to local calendar dates. Session duration is
 * always derived from monotonic elapsed checkpoints. Wall timestamps are used
 * only to apportion a checkpoint interval across a midnight boundary.
 *
 * Each event captures localDate when written, so changing timezone later does
 * not relabel historical events. If a wall-clock discontinuity makes the
 * interval ambiguous, credit the interval to the date captured by its ending
 * event rather than inventing a split.
 */
export function getSessionDailyAllocations(events: SessionEvent[]): Record<string, number> {
  const ordered = [...events].sort((a, b) => a.sequence - b.sequence);
  const allocationsMs: Record<string, number> = {};
  let running = false;
  let activeSince: SessionEvent | null = null;
  let elapsedAtBoundary = 0;
  let startedDate = "";

  const add = (date: string, milliseconds: number): void => {
    if (!date || milliseconds <= 0) return;
    allocationsMs[date] = (allocationsMs[date] || 0) + milliseconds;
  };

  const allocateInterval = (from: SessionEvent, to: SessionEvent, deltaMs: number): void => {
    if (deltaMs <= 0) return;
    const fromDate = eventLocalDate(from);
    const toDate = eventLocalDate(to);
    if (fromDate === toDate) {
      add(fromDate, deltaMs);
      return;
    }

    const startMs = Date.parse(from.occurredAt);
    const endMs = Date.parse(to.occurredAt);
    const wallMs = endMs - startMs;
    const fromOffset = eventUtcOffset(from);
    const toOffset = eventUtcOffset(to);
    const startLocalMs = startMs + fromOffset * 60_000;
    const endLocalMs = endMs + toOffset * 60_000;
    const startDateMatches = localDateKey(new Date(startLocalMs)) === fromDate;
    const endDateMatches = localDateKey(new Date(endLocalMs)) === toDate;

    // A timezone change during the active segment makes an exact split
    // ambiguous. Preserve the interval against its ending event's local date.
    if (!Number.isFinite(wallMs) || wallMs <= 0 || wallMs > 6 * 60 * 60 * 1000 ||
        fromOffset !== toOffset || !startDateMatches || !endDateMatches) {
      add(toDate, deltaMs);
      return;
    }

    let cursor = startMs;
    let remaining = deltaMs;
    while (cursor < endMs && remaining > 0) {
      const currentLocal = new Date(cursor + fromOffset * 60_000);
      const nextLocalMidnight = Date.UTC(
        currentLocal.getUTCFullYear(),
        currentLocal.getUTCMonth(),
        currentLocal.getUTCDate() + 1,
        0, 0, 0, 0,
      );
      const nextMidnightUtc = nextLocalMidnight - fromOffset * 60_000;
      const boundary = Math.min(endMs, nextMidnightUtc);
      const ratio = (boundary - cursor) / wallMs;
      const piece = boundary >= endMs ? remaining : Math.min(remaining, Math.round(deltaMs * ratio));
      add(localDateKey(currentLocal), piece);
      remaining -= piece;
      cursor = boundary;
      if (boundary === endMs) break;
    }
    if (remaining > 0) add(toDate, remaining);
  };

  for (const event of ordered) {
    if (event.kind === "START") {
      running = true;
      activeSince = event;
      elapsedAtBoundary = 0;
      startedDate = eventLocalDate(event);
      continue;
    }
    if (!startedDate) startedDate = eventLocalDate(event);

    if (event.kind === "RESUME") {
      running = true;
      activeSince = event;
      continue;
    }

    if (event.kind === "PAUSE" || event.kind === "CHECKPOINT" ||
        event.kind === "STOP" || event.kind === "INTERRUPT") {
      if (running && activeSince) {
        const nextElapsed = event.elapsedMs ?? elapsedAtBoundary;
        if (nextElapsed >= elapsedAtBoundary) {
          allocateInterval(activeSince, event, nextElapsed - elapsedAtBoundary);
        } else if (event.kind === "INTERRUPT") {
          // Explicit idle-threshold interruption can remove time already
          // checkpointed during the inactivity window. Subtract newest days first.
          let remaining = elapsedAtBoundary - nextElapsed;
          for (const date of Object.keys(allocationsMs).sort().reverse()) {
            const removed = Math.min(allocationsMs[date], remaining);
            allocationsMs[date] -= removed;
            remaining -= removed;
            if (remaining <= 0) break;
          }
        }
        elapsedAtBoundary = nextElapsed;
      }
      if (event.kind === "CHECKPOINT") {
        running = true;
        activeSince = event;
      } else {
        running = false;
        activeSince = null;
      }
      continue;
    }

    if (event.kind === "ADJUST" && event.elapsedMs !== undefined) {
      const previousTotal = elapsedAtBoundary;
      const difference = event.elapsedMs - previousTotal;
      if (difference > 0) {
        add(startedDate || eventLocalDate(event), difference);
      } else if (difference < 0) {
        let toRemove = -difference;
        const dates = Object.keys(allocationsMs).sort().reverse();
        for (const date of dates) {
          const removed = Math.min(allocationsMs[date], toRemove);
          allocationsMs[date] -= removed;
          toRemove -= removed;
          if (toRemove <= 0) break;
        }
      }
      elapsedAtBoundary = event.elapsedMs;
    }
  }

  return Object.fromEntries(
    Object.entries(allocationsMs)
      .map(([date, ms]) => [date, Math.max(0, Math.floor(ms / 1000))])
      .filter(([, seconds]) => Number(seconds) > 0),
  );
}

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
    origin?: "desktop" | "website";
  } = {},
): SessionEvent {
  const now = fields.occurredAt ?? new Date().toISOString();
  const utcOffsetMinutes = fields.utcOffsetMinutes ?? -new Date(now).getTimezoneOffset();
  const localDate = fields.localDate ??
    localDateKey(new Date(Date.parse(now) + utcOffsetMinutes * 60_000));
  return {
    ...fields,
    origin: fields.origin ?? "desktop",
    localDate,
    utcOffsetMinutes,
    eventId: globalThis.crypto.randomUUID(),
    sessionId,
    sequence,
    kind,
    occurredAt: now,
  };
}
