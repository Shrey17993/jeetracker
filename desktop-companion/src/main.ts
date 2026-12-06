import { shouldRestoreNativeSnapshot } from "./workspace-recovery";
import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
  onAction,
} from "@tauri-apps/plugin-notification";
import {
  EMPTY_TASK_EXECUTION,
  applyTaskExecutionEvent,
  makeTaskExecutionEvent,
  type TaskExecutionEvent,
  type TaskExecutionSnapshot,
} from "./task-execution";
import {
  EMPTY_SESSION,
  applySessionEvent,
  getDisplayedElapsedMs,
  getSessionDailyAllocations,
  makeSessionEvent,
  type SessionEvent,
  type SessionSnapshot,
} from "./session-engine";
import { selectNextScheduledTask } from "./task-order";

type Exam = {
  id: string; name: string; date: string; nextTestName: string; nextTestDate: string; custom?: boolean;
};
type Task = {
  id: string; examId: string; title: string; subject: string; chapter: string;
  dueDate: string; minutes: number; priority: "urgent" | "high" | "normal" | "low";
  done: boolean; createdAt: string; updatedAt: string; syncState: "pending" | "synced";
  execution?: TaskExecutionSnapshot; origin?: "desktop" | "website";
  kind?: string; notes?: string; recommendationReason?: string;
  actualSeconds?: number;
};
type Note = {
  id: string; examId: string; taskId: string | null; chapter: string;
  content: string; createdAt: string; updatedAt: string;
};
type StudyLog = {
  id: string; sessionId?: string; origin?: "desktop" | "website"; examId: string; taskId: string | null; date: string; subject: string;
  label: string; seconds: number; startedAt: string; endedAt: string; eventIds: string[];
  dailyAllocations?: Record<string, number>;
  adjustments?: Array<{ eventId: string; fromSeconds: number; toSeconds: number; reason: string; occurredAt: string }>;
};
type PendingOperation = {
  operationId: string; entityType: "task" | "note" | "session-event" | "task-event";
  action: "upsert" | "delete" | "append"; entityId: string;
  payload: unknown; createdAt: string; attempts: number; lastError: string | null;
};
type NotificationCategory = "tests" | "revisions" | "tasks" | "sessions" | "sync";
type Preferences = {
  defaultFocusMinutes: number; minimiseToTray: boolean; notificationsEnabled: boolean;
  floatingTimerEnabled: boolean; alwaysOnTopEnabled: boolean;
  glanceWidgetEnabled: boolean; glanceAlwaysOnTop: boolean; pauseOnIdle: boolean;
  idleThresholdMinutes: number; pauseOnLock: boolean; globalShortcutsEnabled: boolean;
  globalShortcuts: { open: string; start: string; quickAdd: string; togglePause: string };
  quietHoursStart: string;
  quietHoursEnd: string; notificationCategories: Record<NotificationCategory, boolean>;
};
type Workspace = {
  version: 1; selectedExamId: string; exams: Exam[]; tasks: Task[]; notes: Note[];
  session: SessionSnapshot; sessionEvents: SessionEvent[]; logs: StudyLog[];
  taskEvents: TaskExecutionEvent[]; pendingOperations: PendingOperation[];
  preferences: Preferences; nextTestName: string; nextTestDate: string;
  notificationHistory: Record<string, string>; notificationTargets: Record<string, string>;
  lastSavedAt: string;
};

const STORE_KEY = "exam-tracker-desktop-workspace-v1";
const STARTUP_PREFERENCE_KEY = "jee-tracker-companion-startup-preference-v1";
const STARTUP_OPT_IN_VERSION_KEY = "exam-tracker-desktop-startup-explicit-opt-in-v1";
const WEBSITE_URL = "https://jeetracker-fawn.vercel.app/";
const EXAMS: Exam[] = [
  { id: "jee-main", name: "JEE Main", date: "", nextTestName: "", nextTestDate: "" },
  { id: "jee-advanced", name: "JEE Advanced", date: "", nextTestName: "", nextTestDate: "" },
  { id: "neet-ug", name: "NEET UG", date: "", nextTestName: "", nextTestDate: "" },
  { id: "bitsat", name: "BITSAT", date: "", nextTestName: "", nextTestDate: "" },
  { id: "mht-cet", name: "MHT-CET", date: "", nextTestName: "", nextTestDate: "" },
  { id: "cuet", name: "CUET", date: "", nextTestName: "", nextTestDate: "" },
];

const defaultPreferences: Preferences = {
  defaultFocusMinutes: 50,
  minimiseToTray: true,
  notificationsEnabled: false,
  floatingTimerEnabled: false,
  alwaysOnTopEnabled: false,
  glanceWidgetEnabled: false,
  glanceAlwaysOnTop: false,
  pauseOnIdle: true,
  idleThresholdMinutes: 10,
  pauseOnLock: true,
  globalShortcutsEnabled: true,
  globalShortcuts: {
    open: "alt+shift+e",
    start: "alt+shift+f",
    quickAdd: "alt+shift+q",
    togglePause: "alt+shift+space",
  },
  quietHoursStart: "22:00",
  quietHoursEnd: "07:00",
  notificationCategories: {
    tests: true, revisions: true, tasks: true, sessions: true, sync: true,
  },
};

function isValidDateKey(value: string): boolean {
  if (!new RegExp("^\\d{4}-\\d{2}-\\d{2}$").test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function uid(): string { return globalThis.crypto.randomUUID(); }
function defaultWorkspace(): Workspace {
  return {
    version: 1, selectedExamId: "jee-main", exams: EXAMS.map(x => ({ ...x })),
    tasks: [], notes: [], session: { ...EMPTY_SESSION, appliedEventIds: [] },
    sessionEvents: [], logs: [], taskEvents: [], pendingOperations: [], preferences: { ...defaultPreferences },
    nextTestName: "", nextTestDate: "", notificationHistory: {}, notificationTargets: {},
    lastSavedAt: new Date().toISOString(),
  };
}
function safeParseWorkspace(serialized?: string | null): Workspace {
  try {
    const raw = serialized === undefined ? localStorage.getItem(STORE_KEY) : serialized;
    if (!raw) return defaultWorkspace();
    const saved = JSON.parse(raw) as Partial<Workspace>;
    if (saved.version !== 1) return defaultWorkspace();
    const base = defaultWorkspace();
    const exams = Array.isArray(saved.exams) ? saved.exams : base.exams;
    const examMap = new Map<string, Exam>();
    for (const exam of exams) {
      if (exam && typeof exam.id === "string" && typeof exam.name === "string") {
        examMap.set(exam.id, {
          id: exam.id,
          name: exam.name,
          date: String(exam.date || ""),
          nextTestName: String(exam.nextTestName || ""),
          nextTestDate: String(exam.nextTestDate || ""),
          custom: exam.custom === true,
        });
      }
    }
    for (const exam of EXAMS) if (!examMap.has(exam.id)) examMap.set(exam.id, { ...exam });
    const session = saved.session && typeof saved.session === "object"
      ? { ...EMPTY_SESSION, ...saved.session } as SessionSnapshot
      : { ...EMPTY_SESSION, appliedEventIds: [] };
    return {
      ...base, ...saved,
      exams: [...examMap.values()],
      notes: Array.isArray(saved.notes)
        ? saved.notes.map(note => ({ ...note, chapter: String(note.chapter || "") }))
        : [],
      logs: Array.isArray(saved.logs) ? saved.logs : [],
      sessionEvents: Array.isArray(saved.sessionEvents) ? saved.sessionEvents : [],
      taskEvents: Array.isArray(saved.taskEvents) ? saved.taskEvents : [],
      tasks: Array.isArray(saved.tasks) ? saved.tasks.map(task => ({
        ...task,
        origin: task.origin === "website" ? "website" : "desktop",
        execution: task.execution && typeof task.execution === "object"
          ? { ...EMPTY_TASK_EXECUTION, ...task.execution }
          : { ...EMPTY_TASK_EXECUTION, appliedEventIds: [] },
      })) : [],
      pendingOperations: Array.isArray(saved.pendingOperations) ? saved.pendingOperations : [],
      notificationHistory: saved.notificationHistory && typeof saved.notificationHistory === "object"
        ? saved.notificationHistory : {},
      notificationTargets: saved.notificationTargets && typeof saved.notificationTargets === "object"
        ? saved.notificationTargets : {},
      session,
      preferences: {
        ...defaultPreferences, ...(saved.preferences || {}),
        notificationCategories: {
          ...defaultPreferences.notificationCategories,
          ...(saved.preferences?.notificationCategories || {}),
        },
        globalShortcuts: {
          ...defaultPreferences.globalShortcuts,
          ...(saved.preferences?.globalShortcuts || {}),
        },
      },
    };
  } catch {
    return defaultWorkspace();
  }
}

let workspace = safeParseWorkspace();
let segmentStartedAt: number | null = null;
let nativeSaveChain: Promise<void> = Promise.resolve();
let nativePersistenceError = "";
let devicePaired = false;
let currentTaskFilter = "today";
let currentSubjectFilter = "all";
let editingTaskId: string | null = null;
type ShortcutAction = keyof Preferences["globalShortcuts"];
let capturingShortcutAction: ShortcutAction | null = null;
let toastTimer: number | undefined;

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const pageNames: Record<string, string> = {
  overview: "Overview", tasks: "Tasks", focus: "Focus", notes: "Quick notes",
  history: "Study history", settings: "Settings",
};

function queueNativeWorkspaceSave(): void {
  const payload = JSON.stringify(workspace);
  nativeSaveChain = nativeSaveChain
    .then(() => invoke("save_workspace", { payload }))
    .then(() => {
      nativePersistenceError = "";
      $("saveStatus").textContent = "Saved on this computer · local snapshot protected";
    })
    .catch(error => {
      nativePersistenceError = String(error);
      $("saveStatus").textContent = "Local snapshot failed — check storage permissions";
      console.error("Could not persist the native workspace snapshot", error);
      recordDiagnostic("error", "workspace-snapshot-failed");
    });
}

function queuePendingOperation(
  entityType: PendingOperation["entityType"],
  action: PendingOperation["action"],
  entityId: string,
  payload: unknown,
  stableOperationId?: string,
): void {
  const operationId = stableOperationId || uid();
  workspace.pendingOperations ||= [];
  if (workspace.pendingOperations.some(operation => operation.operationId === operationId)) return;
  const payloadCopy = payload === null ? null : JSON.parse(JSON.stringify(payload));
  workspace.pendingOperations.push({
    operationId, entityType, action, entityId, payload: payloadCopy,
    createdAt: new Date().toISOString(), attempts: 0, lastError: null,
  });
}

async function flushNativeWorkspaceSave(): Promise<void> {
  await nativeSaveChain;
  if (nativePersistenceError) throw new Error(nativePersistenceError);
}

function saveWorkspace(message = "Changes saved on this computer"): void {
  workspace.lastSavedAt = new Date().toISOString();
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(workspace));
    $("saveStatus").textContent = message;
  } catch (error) {
    $("saveStatus").textContent = "WebView storage unavailable — protecting data in the native store";
    console.error("Could not persist WebView workspace copy", error);
    toast("Browser storage is unavailable. The app-data snapshot is being used as the local copy.");
  }
  // Native storage is attempted independently, even when WebView storage is full.
  queueNativeWorkspaceSave();
  const pendingLabel = document.getElementById("pendingOperationCount");
  if (pendingLabel) pendingLabel.textContent = `${workspace.pendingOperations.length} pending`;
  const sidebarDetail = document.getElementById("sidebarSyncDetail");
  if (sidebarDetail) sidebarDetail.textContent = workspace.pendingOperations.length
    ? `${workspace.pendingOperations.length} change(s) queued locally`
    : "Changes saved on this computer";
}

async function restoreNativeWorkspace(): Promise<void> {
  try {
    let localCopyIsValid = false;
    let localRevision: string | null = null;
    try {
      const rawLocal = localStorage.getItem(STORE_KEY);
      if (rawLocal) {
        const localCandidate = JSON.parse(rawLocal) as Partial<Workspace>;
        localCopyIsValid = localCandidate.version === 1 &&
          Array.isArray(localCandidate.tasks) &&
          Array.isArray(localCandidate.notes) &&
          Array.isArray(localCandidate.logs) &&
          !!localCandidate.session && typeof localCandidate.session === "object";
        if (localCopyIsValid && typeof localCandidate.lastSavedAt === "string") {
          localRevision = localCandidate.lastSavedAt;
        }
      }
    } catch {
      localCopyIsValid = false;
    }

    const payload = await invoke<string | null>("load_workspace");
    if (!payload) {
      if (!localCopyIsValid) {
        $("saveStatus").textContent = "No valid local or native recovery snapshot was found";
        recordDiagnostic("warn", "workspace-recovery-empty");
      } else {
        // Existing WebView-only workspace: migrate it to native app-data storage.
        queueNativeWorkspaceSave();
      }
      return;
    }

    const candidate = JSON.parse(payload) as Partial<Workspace>;
    if (candidate.version !== 1 || !Array.isArray(candidate.tasks) ||
        !Array.isArray(candidate.notes) || !Array.isArray(candidate.logs) ||
        !candidate.session || typeof candidate.session !== "object") {
      throw new Error("The native workspace snapshot has an unsupported or incomplete structure.");
    }

    const durable = safeParseWorkspace(payload);
    const shouldRestoreNative = shouldRestoreNativeSnapshot(
      localCopyIsValid,
      localRevision,
      durable.lastSavedAt || null,
    );

    if (shouldRestoreNative) {
      workspace = durable;
      localStorage.setItem(STORE_KEY, JSON.stringify(workspace));
      recordDiagnostic("info", "native-workspace-restored");
    } else {
      recordDiagnostic("info", "browser-workspace-retained");
    }

    // Mirror the valid/newest copy to durable app data after choosing it.
    queueNativeWorkspaceSave();
  } catch (error) {
    nativePersistenceError = String(error);
    console.error("Could not restore native workspace storage", error);
    $("saveStatus").textContent = "Native storage could not be restored — browser copy retained";
    toast("Local backup could not be restored. The existing browser copy was kept.");
  }
}

function toast(message: string): void {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node.classList.remove("show"), 2600);
}

function recordDiagnostic(level: "info" | "warn" | "error", code: string): void {
  // Codes are fixed identifiers only. Never attach task titles, notes, auth
  // material, URLs with query strings or user-entered text to diagnostic logs.
  void invoke("record_diagnostic_event", { level, code }).catch(error => {
    console.warn("Local diagnostic event could not be written", error);
  });
}

async function copyDiagnosticReport(): Promise<void> {
  const button = $("copyDiagnostics") as HTMLButtonElement;
  const status = $("diagnosticsStatus");
  button.disabled = true;
  status.textContent = "Preparing a sanitised local diagnostic report…";
  try {
    const report = await invoke<string>("get_diagnostic_report");
    try {
      await navigator.clipboard.writeText(report);
      status.textContent = "Copied. Review the report before sharing it.";
      toast("Sanitised diagnostic report copied");
    } catch {
      // Clipboard permissions can be unavailable in a restricted WebView.
      // Offer the report visibly so the user can copy it manually.
      prompt("Copy this sanitised diagnostic report", report);
      status.textContent = "Report opened for manual copying. Review before sharing.";
    }
  } catch (error) {
    status.textContent = "Could not prepare diagnostics: " + String(error);
  } finally {
    button.disabled = false;
  }
}

function isQuietHoursNow(): boolean {
  const start = workspace.preferences.quietHoursStart || "22:00";
  const end = workspace.preferences.quietHoursEnd || "07:00";
  const [startHour, startMinute] = start.split(":").map(Number);
  const [endHour, endMinute] = end.split(":").map(Number);
  const [currentHour, currentMinute] = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).split(":").map(Number);
  const toMinutes = (hour: number, minute: number) => hour * 60 + minute;
  const now = toMinutes(currentHour || 0, currentMinute || 0);
  const from = toMinutes(startHour || 0, startMinute || 0);
  const until = toMinutes(endHour || 0, endMinute || 0);
  if (from === until) return false;
  return from < until ? now >= from && now < until : now >= from || now < until;
}

function notificationNumericId(key: string): number {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) & 0x7fffffff || 1;
}

function taskDeepLink(task: Task): string {
  const url = new URL(WEBSITE_URL);
  url.searchParams.set("et-page", "today");
  url.searchParams.set("et-task", task.id);
  url.searchParams.set("et-exam", task.examId);
  return url.toString();
}

function notificationTargetForTask(task: Task): string {
  return task.origin === "website"
    ? taskDeepLink(task)
    : `desktop-task:${encodeURIComponent(task.id)}`;
}

async function initNotificationActionListener(): Promise<void> {
  try {
    await onAction(event => {
      if (event.actionId !== "tap") return;
      const id = String(event.notification?.id ?? "");
      const target = workspace.notificationTargets[id];
      if (!target) {
        void openWebsite();
        return;
      }
      if (target.startsWith("desktop-task:")) {
        const taskId = decodeURIComponent(target.slice("desktop-task:".length));
        const task = workspace.tasks.find(item => item.id === taskId);
        void showMainWindow().then(() => {
          if (task) {
            navigate("tasks");
            openTaskDialog(task);
          }
        });
        return;
      }
      void invoke("open_tracker_url", { url: target }).catch(error => {
        toast(`Could not open the reminder destination: ${String(error)}`);
      });
    });
  } catch (error) {
    console.warn("Native notification click listener is unavailable", error);
  }
}

async function notifyOnce(
  category: NotificationCategory,
  key: string,
  title: string,
  body: string,
  targetUrl?: string,
): Promise<boolean> {
  if (!workspace.preferences.notificationsEnabled) return false;
  if (!workspace.preferences.notificationCategories[category]) return false;
  if (isQuietHoursNow()) return false;
  if (workspace.notificationHistory[key]) return false;

  try {
    if (!(await isPermissionGranted())) return false;
    const notificationId = notificationNumericId(key);
    workspace.notificationTargets[String(notificationId)] = targetUrl || WEBSITE_URL;
    sendNotification({ id: notificationId, title: `Exam Tracker · ${title}`, body });
    workspace.notificationHistory[key] = new Date().toISOString();
    const targetEntries = Object.entries(workspace.notificationTargets).slice(-250);
    workspace.notificationTargets = Object.fromEntries(targetEntries);
    const historyEntries = Object.entries(workspace.notificationHistory)
      .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
      .slice(0, 250);
    workspace.notificationHistory = Object.fromEntries(historyEntries);
    saveWorkspace("Notification preference and delivery history saved");
    return true;
  } catch (error) {
    console.warn("Native notification was not delivered", error);
    return false;
  }
}

async function requestNativeNotificationPermission(): Promise<boolean> {
  try {
    if (await isPermissionGranted()) return true;
    return (await requestPermission()) === "granted";
  } catch (error) {
    console.error("Notification permission request failed", error);
    return false;
  }
}

async function runLocalReminderChecks(): Promise<void> {
  const today = todayKey();
  const exam = currentExam();
  const dueTasks = selectedTasks().filter(task => !task.done && task.dueDate && task.dueDate <= today);
  if (dueTasks.length) {
    const overdue = dueTasks.filter(task => task.dueDate < today).length;
    const dueToday = dueTasks.length - overdue;
    const detail = [
      overdue ? `${overdue} overdue` : "",
      dueToday ? `${dueToday} due today` : "",
    ].filter(Boolean).join(" · ");
    const firstTask = dueTasks[0]?.title;
    await notifyOnce(
      "tasks",
      `tasks:${exam.id}:${today}`,
      "Tasks need attention",
      `${dueTasks.length} pending task(s): ${detail}.${firstTask ? ` Next: ${firstTask}` : ""}`,
      dueTasks[0] ? notificationTargetForTask(dueTasks[0]) : WEBSITE_URL,
    );
  }

  const revisions = dueTasks.filter(task =>
    /revision|revise|recall/i.test(`${task.title} ${task.chapter}`),
  );
  if (revisions.length) {
    await notifyOnce(
      "revisions",
      `revisions:${exam.id}:${today}`,
      "Revision is due",
      `${revisions.length} revision task(s) are due. Open Exam Tracker to review your plan.`,
      revisions[0] ? notificationTargetForTask(revisions[0]) : WEBSITE_URL,
    );
  }

  const nextTestName = exam.nextTestName || (exam.id === "jee-main" ? workspace.nextTestName : "");
  const nextTestDate = exam.nextTestDate || (exam.id === "jee-main" ? workspace.nextTestDate : "");
  const testDays = daysUntil(nextTestDate);
  if (testDays !== null && testDays >= 0 && testDays <= 1 && nextTestName) {
    await notifyOnce(
      "tests",
      `test:${exam.id}:${nextTestDate}:${nextTestName}`,
      testDays === 0 ? "Test day" : "Test tomorrow",
      `${nextTestName} is scheduled for ${nextTestDate}.`,
      new URL("?et-page=roadmap", WEBSITE_URL).toString(),
    );
  }

  if (workspace.session.status === "interrupted" && workspace.session.sessionId) {
    await notifyOnce(
      "sessions",
      `session-interrupted:${workspace.session.sessionId}`,
      "Focus session interrupted",
      `${workspace.session.label || "Your focus session"} was paused after the desktop restarted. Resume when ready.`,
    );
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] || char);
}
function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map(x => String(x).padStart(2, "0")).join(":");
}
function shortDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function localDateFromIso(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : localDateKey(date);
}
function daysUntil(date: string): number | null {
  if (!date) return null;
  const target = new Date(`${date}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date(`${todayKey()}T00:00:00`);
  return Math.ceil((target.getTime() - today.getTime()) / 86_400_000);
}
function currentExam(): Exam {
  return workspace.exams.find(x => x.id === workspace.selectedExamId) || workspace.exams[0];
}
function selectedTasks(): Task[] {
  return workspace.tasks.filter(task => task.examId === workspace.selectedExamId);
}
function todayTasks(): Task[] {
  return selectedTasks().filter(task => task.dueDate === todayKey());
}
function currentElapsed(): number {
  const live = segmentStartedAt === null ? 0 : Math.max(0, performance.now() - segmentStartedAt);
  return getDisplayedElapsedMs(workspace.session, live);
}
function appendTaskExecutionEvent(event: TaskExecutionEvent): void {
  const existing = workspace.tasks.find(task => task.id === event.taskId);
  if (!existing) throw new Error("The task for this execution event no longer exists.");
  if (workspace.taskEvents.some(item => item.eventId === event.eventId)) return;
  existing.execution = applyTaskExecutionEvent(
    existing.execution || { ...EMPTY_TASK_EXECUTION, appliedEventIds: [] },
    event,
  );
  if (event.kind === "TASK_COMPLETED") {
    existing.done = true;
  } else if (event.kind === "TASK_REOPENED") {
    existing.done = false;
  } else if (event.kind === "TASK_DEFERRED" && event.toDate) {
    existing.dueDate = event.toDate;
  }
  existing.updatedAt = event.occurredAt;
  workspace.taskEvents.push(event);
  queuePendingOperation("task-event", "append", event.taskId, event, event.eventId);
  saveWorkspace("Task execution recorded locally · awaiting verified sync");
}

function completeTask(task: Task): void {
  if (task.done || task.execution?.status === "completed") return;
  appendTaskExecutionEvent(makeTaskExecutionEvent("TASK_COMPLETED", task.id, {
    occurredAt: new Date().toISOString(),
  }));
  recordDiagnostic("info", "task-completed");
  toast("Task marked complete");
}

function reopenTask(task: Task): void {
  if (!task.done && task.execution?.status !== "completed") return;
  appendTaskExecutionEvent(makeTaskExecutionEvent("TASK_REOPENED", task.id));
  recordDiagnostic("info", "task-reopened");
}

function markTaskPartial(task: Task): void {
  if (task.done) return;
  const note = prompt("What did you complete? Add a brief progress note.");
  if (note === null || !note.trim()) return;
  appendTaskExecutionEvent(makeTaskExecutionEvent("TASK_PARTIAL", task.id, {
    note: note.trim().slice(0, 500),
  }));
  recordDiagnostic("info", "task-partial");
  toast("Partial progress saved");
}

function deferTask(task: Task): void {
  if (task.done) return;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
  const toDate = prompt("Move this task to which date? (YYYY-MM-DD)", tomorrowKey);
  if (toDate === null) return;
  const trimmed = toDate.trim();
  if (!isValidDateKey(trimmed)) {
    toast("Enter a valid date in YYYY-MM-DD format.");
    return;
  }
  appendTaskExecutionEvent(makeTaskExecutionEvent("TASK_DEFERRED", task.id, {
    fromDate: task.dueDate || null,
    toDate: trimmed,
  }));
  recordDiagnostic("info", "task-deferred");
  toast(`Task moved to ${trimmed}`);
}

function appendEvent(event: SessionEvent): void {
  workspace.session = applySessionEvent(workspace.session, event);
  workspace.sessionEvents.push(event);
  queuePendingOperation("session-event", "append", event.sessionId, event, event.eventId);
  saveWorkspace("Session saved locally · awaiting cloud sync");
}
function markRecoveredSessionInterrupted(): void {
  if (workspace.session.status !== "running" || !workspace.session.sessionId) return;
  try {
    const event = makeSessionEvent(
      "INTERRUPT", workspace.session.sessionId, workspace.session.sequence + 1,
      { elapsedMs: workspace.session.elapsedMs, reason: "application-restarted" },
    );
    appendEvent(event);
    segmentStartedAt = null;
    recordDiagnostic("warn", "session-recovered");
    toast("An interrupted session was recovered. Review it and resume when ready.");
  } catch (error) {
    console.error("Session recovery failed", error);
    workspace.session = { ...workspace.session, status: "interrupted", pausedAt: new Date().toISOString(), interruptionReason: "recovery-required" };
    segmentStartedAt = null;
    saveWorkspace("Recovered session state");
  }
}

function startSession(task?: Task | null): void {
  if (workspace.session.status === "running" || workspace.session.status === "paused" || workspace.session.status === "interrupted") {
    toast("Finish or resume the current session before starting another.");
    return;
  }
  const subject = task?.subject || ($<HTMLSelectElement>("focusSubjectSelect")?.value || "Physics");
  const label = task?.title || ($<HTMLInputElement>("focusLabel")?.value.trim() || "Focus session");
  const sessionId = uid();
  const event = makeSessionEvent("START", sessionId, 1, {
    subject, taskId: task?.id || null, examId: task?.examId || currentExam().id, label,
  });
  if (task) {
    appendTaskExecutionEvent(makeTaskExecutionEvent("TASK_STARTED", task.id, {
      sessionId,
    }));
  }
  appendEvent(event);
  segmentStartedAt = performance.now();
  recordDiagnostic("info", "session-started");
  if (task) recordDiagnostic("info", "task-started");
  renderAll();
  if (workspace.preferences.floatingTimerEnabled) void openFloatingTimer();
  toast("Focus session started");
}

function pauseSession(): void {
  if (workspace.session.status !== "running" || !workspace.session.sessionId) return;
  const event = makeSessionEvent("PAUSE", workspace.session.sessionId, workspace.session.sequence + 1, {
    elapsedMs: currentElapsed(),
  });
  appendEvent(event);
  segmentStartedAt = null;
  recordDiagnostic("info", "session-paused");
  renderAll();
  toast("Session paused");
}
function resumeSession(): void {
  if ((workspace.session.status !== "paused" && workspace.session.status !== "interrupted") || !workspace.session.sessionId) return;
  const event = makeSessionEvent("RESUME", workspace.session.sessionId, workspace.session.sequence + 1);
  appendEvent(event);
  segmentStartedAt = performance.now();
  recordDiagnostic("info", "session-resumed");
  renderAll();
  toast("Session resumed");
}
function checkpointSession(): void {
  if (workspace.session.status !== "running" || !workspace.session.sessionId || segmentStartedAt === null) return;
  const elapsedMs = currentElapsed();
  const event = makeSessionEvent("CHECKPOINT", workspace.session.sessionId, workspace.session.sequence + 1, { elapsedMs });
  appendEvent(event);
  segmentStartedAt = performance.now();
  renderSession();
}
function stopSession(): void {
  const session = workspace.session;
  if (!session.sessionId || !["running", "paused", "interrupted"].includes(session.status)) return;
  const elapsedMs = session.status === "running" ? currentElapsed() : session.elapsedMs;
  const event = makeSessionEvent("STOP", session.sessionId, session.sequence + 1,
    session.status === "running" ? { elapsedMs } : {});
  const logSeconds = Math.floor(elapsedMs / 1000);
  appendEvent(event);
  recordDiagnostic("info", logSeconds > 0 ? "session-stopped" : "session-empty-stopped");
  if (logSeconds > 0 && session.startedAt) {
    workspace.logs.unshift({
      id: uid(), sessionId: session.sessionId, origin: "desktop",
      examId: session.examId || workspace.selectedExamId,
      taskId: session.taskId, date: localDateFromIso(session.startedAt),
      subject: session.subject || "Other", label: session.label || "Focus session",
      seconds: logSeconds, startedAt: session.startedAt, endedAt: event.occurredAt,
      eventIds: workspace.sessionEvents.filter(x => x.sessionId === session.sessionId).map(x => x.eventId),
      dailyAllocations: getSessionDailyAllocations(
        workspace.sessionEvents.filter(x => x.sessionId === session.sessionId),
      ),
      adjustments: [],
    });
    const task = workspace.tasks.find(x => x.id === session.taskId);
    if (task) {
      task.actualSeconds = Math.max(0, Number(task.actualSeconds) || 0) + logSeconds;
      task.updatedAt = new Date().toISOString();
    }
    saveWorkspace("Session history saved locally");
    if (logSeconds >= 5 * 60) {
      const task = workspace.tasks.find(item => item.id === session.taskId);
      void notifyOnce(
        "sessions",
        `session-summary:${session.sessionId}`,
        "Focus session saved",
        `${shortDuration(logSeconds)} focused on ${task?.title || session.label || "your study session"}.`,
        task ? taskDeepLink(task) : WEBSITE_URL,
      );
    }
  }
  segmentStartedAt = null;
  renderAll();
  toast(logSeconds > 0 ? `Session saved · ${shortDuration(logSeconds)}` : "Empty session discarded");
}

function navigate(page: string): void {
  if (!pageNames[page]) return;
  document.querySelectorAll<HTMLElement>(".page").forEach(node => node.classList.toggle("active", node.id === `page-${page}`));
  document.querySelectorAll<HTMLButtonElement>(".nav-item[data-page]").forEach(node => node.classList.toggle("active", node.dataset.page === page));
  $("pageTitle").textContent = pageNames[page];
  if (page === "tasks") renderTasks();
  if (page === "notes") renderNotes();
  if (page === "history") renderHistory();
  if (page === "settings") renderSettings();
}
function renderExamSelectors(): void {
  const options = workspace.exams.map(exam => `<option value="${escapeHtml(exam.id)}">${escapeHtml(exam.name)}</option>`).join("");
  $("examPicker").innerHTML = options;
  $("settingsExam").innerHTML = options;
  $("taskExam").innerHTML = options;
  $("examPicker").value = workspace.selectedExamId;
  $("settingsExam").value = workspace.selectedExamId;
  $("taskExam").value = workspace.selectedExamId;
  const sessionExam = workspace.exams.find(x => x.id === workspace.session.examId) || currentExam();
  $("focusExamLabel").textContent = sessionExam.name.toUpperCase();
}
function updateFocusTaskOptions(): void {
  const selector = $("focusTaskSelect") as HTMLSelectElement;
  const currentValue = selector.value;
  const taskOptions = selectedTasks().filter(x => !x.done);
  selector.innerHTML = '<option value="">No linked task</option>' +
    taskOptions.map(task => `<option value="${escapeHtml(task.id)}">${escapeHtml(task.title)}</option>`).join("");
  if (taskOptions.some(task => task.id === currentValue)) selector.value = currentValue;
}

function renderConnection(): void {
  const online = navigator.onLine;
  const pill = $("connectionStatus");
  pill.classList.toggle("online", online);
  pill.classList.toggle("offline", !online);
  pill.querySelector("span")!.textContent = online ? "ONLINE · LOCAL WORKSPACE" : "OFFLINE · LOCAL WORKSPACE";
  $("sidebarSyncTitle").textContent = devicePaired ? "Device credential stored" : "Local workspace";
  $("sidebarSyncDetail").textContent = workspace.pendingOperations.length
    ? `${workspace.pendingOperations.length} change(s) queued locally`
    : "Changes saved on this computer";
  $("devicePairState").textContent = devicePaired ? "Paired" : "Not paired";
  $("cloudSyncState").textContent = workspace.pendingOperations.length
    ? "Cloud bridge not verified · local queue retained"
    : "Cloud sync not connected";
  $("localRecordCount").textContent = `${workspace.tasks.length + workspace.notes.length + workspace.logs.length} records`;
  $("pendingOperationCount").textContent = `${workspace.pendingOperations.length} pending`;
  $("sidebarSync").classList.toggle("is-paired", devicePaired);
}

function renderSession(): void {
  const session = workspace.session;
  const elapsed = currentElapsed();
  const running = session.status === "running";
  const paused = session.status === "paused" || session.status === "interrupted";
  const active = running || paused;
  const task = workspace.tasks.find(x => x.id === session.taskId);
  const title = active ? (task?.title || session.label || "Focus session") : "Ready when you are.";
  const meta = active
    ? [session.subject, currentExam().name, paused ? "Paused" : "In progress"].filter(Boolean).join(" · ")
    : "Choose a task or start an unlinked session";

  $("overviewTimer").textContent = formatDuration(elapsed);
  $("focusTimer").textContent = formatDuration(elapsed);
  $("overviewSessionTitle").textContent = title;
  $("overviewSessionMeta").textContent = meta;
  $("focusTaskTitle").textContent = active ? title : "No active task";
  $("focusTaskMeta").textContent = active ? meta : "Select a task to begin, or start an unlinked session.";
  $("overviewSessionStatus").textContent = session.status.toUpperCase();
  $("overviewSessionStatus").className = `status-chip ${session.status}`;
  $("focusStatusLabel").textContent = session.status.toUpperCase();
  $("overviewStart").hidden = active;
  $("focusStart").hidden = active;
  $("overviewPause").hidden = !running;
  $("focusPause").hidden = !running;
  $("overviewResume").hidden = !paused;
  $("focusResume").hidden = !paused;
  $("overviewStop").hidden = !active;
  $("focusStop").hidden = !active;
  $("overviewStart").textContent = "Start studying";
  const progress = Math.min(100, (elapsed / (workspace.preferences.defaultFocusMinutes * 60_000)) * 100);
  $("focusRing").style.setProperty("--ring", String(progress));
  $("focusTodayTotal").textContent = shortDuration(todayFocusSeconds());
  $("focusWeekTotal").textContent = shortDuration(weekFocusSeconds());
  const sessionExam = workspace.exams.find(x => x.id === session.examId) || currentExam();
  void emit("session-state", {
    status: session.status, elapsedMs: elapsed, title,
    subject: session.subject || "", exam: sessionExam.name,
  }).catch(error => console.warn("Floating timer update skipped", error));
}

function currentSessionDailyAllocations(): Record<string, number> {
  const session = workspace.session;
  if (!session.sessionId || session.status === "idle" || session.status === "stopped") return {};
  const events = workspace.sessionEvents.filter(event => event.sessionId === session.sessionId);
  if (session.status === "running") {
    const liveCheckpoint: SessionEvent = {
      eventId: "live-preview-checkpoint",
      sessionId: session.sessionId,
      sequence: session.sequence + 1,
      kind: "CHECKPOINT",
      occurredAt: new Date().toISOString(),
      localDate: todayKey(),
      elapsedMs: Math.floor(currentElapsed()),
    };
    events.push(liveCheckpoint);
  }
  return getSessionDailyAllocations(events);
}

function todayFocusSeconds(): number {
  const today = todayKey();
  const completed = workspace.logs.filter(log => log.examId === workspace.selectedExamId).reduce(
    (sum, log) => sum + (log.dailyAllocations?.[today] ??
      (log.date === today ? log.seconds : 0)), 0,
  );
  const active = workspace.session.examId === workspace.selectedExamId
    ? (currentSessionDailyAllocations()[today] || 0)
    : 0;
  return Math.floor(completed + active);
}
function weekFocusSeconds(): number {
  const now = new Date(`${todayKey()}T00:00:00`);
  const start = new Date(now.getTime() - 6 * 86_400_000);
  const completed = workspace.logs.filter(log => log.examId === workspace.selectedExamId)
    .reduce((sum, log) => {
      const allocations = log.dailyAllocations;
      if (allocations) {
        return sum + Object.entries(allocations).reduce((daySum, [dateKey, seconds]) => {
          const date = new Date(`${dateKey}T00:00:00`);
          return date >= start && date <= now ? daySum + seconds : daySum;
        }, 0);
      }
      const date = new Date(`${log.date}T00:00:00`);
      return date >= start && date <= now ? sum + log.seconds : sum;
    }, 0);
  const session = workspace.session;
  const active = session.examId === workspace.selectedExamId
    ? Object.entries(currentSessionDailyAllocations()).reduce((sum, [dateKey, seconds]) => {
        const date = new Date(`${dateKey}T00:00:00`);
        return date >= start && date <= now ? sum + seconds : sum;
      }, 0)
    : 0;
  return Math.floor(completed + active);
}

function renderDashboard(): void {
  const exam = currentExam();
  const now = new Date();
  $("todayLabel").textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }).toUpperCase();
  $("greeting").textContent = "Your study desk.";
  $("todayFocus").textContent = shortDuration(todayFocusSeconds());
  $("todayFocusSub").textContent = "Recorded focus time today";
  const today = todayTasks();
  const complete = today.filter(x => x.done).length;
  $("tasksCompleted").textContent = `${complete} / ${today.length}`;
  $("tasksCompletedSub").textContent = today.length ? "Today's task completion" : "No tasks scheduled for today";
  const days = daysUntil(exam.date);
  $("examCountdown").textContent = days === null ? "—" : days < 0 ? "Passed" : String(days);
  $("examCountdownSub").textContent = exam.date ? exam.date : "Set an exam date in settings";
  const nextTestName = exam.nextTestName || (exam.id === "jee-main" ? workspace.nextTestName : "");
  const nextTestDate = exam.nextTestDate || (exam.id === "jee-main" ? workspace.nextTestDate : "");
  const testDays = daysUntil(nextTestDate);
  $("nextTestCountdown").textContent = testDays === null ? "—" : testDays < 0 ? "Passed" : String(testDays);
  $("nextTestLabel").textContent = nextTestName || "Add a test for this examination";
  const list = $("overviewTaskList");
  const pending = today.filter(x => !x.done).slice(0, 4);
  list.innerHTML = pending.length ? pending.map(task => taskRowHtml(task, true)).join("") : '<div class="empty-state">Nothing pending for today. Add a task when you need one.</div>';
  $("navTaskCount").textContent = String(selectedTasks().filter(x => !x.done).length);
  $("weekTotal").textContent = shortDuration(weekFocusSeconds()) + " focused";
  renderWeekChart();
  renderSubjectBreakdown();
}
function taskRowHtml(task: Task, compact: boolean): string {
  const executionLabel = task.execution?.status === "partial" ? "PARTIAL"
    : task.execution?.status === "deferred" ? "DEFERRED"
    : "";
  const meta = [
    task.subject, task.chapter,
    task.priority !== "normal" ? task.priority.toUpperCase() : "",
    executionLabel,
  ].filter(Boolean).join(" · ");
  const estimate = task.minutes ? task.minutes + " min planned" : "No estimate";
  const progressNote = task.execution?.partialNote
    ? " · " + task.execution.partialNote.slice(0, 72)
    : "";
  const actual = task.actualSeconds && task.actualSeconds > 0
    ? " · " + shortDuration(task.actualSeconds) + " actual"
    : "";
  const localManagement = task.origin === "website" ? "" :
    `<button class="task-mini-btn" data-edit-task="${escapeHtml(task.id)}">EDIT</button><button class="task-mini-btn" data-delete-task="${escapeHtml(task.id)}">DELETE</button>`;
  return `<div class="task-row ${task.done ? "completed" : ""}" data-task-row="${escapeHtml(task.id)}">
    <button class="task-check ${task.done ? "done" : ""}" data-complete-task="${escapeHtml(task.id)}" aria-label="${task.done ? "Mark incomplete" : "Complete task"}">${task.done ? "✓" : ""}</button>
    <div class="task-copy"><strong title="${escapeHtml(task.title)}">${escapeHtml(task.title)}</strong><small>${escapeHtml(meta || "Task")} · ${escapeHtml(estimate + actual + progressNote)}</small></div>
    ${compact
      ? `<button class="task-start" data-start-task="${escapeHtml(task.id)}">START</button>`
      : `<div class="task-actions"><span class="task-time">${escapeHtml(task.dueDate || "No date")}</span><button class="task-mini-btn" data-open-task="${escapeHtml(task.id)}">OPEN</button><button class="task-mini-btn" data-start-task="${escapeHtml(task.id)}">START</button>${task.done ? "" : `<button class="task-mini-btn" data-partial-task="${escapeHtml(task.id)}">PARTIAL</button><button class="task-mini-btn" data-defer-task="${escapeHtml(task.id)}">DEFER</button>`}${localManagement}</div>`}
  </div>`;
}

function renderSubjectBreakdown(): void {
  const today = todayKey();
  const totals = new Map<string, number>();
  for (const log of workspace.logs) {
    if (log.examId !== workspace.selectedExamId) continue;
    const seconds = log.dailyAllocations?.[today] ?? (log.date === today ? log.seconds : 0);
    if (seconds > 0) totals.set(log.subject, (totals.get(log.subject) || 0) + seconds);
  }
  const session = workspace.session;
  if (session.examId === workspace.selectedExamId) {
    const liveSeconds = currentSessionDailyAllocations()[today] || 0;
    if (liveSeconds > 0) {
      const subject = session.subject || "Other";
      totals.set(subject, (totals.get(subject) || 0) + liveSeconds);
    }
  }

  const rows = [...totals.entries()].filter(([, seconds]) => seconds > 0)
    .sort((a, b) => b[1] - a[1]);
  const totalSeconds = rows.reduce((sum, [, seconds]) => sum + seconds, 0);
  const maxSeconds = Math.max(1, ...rows.map(([, seconds]) => seconds));
  $("subjectTotal").textContent = shortDuration(totalSeconds) + " total";
  $("subjectBreakdown").innerHTML = rows.length
    ? rows.map(([subject, seconds]) => `
      <div class="subject-breakdown-row">
        <div class="subject-breakdown-head"><strong>${escapeHtml(subject)}</strong><span>${shortDuration(seconds)}</span></div>
        <div class="subject-breakdown-track"><span style="width:${Math.round(seconds / maxSeconds * 100)}%"></span></div>
      </div>`).join("")
    : '<div class="empty-state compact-empty">Study time by subject will appear here.</div>';

  const planned = todayTasks().reduce((sum, task) => sum + Math.max(0, task.minutes), 0);
  const actualMinutes = Math.floor(todayFocusSeconds() / 60);
  const pct = planned > 0 ? Math.min(100, actualMinutes / planned * 100) : 0;
  $("plannedMinutes").textContent = shortDuration(planned * 60);
  $("actualMinutes").textContent = shortDuration(actualMinutes * 60);
  $("planActualLabel").textContent = planned ? `${Math.round(pct)}% of today's planned task time` : "No task durations planned today";
  $("planActualBar").style.width = `${pct}%`;
}

function renderWeekChart(): void {
  const today = new Date(`${todayKey()}T00:00:00`);
  const days = Array.from({ length: 7 }, (_, index) => new Date(today.getTime() - (6 - index) * 86_400_000));
  const values = days.map(date => {
    const key = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
    const completed = workspace.logs.filter(x => x.examId === workspace.selectedExamId)
      .reduce((sum, log) => sum + (log.dailyAllocations?.[key] ??
        (log.date === key ? log.seconds : 0)), 0);
    const live = workspace.session.examId === workspace.selectedExamId
      ? (currentSessionDailyAllocations()[key] || 0) : 0;
    return { label: date.toLocaleDateString(undefined,{weekday:"short"}).slice(0,2), seconds: Math.floor(completed+live) };
  });
  const max = Math.max(3600, ...values.map(x=>x.seconds));
  $("weekChart").innerHTML = values.map(x => `<div class="week-day"><span>${shortDuration(x.seconds)}</span><div class="week-bar-track"><div class="week-bar" style="height:${Math.max(2, x.seconds/max*100)}%"></div></div><small>${x.label}</small></div>`).join("");
}

function renderTasks(): void {
  const tasks = selectedTasks().filter(task => currentSubjectFilter === "all" || task.subject === currentSubjectFilter);
  const today = todayKey();
  const filtered = tasks.filter(task => {
    if (currentTaskFilter === "today") return task.dueDate === today;
    if (currentTaskFilter === "upcoming") return task.dueDate > today && !task.done;
    if (currentTaskFilter === "overdue") return !!task.dueDate && task.dueDate < today && !task.done;
    return true;
  }).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||priorityOrder(a.priority)-priorityOrder(b.priority));
  $("taskSummary").textContent = `${filtered.length} task${filtered.length===1?"":"s"}`;
  const target = $("taskPageList");
  if (!filtered.length) {
    target.innerHTML = '<div class="panel empty-state">No tasks in this view. Use Quick Capture to add the next action.</div>';
    return;
  }
  const groups = new Map<string, Task[]>();
  for (const task of filtered) {
    const name = task.dueDate || "No due date";
    groups.set(name, [...(groups.get(name) || []), task]);
  }
  target.innerHTML = [...groups.entries()].map(([date, group]) => `
    <section class="task-group"><div class="task-group-head"><strong>${date === today ? "Today" : date === "No due date" ? date : date}</strong><small>${group.filter(x=>x.done).length} / ${group.length} COMPLETE</small></div>
    ${group.map(task=>taskRowHtml(task,false)).join("")}</section>`).join("");
}
function priorityOrder(value: Task["priority"]): number { return ({ urgent:0, high:1, normal:2, low:3 })[value]; }

function renderNotes(): void {
  const grid = $("notesGrid");
  if (!workspace.notes.length) {
    grid.innerHTML = '<div class="panel empty-state">No notes yet. Capture a quick thought above and return to your work.</div>';
    return;
  }
  grid.innerHTML = workspace.notes.slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(note => `
    <article class="note-card" data-note="${escapeHtml(note.id)}"><span class="eyebrow">${escapeHtml(workspace.exams.find(e=>e.id===note.examId)?.name || "Exam note")}</span><p>${escapeHtml(note.content)}</p><div class="note-card-footer"><span>${escapeHtml([note.chapter, workspace.tasks.find(task => task.id === note.taskId)?.title].filter(Boolean).join(" · ") || new Date(note.updatedAt).toLocaleString())}</span><span><button data-edit-note="${escapeHtml(note.id)}">EDIT</button> <button data-delete-note="${escapeHtml(note.id)}">DELETE</button></span></div></article>`).join("");
}
function adjustStudyLog(logId: string): void {
  const log = workspace.logs.find(item => item.id === logId);
  if (!log || !log.sessionId) {
    toast("This older record does not contain an editable session event history.");
    return;
  }
  const entered = prompt("Correct total focused time in minutes", (log.seconds / 60).toFixed(1));
  if (entered === null) return;
  const minutes = Number(entered);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) {
    toast("Enter a duration greater than zero and no more than 24 hours.");
    return;
  }
  const reason = prompt("Why is this session duration being corrected?");
  if (!reason || !reason.trim()) {
    toast("A correction reason is required. No changes were made.");
    return;
  }

  const events = workspace.sessionEvents
    .filter(item => item.sessionId === log.sessionId)
    .slice()
    .sort((a, b) => a.sequence - b.sequence);
  let snapshot: SessionSnapshot = { ...EMPTY_SESSION, appliedEventIds: [] };
  try {
    for (const item of events) snapshot = applySessionEvent(snapshot, item);
    if (snapshot.status !== "stopped") {
      toast("This session does not have a completed event history yet.");
      return;
    }

    const toSeconds = Math.round(minutes * 60);
    const adjustment = makeSessionEvent(
      "ADJUST", log.sessionId, snapshot.sequence + 1,
      { elapsedMs: toSeconds * 1000, reason: reason.trim() },
    );
    const updated = applySessionEvent(snapshot, adjustment);
    const fromSeconds = log.seconds;
    workspace.sessionEvents.push(adjustment);
    queuePendingOperation("session-event", "append", adjustment.sessionId, adjustment, adjustment.eventId);
    log.seconds = Math.floor(updated.elapsedMs / 1000);
    const linkedTask = workspace.tasks.find(task => task.id === log.taskId);
    if (linkedTask) {
      linkedTask.actualSeconds = Math.max(
        0,
        (Number(linkedTask.actualSeconds) || 0) + (log.seconds - fromSeconds),
      );
      linkedTask.updatedAt = adjustment.occurredAt;
    }
    log.dailyAllocations = getSessionDailyAllocations([
      ...workspace.sessionEvents.filter(item => item.sessionId === log.sessionId),
    ]);
    log.eventIds = Array.from(new Set([...log.eventIds, adjustment.eventId]));
    log.adjustments = [
      ...(log.adjustments || []),
      {
        eventId: adjustment.eventId,
        fromSeconds,
        toSeconds: log.seconds,
        reason: reason.trim(),
        occurredAt: adjustment.occurredAt,
      },
    ];
    saveWorkspace("Session correction saved with an audit event");
    renderHistory();
    renderDashboard();
    toast("Study duration corrected and audit history saved");
  } catch (error) {
    console.error("Session correction failed", error);
    toast("Could not correct this session: " + String(error));
  }
}

function renderHistory(): void {
  const logs = workspace.logs.filter(x => x.examId === workspace.selectedExamId);
  const total = logs.reduce((sum, x) => sum + x.seconds, 0);
  $("historyTotal").textContent = shortDuration(total);
  $("historyCount").textContent = String(logs.length);
  $("historyAverage").textContent = shortDuration(logs.length ? total / logs.length : 0);
  $("historyLongest").textContent = shortDuration(logs.reduce((max, x) => Math.max(max, x.seconds), 0));
  $("historyList").innerHTML = logs.length ? logs.slice(0, 60).map(log => {
    const correctionLabel = log.adjustments?.length
      ? " · " + log.adjustments.length + " audited correction(s)"
      : "";
    const adjustButton = log.sessionId
      ? '<button class="task-mini-btn" data-edit-session="' + escapeHtml(log.id) + '">ADJUST</button>'
      : "";
    return '<div class="history-row"><div><strong>' + escapeHtml(log.label) +
      '</strong><small>' + escapeHtml(log.subject) + ' · ' + escapeHtml(log.date) + ' · ' +
      (log.taskId ? "Task-linked" : "Unlinked") + correctionLabel +
      '</small></div><div class="history-actions"><time>' + shortDuration(log.seconds) +
      '</time>' + adjustButton + '</div></div>';
  }).join("") : '<div class="empty-state">Completed sessions will appear here.</div>';
}
function renderSettings(): void {
  const exam = currentExam();
  $("examDate").value = exam.date || "";
  $("nextTestName").value = exam.nextTestName || (exam.id === "jee-main" ? workspace.nextTestName : "");
  $("nextTestDate").value = exam.nextTestDate || (exam.id === "jee-main" ? workspace.nextTestDate : "");
  $("defaultFocusMinutes").value = String(workspace.preferences.defaultFocusMinutes);
  $("minimiseToTray").checked = workspace.preferences.minimiseToTray;
  $("notificationsEnabled").checked = workspace.preferences.notificationsEnabled;
  $("notificationOptions").hidden = !workspace.preferences.notificationsEnabled;
  $("notifyTests").checked = workspace.preferences.notificationCategories.tests;
  $("notifyTasks").checked = workspace.preferences.notificationCategories.tasks;
  $("notifyRevisions").checked = workspace.preferences.notificationCategories.revisions;
  $("notifySessions").checked = workspace.preferences.notificationCategories.sessions;
  $("notifySync").checked = workspace.preferences.notificationCategories.sync;
  $("quietHoursStart").value = workspace.preferences.quietHoursStart;
  $("quietHoursEnd").value = workspace.preferences.quietHoursEnd;
  $("floatingTimerEnabled").checked = workspace.preferences.floatingTimerEnabled;
  $("alwaysOnTopEnabled").checked = workspace.preferences.alwaysOnTopEnabled;
  $("glanceWidgetEnabled").checked = workspace.preferences.glanceWidgetEnabled;
  $("glanceAlwaysOnTop").checked = workspace.preferences.glanceAlwaysOnTop;
  $("pauseOnIdle").checked = workspace.preferences.pauseOnIdle;
  $("idleThresholdMinutes").value = String(workspace.preferences.idleThresholdMinutes);
  $("pauseOnLock").checked = workspace.preferences.pauseOnLock;
  $("globalShortcutsEnabled").checked = workspace.preferences.globalShortcutsEnabled;
  $("shortcutOpen").value = workspace.preferences.globalShortcuts.open;
  $("shortcutStart").value = workspace.preferences.globalShortcuts.start;
  $("shortcutQuickAdd").value = workspace.preferences.globalShortcuts.quickAdd;
  $("shortcutTogglePause").value = workspace.preferences.globalShortcuts.togglePause;
  $("devicePairState").textContent = devicePaired ? "Paired" : "Not paired";
  $("cloudSyncState").textContent = "Not connected";
}
function renderGlanceState(): void {
  const session = workspace.session;
  const sessionExam = workspace.exams.find(item => item.id === session.examId) || currentExam();
  // Preserve the active exam's source task order; do not introduce a desktop planner.
  const nextTask = selectNextScheduledTask(selectedTasks(), todayKey());
  const tasks = todayTasks()
    .filter(task => !task.done)
    .slice(0, 5)
    .map(task => ({
      id: task.id,
      title: task.title,
      subject: task.subject,
      dueDate: task.dueDate,
      done: task.done,
    }));
  const view = {
    exam: currentExam().name,
    status: session.status,
    elapsedMs: currentElapsed(),
    sessionTitle: session.taskId
      ? (workspace.tasks.find(task => task.id === session.taskId)?.title || session.label)
      : (session.status === "idle" || session.status === "stopped" ? "Ready when you are" : session.label),
    todayFocus: shortDuration(todayFocusSeconds()),
    pendingCount: todayTasks().filter(task => !task.done).length,
    nextTask: nextTask ? {
      id: nextTask.id,
      title: nextTask.title,
      subject: nextTask.subject,
      chapter: nextTask.chapter,
      dueDate: nextTask.dueDate,
      minutes: nextTask.minutes,
      priority: nextTask.priority,
      reason: nextTask.recommendationReason || (
        nextTask.origin === "website"
          ? "The website has not supplied a separate recommendation explanation."
          : "This is a locally added task, not an adaptive website recommendation."
      ),
      sourceLabel: nextTask.origin === "website" ? "WEBSITE SCHEDULE" : "LOCAL TASK",
    } : null,
    tasks,
    sessionExam: sessionExam.name,
  };
  void emit("glance-state", view).catch(error => {
    console.warn("Today Glance state update skipped", error);
  });
}

async function openTodayGlance(): Promise<void> {
  try {
    await invoke("show_glance_widget", { alwaysOnTop: workspace.preferences.glanceAlwaysOnTop });
    workspace.preferences.glanceWidgetEnabled = true;
    recordDiagnostic("info", "today-glance-opened");
    saveWorkspace("Today Glance preference saved");
    const control = document.getElementById("glanceWidgetEnabled") as HTMLInputElement | null;
    if (control) control.checked = true;
    renderGlanceState();
  } catch (error) {
    toast(`Could not open Today Glance: ${String(error)}`);
  }
}

async function hideTodayGlance(): Promise<void> {
  try {
    await invoke("hide_glance_widget");
    workspace.preferences.glanceWidgetEnabled = false;
    saveWorkspace("Today Glance hidden");
    const control = document.getElementById("glanceWidgetEnabled") as HTMLInputElement | null;
    if (control) control.checked = false;
  } catch (error) {
    toast(`Could not hide Today Glance: ${String(error)}`);
  }
}

function renderAll(): void {
  renderExamSelectors();
  renderConnection();
  renderSession();
  renderDashboard();
  renderTasks();
  updateFocusTaskOptions();
  updateNoteTaskOptions();
  renderSettings();
  renderNotes();
  renderHistory();
  renderGlanceState();
}

function addTaskFromForm(): void {
  const title = $("taskTitle").value.trim();
  if (!title) { toast("Add a task title first."); return; }
  const now = new Date().toISOString();
  const details = {
    examId: $("taskExam").value || workspace.selectedExamId,
    title, subject: $("taskSubject").value, chapter: $("taskChapter").value.trim(),
    dueDate: $("taskDueDate").value || todayKey(),
    minutes: Math.max(0, Math.min(1440, Number($("taskMinutes").value) || 0)),
    priority: $("taskPriority").value as Task["priority"],
    updatedAt: now,
    syncState: "pending" as const,
  };
  const existing = editingTaskId ? workspace.tasks.find(task => task.id === editingTaskId) : null;
  if (existing) {
    Object.assign(existing, details);
    queuePendingOperation("task", "upsert", existing.id, existing);
    saveWorkspace("Task updated locally · queued for sync");
  } else {
    const task: Task = {
      id: uid(), ...details, done: false, createdAt: now,
      origin: "desktop",
      execution: { ...EMPTY_TASK_EXECUTION, appliedEventIds: [] },
    };
    workspace.tasks.push(task);
    queuePendingOperation("task", "upsert", task.id, task);
    saveWorkspace("Task saved locally · queued for sync");
  }
  ($("taskDialog") as HTMLDialogElement).close();
  ($("taskForm") as HTMLFormElement).reset();
  editingTaskId = null;
  $("taskDialogTitle").textContent = "Add a task";
  $("saveTaskButton").textContent = "Save task";
  $("taskExam").value = workspace.selectedExamId;
  $("taskDueDate").value = todayKey();
  $("taskMinutes").value = "45";
  renderAll();
  toast(existing ? "Task updated on this computer" : "Task saved on this computer");
}
function updateNoteTaskOptions(): void {
  const selector = $("noteTaskSelect") as HTMLSelectElement;
  const currentValue = selector.value;
  const tasks = selectedTasks().slice().sort((a, b) => a.title.localeCompare(b.title));
  selector.innerHTML = '<option value="">No linked task</option>' +
    tasks.map(task => `<option value="${escapeHtml(task.id)}">${escapeHtml(task.title)}</option>`).join("");
  if (tasks.some(task => task.id === currentValue)) selector.value = currentValue;
}

function addNote(content: string): void {
  const clean = content.trim();
  if (!clean) { toast("Write a note before saving."); return; }
  const now = new Date().toISOString();
  const taskId = $("noteTaskSelect").value || null;
  const linkedTask = workspace.tasks.find(task => task.id === taskId);
  const chapter = $("noteChapter").value.trim() || linkedTask?.chapter || "";
  const note: Note = {
    id: uid(), examId: workspace.selectedExamId, taskId, chapter,
    content: clean, createdAt: now, updatedAt: now,
  };
  workspace.notes.unshift(note);
  queuePendingOperation("note", "upsert", note.id, note);
  saveWorkspace("Note saved locally · queued for sync");
  $("quickNoteInput").value = "";
  $("noteTaskSelect").value = "";
  $("noteChapter").value = "";
  renderNotes();
  toast("Note saved");
}

async function showMainWindow(): Promise<void> {
  try { await invoke("show_main_window"); }
  catch (error) {
    console.warn("Native show-main command is not available; using tray open action", error);
    void emit("tray-action", "open");
  }
}
async function openWebsite(): Promise<void> {
  try { await invoke("open_tracker_url", { url: WEBSITE_URL }); }
  catch (error) { toast(`Could not open the default browser: ${String(error)}`); }
}
async function openStudyRooms(): Promise<void> {
  const destination = new URL(WEBSITE_URL);
  destination.searchParams.set("et-page", "flow");
  try { await invoke("open_tracker_url", { url: destination.toString() }); }
  catch (error) { toast(`Could not open Study Rooms: ${String(error)}`); }
}
async function openTaskOnWebsite(task: Task): Promise<void> {
  const destination = new URL(WEBSITE_URL);
  destination.searchParams.set("et-page", "today");
  destination.searchParams.set("et-task", task.id);
  destination.searchParams.set("et-exam", task.examId);
  try { await invoke("open_tracker_url", { url: destination.toString() }); }
  catch (error) { toast(`Could not open this task in the default browser: ${String(error)}`); }
}
async function openFloatingTimer(): Promise<void> {
  try {
    await invoke("show_focus_timer", { alwaysOnTop: workspace.preferences.alwaysOnTopEnabled });
    workspace.preferences.floatingTimerEnabled = true;
    saveWorkspace();
    $("floatingTimerEnabled").checked = true;
  } catch (error) {
    toast(`Could not open floating focus window: ${String(error)}`);
  }
}
async function hideFloatingTimer(): Promise<void> {
  try { await invoke("hide_focus_timer"); }
  catch (error) { toast(`Could not hide floating timer: ${String(error)}`); }
}

async function refreshDeviceStatus(): Promise<void> {
  try { devicePaired = await invoke<boolean>("connection_status"); }
  catch { devicePaired = false; }
  renderConnection();
  renderSettings();
}

async function pairDevice(): Promise<void> {
  const input = $("pairCode") as HTMLInputElement;
  const button = $("pairButton") as HTMLButtonElement;
  const code = input.value.trim().toUpperCase().replace(/[^A-Z2-9]/g, "");
  if (code.length !== 10) { $("pairMessage").textContent = "Enter the complete 10-character code."; return; }
  button.disabled = true;
  $("pairMessage").textContent = "Connecting this computer securely…";
  try {
    await invoke("claim_device", { code, deviceName: "Exam Tracker Desktop" });
    input.value = "";
    $("pairMessage").textContent = "Device paired. Cloud workspace sync still needs the shared data bridge.";
    await refreshDeviceStatus();
    ($("pairDialog") as HTMLDialogElement).close();
    toast("This computer is paired with your account");
  } catch (error) {
    $("pairMessage").textContent = String(error);
  } finally { button.disabled = false; }
}

function openTaskDialog(task?: Task): void {
  editingTaskId = task?.id || null;
  $("taskDialogTitle").textContent = task ? "Edit task" : "Add a task";
  $("saveTaskButton").textContent = task ? "Save changes" : "Save task";
  $("taskExam").value = task?.examId || workspace.selectedExamId;
  $("taskTitle").value = task?.title || "";
  $("taskSubject").value = task?.subject || "Physics";
  $("taskChapter").value = task?.chapter || "";
  $("taskDueDate").value = task?.dueDate || todayKey();
  $("taskMinutes").value = String(task?.minutes ?? 45);
  $("taskPriority").value = task?.priority || "normal";
  ($("taskDialog") as HTMLDialogElement).showModal();
  $("taskTitle").focus();
}
function renderTimerTick(): void {
  renderSession();
  $("overviewTimer").textContent = formatDuration(currentElapsed());
  $("focusTimer").textContent = formatDuration(currentElapsed());
  renderGlanceState();
}

function shortcutInputId(action: ShortcutAction): string {
  return ({
    open: "shortcutOpen",
    start: "shortcutStart",
    quickAdd: "shortcutQuickAdd",
    togglePause: "shortcutTogglePause",
  })[action];
}

function formatShortcutFromKeyboard(event: KeyboardEvent): string | null {
  const modifiers: string[] = [];
  if (event.ctrlKey) modifiers.push("ctrl");
  if (event.altKey) modifiers.push("alt");
  if (event.shiftKey) modifiers.push("shift");

  let key = "";
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3).toLowerCase();
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(event.key)) key = event.key.toLowerCase();
  else if (event.code === "Space") key = "space";
  else if (event.code === "Enter") key = "enter";
  else if (event.code === "Escape") key = "escape";
  else if (event.code === "ArrowUp") key = "up";
  else if (event.code === "ArrowDown") key = "down";
  else if (event.code === "ArrowLeft") key = "left";
  else if (event.code === "ArrowRight") key = "right";

  if (!key || !modifiers.length) return null;
  return [...modifiers, key].join("+");
}

async function applyGlobalShortcutSettings(): Promise<void> {
  await invoke("configure_global_shortcuts", {
    enabled: workspace.preferences.globalShortcutsEnabled,
    shortcuts: [
      workspace.preferences.globalShortcuts.open,
      workspace.preferences.globalShortcuts.start,
      workspace.preferences.globalShortcuts.quickAdd,
      workspace.preferences.globalShortcuts.togglePause,
    ],
  });
}

async function finishShortcutCapture(shortcut: string | null): Promise<void> {
  const action = capturingShortcutAction;
  if (!action) return;
  capturingShortcutAction = null;

  const oldValue = workspace.preferences.globalShortcuts[action];
  if (!shortcut) {
    renderSettings();
    await applyGlobalShortcutSettings().catch(error =>
      toast(`Could not restore global shortcuts: ${String(error)}`),
    );
    return;
  }

  const duplicates = Object.entries(workspace.preferences.globalShortcuts)
    .filter(([otherAction, value]) => otherAction !== action && value === shortcut);
  if (duplicates.length) {
    renderSettings();
    await applyGlobalShortcutSettings().catch(() => undefined);
    toast("That shortcut is already assigned to another action.");
    return;
  }
  if (["alt+f4", "ctrl+alt+delete", "ctrl+shift+escape"].includes(shortcut)) {
    renderSettings();
    await applyGlobalShortcutSettings().catch(() => undefined);
    toast("That key combination is reserved by Windows.");
    return;
  }

  workspace.preferences.globalShortcuts[action] = shortcut;
  try {
    await applyGlobalShortcutSettings();
    saveWorkspace("Keyboard shortcut saved");
    renderSettings();
    toast(`Shortcut updated: ${shortcut.toUpperCase()}`);
  } catch (error) {
    workspace.preferences.globalShortcuts[action] = oldValue;
    renderSettings();
    await applyGlobalShortcutSettings().catch(() => undefined);
    toast(`Windows could not register that shortcut: ${String(error)}`);
  }
}

async function beginShortcutCapture(action: ShortcutAction): Promise<void> {
  if (capturingShortcutAction) return;
  capturingShortcutAction = action;
  const button = document.querySelector<HTMLButtonElement>(`[data-capture-shortcut="${action}"]`);
  if (button) button.textContent = "Press keys… (Esc to cancel)";
  try {
    // Temporarily release the currently registered combinations so the
    // capture key itself is not consumed by the global shortcut handler.
    await invoke("configure_global_shortcuts", {
      enabled: false,
      shortcuts: Object.values(workspace.preferences.globalShortcuts),
    });
  } catch (error) {
    capturingShortcutAction = null;
    renderSettings();
    toast(`Could not start shortcut capture: ${String(error)}`);
  }
}

function handleShortcutCapture(event: KeyboardEvent): void {
  if (!capturingShortcutAction) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    void finishShortcutCapture(null);
    return;
  }
  const shortcut = formatShortcutFromKeyboard(event);
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!shortcut) {
    toast("Use a letter, number, F-key, Space, Enter or arrow key with Ctrl, Alt or Shift.");
    return;
  }
  void finishShortcutCapture(shortcut);
}

type LauncherAction =
  | "overview" | "tasks" | "focus" | "notes" | "history" | "settings"
  | "new-task" | "new-note" | "floating-timer" | "open-website" | "open-study-rooms" | "start-focus";

function launcherActionLabel(action: LauncherAction): { title: string; subtitle: string; glyph: string } {
  const options: Record<LauncherAction, { title: string; subtitle: string; glyph: string }> = {
    overview: { title: "Open overview", subtitle: "Your daily study workspace", glyph: "⌂" },
    tasks: { title: "Open tasks", subtitle: "View, edit and complete tasks", glyph: "☷" },
    focus: { title: "Open focus workspace", subtitle: "Start or resume a study session", glyph: "◷" },
    notes: { title: "Open quick notes", subtitle: "Capture a formula or reminder", glyph: "▤" },
    history: { title: "Study history", subtitle: "Review completed focus sessions", glyph: "↗" },
    settings: { title: "Open settings", subtitle: "Exams, shortcuts and preferences", glyph: "⚙" },
    "new-task": { title: "Create a task", subtitle: "Quick Capture a new action", glyph: "＋" },
    "new-note": { title: "Create a quick note", subtitle: "Save an idea without leaving the keyboard", glyph: "✎" },
    "floating-timer": { title: "Show floating timer", subtitle: "Open the compact focus window", glyph: "◱" },
    "open-website": { title: "Open Exam Tracker website", subtitle: "Continue in your default browser", glyph: "↗" },
    "open-study-rooms": { title: "Open Study Rooms", subtitle: "Continue in shared Flow on the website", glyph: "◉" },
    "start-focus": { title: "Start an unlinked session", subtitle: "Begin a focus session without a task", glyph: "▶" },
  };
  return options[action];
}

function renderLauncherResults(query = ""): void {
  const target = $("launcherResults");
  const normalised = query.trim().toLocaleLowerCase();
  const actions: LauncherAction[] = [
    "overview", "tasks", "focus", "notes", "history", "settings",
    "new-task", "new-note", "floating-timer", "open-website", "open-study-rooms", "start-focus",
  ];
  const actionHtml = actions.map(action => ({ action, ...launcherActionLabel(action) }))
    .filter(item => !normalised ||
      `${item.title} ${item.subtitle}`.toLocaleLowerCase().includes(normalised))
    .map(item => `
      <button class="launcher-result" type="button" role="option" data-launcher-action="${item.action}">
        <span class="launcher-result-glyph">${item.glyph}</span>
        <span class="launcher-result-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.subtitle)}</small></span>
        <kbd>↵</kbd>
      </button>`).join("");

  const matchingTasks = workspace.tasks
    .filter(task => task.examId === workspace.selectedExamId)
    .filter(task => !normalised ||
      `${task.title} ${task.subject} ${task.chapter}`.toLocaleLowerCase().includes(normalised))
    .sort((a, b) => Number(a.done) - Number(b.done) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6);
  const taskHtml = matchingTasks.length ? `
    <div class="launcher-section-label">MATCHING TASKS</div>
    ${matchingTasks.map(task => `
      <div class="launcher-task-row">
        <button class="launcher-result" type="button" role="option" data-launcher-task="${escapeHtml(task.id)}">
          <span class="launcher-result-glyph">${task.done ? "✓" : "□"}</span>
          <span class="launcher-result-copy"><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml([task.subject, task.chapter, task.dueDate].filter(Boolean).join(" · "))}</small></span>
        </button>
        ${task.done ? "" : `<button class="launcher-start-task" type="button" data-launcher-start-task="${escapeHtml(task.id)}">START</button>`}
      </div>`).join("")}`
    : "";

  target.innerHTML = (actionHtml ? `<div class="launcher-section-label">QUICK ACTIONS</div>${actionHtml}` : "") +
    taskHtml +
    (!actionHtml && !taskHtml ? '<div class="launcher-empty">No commands or tasks match that search.</div>' : "");
}

function openLauncher(): void {
  if (capturingShortcutAction) return;
  recordDiagnostic("info", "quick-launcher-opened");
  renderLauncherResults("");
  const dialog = $("launcherDialog") as HTMLDialogElement;
  if (!dialog.open) dialog.showModal();
  $("launcherSearch").value = "";
  $("launcherSearch").focus();
}

function runLauncherAction(action: LauncherAction): void {
  ($("launcherDialog") as HTMLDialogElement).close();
  switch (action) {
    case "overview": navigate("overview"); break;
    case "tasks": navigate("tasks"); break;
    case "focus": navigate("focus"); break;
    case "notes": navigate("notes"); $("quickNoteInput").focus(); break;
    case "history": navigate("history"); break;
    case "settings": navigate("settings"); break;
    case "new-task": navigate("tasks"); openTaskDialog(); break;
    case "new-note": navigate("notes"); $("quickNoteInput").focus(); break;
    case "floating-timer": void openFloatingTimer(); break;
    case "open-website": void openWebsite(); break;
    case "open-study-rooms": void openStudyRooms(); break;
    case "start-focus": navigate("focus"); startSession(); break;
  }
}

function handleLauncherKeydown(event: KeyboardEvent): void {
  if (!($("launcherDialog") as HTMLDialogElement).open) return;
  const buttons = [...$("launcherResults").querySelectorAll<HTMLButtonElement>(
    ".launcher-result, .launcher-start-task",
  )].filter(button => !button.disabled);
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown"
      ? (current + 1) % buttons.length
      : (current <= 0 ? buttons.length - 1 : current - 1);
    buttons[next]?.focus();
  } else if (event.key === "Enter" && document.activeElement === $("launcherSearch")) {
    event.preventDefault();
    buttons[0]?.click();
  } else if (event.key === "Escape") {
    ($("launcherDialog") as HTMLDialogElement).close();
  }
}

function bindEvents(): void {
  window.addEventListener("keydown", handleShortcutCapture, true);
  window.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "k" && !capturingShortcutAction) {
      event.preventDefault();
      openLauncher();
      return;
    }
    handleLauncherKeydown(event);
  });
  $("openLauncher").addEventListener("click", openLauncher);
  $("launcherSearch").addEventListener("input", () => renderLauncherResults($("launcherSearch").value));
  $("launcherResults").addEventListener("click", event => {
    const target = event.target as HTMLElement;
    const startTask = target.closest<HTMLElement>("[data-launcher-start-task]");
    if (startTask) {
      const task = workspace.tasks.find(item => item.id === startTask.dataset.launcherStartTask);
      ($("launcherDialog") as HTMLDialogElement).close();
      if (task) { navigate("focus"); startSession(task); }
      return;
    }
    const taskButton = target.closest<HTMLElement>("[data-launcher-task]");
    if (taskButton) {
      const task = workspace.tasks.find(item => item.id === taskButton.dataset.launcherTask);
      ($("launcherDialog") as HTMLDialogElement).close();
      if (task) {
        if (task.origin === "website") void openTaskOnWebsite(task);
        else { navigate("tasks"); openTaskDialog(task); }
      }
      return;
    }
    const actionButton = target.closest<HTMLElement>("[data-launcher-action]");
    if (actionButton) runLauncherAction(actionButton.dataset.launcherAction as LauncherAction);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-capture-shortcut]").forEach(button => {
    button.addEventListener("click", () => {
      const action = button.dataset.captureShortcut as ShortcutAction | undefined;
      if (action) void beginShortcutCapture(action);
    });
  });
  document.querySelectorAll<HTMLButtonElement>("[data-page]").forEach(button => {
    button.addEventListener("click", () => navigate(button.dataset.page || "overview"));
  });
  $("examPicker").addEventListener("change", () => {
    workspace.selectedExamId = $("examPicker").value;
    saveWorkspace();
    renderAll();
  });
  $("openSettingsTop").addEventListener("click", () => navigate("settings"));
  $("quickAddTop").addEventListener("click", () => openTaskDialog());
  $("overviewAddTask").addEventListener("click", () => openTaskDialog());
  $("addTaskButton").addEventListener("click", () => openTaskDialog());
  $("taskForm").addEventListener("submit", event => { event.preventDefault(); addTaskFromForm(); });
  $("taskFilters").addEventListener("click", event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-filter]");
    if (!button) return;
    currentTaskFilter = button.dataset.filter || "today";
    document.querySelectorAll(".filter-tab").forEach(node => node.classList.toggle("active", node === button));
    renderTasks();
  });
  $("taskSubjectFilter").addEventListener("change", () => {
    currentSubjectFilter = $("taskSubjectFilter").value;
    renderTasks();
  });
  document.addEventListener("click", event => {
    const target = event.target as HTMLElement;
    const complete = target.closest<HTMLElement>("[data-complete-task]");
    if (complete) {
      const task = workspace.tasks.find(x => x.id === complete.dataset.completeTask);
      if (task) {
        if (task.done) reopenTask(task); else completeTask(task);
        renderAll();
      }
      return;
    }
    const partialTask = target.closest<HTMLElement>("[data-partial-task]");
    if (partialTask) {
      const task = workspace.tasks.find(item => item.id === partialTask.dataset.partialTask);
      if (task) { markTaskPartial(task); renderAll(); }
      return;
    }
    const defer = target.closest<HTMLElement>("[data-defer-task]");
    if (defer) {
      const task = workspace.tasks.find(item => item.id === defer.dataset.deferTask);
      if (task) { deferTask(task); renderAll(); }
      return;
    }
    const editSession = target.closest<HTMLElement>("[data-edit-session]");
    if (editSession) {
      adjustStudyLog(editSession.dataset.editSession || "");
      return;
    }
    const openTask = target.closest<HTMLElement>("[data-open-task]");
    if (openTask) {
      const task = workspace.tasks.find(x => x.id === openTask.dataset.openTask);
      if (task) {
        if (task.origin === "website") void openTaskOnWebsite(task);
        else openTaskDialog(task);
      }
      return;
    }
    const editTask = target.closest<HTMLElement>("[data-edit-task]");
    if (editTask) {
      const task = workspace.tasks.find(x => x.id === editTask.dataset.editTask);
      if (task) openTaskDialog(task);
      return;
    }
    const start = target.closest<HTMLElement>("[data-start-task]");
    if (start) {
      const task = workspace.tasks.find(x => x.id === start.dataset.startTask);
      if (task) { navigate("focus"); startSession(task); }
      return;
    }
    const remove = target.closest<HTMLElement>("[data-delete-task]");
    if (remove) {
      const task = workspace.tasks.find(x => x.id === remove.dataset.deleteTask);
      if (task && confirm(`Delete "${task.title}" from this computer?`)) {
        workspace.tasks = workspace.tasks.filter(x => x.id !== task.id);
        queuePendingOperation("task", "delete", task.id, { id: task.id, examId: task.examId });
        saveWorkspace("Task deleted locally · queued for sync"); renderAll(); toast("Task deleted");
      }
      return;
    }
    const edit = target.closest<HTMLElement>("[data-edit-note]");
    if (edit) {
      const note = workspace.notes.find(x => x.id === edit.dataset.editNote);
      if (!note) return;
      const updated = prompt("Edit note", note.content);
      if (updated !== null && updated.trim()) {
        note.content = updated.trim(); note.updatedAt = new Date().toISOString();
        queuePendingOperation("note", "upsert", note.id, note);
        saveWorkspace("Note updated locally · queued for sync"); renderNotes();
      }
      return;
    }
    const deleteNote = target.closest<HTMLElement>("[data-delete-note]");
    if (deleteNote) {
      const note = workspace.notes.find(x => x.id === deleteNote.dataset.deleteNote);
      if (note && confirm("Delete this note from this computer?")) {
        workspace.notes = workspace.notes.filter(x => x.id !== note.id);
        queuePendingOperation("note", "delete", note.id, { id: note.id, examId: note.examId });
        saveWorkspace("Note deleted locally · queued for sync"); renderNotes();
      }
    }
  });

  $("overviewStart").addEventListener("click", () => { navigate("focus"); startSession(); });
  $("focusStart").addEventListener("click", () => {
    const task = workspace.tasks.find(x => x.id === $("focusTaskSelect").value) || null;
    startSession(task);
  });
  $("overviewPause").addEventListener("click", pauseSession);
  $("focusPause").addEventListener("click", pauseSession);
  $("overviewResume").addEventListener("click", resumeSession);
  $("focusResume").addEventListener("click", resumeSession);
  $("overviewStop").addEventListener("click", stopSession);
  $("focusStop").addEventListener("click", stopSession);
  $("showFloatingTimer").addEventListener("click", () => void openFloatingTimer());
  $("focusTaskSelect").addEventListener("change", () => {
    const task = workspace.tasks.find(x => x.id === $("focusTaskSelect").value);
    if (task) {
      $("focusSubjectSelect").value = task.subject;
      $("focusLabel").value = task.title;
    }
  });
  $("saveQuickNote").addEventListener("click", () => addNote($("quickNoteInput").value));
  $("addNoteButton").addEventListener("click", () => { $("quickNoteInput").focus(); });
  $("addExamProfile").addEventListener("click", () => {
    const name = $("customExamName").value.trim();
    if (!name) { toast("Enter an examination name first."); return; }
    if (workspace.exams.some(exam => exam.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      toast("An examination profile with that name already exists.");
      return;
    }
    const exam: Exam = {
      id: `custom-${uid()}`, name, date: "", nextTestName: "", nextTestDate: "", custom: true,
    };
    workspace.exams.push(exam);
    workspace.selectedExamId = exam.id;
    $("customExamName").value = "";
    saveWorkspace("New examination profile saved locally");
    renderAll();
    toast(`${name} profile created`);
  });
  $("saveExamSettings").addEventListener("click", () => {
    const exam = currentExam();
    exam.date = $("examDate").value;
    exam.nextTestName = $("nextTestName").value.trim();
    exam.nextTestDate = $("nextTestDate").value;
    // Keep the old top-level JEE Main fields readable for older website-era backups.
    if (exam.id === "jee-main") {
      workspace.nextTestName = exam.nextTestName;
      workspace.nextTestDate = exam.nextTestDate;
    }
    saveWorkspace("Exam schedule saved locally");
    renderDashboard();
    toast("Exam schedule saved");
  });
  $("settingsExam").addEventListener("change", () => {
    workspace.selectedExamId = $("settingsExam").value;
    saveWorkspace();
    renderAll();
  });
  $("defaultFocusMinutes").addEventListener("change", () => {
    workspace.preferences.defaultFocusMinutes = Math.max(5, Math.min(240, Number($("defaultFocusMinutes").value) || 50));
    saveWorkspace();
  });
  $("minimiseToTray").addEventListener("change", async () => {
    workspace.preferences.minimiseToTray = $("minimiseToTray").checked;
    saveWorkspace();
    try { await invoke("set_minimise_to_tray", { enabled: workspace.preferences.minimiseToTray }); }
    catch (error) { toast(`Could not update close behaviour: ${String(error)}`); }
  });
  $("notificationsEnabled").addEventListener("change", async () => {
    const requested = $("notificationsEnabled").checked;
    if (requested) {
      const granted = await requestNativeNotificationPermission();
      if (!granted) {
        $("notificationsEnabled").checked = false;
        workspace.preferences.notificationsEnabled = false;
        saveWorkspace("Notifications remain disabled");
        renderSettings();
        toast("Windows notification permission was not granted. Notifications remain off.");
        return;
      }
    }
    workspace.preferences.notificationsEnabled = requested;
    saveWorkspace();
    renderSettings();
    if (requested) {
      await runLocalReminderChecks();
      toast("Native notifications enabled with your selected categories and quiet hours.");
    } else {
      toast("Native notifications disabled.");
    }
  });
  const notificationCategoryControls: Array<[string, NotificationCategory]> = [
    ["notifyTests", "tests"],
    ["notifyTasks", "tasks"],
    ["notifyRevisions", "revisions"],
    ["notifySessions", "sessions"],
    ["notifySync", "sync"],
  ];
  for (const [elementId, category] of notificationCategoryControls) {
    $(elementId).addEventListener("change", () => {
      workspace.preferences.notificationCategories[category] = $(elementId).checked;
      saveWorkspace("Notification categories saved");
    });
  }
  $("quietHoursStart").addEventListener("change", () => {
    workspace.preferences.quietHoursStart = $("quietHoursStart").value || "22:00";
    saveWorkspace("Quiet hours saved");
  });
  $("quietHoursEnd").addEventListener("change", () => {
    workspace.preferences.quietHoursEnd = $("quietHoursEnd").value || "07:00";
    saveWorkspace("Quiet hours saved");
  });
  $("testNotification").addEventListener("click", async () => {
    if (!workspace.preferences.notificationsEnabled) {
      toast("Turn on native notifications first.");
      return;
    }
    if (!(await requestNativeNotificationPermission())) {
      toast("Windows notification permission is not available.");
      return;
    }
    try {
      sendNotification({
        title: "Exam Tracker · Test notification",
        body: "Native Windows notifications are connected. Quiet hours do not block this manual test.",
      });
      toast("Test notification sent to Windows.");
    } catch (error) {
      toast(`Windows did not accept the test notification: ${String(error)}`);
    }
  });
  $("floatingTimerEnabled").addEventListener("change", async () => {
    workspace.preferences.floatingTimerEnabled = $("floatingTimerEnabled").checked;
    saveWorkspace();
    if (workspace.preferences.floatingTimerEnabled) await openFloatingTimer();
    else await hideFloatingTimer();
  });
  $("alwaysOnTopEnabled").addEventListener("change", async () => {
    workspace.preferences.alwaysOnTopEnabled = $("alwaysOnTopEnabled").checked;
    saveWorkspace();
    try {
      await invoke("set_focus_timer_always_on_top", { enabled: workspace.preferences.alwaysOnTopEnabled });
    } catch (error) {
      toast(`Could not update floating timer z-order: ${String(error)}`);
    }
  });
  $("glanceWidgetEnabled").addEventListener("change", () => {
    if ($("glanceWidgetEnabled").checked) void openTodayGlance();
    else void hideTodayGlance();
  });
  $("glanceAlwaysOnTop").addEventListener("change", async () => {
    workspace.preferences.glanceAlwaysOnTop = $("glanceAlwaysOnTop").checked;
    saveWorkspace("Today Glance z-order preference saved");
    try {
      await invoke("set_glance_widget_always_on_top", { enabled: workspace.preferences.glanceAlwaysOnTop });
    } catch (error) {
      console.warn("Today Glance z-order will be applied next time it opens", error);
    }
  });
  const applyIdleSettings = async () => {
    try {
      await invoke("set_idle_monitor_settings", {
        enabled: workspace.preferences.pauseOnIdle,
        idleThresholdMinutes: workspace.preferences.idleThresholdMinutes,
      });
    } catch (error) {
      toast(`Could not update Windows idle monitoring: ${String(error)}`);
    }
  };
  $("pauseOnIdle").addEventListener("change", async () => {
    workspace.preferences.pauseOnIdle = $("pauseOnIdle").checked;
    saveWorkspace("Idle pause preference saved");
    await applyIdleSettings();
  });
  $("idleThresholdMinutes").addEventListener("change", async () => {
    workspace.preferences.idleThresholdMinutes = Math.max(1, Math.min(120, Number($("idleThresholdMinutes").value) || 10));
    saveWorkspace("Idle threshold saved");
    await applyIdleSettings();
  });
  $("pauseOnLock").addEventListener("change", () => {
    workspace.preferences.pauseOnLock = $("pauseOnLock").checked;
    saveWorkspace("Lock and sleep preference saved");
  });
  $("globalShortcutsEnabled").addEventListener("change", async () => {
    const enabled = $("globalShortcutsEnabled").checked;
    const previous = workspace.preferences.globalShortcutsEnabled;
    workspace.preferences.globalShortcutsEnabled = enabled;
    try {
      await applyGlobalShortcutSettings();
      saveWorkspace("Global shortcut preference saved");
      toast(enabled ? "Global shortcuts enabled" : "Global shortcuts disabled");
    } catch (error) {
      workspace.preferences.globalShortcutsEnabled = previous;
      $("globalShortcutsEnabled").checked = previous;
      toast(`Could not update global shortcuts: ${String(error)}`);
    }
  });
  $("startupToggle").addEventListener("change", async () => {
    const enabled = $("startupToggle").checked;
    try {
      if (enabled) await enable(); else await disable();
      localStorage.setItem(STARTUP_PREFERENCE_KEY, enabled ? "enabled" : "disabled");
      localStorage.setItem(STARTUP_OPT_IN_VERSION_KEY, enabled ? "1" : "0");
      toast(enabled ? "Launch at Windows sign-in enabled" : "Launch at Windows sign-in disabled");
    } catch (error) {
      $("startupToggle").checked = await isEnabled().catch(() => false);
      toast(`Could not change startup setting: ${String(error)}`);
    }
  });
  $("copyDiagnostics").addEventListener("click", () => { void copyDiagnosticReport(); });
  $("openWebSettings").addEventListener("click", openWebsite);
  $("openPairingInstructions").addEventListener("click", openWebsite);
  $("pairDeviceButton").addEventListener("click", () => ($("pairDialog") as HTMLDialogElement).showModal());
  $("pairButton").addEventListener("click", pairDevice);
  $("disconnectButton").addEventListener("click", async () => {
    try {
      await invoke("disconnect_device");
      await refreshDeviceStatus();
      toast("This computer has been disconnected");
    } catch (error) { toast(String(error)); }
  });
  window.addEventListener("online", renderConnection);
  window.addEventListener("offline", renderConnection);
  window.addEventListener("beforeunload", () => {
    if (workspace.session.status === "running" && workspace.session.sessionId) {
      try {
        const event = makeSessionEvent("INTERRUPT", workspace.session.sessionId, workspace.session.sequence + 1, {
          elapsedMs: currentElapsed(), reason: "application-closing",
        });
        workspace.session = applySessionEvent(workspace.session, event);
        workspace.sessionEvents.push(event);
        saveWorkspace("Session checkpointed before closing");
      } catch (error) { console.error("Could not checkpoint session on close", error); }
    }
  });
}

async function initStartupPreference(): Promise<void> {
  // The previous companion auto-enabled startup on first launch. Do not carry
  // that automatic default forward as if it were the student's consent.
  const explicitOptIn = localStorage.getItem(STARTUP_OPT_IN_VERSION_KEY) === "1";
  if (!explicitOptIn) {
    await disable().catch(error => console.warn("Could not clear legacy automatic startup", error));
    localStorage.setItem(STARTUP_PREFERENCE_KEY, "disabled");
  }
  const enabled = explicitOptIn && await isEnabled().catch(() => false);
  $("startupToggle").checked = enabled;
  try { await invoke("set_minimise_to_tray", { enabled: workspace.preferences.minimiseToTray }); }
  catch (error) { console.warn("Could not apply minimise-to-tray preference", error); }
}
async function initTrayActions(): Promise<void> {
  try {
    await listen("desktop-quit-request", async () => {
      try {
        if (workspace.session.status === "running" && workspace.session.sessionId) {
          const event = makeSessionEvent(
            "INTERRUPT",
            workspace.session.sessionId,
            workspace.session.sequence + 1,
            { elapsedMs: currentElapsed(), reason: "application-quit" },
          );
          appendEvent(event);
          segmentStartedAt = null;
        } else {
          saveWorkspace("Preparing to quit · saving local changes");
        }
        await flushNativeWorkspaceSave();
        await invoke("quit_confirmed");
      } catch (error) {
        console.error("Could not flush the workspace before quit", error);
        const forceQuit = confirm(
          "Exam Tracker could not confirm that the latest local snapshot was saved. Quit anyway? Unsaved recent changes may be lost.",
        );
        if (forceQuit) await invoke("quit_confirmed");
        else toast("Quit cancelled. Your workspace remains open.");
      }
    });
    await listen<{ type: string; idleMs?: number }>("system-focus-interruption", signalEvent => {
      const reason = signalEvent.payload.type;
      const session = workspace.session;
      if (!session.sessionId || session.status !== "running") return;

      let shouldPause = false;
      let elapsedMs = currentElapsed();
      let pauseReason = reason;

      if (reason === "idle" && workspace.preferences.pauseOnIdle) {
        shouldPause = true;
        // GetLastInputInfo reports the full current idle window. Remove that
        // window from already-checkpointed duration before pausing.
        const inactiveMs = Math.max(0, Number(signalEvent.payload.idleMs) || 0);
        elapsedMs = Math.max(0, currentElapsed() - inactiveMs);
        pauseReason = "idle-threshold";
      } else if ((reason === "locked" || reason === "sleep") && workspace.preferences.pauseOnLock) {
        shouldPause = true;
        pauseReason = reason === "locked" ? "computer-locked" : "computer-sleep";
      } else if (reason === "wake" && workspace.preferences.pauseOnLock) {
        // The suspend notification may not be processed until Windows resumes.
        // Use the last durable checkpoint to avoid crediting unknown sleep time.
        shouldPause = true;
        elapsedMs = session.elapsedMs;
        pauseReason = "computer-sleep-recovery";
      }

      if (!shouldPause) return;
      const interruptEvent = makeSessionEvent(
        "INTERRUPT", session.sessionId, session.sequence + 1,
        { elapsedMs, reason: pauseReason },
      );
      appendEvent(interruptEvent);
      segmentStartedAt = null;
      recordDiagnostic("warn", "session-interrupted");
      renderAll();
      toast(reason === "idle"
        ? "Focus paused after the configured idle period."
        : "Focus paused because Windows locked or suspended this computer. Resume manually.");
      void notifyOnce(
        "sessions",
        `session-interrupted:${session.sessionId}:${pauseReason}`,
        "Focus session paused",
        reason === "idle"
          ? "Your session was paused and the measured idle interval was excluded from focused time."
          : "Your session was paused because the computer locked or went to sleep.",
      );
    });
    await listen<string>("focus-action", event => {
      if (event.payload === "start") { navigate("focus"); startSession(); }
      else if (event.payload === "pause") pauseSession();
      else if (event.payload === "resume") resumeSession();
      else if (event.payload === "stop") stopSession();
    });
    await listen<{ type: string; taskId?: string | null }>("glance-action", event => {
      const { type, taskId } = event.payload;
      if (type === "start") {
        navigate("focus");
        startSession();
      } else if (type === "pause") {
        pauseSession();
      } else if (type === "resume") {
        resumeSession();
      } else if (type === "stop") {
        stopSession();
      } else if (type === "add-task") {
        navigate("tasks");
        openTaskDialog();
      } else if (type === "open-main") {
        void showMainWindow();
      } else if (type === "widget-hidden") {
        workspace.preferences.glanceWidgetEnabled = false;
        saveWorkspace("Today Glance hidden");
      } else if (type === "start-task" && taskId) {
        const task = workspace.tasks.find(item => item.id === taskId);
        if (task && !task.done) {
          navigate("focus");
          startSession(task);
        }
      } else if (type === "complete-task" && taskId) {
        const task = workspace.tasks.find(item => item.id === taskId);
        if (task) { completeTask(task); renderAll(); }
      } else if (type === "partial-task" && taskId) {
        const task = workspace.tasks.find(item => item.id === taskId);
        if (task) { markTaskPartial(task); renderAll(); }
      } else if (type === "defer-task" && taskId) {
        const task = workspace.tasks.find(item => item.id === taskId);
        if (task) { deferTask(task); renderAll(); }
      } else if (type === "open-task" && taskId) {
        const task = workspace.tasks.find(item => item.id === taskId);
        if (task) {
          if (task.origin === "website") {
            void openTaskOnWebsite(task);
          } else {
            void showMainWindow();
            navigate("tasks");
            openTaskDialog(task);
          }
        }
      }
    });
    await listen<string>("tray-action", event => {
      const action = event.payload;
      if (action === "open") navigate("overview");
      else if (action === "today" || action === "quick-add") {
        navigate("tasks");
        if (action === "quick-add") openTaskDialog();
      } else if (action === "focus") navigate("focus");
      else if (action === "study-rooms") void openStudyRooms();
      else if (action === "settings") navigate("settings");
      else if (action === "floating") void openFloatingTimer();
      else if (action === "glance") void openTodayGlance();
      else if (action === "toggle-pause") {
        if (workspace.session.status === "running") pauseSession();
        else if (workspace.session.status === "paused" || workspace.session.status === "interrupted") resumeSession();
        else { navigate("focus"); toast("Start a focus session before using pause / resume."); }
      }
      else if (action === "pause") pauseSession();
      else if (action === "resume") resumeSession();
      else if (action === "stop") stopSession();
      else if (action === "start") { navigate("focus"); startSession(); }
    });
  } catch (error) { console.warn("Tray action listener is unavailable", error); }
}

async function init(): Promise<void> {
  await restoreNativeWorkspace();
  markRecoveredSessionInterrupted();
  recordDiagnostic("info", "workspace-initialized");
  bindEvents();
  renderExamSelectors();
  renderAll();
  await Promise.all([refreshDeviceStatus(), initStartupPreference(), initTrayActions()]);
  try {
    await invoke("set_idle_monitor_settings", {
      enabled: workspace.preferences.pauseOnIdle,
      idleThresholdMinutes: workspace.preferences.idleThresholdMinutes,
    });
    await applyGlobalShortcutSettings();
  } catch (error) {
    console.warn("A native desktop preference could not be applied", error);
  }
  await initNotificationActionListener();
  if (workspace.preferences.glanceWidgetEnabled) {
    await invoke("show_glance_widget", { alwaysOnTop: workspace.preferences.glanceAlwaysOnTop })
      .catch(error => console.warn("Today Glance could not be restored", error));
  }
  updateFocusTaskOptions();
  await runLocalReminderChecks();
  window.setInterval(renderTimerTick, 1000);
  window.setInterval(checkpointSession, 15_000);
  window.setInterval(() => { void runLocalReminderChecks(); }, 10 * 60_000);
  renderConnection();
}
void init();
