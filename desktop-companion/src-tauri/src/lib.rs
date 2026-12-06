use keyring::Entry;
use serde::Deserialize;
use serde_json::json;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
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
const STUDY_URL: &str = "https://jeetracker-fawn.vercel.app/";

#[derive(Clone, Deserialize)]
struct CloudConfig {
    configured: bool,
    url: String,
    key: String,
}

struct CompanionState {
    http: reqwest::Client,
    config: tokio::sync::Mutex<Option<CloudConfig>>,
    minimise_to_tray: Arc<AtomicBool>,
}

impl CompanionState {
    fn new() -> Self {
        Self {
            http: reqwest::Client::builder()
                .user_agent("Exam-Tracker-Desktop/0.4.0")
                .timeout(Duration::from_secs(12))
                .build()
                .expect("HTTP client should initialize"),
            config: tokio::sync::Mutex::new(None),
            minimise_to_tray: Arc::new(AtomicBool::new(true)),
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
    token_entry()?
        .set_password(token)
        .map_err(|error| format!("Could not store the device credential securely: {error}"))
}

fn delete_device_token() -> Result<(), String> {
    let entry = token_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not remove this desktop credential: {error}")),
    }
}

async fn cloud_config(
    state: &CompanionState,
    force_refresh: bool,
) -> Result<CloudConfig, String> {
    if !force_refresh {
        if let Some(config) = state.config.lock().await.clone() {
            return Ok(config);
        }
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

async fn post_action(
    state: &CompanionState,
    bearer: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let config = cloud_config(state, false).await?;
    let endpoint = format!(
        "{}/functions/v1/jee-tracker-push",
        config.url.trim_end_matches('/')
    );
    let response = state.http.post(endpoint)
        .header("apikey", &config.key)
        .bearer_auth(bearer)
        .json(&body)
        .send().await
        .map_err(|error| format!("Could not reach the tracker device service: {error}"))?;
    let status = response.status();
    let payload: serde_json::Value = response.json().await
        .map_err(|error| format!("Device service returned an unreadable response: {error}"))?;
    if !status.is_success() {
        return Err(payload.get("error").and_then(serde_json::Value::as_str)
            .unwrap_or("The device service rejected the request.").to_string());
    }
    Ok(payload)
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn show_focus_timer(app: AppHandle, always_on_top: bool) -> Result<(), String> {
    let window = app.get_webview_window("focus")
        .ok_or("The floating focus window is not available.")?;
    window.set_always_on_top(always_on_top)
        .map_err(|error| format!("Could not set floating timer behaviour: {error}"))?;
    window.show()
        .map_err(|error| format!("Could not show the floating focus window: {error}"))?;
    let _ = window.unminimize();
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
fn hide_focus_timer(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("focus")
        .ok_or("The floating focus window is not available.")?;
    window.hide()
        .map_err(|error| format!("Could not hide the floating focus window: {error}"))
}

#[tauri::command]
fn set_focus_timer_always_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    let window = app.get_webview_window("focus")
        .ok_or("The floating focus window is not available.")?;
    window.set_always_on_top(enabled)
        .map_err(|error| format!("Could not update floating timer z-order: {error}"))
}

fn dispatch_tray_action(app: &AppHandle, action: &str) {
    let _ = app.emit("tray-action", action.to_string());
    show_window(app);
}

#[cfg(windows)]
fn open_with_default_browser(url: &str) -> Result<(), String> {
    // The Windows shell start verb uses the user's registered default URL handler.
    std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the Windows default browser: {error}"))
}

#[cfg(target_os = "macos")]
fn open_with_default_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the default browser: {error}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_with_default_browser(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the default browser: {error}"))
}

#[tauri::command]
fn open_study_url() -> Result<(), String> {
    open_with_default_browser(STUDY_URL)
}

#[tauri::command]
async fn claim_device(
    code: String,
    device_name: String,
    state: State<'_, CompanionState>,
) -> Result<(), String> {
    let config = cloud_config(&state, true).await?;
    let endpoint = format!(
        "{}/functions/v1/jee-tracker-push",
        config.url.trim_end_matches('/')
    );
    let response = state.http.post(endpoint)
        .header("apikey", &config.key)
        .bearer_auth(&config.key)
        .json(&json!({
            "action": "desktop_pair_claim",
            "code": code.trim().to_uppercase(),
            "device_name": device_name
        }))
        .send().await
        .map_err(|error| format!("Could not contact the pairing service: {error}"))?;
    let status = response.status();
    let payload: serde_json::Value = response.json().await
        .map_err(|error| format!("Pairing service returned an unreadable response: {error}"))?;
    if !status.is_success() {
        return Err(payload.get("error").and_then(serde_json::Value::as_str)
            .unwrap_or("Pairing failed.").to_string());
    }
    let token = payload.get("device_token").and_then(serde_json::Value::as_str)
        .ok_or("Pairing succeeded but the device credential was missing.")?;
    save_device_token(token)
}

#[tauri::command]
fn connection_status() -> bool {
    read_device_token().is_some()
}

#[tauri::command]
async fn disconnect_device(state: State<'_, CompanionState>) -> Result<(), String> {
    if let Some(token) = read_device_token() {
        // Revocation is best-effort while offline. Local credential removal is mandatory.
        let _ = post_action(&state, &token, json!({ "action": "desktop_revoke_self" })).await;
    }
    delete_device_token()
}

#[tauri::command]
fn set_minimise_to_tray(enabled: bool, state: State<'_, CompanionState>) {
    state.minimise_to_tray.store(enabled, Ordering::Relaxed);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized".into()]),
        ))
        .plugin(tauri_plugin_opener::init())
        .manage(CompanionState::new())
        .invoke_handler(tauri::generate_handler![
            claim_device,
            connection_status,
            disconnect_device,
            open_study_url,
            set_minimise_to_tray,
            show_focus_timer,
            hide_focus_timer,
            set_focus_timer_always_on_top
        ])
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Open Exam Tracker Desktop", true, None::<&str>)?;
            let today = MenuItem::with_id(app, "today", "Open Today's Tasks", true, None::<&str>)?;
            let start = MenuItem::with_id(app, "start", "Start Focus Session", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause Focus Session", true, None::<&str>)?;
            let resume = MenuItem::with_id(app, "resume", "Resume Focus Session", true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop", "Stop Focus Session", true, None::<&str>)?;
            let quick_add = MenuItem::with_id(app, "quick-add", "Quick Add Task", true, None::<&str>)?;
            let rooms = MenuItem::with_id(app, "study-rooms", "Open Study Rooms", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let floating = MenuItem::with_id(app, "floating", "Show Floating Focus Timer", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Exam Tracker Desktop", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[
                &open, &today, &start, &pause, &resume, &stop, &quick_add, &rooms, &settings, &floating, &quit,
            ])?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("default app icon").clone())
                .tooltip("Exam Tracker Desktop")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => dispatch_tray_action(app, "open"),
                    "today" => dispatch_tray_action(app, "today"),
                    "start" => dispatch_tray_action(app, "start"),
                    "pause" => dispatch_tray_action(app, "pause"),
                    "resume" => dispatch_tray_action(app, "resume"),
                    "stop" => dispatch_tray_action(app, "stop"),
                    "quick-add" => dispatch_tray_action(app, "quick-add"),
                    "study-rooms" => dispatch_tray_action(app, "study-rooms"),
                    "settings" => dispatch_tray_action(app, "settings"),
                    "floating" => { let _ = app.emit("tray-action", "floating".to_string()); let _ = show_focus_timer(app.clone(), false); }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event {
                        show_window(tray.app_handle());
                    }
                })
                .build(app)?;

            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.app_handle().state::<CompanionState>();
                if state.minimise_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    // Closing the dashboard with minimise-to-tray disabled means
                    // an explicit application exit; never leave the floating
                    // window or tray process running invisibly.
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Exam Tracker Desktop");
}
