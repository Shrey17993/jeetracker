use keyring::Entry;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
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


static WORKSPACE_SAVE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn workspace_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app.path().app_data_dir()
        .map_err(|error| format!("Could not resolve the application data directory: {error}"))?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Could not create the application data directory: {error}"))?;
    Ok(directory)
}


fn diagnostic_log_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = workspace_directory(app)?.join("logs");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Could not create local diagnostic directory: {error}"))?;
    Ok(directory.join("desktop.jsonl"))
}

fn append_native_diagnostic(app: &AppHandle, level: &str, code: &str) -> Result<(), String> {
    if !matches!(level, "info" | "warn" | "error") {
        return Err("Diagnostic level must be info, warn or error.".into());
    }
    if code.is_empty() || code.len() > 80 ||
        !code.chars().all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_') {
        return Err("Diagnostic event codes must be short, non-sensitive identifiers.".into());
    }

    let path = diagnostic_log_path(app)?;
    if let Ok(metadata) = fs::metadata(&path) {
        if metadata.len() > 1_048_576 {
            let previous = path.with_extension("jsonl.1");
            let _ = fs::remove_file(&previous);
            fs::rename(&path, &previous)
                .map_err(|error| format!("Could not rotate local diagnostics: {error}"))?;
        }
    }

    let record = json!({
        "at": chrono::Utc::now().to_rfc3339(),
        "level": level,
        "code": code,
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "architecture": std::env::consts::ARCH
    });
    let mut file = OpenOptions::new().create(true).append(true).open(&path)
        .map_err(|error| format!("Could not open local diagnostic log: {error}"))?;
    writeln!(file, "{}", record)
        .map_err(|error| format!("Could not append local diagnostic event: {error}"))
}

#[tauri::command]
fn record_diagnostic_event(app: AppHandle, level: String, code: String) -> Result<(), String> {
    append_native_diagnostic(&app, &level, &code)
}

#[tauri::command]
fn get_diagnostic_report(app: AppHandle) -> Result<String, String> {
    let path = diagnostic_log_path(&app)?;
    let mut records = Vec::new();
    if let Ok(mut file) = File::open(path) {
        let mut contents = String::new();
        file.read_to_string(&mut contents)
            .map_err(|error| format!("Could not read local diagnostics: {error}"))?;
        records.extend(contents.lines().map(str::to_string));
    }
    let start = records.len().saturating_sub(100);
    let recent = records.into_iter().skip(start).collect::<Vec<_>>();
    Ok(format!(
        "Exam Tracker Desktop {}\nPlatform: {} {}\n\nRecent local technical events (no tasks, notes, credentials or activity content):\n{}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        recent.join("\n"),
    ))
}

#[tauri::command]
fn load_workspace(app: AppHandle) -> Result<Option<String>, String> {
    let directory = workspace_directory(&app)?;
    let mut candidates = fs::read_dir(&directory)
        .map_err(|error| format!("Could not inspect local workspace snapshots: {error}"))?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_string_lossy();
            if name.starts_with("workspace-") && name.ends_with(".json") {
                let modified = entry.metadata().ok()?.modified().ok()?;
                Some((modified, path))
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    candidates.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, path) in candidates {
        let payload = match fs::read_to_string(&path) {
            Ok(payload) => payload,
            Err(_) => continue,
        };
        let valid_snapshot = match serde_json::from_str::<serde_json::Value>(&payload) {
            Ok(value) => {
                value.is_object()
                    && value.get("version").and_then(|v| v.as_u64()) == Some(1)
                    && value.get("tasks").and_then(serde_json::Value::as_array).is_some()
                    && value.get("notes").and_then(serde_json::Value::as_array).is_some()
                    && value.get("logs").and_then(serde_json::Value::as_array).is_some()
                    && value.get("session").map(serde_json::Value::is_object).unwrap_or(false)
                    && value.get("sessionEvents").map(serde_json::Value::is_array).unwrap_or(true)
                    && value.get("pendingOperations").map(serde_json::Value::is_array).unwrap_or(true)
            }
            Err(_) => false,
        };
        if !valid_snapshot {
            continue;
        }
        return Ok(Some(payload));
    }
    Ok(None)
}

#[tauri::command]
fn save_workspace(app: AppHandle, payload: String) -> Result<(), String> {
    const MAX_WORKSPACE_BYTES: usize = 8 * 1024 * 1024;
    if payload.len() > MAX_WORKSPACE_BYTES {
        return Err("The local workspace snapshot exceeds the 8 MB safety limit.".into());
    }

    let parsed = serde_json::from_str::<serde_json::Value>(&payload)
        .map_err(|error| format!("The local workspace snapshot is invalid JSON: {error}"))?;
    if !parsed.is_object() || parsed.get("version").and_then(|v| v.as_u64()) != Some(1) {
        return Err("The local workspace snapshot has an unsupported format.".into());
    }

    let directory = workspace_directory(&app)?;
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)
        .unwrap_or_default().as_nanos();
    let sequence = WORKSPACE_SAVE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let stem = format!("workspace-{timestamp}-{}-{sequence}", std::process::id());
    let temporary = directory.join(format!(".{stem}.tmp"));
    let destination = directory.join(format!("{stem}.json"));

    let write_result = (|| -> Result<(), String> {
        let mut file = File::create(&temporary)
            .map_err(|error| format!("Could not create a local workspace snapshot: {error}"))?;
        file.write_all(payload.as_bytes())
            .map_err(|error| format!("Could not write the local workspace snapshot: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("Could not flush the local workspace snapshot: {error}"))?;
        fs::rename(&temporary, &destination)
            .map_err(|error| format!("Could not commit the local workspace snapshot: {error}"))?;
        Ok(())
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&temporary);
        return write_result;
    }

    // Keep a small rolling history so an interrupted/corrupt newest snapshot
    // can fall back to an earlier valid copy without unbounded disk growth.
    let mut snapshots = fs::read_dir(&directory)
        .map_err(|error| format!("Snapshot saved, but retention cleanup failed: {error}"))?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_string_lossy();
            if name.starts_with("workspace-") && name.ends_with(".json") {
                let modified = entry.metadata().ok()?.modified().ok()?;
                Some((modified, path))
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    snapshots.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old_path) in snapshots.into_iter().skip(5) {
        let _ = fs::remove_file(old_path);
    }
    Ok(())
}


#[cfg(windows)]
mod windows_focus_monitor {
    use super::*;
    use serde_json::json;
    use std::ffi::c_void;

    const WM_TIMER: u32 = 0x0113;
    const WM_POWERBROADCAST: u32 = 0x0218;
    const WM_WTSSESSION_CHANGE: u32 = 0x02B1;
    const PBT_APMSUSPEND: usize = 0x0004;
    const PBT_APMRESUMEAUTOMATIC: usize = 0x0012;
    const WTS_SESSION_LOCK: usize = 0x7;
    const WTS_SESSION_UNLOCK: usize = 0x8;
    const NOTIFY_FOR_THIS_SESSION: u32 = 0;
    const EX_TOOLWINDOW: u32 = 0x00000080;

    #[derive(Clone, Copy)]
    pub enum Signal {
        IdleThresholdReached(u32),
        SessionLocked,
        SessionUnlocked,
        SystemSuspending,
        SystemResumed,
    }

    static SIGNAL_TX: OnceLock<Sender<Signal>> = OnceLock::new();
    static IDLE_ENABLED: AtomicBool = AtomicBool::new(false);
    static IDLE_THRESHOLD_SECONDS: AtomicU32 = AtomicU32::new(0);
    static IDLE_LATCHED: AtomicBool = AtomicBool::new(false);

    #[repr(C)]
    struct Point { x: i32, y: i32 }

    #[repr(C)]
    struct Message {
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        point: Point,
        private: u32,
    }

    type WindowProcedure = unsafe extern "system" fn(isize, u32, usize, isize) -> isize;

    #[repr(C)]
    struct WindowClass {
        style: u32,
        window_proc: Option<WindowProcedure>,
        class_extra: i32,
        window_extra: i32,
        instance: isize,
        icon: isize,
        cursor: isize,
        background: isize,
        menu_name: *const u16,
        class_name: *const u16,
    }

    #[repr(C)]
    struct LastInputInfo {
        size: u32,
        tick: u32,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn RegisterClassW(class: *const WindowClass) -> u16;
        fn CreateWindowExW(
            extended_style: u32, class_name: *const u16, window_name: *const u16,
            style: u32, x: i32, y: i32, width: i32, height: i32,
            parent: isize, menu: isize, instance: isize, parameter: *const c_void,
        ) -> isize;
        fn DefWindowProcW(hwnd: isize, message: u32, w_param: usize, l_param: isize) -> isize;
        fn GetMessageW(message: *mut Message, hwnd: isize, min: u32, max: u32) -> i32;
        fn TranslateMessage(message: *const Message) -> i32;
        fn DispatchMessageW(message: *const Message) -> isize;
        fn SetTimer(
            hwnd: isize, event_id: usize, interval_ms: u32,
            callback: Option<unsafe extern "system" fn(isize, u32, usize, u32)>,
        ) -> usize;
        fn GetLastInputInfo(info: *mut LastInputInfo) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(module_name: *const u16) -> isize;
        fn GetTickCount() -> u32;
    }

    #[link(name = "wtsapi32")]
    unsafe extern "system" {
        fn WTSRegisterSessionNotification(hwnd: isize, flags: u32) -> i32;
        fn WTSUnRegisterSessionNotification(hwnd: isize) -> i32;
    }

    fn send(signal: Signal) {
        if let Some(sender) = SIGNAL_TX.get() {
            let _ = sender.send(signal);
        }
    }

    unsafe extern "system" fn monitor_window_proc(
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
    ) -> isize {
        match message {
            WM_WTSSESSION_CHANGE if w_param == WTS_SESSION_LOCK => send(Signal::SessionLocked),
            WM_WTSSESSION_CHANGE if w_param == WTS_SESSION_UNLOCK => send(Signal::SessionUnlocked),
            WM_POWERBROADCAST if w_param == PBT_APMSUSPEND => send(Signal::SystemSuspending),
            WM_POWERBROADCAST if w_param == PBT_APMRESUMEAUTOMATIC => send(Signal::SystemResumed),
            WM_TIMER => {
                let threshold = IDLE_THRESHOLD_SECONDS.load(Ordering::Relaxed);
                if IDLE_ENABLED.load(Ordering::Relaxed) && threshold > 0 {
                    let mut info = LastInputInfo { size: std::mem::size_of::<LastInputInfo>() as u32, tick: 0 };
                    let read_ok = unsafe { GetLastInputInfo(&mut info) } != 0;
                    if read_ok {
                        let idle_seconds = unsafe { GetTickCount() }.wrapping_sub(info.tick) / 1_000;
                        if idle_seconds >= threshold && !IDLE_LATCHED.swap(true, Ordering::Relaxed) {
                            send(Signal::IdleThresholdReached(idle_seconds));
                        } else if idle_seconds < threshold {
                            IDLE_LATCHED.store(false, Ordering::Relaxed);
                        }
                    }
                }
            }
            _ => {}
        }
        unsafe { DefWindowProcW(hwnd, message, w_param, l_param) }
    }

    pub fn configure_idle(enabled: bool, threshold_minutes: u32) {
        IDLE_ENABLED.store(enabled, Ordering::Relaxed);
        IDLE_THRESHOLD_SECONDS.store(
            if enabled { threshold_minutes.clamp(1, 120) * 60 } else { 0 },
            Ordering::Relaxed,
        );
        if !enabled { IDLE_LATCHED.store(false, Ordering::Relaxed); }
    }

    pub fn run(app: AppHandle) {
        let (sender, receiver) = mpsc::channel::<Signal>();
        let _ = SIGNAL_TX.set(sender);

        std::thread::Builder::new()
            .name("exam-tracker-windows-session-events".into())
            .spawn(move || {
                while let Ok(signal) = receiver.recv() {
                    let payload = match signal {
                        Signal::IdleThresholdReached(idle_seconds) => {
                            json!({ "type": "idle", "idleMs": idle_seconds as u64 * 1_000 })
                        }
                        Signal::SessionLocked => json!({ "type": "locked" }),
                        Signal::SessionUnlocked => json!({ "type": "unlocked" }),
                        Signal::SystemSuspending => json!({ "type": "sleep" }),
                        Signal::SystemResumed => json!({ "type": "wake" }),
                    };
                    let _ = app.emit("system-focus-interruption", payload);
                }
            })
            .expect("focus signal bridge thread should start");

        std::thread::Builder::new()
            .name("exam-tracker-windows-message-monitor".into())
            .spawn(move || unsafe {
                let instance = GetModuleHandleW(std::ptr::null());
                let class_name: Vec<u16> = "ExamTrackerDesktopFocusMonitor\0".encode_utf16().collect();
                let window_name: Vec<u16> = "Exam Tracker Focus Monitor\0".encode_utf16().collect();
                let class = WindowClass {
                    style: 0,
                    window_proc: Some(monitor_window_proc),
                    class_extra: 0,
                    window_extra: 0,
                    instance,
                    icon: 0,
                    cursor: 0,
                    background: 0,
                    menu_name: std::ptr::null(),
                    class_name: class_name.as_ptr(),
                };
                if RegisterClassW(&class) == 0 { return; }

                // Hidden top-level tool window: receives WTS and power-broadcast
                // messages without appearing in the taskbar or capturing input.
                let hwnd = CreateWindowExW(
                    EX_TOOLWINDOW,
                    class_name.as_ptr(),
                    window_name.as_ptr(),
                    0, 0, 0, 0, 0,
                    0, 0, instance, std::ptr::null(),
                );
                if hwnd == 0 { return; }

                let _ = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION);
                let _ = SetTimer(hwnd, 1, 1_000, None);
                let mut message = Message {
                    hwnd: 0, message: 0, w_param: 0, l_param: 0,
                    time: 0, point: Point { x: 0, y: 0 }, private: 0,
                };
                while GetMessageW(&mut message, 0, 0, 0) > 0 {
                    let _ = TranslateMessage(&message);
                    let _ = DispatchMessageW(&message);
                }
                let _ = WTSUnRegisterSessionNotification(hwnd);
            })
            .expect("Windows focus monitor thread should start");
    }
}

#[cfg(not(windows))]
mod windows_focus_monitor {
    use super::*;
    pub fn configure_idle(_enabled: bool, _threshold_minutes: u32) {}
    pub fn run(_app: AppHandle) {}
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
fn show_main_window(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main")
        .ok_or("The main desktop window is not available.")?;
    window.show().map_err(|error| format!("Could not show main workspace: {error}"))?;
    let _ = window.unminimize();
    let _ = window.set_focus();
    Ok(())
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

#[tauri::command]
fn show_glance_widget(app: AppHandle, always_on_top: bool) -> Result<(), String> {
    let window = app.get_webview_window("glance")
        .ok_or("The Today Glance widget is not available.")?;
    window.set_always_on_top(always_on_top)
        .map_err(|error| format!("Could not set Today Glance z-order: {error}"))?;
    window.show()
        .map_err(|error| format!("Could not show Today Glance: {error}"))?;
    let _ = window.unminimize();
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
fn hide_glance_widget(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("glance")
        .ok_or("The Today Glance widget is not available.")?;
    window.hide()
        .map_err(|error| format!("Could not hide Today Glance: {error}"))
}

#[tauri::command]
fn set_glance_widget_always_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    let window = app.get_webview_window("glance")
        .ok_or("The Today Glance widget is not available.")?;
    window.set_always_on_top(enabled)
        .map_err(|error| format!("Could not update Today Glance z-order: {error}"))
}

static SHORTCUT_ACTIONS: OnceLock<Mutex<HashMap<Shortcut, &'static str>>> = OnceLock::new();

fn set_global_shortcuts_enabled(
    app: &AppHandle,
    enabled: bool,
    shortcut_definitions: &[String],
) -> Result<(), String> {
    const ACTIONS: [&str; 4] = ["open", "start", "quick-add", "toggle-pause"];
    if shortcut_definitions.len() != ACTIONS.len() {
        return Err("Exactly four desktop shortcuts must be supplied.".into());
    }

    let manager = app.global_shortcut();
    manager.unregister_all()
        .map_err(|error| format!("Could not clear existing global shortcuts: {error}"))?;

    let mut parsed: Vec<(Shortcut, &'static str)> = Vec::with_capacity(ACTIONS.len());
    for (definition, action) in shortcut_definitions.iter().zip(ACTIONS) {
        let normalised = definition.trim().to_ascii_lowercase();
        if normalised.is_empty() || normalised.len() > 40 {
            return Err("A shortcut definition is empty or too long.".into());
        }
        if normalised.split('+').count() < 2 {
            return Err("Every global shortcut must include a modifier and a key.".into());
        }
        if ["alt+f4", "ctrl+alt+delete", "ctrl+shift+escape"].contains(&normalised.as_str()) {
            return Err("This key combination is reserved by Windows.".into());
        }

        let shortcut: Shortcut = normalised.parse()
            .map_err(|error| format!("Invalid shortcut '{normalised}': {error}"))?;
        let uses_modifier = shortcut.mods.contains(Modifiers::ALT)
            || shortcut.mods.contains(Modifiers::SHIFT)
            || shortcut.mods.contains(Modifiers::CONTROL);
        if !uses_modifier {
            return Err("Global shortcuts must use Ctrl, Alt or Shift.".into());
        }
        if shortcut.mods.contains(Modifiers::SUPER) {
            return Err("Windows-key shortcuts are not supported.".into());
        }
        if parsed.iter().any(|(existing, _)| *existing == shortcut) {
            return Err("Each desktop action must have a different shortcut.".into());
        }
        parsed.push((shortcut, action));
    }

    if !enabled {
        if let Some(actions) = SHORTCUT_ACTIONS.get() {
            actions.lock()
                .map_err(|_| "The global shortcut map is unavailable.".to_string())?
                .clear();
        }
        return Ok(());
    }

    for (shortcut, action) in &parsed {
        if let Err(error) = manager.register(*shortcut) {
            let _ = manager.unregister_all();
            return Err(format!("Could not register the shortcut for {action}. It may conflict with Windows or another application: {error}"));
        }
    }

    let actions = SHORTCUT_ACTIONS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut action_map = actions.lock()
        .map_err(|_| "The global shortcut map is unavailable.".to_string())?;
    action_map.clear();
    for (shortcut, action) in parsed {
        action_map.insert(shortcut, action);
    }
    Ok(())
}

#[tauri::command]
fn configure_global_shortcuts(
    app: AppHandle,
    enabled: bool,
    shortcuts: Vec<String>,
) -> Result<(), String> {
    set_global_shortcuts_enabled(&app, enabled, &shortcuts)
}

fn dispatch_tray_action(app: &AppHandle, action: &str) {
    let _ = app.emit("tray-action", action.to_string());
    show_window(app);
}

#[cfg(windows)]
fn open_with_default_browser(url: &str) -> Result<(), String> {
    // The Windows shell start verb uses the user's registered default URL handler.
    std::process::Command::new("explorer.exe")
        .arg(url)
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

fn validate_tracker_url(raw: &str) -> Result<String, String> {
    let parsed = url::Url::parse(raw)
        .map_err(|_| "The Exam Tracker link is not a valid URL.".to_string())?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("jeetracker-fawn.vercel.app")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
    {
        return Err("Only secure links to the official Exam Tracker website can be opened.".into());
    }
    Ok(parsed.to_string())
}

#[tauri::command]
fn open_study_url() -> Result<(), String> {
    open_with_default_browser(STUDY_URL)
}

#[tauri::command]
fn open_tracker_url(url: String) -> Result<(), String> {
    let safe_url = validate_tracker_url(&url)?;
    open_with_default_browser(&safe_url)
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
        // Do not describe a device as revoked until the server confirms it.
        // An offline/rejected request leaves the local credential in place so
        // the user can retry instead of leaving an active remote credential behind.
        let response = post_action(&state, &token, json!({ "action": "desktop_revoke_self" })).await?;
        let confirmed = response.get("revoked").and_then(serde_json::Value::as_bool) == Some(true)
            || response.get("success").and_then(serde_json::Value::as_bool) == Some(true)
            || response.get("ok").and_then(serde_json::Value::as_bool) == Some(true);
        if !confirmed {
            return Err("The server did not confirm device revocation. This computer remains paired.".into());
        }
    }
    delete_device_token()
}

#[tauri::command]
fn set_minimise_to_tray(enabled: bool, state: State<'_, CompanionState>) {
    state.minimise_to_tray.store(enabled, Ordering::Relaxed);
}

#[tauri::command]
fn set_idle_monitor_settings(enabled: bool, idle_threshold_minutes: u32) {
    windows_focus_monitor::configure_idle(enabled, idle_threshold_minutes);
}

#[tauri::command]
fn quit_confirmed(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, shortcut, event| {
                if event.state() != ShortcutState::Pressed { return; }
                let action = SHORTCUT_ACTIONS.get()
                    .and_then(|actions| actions.lock().ok())
                    .and_then(|actions| actions.get(shortcut).copied());
                if let Some(action) = action {
                    dispatch_tray_action(app, action);
                }
            })
            .build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized".into()]),
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(CompanionState::new())
        .invoke_handler(tauri::generate_handler![
            claim_device,
            connection_status,
            disconnect_device,
            load_workspace,
            save_workspace,
            record_diagnostic_event,
            get_diagnostic_report,
            open_study_url,
            open_tracker_url,
            show_main_window,
            set_minimise_to_tray,
            set_idle_monitor_settings,
            configure_global_shortcuts,
            quit_confirmed,
            show_focus_timer,
            hide_focus_timer,
            set_focus_timer_always_on_top,
            show_glance_widget,
            hide_glance_widget,
            set_glance_widget_always_on_top
        ])
        .setup(|app| {
            let _ = append_native_diagnostic(app.handle(), "info", "app-started");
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
            let glance = MenuItem::with_id(app, "glance", "Show Today Glance Widget", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Exam Tracker Desktop", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[
                &open, &today, &start, &pause, &resume, &stop, &quick_add, &rooms, &settings, &floating, &glance, &quit,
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
                    "glance" => { let _ = app.emit("tray-action", "glance".to_string()); let _ = show_glance_widget(app.clone(), false); }
                    "quit" => { let _ = app.emit("desktop-quit-request", ()); },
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

            windows_focus_monitor::run(app.handle().clone());
            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "focus" || window.label() == "glance" {
                    // Closing a widget only hides that widget; it must not quit
                    // the desktop app or interrupt the shared focus session.
                    let _ = window.hide();
                    return;
                }

                let state = window.app_handle().state::<CompanionState>();
                if state.minimise_to_tray.load(Ordering::Relaxed) {
                    let _ = window.hide();
                } else {
                    // Treat closing the main dashboard as an explicit quit, but
                    // let the frontend checkpoint and flush its durable snapshot first.
                    let _ = window.app_handle().emit("desktop-quit-request", ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Exam Tracker Desktop");
}
