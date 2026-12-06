import "./style.css";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
type GlanceTask = { id: string; title: string; subject: string; dueDate: string; done: boolean };
type GlanceView = {
  exam: string;
  status: "idle" | "running" | "paused" | "interrupted" | "stopped";
  elapsedMs: number;
  sessionTitle: string;
  todayFocus: string;
  pendingCount: number;
  nextTask?: {
    id: string; title: string; subject: string; chapter?: string; dueDate: string;
    minutes: number; priority: string; reason: string; sourceLabel: string;
  } | null;
  tasks: GlanceTask[];
};
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const win = getCurrentWindow();

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] || char);
}
function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = seconds % 60;
  return [hours, minutes, remaining].map(value => String(value).padStart(2, "0")).join(":");
}
function render(view: GlanceView): void {
  $("glanceExam").textContent = view.exam.toUpperCase();
  $("glanceStatus").textContent = view.status.toUpperCase();
  $("glanceStatus").className = `glance-status ${view.status}`;
  $("glanceClock").textContent = formatTime(view.elapsedMs);
  $("glanceSessionTitle").textContent = view.sessionTitle;
  $("glanceStart").hidden = ["running", "paused", "interrupted"].includes(view.status);
  $("glancePause").hidden = view.status !== "running";
  $("glanceResume").hidden = view.status !== "paused" && view.status !== "interrupted";
  $("glanceStop").hidden = !["running", "paused", "interrupted"].includes(view.status);
  $("glanceTaskCount").textContent = `${view.pendingCount} pending`;
  $("glanceFocusTotal").textContent = `${view.todayFocus} focused today`;
  const next = view.nextTask;
  $("glanceNextTitle").textContent = next?.title || "Waiting for your website plan";
  $("glanceNextMeta").textContent = next
    ? [next.subject, next.chapter, next.dueDate ? `Due ${next.dueDate}` : "", next.minutes ? `${next.minutes} min` : "", next.priority].filter(Boolean).join(" · ")
    : "No scheduled task is available in the connected plan.";
  $("glanceNextReason").textContent = next
    ? `${next.sourceLabel} · ${next.reason}`
    : "The website remains the source of preparation priorities. Desktop does not invent a recommendation.";
  $("glanceNextStart").hidden = !next;
  $("glanceNextComplete").hidden = !next;
  $("glanceNextPartial").hidden = !next;
  $("glanceNextDefer").hidden = !next;
  $("glanceNextOpen").hidden = !next;
  if (next) {
    for (const id of ["glanceNextStart", "glanceNextComplete", "glanceNextPartial", "glanceNextDefer", "glanceNextOpen"]) {
      ( $(id) as HTMLButtonElement ).dataset.taskId = next.id;
    }
  }
  const tasks = view.tasks || [];
  $("glanceTaskList").innerHTML = tasks.length ? tasks.slice(0, 5).map(task => `
    <div class="glance-task-row">
      <button class="glance-task-copy" type="button" data-open-task="${escapeHtml(task.id)}">
        <span class="glance-task-title">${escapeHtml(task.title)}</span>
        <small>${escapeHtml([task.subject, task.dueDate].filter(Boolean).join(" · "))}</small>
      </button>
      <button class="glance-task-start" type="button" data-start-task="${escapeHtml(task.id)}">START</button>
    </div>`).join("") : '<div class="glance-empty">No pending tasks for today.</div>';
}

async function act(type: string, taskId?: string): Promise<void> {
  await emit("glance-action", { type, taskId: taskId || null });
}
$("glanceNextStart").addEventListener("click", () => {
  const taskId = ($("glanceNextStart") as HTMLButtonElement).dataset.taskId;
  if (taskId) void act("start-task", taskId);
});
$("glanceNextOpen").addEventListener("click", () => {
  const taskId = ($("glanceNextOpen") as HTMLButtonElement).dataset.taskId;
  if (taskId) void act("open-task", taskId);
});
$("glanceNextComplete").addEventListener("click", () => {
  const taskId = ($("glanceNextComplete") as HTMLButtonElement).dataset.taskId;
  if (taskId) void act("complete-task", taskId);
});
$("glanceNextPartial").addEventListener("click", () => {
  const taskId = ($("glanceNextPartial") as HTMLButtonElement).dataset.taskId;
  if (taskId) void act("partial-task", taskId);
});
$("glanceNextDefer").addEventListener("click", () => {
  const taskId = ($("glanceNextDefer") as HTMLButtonElement).dataset.taskId;
  if (taskId) void act("defer-task", taskId);
});
$("glanceStart").addEventListener("click", () => void act("start"));
$("glancePause").addEventListener("click", () => void act("pause"));
$("glanceResume").addEventListener("click", () => void act("resume"));
$("glanceStop").addEventListener("click", () => void act("stop"));
$("glanceAddTask").addEventListener("click", () => void act("add-task"));
$("glanceOpenMain").addEventListener("click", () => void act("open-main"));
$("glanceHide").addEventListener("click", async () => {
  try {
    await emit("glance-action", { type: "widget-hidden" });
    await win.hide();
  } catch (error) {
    console.warn("Could not hide Today Glance", error);
  }
});
$("glanceTaskList").addEventListener("click", event => {
  const target = event.target as HTMLElement;
  const start = target.closest<HTMLElement>("[data-start-task]");
  if (start) {
    void act("start-task", start.dataset.startTask);
    return;
  }
  const open = target.closest<HTMLElement>("[data-open-task]");
  if (open) void act("open-task", open.dataset.openTask);
});

void listen<GlanceView>("glance-state", event => render(event.payload));
void listen("glance-window-hide", async () => { await win.hide(); });
render({
  exam: "JEE MAIN",
  status: "idle",
  elapsedMs: 0,
  sessionTitle: "Ready when you are",
  todayFocus: "0m",
  pendingCount: 0,
  nextTask: null,
  tasks: [],
});
