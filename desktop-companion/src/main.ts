import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';

type Task = { id: string; title: string; subject: string; minutes: number; kind: string; priority: string; daily_pyq?: boolean; pyq_target?: number; pyq_solved?: number };
type AlarmEvent = { tasks: Task[]; pending_count: number; test?: boolean; missed_alarm?: boolean; late_day_pyq?: boolean; remaining_pyq_questions?: number };
type SyncEvent = { connected: boolean; pending_count: number; next_at?: string | null; active_flow: boolean; late_day_pyq?: boolean; remaining_pyq_questions?: number; synced_at: string };
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pairButton = el<HTMLButtonElement>('pairButton');
const pairInput = el<HTMLInputElement>('pairCode');
const pairMessage = el<HTMLDivElement>('pairMessage');
const connectionPill = el<HTMLDivElement>('connectionPill');
const pairingCard = el<HTMLElement>('pairingCard');
const connectedCard = el<HTMLElement>('connectedCard');
const alarmCard = el<HTMLElement>('alarmCard');
let isTestAlarm = false;

function setConnected(connected: boolean) {
  pairingCard.hidden = connected;
  connectedCard.hidden = !connected;
  connectionPill.classList.toggle('connected', connected);
  connectionPill.querySelector('span')!.textContent = connected ? 'CONNECTED' : 'NOT CONNECTED';
}
function renderTask(task?: Task) {
  const title = task?.title || 'No unfinished task is scheduled for today.';
  const progress = task?.daily_pyq ? `${task.pyq_solved || 0}/${task.pyq_target || 0} PYQs solved` : '';
  const meta = task ? [task.subject, progress, task.minutes ? task.minutes + ' min' : '', task.priority].filter(Boolean).join(' · ') : 'Your task list is synced from the tracker backup.';
  el<HTMLElement>('nextTaskTitle').textContent = title;
  el<HTMLElement>('nextTaskMeta').textContent = meta || 'Open JEE Tracker to choose a task.';
  el<HTMLElement>('alarmTaskTitle').textContent = title;
  el<HTMLElement>('alarmTaskMeta').textContent = meta;
}
function showAlarm(payload: AlarmEvent) {
  isTestAlarm = !!payload.test;
  renderTask(payload.tasks?.[0]);
  el<HTMLElement>('alarmTitle').textContent = isTestAlarm ? 'This is your desktop alarm test.' : payload.late_day_pyq ? 'Your daily PYQ target is behind.' : 'Your next study block is waiting.';
  el<HTMLElement>('alarmDescription').textContent = isTestAlarm ? 'The Windows companion can play sound while your browser is closed.' : payload.late_day_pyq ? `${payload.remaining_pyq_questions || 0} PYQ question(s) remain across today's subject targets. Start the next set now.` : payload.missed_alarm ? 'A reminder became due while this PC was offline. Your unfinished tasks are still waiting.' : (payload.pending_count || 0) + ' unfinished task(s). Choose what happens next.';
  el<HTMLElement>('alarmTime').textContent = isTestAlarm ? 'TEST ALARM' : payload.late_day_pyq ? 'EVENING PYQ CATCH-UP' : 'TIME TO GET BACK TO STUDY';
  alarmCard.hidden = false;
}
function hideAlarm() { alarmCard.hidden = true; }
async function refreshConnection() {
  const connected = await invoke<boolean>('connection_status');
  setConnected(connected);
  // The native poller owns desktop_state requests so startup cannot consume
  // a missed-alarm signal before the audio/event handler receives it.
  return connected;
}
pairButton.addEventListener('click', async () => {
  const code = pairInput.value.trim().toUpperCase().replace(/[^A-Z2-9]/g, '');
  if (code.length !== 10) { pairMessage.textContent = 'Enter the complete 10-character code from the website.'; return; }
  pairButton.disabled = true;
  pairMessage.textContent = 'Connecting this Windows PC securely…';
  try {
    await invoke('claim_device', { code, deviceName: 'Windows PC' });
    pairInput.value = '';
    pairMessage.textContent = 'This PC is connected. The companion will remain active in the system tray.';
    await refreshConnection();
  } catch (error) { pairMessage.textContent = String(error); }
  finally { pairButton.disabled = false; }
});
el<HTMLButtonElement>('openTracker').addEventListener('click', async () => openUrl('https://jeetracker-fawn.vercel.app/'));
el<HTMLButtonElement>('testAlarm').addEventListener('click', async () => invoke('test_alarm'));
el<HTMLButtonElement>('startStudy').addEventListener('click', async () => {
  if (!isTestAlarm) await invoke('respond_to_alarm', { ackAction: 'started', minutes: 0 });
  else await invoke('stop_alarm');
  hideAlarm();
  await openUrl('https://jeetracker-fawn.vercel.app/');
});
el<HTMLButtonElement>('snoozeAlarm').addEventListener('click', async () => {
  if (!isTestAlarm) await invoke('respond_to_alarm', { ackAction: 'snooze', minutes: 5 });
  else await invoke('stop_alarm');
  hideAlarm();
});
el<HTMLButtonElement>('skipAlarm').addEventListener('click', async () => {
  if (!isTestAlarm) await invoke('respond_to_alarm', { ackAction: 'skip', minutes: 0 });
  else await invoke('stop_alarm');
  hideAlarm();
});
el<HTMLButtonElement>('disconnectButton').addEventListener('click', async () => {
  const button = el<HTMLButtonElement>('disconnectButton'); button.disabled = true;
  try { await invoke('disconnect_device'); hideAlarm(); await refreshConnection(); }
  catch (error) { el<HTMLElement>('syncStatus').textContent = String(error); }
  finally { button.disabled = false; }
});
const startupToggle = el<HTMLInputElement>('startupToggle');
const STARTUP_PREFERENCE_KEY = 'jee-tracker-companion-startup-preference-v1';
startupToggle.addEventListener('change', async () => {
  try {
    if (startupToggle.checked) await enable(); else await disable();
    localStorage.setItem(STARTUP_PREFERENCE_KEY, startupToggle.checked ? 'enabled' : 'disabled');
  }
  catch (error) {
    startupToggle.checked = !(await isEnabled().catch(() => false));
    el<HTMLElement>('syncStatus').textContent = 'Could not change Windows startup setting: ' + String(error);
  }
});
listen<AlarmEvent>('alarm-fired', event => showAlarm(event.payload));
listen<SyncEvent>('companion-sync', event => {
  const sync = event.payload;
  if (sync.connected) {
    setConnected(true);
    el<HTMLElement>('pendingCount').textContent = String(sync.pending_count);
    el<HTMLElement>('nextReminder').textContent = sync.active_flow ? 'Paused during Flow' : sync.next_at ? new Date(sync.next_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not scheduled';
    el<HTMLElement>('lastSync').textContent = new Date(sync.synced_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    el<HTMLElement>('syncStatus').textContent = sync.active_flow ? 'Flow is active — background reminders are suppressed.' : sync.late_day_pyq && (sync.remaining_pyq_questions || 0) > 0 ? `Late-day PYQ catch-up is active · ${sync.remaining_pyq_questions} question(s) still outstanding. Reminders are escalating.` : 'Connected. Watching your account for unfinished tasks and overdue reminders.';
  } else {
    el<HTMLElement>('syncStatus').textContent = 'Offline or not connected. The companion will retry automatically.';
  }
});
window.addEventListener('DOMContentLoaded', async () => {
  await refreshConnection().catch(() => setConnected(false));
  const savedStartupPreference = localStorage.getItem(STARTUP_PREFERENCE_KEY);
  if (savedStartupPreference === null) {
    // First launch after installation: enable sign-in startup by default so
    // reminders resume even when the browser has not been opened.
    try {
      await enable();
      localStorage.setItem(STARTUP_PREFERENCE_KEY, 'enabled');
    } catch (error) {
      el<HTMLElement>('syncStatus').textContent = 'Could not enable Windows startup. Turn on Launch when Windows starts below: ' + String(error);
    }
  }
  startupToggle.checked = await isEnabled().catch(() => false);
});