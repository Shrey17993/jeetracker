use chrono::Local;
use keyring::Entry;
use rodio::{source::{SineWave, Zero}, OutputStream, Sink, Source};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::{atomic::{AtomicBool, Ordering}, Mutex}, time::Duration};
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
}

#[derive(Serialize, Clone)]
struct AlarmEvent { tasks: Vec<Task>, pending_count: u32, test: bool }

#[derive(Serialize, Clone)]
struct SyncEvent {
    connected: bool,
    pending_count: u32,
    next_at: Option<String>,
    active_flow: bool,
    synced_at: String,
}

struct AudioPlayer { _stream: OutputStream, sink: Sink }

struct CompanionState {
    http: reqwest::Client,
    config: tokio::sync::Mutex<Option<CloudConfig>>,
    last_seen_sent_at: Mutex<Option<String>>,
    audio: Mutex<Option<AudioPlayer>>,
    quitting: AtomicBool,
}

impl CompanionState {
    fn new() -> Self {
        Self {
            http: reqwest::Client::builder()
                .user_agent("JEE-Tracker-Companion/0.1.0")
                .timeout(Duration::from_secs(12))
                .build()
                .expect("HTTP client should initialize"),
            config: tokio::sync::Mutex::new(None),
            last_seen_sent_at: Mutex::new(None),
            audio: Mutex::new(None),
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

fn start_alarm_audio(state: &CompanionState) -> Result<(), String> {
    let mut current = state.audio.lock().map_err(|_| "Alarm audio lock failed")?;
    if current.as_ref().map(|player| !player.sink.empty()).unwrap_or(false) { return Ok(()); }
    let (stream, handle) = OutputStream::try_default()
        .map_err(|error| format!("Windows audio output could not start: {error}"))?;
    let sink = Sink::try_new(&handle)
        .map_err(|error| format!("Windows audio player could not start: {error}"))?;
    let pattern = SineWave::new(880.0)
        .take_duration(Duration::from_millis(240))
        .amplify(0.24)
        .chain(Zero::<f32>::new(1, 44_100).take_duration(Duration::from_millis(230)))
        .repeat_infinite();
    sink.append(pattern);
    sink.set_volume(0.82);
    *current = Some(AudioPlayer { _stream: stream, sink });
    Ok(())
}

fn stop_alarm_audio(state: &CompanionState) {
    if let Ok(mut current) = state.audio.lock() {
        if let Some(player) = current.take() { player.sink.stop(); }
    }
}

fn emit_test_alarm(app: &AppHandle) {
    show_window(app, true);
    let _ = app.emit("alarm-fired", AlarmEvent { tasks: Vec::new(), pending_count: 0, test: true });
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
    Ok(())
}

#[tauri::command]
fn connection_status() -> bool { read_device_token().is_some() }

#[tauri::command]
async fn sync_now(state: State<'_, CompanionState>) -> Result<(), String> {
    let token = read_device_token().ok_or("This desktop is not connected yet.")?;
    let date_key = Local::now().format("%Y-%m-%d").to_string();
    let _ = post_action(&state, &token, json!({"action":"desktop_state","date_key":date_key})).await?;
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
    stop_alarm_audio(&state);
    if response.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err("The reminder response was not saved.".into());
    }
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
    Ok(())
}

fn start_poller(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(10)).await;
            let state = app.state::<CompanionState>();
            if state.quitting.load(Ordering::Relaxed) { break; }
            let Some(token) = read_device_token() else {
                let _ = app.emit("companion-sync", SyncEvent {
                    connected:false, pending_count:0, next_at:None, active_flow:false,
                    synced_at:Local::now().to_rfc3339()
                });
                continue;
            };
            let date_key = Local::now().format("%Y-%m-%d").to_string();
            let response = post_action(&state, &token, json!({"action":"desktop_state","date_key":date_key})).await;
            match response {
                Ok(value) => {
                    let Ok(snapshot) = serde_json::from_value::<DesktopStateResponse>(value) else { continue; };
                    if !snapshot.ok { continue; }
                    let schedule = snapshot.schedule;
                    let pending_count = schedule.as_ref().map(|s| s.pending_count).unwrap_or(0);
                    let next_at = schedule.as_ref().and_then(|s| s.next_at.clone());
                    let active_flow = snapshot.active_flow || schedule.as_ref().map(|s| s.suppressed).unwrap_or(false);
                    if let Some(sent_at) = schedule.as_ref().and_then(|s| s.last_sent_at.clone()) {
                        let should_ring = if let Ok(mut last_seen) = state.last_seen_sent_at.lock() {
                            match last_seen.as_ref() {
                                None => { *last_seen = Some(sent_at.clone()); false }
                                Some(previous) if previous != &sent_at => { *last_seen = Some(sent_at.clone()); true }
                                _ => false,
                            }
                        } else { false };
                        let enabled = schedule.as_ref().map(|s| s.enabled && !s.suppressed).unwrap_or(false);
                        if should_ring && enabled {
                            let _ = start_alarm_audio(&state);
                            show_window(&app, true);
                            let _ = app.emit("alarm-fired", AlarmEvent {
                                tasks:snapshot.tasks.clone(), pending_count, test:false
                            });
                        }
                    }
                    let _ = app.emit("companion-sync", SyncEvent {
                        connected:true, pending_count, next_at, active_flow,
                        synced_at:Local::now().to_rfc3339()
                    });
                }
                Err(_) => {
                    let _ = app.emit("companion-sync", SyncEvent {
                        connected:true, pending_count:0, next_at:None, active_flow:false,
                        synced_at:Local::now().to_rfc3339()
                    });
                }
            }
        }
    });
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized".into()])
        ))
        .plugin(tauri_plugin_opener::init())
        .manage(CompanionState::new())
        .invoke_handler(tauri::generate_handler![
            claim_device, connection_status, sync_now, test_alarm, stop_alarm,
            respond_to_alarm, disconnect_device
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
