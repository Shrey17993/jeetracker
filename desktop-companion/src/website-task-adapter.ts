/**
 * Adapter for the website's existing task object. It preserves the website
 * task ID and native field names; it does not rank, plan, or infer mastery.
 *
 * examProfileId is intentionally required because the website's current
 * task records do not themselves carry an exam-profile identifier.
 */
export interface WebsiteTaskRecord {
  id: string | number;
  date: string;
  subject: string;
  kind?: string;
  title: string;
  minutes?: number;
  priority?: string;
  done?: boolean;
  notes?: string;
  actualSeconds?: number;
  updatedAt?: string;
  recommendationReason?: string;
}

export interface DesktopTaskRecord {
  id: string;
  examId: string;
  title: string;
  subject: string;
  chapter: string;
  dueDate: string;
  minutes: number;
  priority: "urgent" | "high" | "normal" | "low";
  done: boolean;
  createdAt: string;
  updatedAt: string;
  syncState: "synced";
  execution: {
    status: "open" | "partial" | "completed" | "deferred";
    partialNote: string | null;
    completedAt: string | null;
    deferredTo: string | null;
    appliedEventIds: string[];
  };
  origin: "website";
  kind?: string;
  notes?: string;
  recommendationReason?: string;
  actualSeconds?: number;
  sourceRevision?: string;
}

function normalisePriority(value: unknown): DesktopTaskRecord["priority"] {
  const priority = String(value || "normal").toLowerCase();
  return ["urgent", "high", "normal", "low"].includes(priority)
    ? priority as DesktopTaskRecord["priority"]
    : "normal";
}

export function adaptWebsiteTask(
  raw: WebsiteTaskRecord,
  examProfileId: string,
  snapshotRevision: string,
): DesktopTaskRecord {
  if (!examProfileId.trim()) {
    throw new Error("A verified exam-profile ID is required before importing a website task.");
  }
  if (raw.id === undefined || raw.id === null || String(raw.id).trim() === "") {
    throw new Error("The website task is missing its stable task ID.");
  }
  if (!raw.title?.trim() || !raw.subject?.trim()) {
    throw new Error("The website task must include a title and subject.");
  }
  const dateParts = String(raw.date || "").split("-").map(Number);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || "")) &&
    dateParts.length === 3 &&
    new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])).toISOString().slice(0, 10) === raw.date;
  if (!validDate) {
    throw new Error("The website task date must use a real YYYY-MM-DD calendar date.");
  }

  const completed = raw.done === true;
  return {
    id: String(raw.id),
    examId: examProfileId,
    title: raw.title,
    subject: raw.subject,
    chapter: "",
    dueDate: raw.date,
    minutes: Math.max(0, Math.min(1440, Number(raw.minutes) || 0)),
    priority: normalisePriority(raw.priority),
    done: completed,
    createdAt: raw.updatedAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
    syncState: "synced",
    execution: {
      status: completed ? "completed" : "open",
      partialNote: null,
      completedAt: null,
      deferredTo: null,
      appliedEventIds: [],
    },
    origin: "website",
    ...(raw.kind ? { kind: raw.kind } : {}),
    ...(raw.notes ? { notes: raw.notes } : {}),
    ...(raw.recommendationReason ? { recommendationReason: raw.recommendationReason } : {}),
    ...(Number.isFinite(Number(raw.actualSeconds)) ? { actualSeconds: Math.max(0, Number(raw.actualSeconds)) } : {}),
    sourceRevision: snapshotRevision,
  };
}

/**
 * Cloud backup updated_at is the authoritative snapshot revision used by the
 * website's optimistic-lock flow. Never replace a newer cached snapshot with
 * an older or unparsable revision.
 */
export function isNewerWebsiteSnapshot(
  currentRevision: string | null,
  incomingRevision: string,
): boolean {
  const incoming = Date.parse(incomingRevision);
  if (!Number.isFinite(incoming)) return false;
  if (currentRevision === null) return true;
  const current = Date.parse(currentRevision);
  if (!Number.isFinite(current)) return false;
  return incoming > current;
}
