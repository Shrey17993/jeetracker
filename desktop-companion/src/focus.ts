import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";

type SessionView = {
  status: "idle" | "running" | "paused" | "interrupted" | "stopped";
  elapsedMs: number;
  title: string;
  subject: string;
  exam: string;
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let currentStatus: SessionView["status"] = "idle";

function formatTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = seconds % 60;
  return [hours, minutes, remaining].map(value => String(value).padStart(2, "0")).join(":");
}

function render(view: SessionView): void {
  currentStatus = view.status;
  $("floatClock").textContent = formatTime(view.elapsedMs);
  $("floatTask").textContent = view.title || "Ready when you are";
  $("floatMeta").textContent = [view.subject, view.exam].filter(Boolean).join(" · ") || "Choose a task in Exam Tracker Desktop";
  $("floatStatus").textContent = view.status.toUpperCase();
  $("floatStatus").className = `float-status ${view.status}`;
  $("floatStart").hidden = view.status === "running" || view.status === "paused" || view.status === "interrupted";
  $("floatPause").hidden = view.status !== "running";
  $("floatResume").hidden = view.status !== "paused" && view.status !== "interrupted";
  $("floatStop").hidden = view.status !== "running" && view.status !== "paused" && view.status !== "interrupted";
  $("floatFooterText").textContent = view.status === "running"
    ? "Focus session active"
    : view.status === "paused" || view.status === "interrupted"
      ? "Session paused · no time is being added"
      : "Session state syncs with the desktop workspace";
  document.querySelector(".float-live-dot")?.classList.toggle("running", view.status === "running");
}

async function sendAction(action: "start" | "pause" | "resume" | "stop"): Promise<void> {
  await emit("focus-action", action);
}
async function hide(): Promise<void> {
  try { await invoke("hide_focus_timer"); }
  catch (error) { console.error("Could not hide focus timer", error); }
}

$("floatStart").addEventListener("click", () => void sendAction("start"));
$("floatPause").addEventListener("click", () => void sendAction("pause"));
$("floatResume").addEventListener("click", () => void sendAction("resume"));
$("floatStop").addEventListener("click", () => void sendAction("stop"));
$("hideFloat").addEventListener("click", () => void hide());
$("floatHideBottom").addEventListener("click", () => void hide());

void listen<SessionView>("session-state", event => render(event.payload));
void listen("focus-window-hide", () => { void hide(); });

render({
  status: "idle",
  elapsedMs: 0,
  title: "Ready when you are",
  subject: "",
  exam: "",
});
