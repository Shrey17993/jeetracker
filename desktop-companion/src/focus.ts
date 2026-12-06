import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import {
  availableMonitors,
  getCurrentWindow,
  primaryMonitor,
} from "@tauri-apps/api/window";

type SessionView = {
  status: "idle" | "running" | "paused" | "interrupted" | "stopped";
  elapsedMs: number;
  title: string;
  subject: string;
  exam: string;
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let currentStatus: SessionView["status"] = "idle";
const WINDOW_STATE_KEY = "exam-tracker-floating-focus-window-v1";
const floatingWindow = getCurrentWindow();

async function restoreWindowGeometry(): Promise<void> {
  try {
    const saved = JSON.parse(localStorage.getItem(WINDOW_STATE_KEY) || "null") as
      | { x?: number; y?: number; width?: number; height?: number }
      | null;
    const width = Math.max(270, Math.min(600, Math.floor(saved?.width || 330)));
    const height = Math.max(155, Math.min(320, Math.floor(saved?.height || 184)));
    await floatingWindow.setSize(new PhysicalSize(width, height));

    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) {
      const monitors = await availableMonitors();
      const visible = monitors.some(monitor => {
        const left = monitor.position.x, top = monitor.position.y;
        const right = left + monitor.size.width, bottom = top + monitor.size.height;
        return saved!.x! < right - 40 && saved!.x! + width > left + 40 &&
          saved!.y! < bottom - 40 && saved!.y! + height > top + 40;
      });
      if (visible) {
        await floatingWindow.setPosition(new PhysicalPosition(saved!.x!, saved!.y!));
      } else {
        const monitor = await primaryMonitor();
        if (monitor) {
          const x = monitor.position.x + Math.max(12, monitor.size.width - width - 24);
          const y = monitor.position.y + 28;
          await floatingWindow.setPosition(new PhysicalPosition(x, y));
        }
      }
    }

    await floatingWindow.onMoved(async event => {
      const size = await floatingWindow.outerSize();
      localStorage.setItem(WINDOW_STATE_KEY, JSON.stringify({
        x: event.payload.x, y: event.payload.y, width: size.width, height: size.height,
      }));
    });
    await floatingWindow.onResized(async event => {
      const position = await floatingWindow.outerPosition();
      localStorage.setItem(WINDOW_STATE_KEY, JSON.stringify({
        x: position.x, y: position.y, width: event.payload.width, height: event.payload.height,
      }));
    });
  } catch (error) {
    console.warn("Floating window geometry could not be restored", error);
  }
}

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
void restoreWindowGeometry();
