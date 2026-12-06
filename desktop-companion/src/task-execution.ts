/**
 * Local, idempotent task-execution event reducer.
 *
 * This is an execution journal, not a planning or mastery engine. It records
 * what the student did locally until the website integration contract is live.
 */
export type TaskExecutionStatus = "open" | "partial" | "completed" | "deferred";
export type TaskExecutionEventKind =
  | "TASK_STARTED"
  | "TASK_PARTIAL"
  | "TASK_COMPLETED"
  | "TASK_REOPENED"
  | "TASK_DEFERRED";

export interface TaskExecutionEvent {
  eventId: string;
  taskId: string;
  kind: TaskExecutionEventKind;
  occurredAt: string;
  origin: "desktop" | "website";
  sessionId?: string | null;
  note?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
}

export interface TaskExecutionSnapshot {
  status: TaskExecutionStatus;
  partialNote: string | null;
  completedAt: string | null;
  deferredTo: string | null;
  appliedEventIds: string[];
}

export const EMPTY_TASK_EXECUTION: TaskExecutionSnapshot = {
  status: "open",
  partialNote: null,
  completedAt: null,
  deferredTo: null,
  appliedEventIds: [],
};

export class TaskExecutionInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskExecutionInvariantError";
  }
}

function assertDate(value: string | null | undefined, field: string): void {
  if (value == null) return;
  const parts = value.split("-").map(Number);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    parts.length === 3 &&
    new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).toISOString().slice(0, 10) === value;
  if (!valid) throw new TaskExecutionInvariantError(field + " must be a real YYYY-MM-DD date.");
}

function assertEvent(event: TaskExecutionEvent): void {
  if (!event.eventId?.trim()) throw new TaskExecutionInvariantError("eventId is required.");
  if (!event.taskId?.trim()) throw new TaskExecutionInvariantError("taskId is required.");
  if (!Number.isFinite(Date.parse(event.occurredAt))) {
    throw new TaskExecutionInvariantError("occurredAt must be a valid timestamp.");
  }
  if (event.origin !== "desktop" && event.origin !== "website") {
    throw new TaskExecutionInvariantError("origin must be desktop or website.");
  }
  assertDate(event.fromDate, "fromDate");
  assertDate(event.toDate, "toDate");
  if (event.kind === "TASK_DEFERRED" && !event.toDate) {
    throw new TaskExecutionInvariantError("A deferred task must include its new scheduled date.");
  }
  if (event.kind === "TASK_PARTIAL" && !event.note?.trim()) {
    throw new TaskExecutionInvariantError("A partial completion must include a progress note.");
  }
}

/** Apply a task event exactly once. Duplicate deliveries are no-ops. */
export function applyTaskExecutionEvent(
  current: TaskExecutionSnapshot,
  event: TaskExecutionEvent,
): TaskExecutionSnapshot {
  assertEvent(event);
  if (current.appliedEventIds.includes(event.eventId)) return current;

  const next: TaskExecutionSnapshot = {
    ...current,
    appliedEventIds: [...current.appliedEventIds, event.eventId],
  };
  switch (event.kind) {
    case "TASK_STARTED":
      // A new session is execution activity, not a reset of saved partial work.
      // Starting a deferred task means its deferral has been acted on.
      if (next.status === "deferred") {
        next.status = "open";
        next.deferredTo = null;
      }
      break;
    case "TASK_PARTIAL":
      if (next.status !== "completed") {
        next.status = "partial";
        next.partialNote = event.note!.trim();
        next.completedAt = null;
        // Progress made after a deferral supersedes the old scheduled date.
        next.deferredTo = null;
      }
      break;
    case "TASK_COMPLETED":
      next.status = "completed";
      next.completedAt = event.occurredAt;
      next.deferredTo = null;
      break;
    case "TASK_REOPENED":
      next.status = "open";
      next.completedAt = null;
      next.deferredTo = null;
      break;
    case "TASK_DEFERRED":
      if (next.status !== "completed") {
        next.status = "deferred";
        next.deferredTo = event.toDate!;
      }
      break;
  }
  return next;
}

export function makeTaskExecutionEvent(
  kind: TaskExecutionEventKind,
  taskId: string,
  fields: Omit<TaskExecutionEvent, "eventId" | "taskId" | "kind" | "occurredAt" | "origin"> & {
    occurredAt?: string;
    origin?: "desktop" | "website";
  } = {},
): TaskExecutionEvent {
  return {
    ...fields,
    eventId: globalThis.crypto.randomUUID(),
    taskId,
    kind,
    occurredAt: fields.occurredAt ?? new Date().toISOString(),
    origin: fields.origin ?? "desktop",
  };
}
