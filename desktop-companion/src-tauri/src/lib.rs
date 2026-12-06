use chrono::Local;
use keyring::Entry;
use rodio::{buffer::SamplesBuffer, OutputStream, Sink, Source};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender, SyncSender},
        Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};

const CONFIG_URL: &str = "https://jeetracker-fawn.vercel.app/api/cloud-config";
const KEYRING_SERVICE: &str = "JEE Tracker Companion";
const KEYRING_ACCOUNT: &str = "desktop-device-token";

#[derive(Clone, Deserialize)]
struct CloudConfig { configured: bool, url: String, key: String }

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Task {
    id: String,
    title: String,
    subject: String,
    minutes: u32,
    kind: String,
    priority: String,
}

#[derive(Clone, Deserialize)]
struct Schedule {
    enabled: bool,
    pending_count: u32,
    suppressed: bool,
    next_at: Option<String>,
    last_sent_at: Option<String>,
}

#[derive(Deserialize)]
struct DesktopStateResponse {
    ok: bool,
    schedule: Option<Schedule>,
    tasks: Vec<Task>,
    active_flow: bool,
    device_name: Option<String>,
    #[serde(default)] missed_alarm: bool,
}

#[derive(Serialize, Clone)]
struct AlarmEvent {
    tasks: Vec<Task>,
    pending_count: u32,
    test: bool,
    missed_alarm: bool,
}

#[derive(Serialize, Clone)]
struct SyncEvent {
    connected: bool,
    pending_count: u32,
    next_at: Option<String>,
    active_flow: bool,
    synced_at: String,
    tasks: Option<Vec<Task>>,
}

enum AudioCommand {
    Start(SyncSender<Result<(), String>>),
    Stop,
}

struct CompanionState {
    http: reqwest::Client,
    config: tokio::sync::Mutex<Option<CloudConfig>>,
    last_seen_sent_at: Mutex<Option<String>>,
    last_presented_alarm_at: Mutex<Option<String>>,
    audio_tx: Sender<AudioCommand>,
    quitting: AtomicBool,
}

impl CompanionState {
    fn new(audio_tx: Sender<AudioCommand>) -> Self {
        Self {
            http: reqwest::Client::builder()
                .user_agent("JEE-Tracker-Companion/0.3.2")
                .timeout(Duration::from_secs(12))
                .build()
                .expect("HTTP client should initialize"),
            config: tokio::sync::Mutex::new(None),
            last_seen_sent_at: Mutex::new(None),
            last_presented_alarm_at: Mutex::new(None),
            audio_tx,
            quitting: AtomicBool::new(false),
        }
    }
}

fn token_entry() -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("Windows Credential Manager is unavailable: {error}"))
}

fn read_device_token() -> Option<String> {
    token_entry().ok()?.get_password().ok()
}

fn save_device_token(token: &str) -> Result<(), String> {
    token_entry()?.set_password(token)
        .map_err(|error| format!("Could not store the device credential in Windows Credential Manager: {error}"))
}

fn delete_device_token() -> Result<(), String> {
    let entry = token_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not remove this desktop credential: {error}")),
    }
}

async fn cloud_config(state: &CompanionState, force_refresh: bool) -> Result<CloudConfig, String> {
    if !force_refresh {
        if let Some(config) = state.config.lock().await.clone() { return Ok(config); }
    }
    let response = state.http.get(CONFIG_URL).send().await
        .map_err(|error| format!("Could not reach the tracker configuration endpoint: {error}"))?;
    let config: CloudConfig = response.json().await
        .map_err(|error| format!("Tracker configuration was not valid JSON: {error}"))?;
    if !config.configured || config.url.is_empty() || config.key.is_empty() {
        return Err("The tracker cloud service is not configured.".into());
    }
    *state.config.lock().await = Some(config.clone());
    Ok(config)
}

async fn post_action(state: &CompanionState, bearer: &str, body: Value) -> Result<Value, String> {
    let config = cloud_config(state, false).await?;
    let endpoint = format!("{}/functions/v1/jee-tracker-push", config.url.trim_end_matches('/'));
    let response = state.http.post(endpoint)
        .header("apikey", &config.key)
        .bearer_auth(bearer)
        .json(&body)
        .send().await
        .map_err(|error| format!("Could not reach the tracker reminder service: {error}"))?;
    let status = response.status();
    let payload: Value = response.json().await
        .map_err(|error| format!("Reminder service returned an unreadable response: {error}"))?;
    if !status.is_success() {
        return Err(payload.get("error").and_then(Value::as_str)
            .unwrap_or("The reminder service rejected the request.").to_string());
    }
    Ok(payload)
}

fn show_window(app: &AppHandle, alarm: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_always_on_top(alarm);
        let _ = window.set_focus();
    }
}

fn repeating_alarm_source() -> SamplesBuffer<f32> {
    const SAMPLE_RATE: u32 = 44_100;
    const TONE_MS: u32 = 240;
    const PAUSE_MS: u32 = 230;
    const FREQUENCY: f32 = 880.0;

    let tone_samples = (SAMPLE_RATE * TONE_MS / 1_000) as usize;
    let pause_samples = (SAMPLE_RATE * PAUSE_MS / 1_000) as usize;
    let mut samples = Vec::with_capacity(tone_samples + pause_samples);

    for index in 0..tone_samples {
        let time = index as f32 / SAMPLE_RATE as f32;
        samples.push((std::f32::consts::TAU * FREQUENCY * time).sin() * 0.24);
    }
    samples.resize(tone_samples + pause_samples, 0.0);

    SamplesBuffer::new(1, SAMPLE_RATE, samples)
}

// CPAL's OutputStream is intentionally !Send on Windows. Keep the stream and
// Sink entirely on one dedicated OS thread; the rest of the app sends only
// Start/Stop messages through a thread-safe channel.
fn audio_worker(receiver: Receiver<AudioCommand>) {
    let mut stream: Option<OutputStream> = None;
    let mut sink: Option<Sink> = None;

    while let Ok(command) = receiver.recv() {
        match command {
            AudioCommand::Start(reply) => {
                let result = if sink.as_ref().map(|current| !current.empty()).unwrap_or(false) {
                    Ok(())
                } else {
                    sink = None;
                    stream = None;

                    match OutputStream::try_default() {
                        Err(error) => Err(format!("Windows audio output could not start: {error}")),
                        Ok((new_stream, handle)) => match Sink::try_new(&handle) {
                            Err(error) => Err(format!("Windows audio player could not start: {error}")),
                            Ok(new_sink) => {
                                new_sink.set_volume(0.9);
                                new_sink.append(repeating_alarm_source().repeat_infinite());
                                stream = Some(new_stream);
                                sink = Some(new_sink);
                                Ok(())
                            }
                        },
                    }
                };
                let _ = reply.send(result);
            }
            AudioCommand::Stop => {
                if let Some(current) = sink.take() {
                    current.stop();
                }
                stream = None;
            }
        }
    }

    if let Some(current) = sink.take() {
        current.stop();
    }
    stream = None;
}

fn start_alarm_audio(state: &CompanionState) -> Result<(), String> {
    let (reply_tx, reply_rx) = mpsc::sync_channel(1);
    state.audio_tx.send(AudioCommand::Start(reply_tx))
        .map_err(|error| format!("The audio worker is unavailable: {error}"))?;
    reply_rx.recv_timeout(Duration::from_secs(8))
        .map_err(|error| format!("The Windows audio worker did not respond: {error}"))?
}

fn stop_alarm_audio(state: &CompanionState) {
    let _ = state.audio_tx.send(AudioCommand::Stop);
}

// Avoid reopening the same missed-reminder window on every 10-second poll.
// Flow suppression and a server-confirmed resolution reset the local guard.
fn should_present_alarm(last_presented: &mut Option<String>, alarm_key: &str, should_ring: bool, active_flow: bool) -> bool {
    if active_flow || !should_ring {
        *last_presented = None;
        return false;
    }
    if last_presented.as_deref() == Some(alarm_key) {
        return false;
    }
    *last_presented = Some(alarm_key.to_string());
    true
}

fn emit_test_alarm(app: &AppHandle) {
    show_window(app, true);
    let _ = app.emit("alarm-fired", AlarmEvent { tasks: Vec::new(), pending_count: 0, test: true, missed_alarm: false });
}

#[cfg(windows)]
fn find_brave_executable() -> Option<std::path::PathBuf> {
    use std::path::PathBuf;
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };

    // Prefer the registered Brave application path so custom install locations
    // work, then check the standard per-user and machine-wide install folders.
    let app_path_keys = [
        (HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\App Paths\brave.exe"),
        (HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\App Paths\brave.exe"),
        (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\brave.exe"),
    ];
    for (hive, key_path) in app_path_keys {
        if let Ok(key) = RegKey::predef(hive).open_subkey(key_path) {
            if let Ok(raw_path) = key.get_value::<String, _>("") {
                let path = PathBuf::from(raw_path.trim().trim_matches('"'));
                if path.is_file() {
                    return Some(path);
                }
            }
        }
    }

    let mut candidates = Vec::new();
    for variable in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"] {
        if let Some(root) = std::env::var_os(variable) {
            candidates.push(
                PathBuf::from(root)
                    .join("BraveSoftware")
                    .join("Brave-Browser")
                    .join("Application")
                    .join("brave.exe"),
            );
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

#[tauri::command]
fn open_study_url() -> Result<(), String> {
    const STUDY_URL: &str = "https://jeetracker-fawn.vercel.app/";

    #[cfg(windows)]
    {
        let browser = find_brave_executable().ok_or_else(|| {
            "Brave Browser was not found. Install Brave, then click Start Study again.".to_string()
        })?;
        std::process::Command::new(&browser)
            .arg(STUDY_URL)
            .spawn()
            .map_err(|error| format!("Could not start Brave at {}: {error}", browser.display()))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err("Direct Brave launching is currently supported by the Windows companion build only.".into())
    }
}

#[tauri::command]
async fn claim_device(code: String, device_name: String, state: State<'_, CompanionState>) -> Result<(), String> {
    let config = cloud_config(&state, true).await?;
    let endpoint = format!("{}/functions/v1/jee-tracker-push", config.url.trim_end_matches('/'));
    let response = state.http.post(endpoint)
        .header("apikey", &config.key)
        .bearer_auth(&config.key)
        .json(&json!({"action":"desktop_pair_claim","code":code.trim().to_uppercase(),"device_name":device_name}))
        .send().await
        .map_err(|error| format!("Could not contact the pairing service: {error}"))?;
    let status = response.status();
    let payload: Value = response.json().await
        .map_err(|error| format!("Pairing service returned an unreadable response: {error}"))?;
    if !status.is_success() {
        return Err(payload.get("error").and_then(Value::as_str).unwrap_or("Pairing failed.").to_string());
    }
    let token = payload.get("device_token").and_then(Value::as_str)
        .ok_or("Pairing succeeded but the device credential was missing.")?;
    save_device_token(token)?;
    if let Ok(mut seen) = state.last_seen_sent_at.lock() { *seen = None; }
    if let Ok(mut presented) = state.last_presented_alarm_at.lock() { *presented = None; }
    Ok(())
}

#[tauri::command]
fn connection_status() -> bool { read_device_token().is_some() }

#[tauri::command]
async fn sync_now(state: State<'_, CompanionState>) -> Result<(), String> {
    let token = read_device_token().ok_or("This desktop is not connected yet.")?;
    let local_now = Local::now();
    let date_key = local_now.format("%Y-%m-%d").to_string();
    let local_time = local_now.format("%H:%M").to_string();
    let _ = post_action(&state, &token, json!({"action":"desktop_state","date_key":date_key,"local_time":local_time})).await?;
    Ok(())
}

#[tauri::command]
fn test_alarm(app: AppHandle, state: State<'_, CompanionState>) -> Result<(), String> {
    start_alarm_audio(&state)?;
    emit_test_alarm(&app);
    Ok(())
}

#[tauri::command]
fn stop_alarm(state: State<'_, CompanionState>) { stop_alarm_audio(&state); }

#[tauri::command]
async fn respond_to_alarm(ack_action: String, minutes: u32, state: State<'_, CompanionState>) -> Result<(), String> {
    let token = read_device_token().ok_or("This desktop is not connected.")?;
    let response = post_action(&state, &token, json!({
        "action":"desktop_ack", "ack_action":ack_action, "minutes":minutes
    })).await?;
    if response.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err("The reminder response was not saved.".into());
    }
    stop_alarm_audio(&state);
    Ok(())
}

#[tauri::command]
async fn disconnect_device(state: State<'_, CompanionState>) -> Result<(), String> {
    if let Some(token) = read_device_token() {
        let _ = post_action(&state, &token, json!({"action":"desktop_revoke_self"})).await;
    }
    delete_device_token()?;
    stop_alarm_audio(&state);
    if let Ok(mut seen) = state.last_seen_sent_at.lock() { *seen = None; }
    if let Ok(mut presented) = state.last_presented_alarm_at.lock() { *presented = None; }
    Ok(())
}

fn start_poller(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut first_poll = true;
        loop {
            if first_poll { first_poll = false; } else { tokio::time::sleep(Duration::from_secs(10)).await; }
            let state = app.state::<CompanionState>();
            if state.quitting.load(Ordering::Relaxed) { break; }
            let Some(token) = read_device_token() else {
                let _ = app.emit("companion-sync", SyncEvent {
                    connected:false, pending_count:0, next_at:None, active_flow:false,
                    synced_at:Local::now().to_rfc3339(), tasks:None
                });
                continue;
            };
            let local_now = Local::now();
            let date_key = local_now.format("%Y-%m-%d").to_string();
            let local_time = local_now.format("%H:%M").to_string();
            let response = post_action(&state, &token, json!({"action":"desktop_state","date_key":date_key,"local_time":local_time})).await;
            match response {
                Ok(value) => {
                    let Ok(snapshot) = serde_json::from_value::<DesktopStateResponse>(value) else { continue; };
                    if !snapshot.ok { continue; }
                    let schedule = snapshot.schedule;
                    let pending_count = schedule.as_ref().map(|s| s.pending_count).unwrap_or(0);
                    let next_at = schedule.as_ref().and_then(|s| s.next_at.clone());
                    let active_flow = snapshot.active_flow || schedule.as_ref().map(|s| s.suppressed).unwrap_or(false);
                    let new_server_alarm = if let Some(sent_at) = schedule.as_ref().and_then(|s| s.last_sent_at.clone()) {
                        if let Ok(mut last_seen) = state.last_seen_sent_at.lock() {
                            match last_seen.as_ref() {
                                None => { *last_seen = Some(sent_at.clone()); false }
                                Some(previous) if previous != &sent_at => { *last_seen = Some(sent_at.clone()); true }
                                _ => false,
                            }
                        } else { false }
                    } else { false };
                    let enabled = schedule.as_ref().map(|s| s.enabled && !s.suppressed).unwrap_or(false);
                    // The API checks the last successful device heartbeat against
                    // the server's last_sent_at. This catches alarms that fired
                    // while Windows was shut down or the companion was offline.
                    let should_ring = enabled && !active_flow && (new_server_alarm || snapshot.missed_alarm);
                    let alarm_key = schedule.as_ref()
                        .and_then(|current| current.last_sent_at.as_deref())
                        .unwrap_or("missed-reminder");
                    let should_present = if let Ok(mut last_presented) = state.last_presented_alarm_at.lock() {
                        should_present_alarm(&mut last_presented, alarm_key, should_ring, active_flow)
                    } else { false };
                    if should_present {
                        let _ = start_alarm_audio(&state);
                        show_window(&app, true);
                        let _ = app.emit("alarm-fired", AlarmEvent {
                            tasks:Some(snapshot.tasks.clone()),
                            pending_count,
                            test:false,
                            missed_alarm:snapshot.missed_alarm,
                        });
                    }
                    let _ = app.emit("companion-sync", SyncEvent {
                        connected:true,
                        pending_count,
                        next_at,
                        active_flow,
                        synced_at:Local::now().to_rfc3339(),
                        tasks:Some(snapshot.tasks.clone())
                    });
                }
                Err(_) => {
                    let _ = app.emit("companion-sync", SyncEvent {
                        connected:true, pending_count:0, next_at:None, active_flow:false,
                        synced_at:Local::now().to_rfc3339(), tasks:None
                    });
                }
            }
        }
    });
}

pub fn run() {
    let (audio_tx, audio_rx) = mpsc::channel();
    thread::Builder::new()
        .name("jee-tracker-audio".into())
        .spawn(move || audio_worker(audio_rx))
        .expect("audio worker thread should start");

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized".into()])
        ))
        .plugin(tauri_plugin_opener::init())
        .manage(CompanionState::new(audio_tx))
        .invoke_handler(tauri::generate_handler![
            claim_device, connection_status, sync_now, test_alarm, stop_alarm,
            respond_to_alarm, disconnect_device, open_study_url
        ])
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "Open JEE Tracker Companion", true, None::<&str>)?;
            let test = MenuItem::with_id(app, "test", "Test alarm sound", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit companion", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &test, &quit])?;
            let handle = app.handle().clone();

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("default app icon").clone())
                .tooltip("JEE Tracker Companion — accountability alarm")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_window(app, false),
                    "test" => {
                        let state = app.state::<CompanionState>();
                        if start_alarm_audio(&state).is_ok() { emit_test_alarm(app); }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event {
                        show_window(tray.app_handle(), false);
                    }
                })
                .build(app)?;

            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") { let _ = window.hide(); }
            }
            start_poller(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                let _ = window.set_always_on_top(false);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running JEE Tracker Companion");
}

#[cfg(test)]
mod alarm_deduplication_tests {
    use super::should_present_alarm;

    #[test]
    fn same_unresolved_alarm_is_only_presented_once() {
        let mut last = None;
        assert!(should_present_alarm(&mut last, "reminder-1", true, false));
        assert!(!should_present_alarm(&mut last, "reminder-1", true, false));
    }

    #[test]
    fn a_new_server_reminder_is_presented() {
        let mut last = Some("reminder-1".to_string());
        assert!(should_present_alarm(&mut last, "reminder-2", true, false));
    }

    #[test]
    fn flow_suppression_allows_the_same_reminder_after_flow_ends() {
        let mut last = Some("reminder-1".to_string());
        assert!(!should_present_alarm(&mut last, "reminder-1", true, true));
        assert!(should_present_alarm(&mut last, "reminder-1", true, false));
    }

    #[test]
    fn resolved_reminder_clears_the_deduplication_guard() {
        let mut last = Some("reminder-1".to_string());
        assert!(!should_present_alarm(&mut last, "reminder-1", false, false));
        assert!(should_present_alarm(&mut last, "reminder-1", true, false));
    }
}
