use crate::settings::{data_dir, with_db};
use chrono::Local;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use zip::{write::SimpleFileOptions, ZipWriter};

const LIMIT: u64 = 5 * 1024 * 1024;
const FILES: usize = 5;
const ACTIONS: usize = 200;
type Failure = Box<dyn std::error::Error + Send + Sync>;

#[derive(Serialize, Clone)]
struct Entry {
    time: String,
    level: &'static str,
    session: String,
    event: String,
    data: Value,
}
struct Journal {
    directory: PathBuf,
    session: String,
    detailed: AtomicBool,
    actions: Mutex<VecDeque<Entry>>,
}
#[derive(Default)]
pub struct Diagnostics(OnceLock<Arc<Journal>>);

fn journal_file(folder: &Path, index: usize) -> PathBuf {
    folder.join(format!("session-{index}.jsonl"))
}
fn append(folder: &Path, bytes: &[u8], limit: u64) -> Result<(), Failure> {
    fs::create_dir_all(folder)?;
    let path = journal_file(folder, 0);
    if fs::metadata(&path).is_ok_and(|meta| meta.len() + bytes.len() as u64 + 1 > limit) {
        for index in (1..FILES).rev() {
            let original = journal_file(folder, index - 1);
            let target = journal_file(folder, index);
            if original.exists() {
                fs::rename(original, target)?;
            }
        }
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    file.write_all(bytes)?;
    file.write_all(b"\n")?;
    Ok(())
}

impl Journal {
    fn write(&self, level: &'static str, event: &str, data: Value, action: bool) {
        if level == "DEBUG" && !self.detailed.load(Ordering::Relaxed) {
            return;
        }
        let entry = Entry {
            time: Local::now().to_rfc3339(),
            level,
            session: self.session.clone(),
            event: event.into(),
            data,
        };
        let guard = if event == "rust_panic" {
            self.actions.try_lock().ok()
        } else {
            self.actions.lock().ok()
        };
        if let Some(mut actions) = guard {
            if action {
                if actions.len() >= ACTIONS {
                    actions.pop_front();
                }
                actions.push_back(entry.clone());
            }
            if let Ok(bytes) = serde_json::to_vec(&entry) {
                let _ = append(&self.directory, &bytes, LIMIT);
            }
        }
    }
}

fn state(app: &AppHandle) -> Option<Arc<Journal>> {
    app.try_state::<Diagnostics>()?.0.get().cloned()
}

pub fn event(app: &AppHandle, level: &'static str, name: &str, data: Value) {
    if let Some(log) = state(app) {
        log.write(level, name, data, true);
    }
}

#[cfg(windows)]
fn system_information() -> Value {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion")
        .ok();
    let read = |name: &str| {
        key.as_ref()
            .and_then(|key| key.get_value::<String, _>(name).ok())
    };
    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // The Windows API fills the provided structure after its size is initialized.
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) } != 0;
    let build = read("CurrentBuildNumber");
    let edition = build
        .as_deref()
        .and_then(|build| build.parse::<u32>().ok())
        .map(|build| {
            if build >= 22000 {
                "Windows 11"
            } else {
                "Windows 10"
            }
        });
    json!({"os":edition,"build":build,"displayVersion":read("DisplayVersion"),"memoryBytes":if ok{Some(status.ullTotalPhys)}else{None}})
}
#[cfg(not(windows))]
fn system_information() -> Value {
    json!({"os":std::env::consts::OS})
}

fn machine(app: &AppHandle) -> Value {
    let mut system = system_information();
    let display=app.get_webview_window("main").and_then(|window|window.current_monitor().ok().flatten())
        .map(|monitor|json!({"width":monitor.size().width,"height":monitor.size().height,"scale":monitor.scale_factor()}));
    system["version"] = json!(app.package_info().version.to_string());
    system["webview2"] = json!(tauri::webview_version().ok());
    system["display"] = json!(display);
    system["dataDirectory"] = json!(format!("%APPDATA%\\{}", app.config().identifier));
    system
}

pub fn initialize(app: &AppHandle) -> Result<(), Failure> {
    let directory = data_dir(app)?.join("Logs");
    fs::create_dir_all(&directory)?;
    let session = format!(
        "{:x}-{:x}",
        SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos(),
        std::process::id()
    );
    let log = Arc::new(Journal {
        directory,
        session,
        detailed: AtomicBool::new(true),
        actions: Mutex::new(VecDeque::new()),
    });
    let _ = app.state::<Diagnostics>().0.set(log.clone());
    std::panic::set_hook(Box::new(move |panic| {
        let location = panic
            .location()
            .map(|line| format!("{}:{}", line.file(), line.line()))
            .unwrap_or_default();
        let backtrace = std::backtrace::Backtrace::force_capture().to_string();
        log.write(
            "ERROR",
            "rust_panic",
            json!({"frames":safe_locations(&format!("{location}\n{backtrace}"))}),
            true,
        );
    }));
    event(app, "INFO", "startup", machine(app));
    Ok(())
}

pub fn load_preference(app: &AppHandle) {
    if let Ok(Some(value)) = with_db(app, |db| {
        use rusqlite::OptionalExtension;
        db.query_row(
            "SELECT value FROM settings WHERE key='diagnostics_detailed'",
            [],
            |row| row.get::<_, String>(0),
        )
        .optional()
    }) {
        if let Some(log) = state(app) {
            log.detailed.store(value != "0", Ordering::Relaxed);
        }
    }
}

fn safe_locations(message: &str) -> Vec<String> {
    static FRAMES: OnceLock<regex::Regex> = OnceLock::new();
    let regex=FRAMES.get_or_init(||regex::Regex::new(r"(?:(?:assets|src)[/\\])(?:[A-Za-z0-9_-]+[/\\])*[A-Za-z0-9_.-]+\.(?:tsx?|js|rs):[0-9]{1,7}(?::[0-9]{1,7})?").unwrap());
    regex
        .find_iter(message)
        .take(16)
        .map(|item| item.as_str().replace('\\', "/"))
        .collect()
}

fn error_context(message: &str) -> Value {
    let category = [
        "TypeError",
        "RangeError",
        "ReferenceError",
        "SyntaxError",
        "NetworkError",
        "InvalidStateError",
    ]
    .into_iter()
    .find(|label| message.contains(label))
    .unwrap_or("Error");
    json!({"category":category,"frames":safe_locations(message)})
}

pub fn record_error(app: &AppHandle, message: &str) {
    event(app, "ERROR", "frontend_error", error_context(message));
}

fn token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    event: String,
    command: Option<String>,
    duration_ms: Option<u64>,
    success: Option<bool>,
    count: Option<usize>,
    id: Option<i64>,
}

#[tauri::command]
pub fn track_diagnostic(app: AppHandle, activity: Activity) {
    let Some(log) = state(&app) else { return };
    if !token(&activity.event)
        || activity
            .command
            .as_deref()
            .is_some_and(|command| !token(command))
    {
        return;
    }
    let command = activity.event == "tauri_call";
    let level = if activity.success == Some(false) {
        "ERROR"
    } else if command {
        "DEBUG"
    } else {
        "INFO"
    };
    log.write(
        level,
        &activity.event,
        json!({"command":activity.command,"durationMs":activity.duration_ms,
        "success":activity.success,"rowCount":activity.count,"id":activity.id}),
        !command || activity.success == Some(false),
    );
}

#[derive(Serialize)]
pub struct DiagnosticsInfo {
    detailed: bool,
    size: u64,
}
#[tauri::command]
pub fn diagnostics_info(app: AppHandle) -> Result<DiagnosticsInfo, String> {
    let log = state(&app).ok_or("Журнал ещё не готов.")?;
    let size = (0..FILES)
        .filter_map(|index| fs::metadata(journal_file(&log.directory, index)).ok())
        .map(|meta| meta.len())
        .sum();
    Ok(DiagnosticsInfo {
        detailed: log.detailed.load(Ordering::Relaxed),
        size,
    })
}
#[tauri::command]
pub fn set_diagnostics_detailed(app: AppHandle, enabled: bool) -> Result<(), String> {
    with_db(&app, |db| {
        db.execute("INSERT INTO settings VALUES('diagnostics_detailed',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[if enabled{"1"}else{"0"}]).map(|_|())
    })?;
    if let Some(log) = state(&app) {
        log.detailed.store(enabled, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub fn clear_diagnostics(app: AppHandle) -> Result<(), String> {
    let log = state(&app).ok_or("Журнал недоступен.")?;
    let mut entries = log.actions.lock().map_err(|_| "Журнал недоступен.")?;
    for index in 0..FILES {
        let path = journal_file(&log.directory, index);
        if path.exists() {
            fs::remove_file(path).map_err(|_| "Не удалось очистить журнал.")?;
        }
    }
    for name in ["application.log", "application.previous.log"] {
        let path = log.directory.join(name);
        if path.is_file() {
            fs::remove_file(path).map_err(|_| "Не удалось очистить журнал.")?;
        }
    }
    entries.clear();
    Ok(())
}

fn safe_settings(db: &rusqlite::Connection) -> rusqlite::Result<Value> {
    let mut map = serde_json::Map::new();
    let mut query=db.prepare("SELECT key,value FROM settings WHERE key IN ('theme','reduced_motion','startup_tab','cars_status','cars_view','auto_backup_minutes','auto_backup_enabled','stock_threshold')")?;
    for row in query.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (key, value) = row?;
        let valid = match key.as_str() {
            "theme" => matches!(value.as_str(), "system" | "light" | "dark"),
            "startup_tab" => matches!(
                value.as_str(),
                "cars" | "calendar" | "goods" | "clients" | "settings"
            ),
            "cars_status" => matches!(value.as_str(), "all" | "in_progress" | "ready" | "archived"),
            "cars_view" => matches!(value.as_str(), "list" | "cards"),
            "reduced_motion" | "auto_backup_enabled" => matches!(value.as_str(), "0" | "1"),
            _ => value.parse::<u32>().is_ok(),
        };
        if valid {
            map.insert(key, json!(value));
        }
    }
    Ok(Value::Object(map))
}

fn write_report(
    target: &Path,
    logs: Vec<(String, Vec<u8>)>,
    actions: Vec<Entry>,
    system: Value,
    settings: Value,
    integrity: &str,
    db: Option<&Path>,
) -> Result<(), Failure> {
    let file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(target)?;
    let result = (|| -> Result<(), Failure> {
        let mut zip = ZipWriter::new(file);
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, value) in [
            ("system.json", system),
            ("settings.json", settings),
            ("recent-actions.json", json!(actions)),
            ("integrity.json", json!({"result":integrity})),
        ] {
            zip.start_file(name, options)?;
            zip.write_all(&serde_json::to_vec_pretty(&value)?)?;
        }
        for (name, bytes) in logs {
            zip.start_file(format!("logs/{name}"), options)?;
            zip.write_all(&bytes)?;
        }
        if let Some(db) = db {
            zip.start_file("private/detailingmax.sqlite3", options)?;
            std::io::copy(&mut fs::File::open(db)?, &mut zip)?;
        }
        zip.finish()?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(target);
    }
    result
}

pub(crate) fn explorer(path: &Path, select: bool) -> Result<(), String> {
    let mut command = std::process::Command::new("explorer.exe");
    if select {
        command.arg(format!("/select,{}", path.display()));
    } else {
        command.arg(path);
    }
    command
        .spawn()
        .map_err(|_| "Не удалось открыть Проводник.".into())
        .map(|_| ())
}

#[tauri::command]
pub fn open_diagnostics_folder(app: AppHandle) -> Result<(), String> {
    let log = state(&app).ok_or("Журнал недоступен.")?;
    explorer(&log.directory, false)
}

#[tauri::command]
pub fn diagnostics_brief(app: AppHandle) -> Result<String, String> {
    let log = state(&app).ok_or("Журнал недоступен.")?;
    let recent = log
        .actions
        .lock()
        .map_err(|_| "Журнал недоступен.")?
        .iter()
        .rev()
        .take(15)
        .map(|entry| format!("{} {} {}", entry.time, entry.level, entry.event))
        .collect::<Vec<_>>()
        .join("\n");
    Ok(format!(
        "DetailingMax {}\nСессия: {}\n{recent}",
        app.package_info().version,
        log.session
    ))
}

fn report(app: &AppHandle, include_database: bool) -> Result<PathBuf, Failure> {
    let log = state(app).ok_or("Журнал недоступен.")?;
    let (logs, actions) = {
        let guard = log.actions.lock().map_err(|_| "Журнал недоступен.")?;
        let logs = (0..FILES)
            .filter_map(|index| {
                fs::read(journal_file(&log.directory, index))
                    .ok()
                    .map(|bytes| (format!("session-{index}.jsonl"), bytes))
            })
            .collect();
        (logs, guard.iter().cloned().collect())
    };
    let desktop = if cfg!(debug_assertions) {
        std::env::var_os("DETAILINGMAX_TEST_REPORT_DIR")
            .map(PathBuf::from)
            .map_or_else(|| app.path().desktop_dir(), Ok)?
    } else {
        app.path().desktop_dir()?
    };
    fs::create_dir_all(&desktop)?;
    let base = format!(
        "DetailingMax-отчёт_{}",
        Local::now().format("%Y-%m-%d_%H-%M")
    );
    let target = (0..1000)
        .map(|index| {
            if index == 0 {
                desktop.join(format!("{base}.zip"))
            } else {
                desktop.join(format!("{base}-{index}.zip"))
            }
        })
        .find(|path| !path.exists())
        .ok_or("Не удалось выбрать имя отчёта.")?;
    let staging = include_database.then(|| {
        log.directory.join(format!(
            ".private-{}-{}.sqlite3",
            log.session,
            Local::now().timestamp_millis()
        ))
    });
    let db_result = with_db(app, |db| {
        let integrity: String = db.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
        if let Some(path) = staging.as_ref() {
            db.execute("VACUUM INTO ?1", [path.to_string_lossy().as_ref()])?;
        }
        Ok((
            safe_settings(db)?,
            if integrity == "ok" { "ok" } else { "corrupt" },
        ))
    });
    let result = match db_result {
        Ok((settings, integrity)) => write_report(
            &target,
            logs,
            actions,
            machine(app),
            settings,
            integrity,
            staging.as_deref(),
        ),
        Err(_) if !include_database => write_report(
            &target,
            logs,
            actions,
            machine(app),
            json!({}),
            "unavailable",
            None,
        ),
        Err(error) => Err(error.into()),
    };
    if let Some(path) = staging {
        let _ = fs::remove_file(path);
    }
    result?;
    Ok(target)
}

#[tauri::command]
pub async fn export_diagnostics(app: AppHandle, include_database: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = report(&app, include_database).map_err(|error| {
            eprintln!("{error}");
            "Не удалось сохранить отчёт.".to_owned()
        })?;
        if std::env::var_os("DETAILINGMAX_TEST_REPORT_DIR").is_none() || !cfg!(debug_assertions) {
            let _ = explorer(&target, true);
        }
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|_| "Не удалось сохранить отчёт.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    #[test]
    fn rotates_five_files_and_strips_untrusted_payload() {
        let root = tempfile::tempdir().unwrap();
        for _ in 0..9 {
            append(root.path(), b"event", 12).unwrap();
        }
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 5);
        let data=error_context("TypeError: Иван Филиппов +7 (905) 030-65-52 Н016КМ164\nhttps://tauri.localhost/assets/index-1.js:17:2");
        let serialized = data.to_string();
        for secret in ["Филиппов", "030", "Н016"] {
            assert!(!serialized.contains(secret));
        }
        assert!(serialized.contains("assets/index-1.js:17:2"));
        assert!(
            safe_locations("thread panic at C:\\Users\\Max\\src\\main.rs:5:1")
                .contains(&"src/main.rs:5:1".to_string())
        );
    }
    #[test]
    fn panic_event_keeps_location_and_disallows_raw_payload() {
        let root = tempfile::tempdir().unwrap();
        let log = Journal {
            directory: root.path().to_owned(),
            session: "test".into(),
            detailed: AtomicBool::new(true),
            actions: Mutex::new(VecDeque::new()),
        };
        let context = "src/orders.rs:42:9 Секретное имя +79000000000";
        log.write(
            "ERROR",
            "rust_panic",
            json!({"frames":safe_locations(context)}),
            true,
        );
        let entry = fs::read_to_string(journal_file(root.path(), 0)).unwrap();
        assert!(entry.contains("src/orders.rs:42:9"));
        assert!(!entry.contains("Секретное"));
        assert!(!entry.contains("79000000000"));
    }

    #[test]
    fn report_excludes_database_and_secrets_by_default() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("report.zip");
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings(key TEXT,value TEXT);INSERT INTO settings VALUES('user_name','Иван'),('theme','Максим'),('cars_view','list');").unwrap();
        let safe = safe_settings(&db).unwrap();
        assert_eq!(safe, json!({"cars_view":"list"}));
        write_report(
            &target,
            vec![],
            vec![],
            json!({"version":"0.2"}),
            safe,
            "ok",
            None,
        )
        .unwrap();
        let mut zip = zip::ZipArchive::new(fs::File::open(target).unwrap()).unwrap();
        assert!(zip.by_name("private/detailingmax.sqlite3").is_err());
        let mut text = String::new();
        zip.by_name("settings.json")
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        assert!(!text.contains("Максим"));
        assert!(text.contains("list"));
    }
}
