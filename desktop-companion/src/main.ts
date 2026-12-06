import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';

type Task = { id: string; title: string; subject: string; minutes: number; kind: string; priority: string };
type AlarmEvent = { tasks: Task[]; pending_count: number; test?: boolean; missed_alarm?: boolean };
type SyncEvent = { connected: boolean; pending_count: number; next_at?: string | null; active_flow: boolean; synced_at: string; tasks: Task[] };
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
  const meta = task ? [task.subject, task.minutes ? task.minutes + ' min' : '', task.priority].filter(Boolean).join(' · ') : 'Your task list is synced from the tracker backup.';
  el<HTMLElement>('nextTaskTitle').textContent = title;
  el<HTMLElement>('nextTaskMeta').textContent = meta || 'Open JEE Tracker to choose a task.';
  el<HTMLElement>('alarmTaskTitle').textContent = title;
  el<HTMLElement>('alarmTaskMeta').textContent = meta;
}
function renderQueue(tasks: Task[]) {
  const target = el<HTMLDivElement>('taskQueue');
  const empty = el<HTMLElement>('queueEmpty');
  const count = el<HTMLElement>('queueCount');
  const items = Array.isArray(tasks) ? tasks : [];
  target.replaceChildren();
  count.textContent = items.length + (items.length === 1 ? ' TASK' : ' TASKS');
  empty.hidden = items.length > 0;
  for (const [index, task] of items.slice(0, 5).entries()) {
    const row = document.createElement('div');
    row.className = 'queue-item';
    row.setAttribute('role', 'listitem');
    const number = document.createElement('span');
    number.className = 'queue-number';
    number.textContent = String(index + 1).padStart(2, '0');
    const content = document.createElement('div');
    content.className = 'queue-item-content';
    const title = document.createElement('strong');
    title.textContent = task.title || 'Untitled task';
    const meta = document.createElement('span');
    meta.textContent = [task.subject, task.minutes ? task.minutes + ' min' : '', task.kind, task.priority]
      .filter(Boolean).join(' · ') || 'From today’s tracker plan';
    content.append(title, meta);
    row.append(number, content);
    target.append(row);
  }
  if (items.length > 5) {
    const more = document.createElement('p');
    more.className = 'queue-more';
    more.textContent = '+' + (items.length - 5) + ' more task(s) in the tracker';
    target.append(more);
  }
}
function showAlarm(payload: AlarmEvent) {
  isTestAlarm = !!payload.test;
  renderTask(payload.tasks?.[0]);
  el<HTMLElement>('alarmTitle').textContent = isTestAlarm ? 'This is your desktop alarm test.' : 'Your next study block is waiting.';
  el<HTMLElement>('alarmDescription').textContent = isTestAlarm ? 'The Windows companion can play sound while your browser is closed.' : payload.missed_alarm ? 'A reminder became due while this PC was offline. Your unfinished tasks are still waiting.' : (payload.pending_count || 0) + ' unfinished task(s). Choose what happens next.';
  el<HTMLElement>('alarmTime').textContent = isTestAlarm ? 'TEST ALARM' : 'TIME TO GET BACK TO STUDY';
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
el<HTMLButtonElement>('openTracker').addEventListener('click', async () => {
  try { await invoke('open_study_url'); }
  catch (error) { el<HTMLElement>('syncStatus').textContent = 'Could not open Brave: ' + String(error); }
});
async function saveAlarmResponse(ackAction: 'started' | 'snooze' | 'skip', minutes: number) {
  const buttons = ['startStudy', 'snoozeAlarm', 'skipAlarm'].map(id => el<HTMLButtonElement>(id));
  buttons.forEach(button => { button.disabled = true; });
  try {
    if (!isTestAlarm) await invoke('respond_to_alarm', { ackAction, minutes });
    else await invoke('stop_alarm');
    hideAlarm();
  } catch (error) {
    el<HTMLElement>('alarmDescription').textContent = 'Could not save this response. The alarm will keep running until the tracker confirms it: ' + String(error);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}
el<HTMLButtonElement>('testAlarm').addEventListener('click', async () => {
  try { await invoke('test_alarm'); }
  catch (error) { el<HTMLElement>('syncStatus').textContent = 'Could not play the test alarm: ' + String(error); }
});
el<HTMLButtonElement>('startStudy').addEventListener('click', async () => {
  try { await invoke('open_study_url'); }
  catch (error) {
    el<HTMLElement>('alarmDescription').textContent = 'Could not open Brave: ' + String(error);
    return;
  }
  await saveAlarmResponse('started', 0);
});
el<HTMLButtonElement>('snoozeAlarm').addEventListener('click', async () => {
  await saveAlarmResponse('snooze', 5);
});
el<HTMLButtonElement>('skipAlarm').addEventListener('click', async () => {
  await saveAlarmResponse('skip', 0);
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
  renderQueue(sync.tasks ?? []);
  // A Flow session started after an alarm became due must silence the
  // companion immediately on the next server poll. Keep explicit test alarms intact.
  if (sync.active_flow && !isTestAlarm) {
    void invoke('stop_alarm').catch(error => {
      el<HTMLElement>('syncStatus').textContent = 'Could not silence the alarm during Flow: ' + String(error);
    });
    hideAlarm();
  }
  if (sync.connected) {
    setConnected(true);
    el<HTMLElement>('pendingCount').textContent = String(sync.pending_count);
    el<HTMLElement>('nextReminder').textContent = sync.active_flow ? 'Paused during Flow' : sync.next_at ? new Date(sync.next_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not scheduled';
    el<HTMLElement>('lastSync').textContent = new Date(sync.synced_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    el<HTMLElement>('syncStatus').textContent = sync.active_flow ? 'Flow is active — background reminders are suppressed.' : 'Connected. Watching your account for unfinished tasks and overdue reminders.';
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