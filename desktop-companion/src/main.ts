import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';

type Task = { id: string; title: string; subject: string; minutes: number; kind: string; priority: string; daily_pyq?: boolean; pyq_target?: number; pyq_solved?: number; original_date?: string | null };
type AlarmEvent = { tasks: Task[]; pending_count: number; test?: boolean; late_day_pyq?: boolean; remaining_pyq_questions?: number };
type SyncEvent = { connected: boolean; pending_count: number; next_at?: string | null; active_flow: boolean; late_day_pyq?: boolean; remaining_pyq_questions?: number; backup_updated_at?: string | null; synced_at: string };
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
  const pyqMeta = task?.daily_pyq ? `${task.pyq_solved || 0}/${task.pyq_target || 0} PYQs solved` : '';
  const overdueMeta = task?.original_date ? 'Carried from ' + new Date(task.original_date + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
  const meta = task ? [task.subject, pyqMeta, overdueMeta, task.minutes ? task.minutes + ' min' : '', task.priority].filter(Boolean).join(' · ') : 'Your task list is synced from the tracker backup.';
  el<HTMLElement>('nextTaskTitle').textContent = title;
  el<HTMLElement>('nextTaskMeta').textContent = meta || 'Open JEE Tracker to choose a task.';
  el<HTMLElement>('alarmTaskTitle').textContent = title;
  el<HTMLElement>('alarmTaskMeta').textContent = meta;
}
function showAlarm(payload: AlarmEvent) {
  isTestAlarm = !!payload.test;
  renderTask(payload.tasks?.[0]);
  const latePyq = !!payload.late_day_pyq && Number(payload.remaining_pyq_questions) > 0;
  el<HTMLElement>('alarmTitle').textContent = isTestAlarm ? 'This is your desktop alarm test.' : latePyq ? 'Your daily PYQ target is still unfinished.' : 'Your next study block is waiting.';
  el<HTMLElement>('alarmDescription').textContent = isTestAlarm ? 'The Windows companion can play sound while your browser is closed.' : latePyq ? `${payload.remaining_pyq_questions} PYQs remain today. Evening catch-up reminders repeat every 15 minutes until you meet the target.` : (payload.pending_count || 0) + ' unfinished task(s). Choose what happens next.';
  el<HTMLElement>('alarmTime').textContent = isTestAlarm ? 'TEST ALARM' : latePyq ? 'EVENING PYQ CATCH-UP' : 'TIME TO GET BACK TO STUDY';
  alarmCard.hidden = false;
}
function hideAlarm() { alarmCard.hidden = true; }
async function refreshConnection() {
  const connected = await invoke<boolean>('connection_status');
  setConnected(connected);
  if (connected) { try { await invoke('sync_now'); } catch { /* background worker retries */ } }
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
startupToggle.addEventListener('change', async () => {
  try { if (startupToggle.checked) await enable(); else await disable(); }
  catch (error) {
    startupToggle.checked = !(await isEnabled().catch(() => false));
    el<HTMLElement>('syncStatus').textContent = 'Could not change Windows startup setting: ' + String(error);
  }
});
const listenersReady = Promise.all([
  listen<AlarmEvent>('alarm-fired', event => showAlarm(event.payload)),
  listen<SyncEvent>('companion-sync', event => {
    const sync = event.payload;
    if (sync.connected) {
      setConnected(true);
      el<HTMLElement>('pendingCount').textContent = String(sync.pending_count);
      el<HTMLElement>('nextReminder').textContent = sync.next_at ? new Date(sync.next_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Not scheduled';
      const backupTime = sync.backup_updated_at ? new Date(sync.backup_updated_at) : null;
      const backupAge = backupTime && !Number.isNaN(backupTime.getTime()) ? Math.max(0, Date.now() - backupTime.getTime()) : null;
      el<HTMLElement>('lastSync').textContent = backupAge === null ? 'NO BACKUP' : backupAge < 60000 ? 'DATA <1M' : 'DATA ' + Math.floor(backupAge / 60000) + 'M';
      const staleBackup = backupAge !== null && backupAge > 10 * 60 * 1000;
      el<HTMLElement>('syncStatus').textContent = sync.active_flow ? 'Flow is running — background reminders are paused.' : sync.late_day_pyq && (sync.remaining_pyq_questions || 0) > 0 ? `EVENING PYQ CATCH-UP · ${sync.remaining_pyq_questions} questions remain · checks every 15 min.` : staleBackup ? 'Connected, but the cloud task backup is over 10 minutes old. Open JEE Tracker once to sync your latest edits.' : 'Connected. Checking tasks online every 10 seconds; missed alarms are replayed when this PC reconnects.';
    } else {
      el<HTMLElement>('syncStatus').textContent = 'Offline or not connected. The companion will retry automatically.';
    }
  }),
]).catch(error => {
  el<HTMLElement>('syncStatus').textContent = 'Could not start desktop status listeners: ' + String(error);
});
window.addEventListener('DOMContentLoaded', async () => {
  await listenersReady;
  await refreshConnection().catch(() => setConnected(false));
  startupToggle.checked = await isEnabled().catch(() => false);
});