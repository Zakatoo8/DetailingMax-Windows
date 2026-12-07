use crate::settings::{data_dir, with_db};
use chrono::{Local, NaiveDate};
use rusqlite::{backup::Backup, params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

const LIMIT: usize = 48;
const DAYS: i64 = 14;
type Error = Box<dyn std::error::Error + Send + Sync>;
const INTERVALS: [u64; 5] = [5, 10, 15, 30, 60];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    minutes: u64,
    directory: String,
    pub(crate) actual_directory: String,
    available: bool,
    last: Option<String>,
    error: bool,
}

#[derive(Deserialize)]
pub struct Config {
    enabled: bool,
    minutes: u64,
    directory: String,
}

#[derive(Clone, Deserialize, Serialize)]
struct Snapshot {
    file: String,
    time: String,
    date: String,
    fingerprint: String,
}

#[derive(Default)]
struct Worker {
    db: Option<Connection>,
    last_seen: Option<(PathBuf, i64)>,
    last_attempt: Option<Instant>,
    last_folder: Option<PathBuf>,
}

#[derive(Default)]
pub struct AutoBackups {
    worker: Mutex<Worker>,
    status: Mutex<Option<Status>>,
    closing: AtomicBool,
}

#[derive(Clone, Copy)]
enum Run {
    Periodic,
    Closing,
    Now,
}

fn setting(db: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    db.query_row("SELECT value FROM settings WHERE key=?1", [key], |row| {
        row.get(0)
    })
    .optional()
}

fn config(db: &Connection, default: &Path) -> Result<(bool, u64, PathBuf), Error> {
    let enabled = setting(db, "auto_backup_enabled")?.as_deref() != Some("0");
    let minutes = setting(db, "auto_backup_minutes")?
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|value| INTERVALS.contains(value))
        .unwrap_or(10);
    let directory = setting(db, "auto_backup_directory")?
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| default.to_owned());
    Ok((enabled, minutes, directory))
}

fn valid_entry(entry: &Snapshot) -> bool {
    let name = Path::new(&entry.file);
    name.components().count() == 1
        && entry.file.starts_with("DetailingMax_")
        && entry.file.ends_with(".sqlite3")
}

fn read_manifest(folder: &Path) -> Result<Vec<Snapshot>, Error> {
    let list: Vec<Snapshot> = match fs::read(folder.join(".detailingmax-autocopies.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes)?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(error) => return Err(error.into()),
    };
    Ok(list
        .into_iter()
        .filter(|entry| valid_entry(entry) && folder.join(&entry.file).is_file())
        .collect())
}

fn save_manifest(folder: &Path, list: &[Snapshot]) -> Result<(), Error> {
    let path = folder.join(".detailingmax-autocopies.json");
    let partial = folder.join(format!(".manifest-{}.tmp", std::process::id()));
    {
        let mut file = fs::File::create(&partial)?;
        file.write_all(&serde_json::to_vec(list)?)?;
        file.sync_all()?;
    }
    fs::rename(partial, path)?;
    Ok(())
}

fn rotate(folder: &Path, list: &mut Vec<Snapshot>, today: NaiveDate) -> Result<(), Error> {
    list.sort_by(|a, b| b.time.cmp(&a.time));
    let mut daily = HashSet::new();
    let mut kept = Vec::new();
    for (index, entry) in list.drain(..).enumerate() {
        let recent = NaiveDate::parse_from_str(&entry.date, "%Y-%m-%d")
            .ok()
            .is_some_and(|date| (0..DAYS).contains(&(today - date).num_days()));
        let day_copy = recent && daily.insert(entry.date.clone());
        if index < LIMIT || day_copy {
            kept.push(entry)
        } else {
            fs::remove_file(folder.join(entry.file))?;
        }
    }
    *list = kept;
    Ok(())
}

fn digest(path: &Path) -> Result<String, Error> {
    let mut file = fs::File::open(path)?;
    let mut state = Sha256::new();
    let mut header = [0_u8; 100];
    file.read_exact(&mut header)?;
    header[24..28].fill(0);
    header[92..100].fill(0);
    state.update(header);
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        state.update(&buffer[..n]);
    }
    Ok(format!("{:x}", state.finalize()))
}

fn snapshot(db: &Connection, folder: &Path, list: &mut Vec<Snapshot>) -> Result<bool, Error> {
    let now = Local::now();
    let partial = folder.join(format!(
        ".detailmax-{}-{}.tmp",
        std::process::id(),
        now.timestamp_millis()
    ));
    let result = (|| -> Result<bool, Error> {
        let mut destination = Connection::open(&partial)?;
        Backup::new(db, &mut destination)?.run_to_completion(
            256,
            Duration::from_millis(5),
            None,
        )?;
        destination.execute_batch("PRAGMA journal_mode=DELETE;")?;
        drop(destination);
        let fingerprint = digest(&partial)?;
        if list
            .iter()
            .max_by(|a, b| a.time.cmp(&b.time))
            .is_some_and(|entry| entry.fingerprint == fingerprint)
        {
            return Ok(false);
        }
        let base = format!("DetailingMax_{}", now.format("%Y-%m-%d_%H-%M"));
        let file = (0..1000)
            .map(|i| {
                if i == 0 {
                    format!("{base}.sqlite3")
                } else {
                    format!("{base}-{i}.sqlite3")
                }
            })
            .find(|name| !folder.join(name).exists())
            .ok_or("Нет свободного имени копии.")?;
        fs::rename(&partial, folder.join(&file))?;
        list.push(Snapshot {
            file,
            time: now.to_rfc3339(),
            date: now.date_naive().to_string(),
            fingerprint,
        });
        save_manifest(folder, list)?;
        rotate(folder, list, now.date_naive())?;
        save_manifest(folder, list)?;
        Ok(true)
    })();
    if partial.exists() {
        let _ = fs::remove_file(&partial);
    }
    result
}

fn folders(selected: &Path, local: &Path) -> Result<(PathBuf, bool), Error> {
    if selected == local {
        fs::create_dir_all(local)?;
        return Ok((local.to_owned(), true));
    }
    if fs::read_dir(selected).is_ok() {
        return Ok((selected.to_owned(), true));
    }
    fs::create_dir_all(local)?;
    Ok((local.to_owned(), false))
}

fn record(app: &AppHandle, event: &str) {
    let status = match event {
        "Автокопия: начато" => "started",
        "Автокопия: сохранена" => "saved",
        "Автокопия: без изменений" => "unchanged",
        _ => "failed",
    };
    crate::diagnostics::event(
        app,
        if status == "failed" { "ERROR" } else { "INFO" },
        "automatic_backup",
        serde_json::json!({"status":status}),
    );
}

fn process(app: &AppHandle, mode: Run) -> Result<(), Error> {
    let state = app.state::<AutoBackups>();
    let mut work = state
        .worker
        .lock()
        .map_err(|_| "Недоступен процесс автосохранения.")?;
    let datadir = data_dir(app)?;
    let local = datadir.join("Backups");
    if work.db.is_none() {
        with_db(app, |_| Ok(()))?;
        work.db = Some(Connection::open_with_flags(
            datadir.join("detailingmax.sqlite3"),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?);
    }
    let db = work.db.as_ref().ok_or("Нет подключения к базе.")?;
    let (enabled, minutes, selected) = config(db, &local)?;
    let (mut folder, mut available) = folders(&selected, &local)?;
    let version: i64 = db.pragma_query_value(None, "data_version", |row| row.get(0))?;
    let due = work
        .last_attempt
        .is_none_or(|when| when.elapsed() >= Duration::from_secs(minutes * 60))
        || work.last_folder.as_ref() != Some(&folder)
        || matches!(mode, Run::Now | Run::Closing);
    let mut list = read_manifest(&folder).unwrap_or_default();
    let dirty = work.last_seen.as_ref() != Some(&(folder.clone(), version)) || list.is_empty();
    let mut failed = false;
    if (enabled || matches!(mode, Run::Now)) && due && dirty {
        record(app, "Автокопия: начато");
        let result = snapshot(db, &folder, &mut list);
        let result = if result.is_err() && folder != local {
            fs::create_dir_all(&local)?;
            folder = local;
            available = false;
            list = read_manifest(&folder).unwrap_or_default();
            snapshot(db, &folder, &mut list)
        } else {
            result
        };
        match result {
            Ok(written) => {
                let key = if written {
                    "Автокопия: сохранена"
                } else {
                    "Автокопия: без изменений"
                };
                record(app, key);
                work.last_seen = Some((folder.clone(), version));
            }
            Err(error) => {
                eprintln!("{error}");
                record(app, "Автокопия: ошибка записи");
                failed = true;
            }
        }
        work.last_attempt = Some(Instant::now());
        work.last_folder = Some(folder.clone());
    }
    let summary = Status {
        enabled,
        minutes,
        directory: selected.to_string_lossy().into_owned(),
        actual_directory: folder.to_string_lossy().into_owned(),
        available,
        last: list
            .iter()
            .max_by(|a, b| a.time.cmp(&b.time))
            .map(|entry| entry.time.clone()),
        error: failed,
    };
    *state
        .status
        .lock()
        .map_err(|_| "Не удалось обновить статус копии.")? = Some(summary);
    Ok(())
}

pub fn schedule(app: AppHandle) {
    std::thread::spawn(move || loop {
        if app.state::<AutoBackups>().closing.load(Ordering::Acquire) {
            break;
        }
        if let Err(error) = process(&app, Run::Periodic) {
            eprintln!("{error}");
            record(&app, "Автокопия: ошибка проверки");
        }
        std::thread::sleep(Duration::from_secs(5));
    });
}

pub fn close(app: AppHandle) {
    if app
        .state::<AutoBackups>()
        .closing
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    std::thread::spawn(move || {
        let (done, completion) = std::sync::mpsc::sync_channel(1);
        let worker_app = app.clone();
        std::thread::spawn(move || {
            let result = process(&worker_app, Run::Closing);
            if let Ok(mut work) = worker_app.state::<AutoBackups>().worker.try_lock() {
                work.db.take();
            }
            let _ = done.send(result);
        });
        match completion.recv_timeout(Duration::from_secs(20)) {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                eprintln!("{error}");
                record(&app, "Автокопия при закрытии: ошибка");
            }
            Err(error) => {
                eprintln!("Closing backup deadline: {error}");
                crate::diagnostics::event(
                    &app,
                    "ERROR",
                    "closing_backup_timeout",
                    serde_json::json!({}),
                );
            }
        }
        crate::settings::close_database(&app);
        app.exit(0);
    });
}

#[tauri::command]
pub fn backup_status(app: AppHandle) -> Result<Option<Status>, String> {
    Ok(app
        .state::<AutoBackups>()
        .status
        .lock()
        .map_err(|_| "Статус копий недоступен.")?
        .clone())
}

#[tauri::command]
pub async fn configure_backups(app: AppHandle, draft: Config) -> Result<(), String> {
    if !INTERVALS.contains(&draft.minutes)
        || (!draft.directory.is_empty() && !Path::new(&draft.directory).is_absolute())
    {
        return Err("Выберите папку и допустимый интервал.".into());
    }
    crate::inventory::run(app,move|db|{
        let tx=db.unchecked_transaction()?;
        for(key,value)in [("auto_backup_enabled",if draft.enabled{"1".into()}else{"0".into()}),
            ("auto_backup_minutes",draft.minutes.to_string()),("auto_backup_directory",draft.directory)]{
            tx.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![key,value])?;
        }
        tx.commit()
    }).await
}

#[tauri::command]
pub async fn backup_now(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        process(&app, Run::Now).map_err(|_| "Не удалось создать копию.".to_owned())?;
        if backup_status(app)?.is_some_and(|status| status.error) {
            return Err("Не удалось сохранить копию.".into());
        }
        Ok(())
    })
    .await
    .map_err(|_| "Не удалось создать копию.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remembers_only_changed_snapshots_and_uses_available_folder() {
        let root = tempfile::tempdir().unwrap();
        let local = root.path().join("local");
        let external = root.path().join("external");
        assert_eq!(folders(&external, &local).unwrap(), (local.clone(), false));
        fs::create_dir(&external).unwrap();
        assert_eq!(
            folders(&external, &local).unwrap(),
            (external.clone(), true)
        );
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE data (id INTEGER);INSERT INTO data VALUES(1);")
            .unwrap();
        let mut list = vec![];
        assert!(snapshot(&db, &local, &mut list).unwrap());
        let mut list = read_manifest(&local).unwrap();
        assert!(!snapshot(&db, &local, &mut list).unwrap());
        db.execute("INSERT INTO data VALUES(2)", []).unwrap();
        assert!(snapshot(&db, &local, &mut list).unwrap());
        assert_eq!(list.len(), 2);
    }
    #[test]
    fn rotation_keeps_recent_daily_copies_and_ignores_manual_files() {
        let root = tempfile::tempdir().unwrap();
        let today = NaiveDate::from_ymd_opt(2026, 11, 27).unwrap();
        let mut list = vec![];
        for i in 0..70 {
            let day = if i < 55 {
                today
            } else {
                today - chrono::Days::new((i - 54) as u64)
            };
            let file = format!("DetailingMax_{i}.sqlite3");
            fs::write(root.path().join(&file), b"copy").unwrap();
            list.push(Snapshot {
                file,
                time: format!("{day}T{:02}:{:02}:00", i / 60, i % 60),
                date: day.to_string(),
                fingerprint: String::new(),
            });
        }
        let manual = root.path().join("DetailingMax_manual.sqlite3");
        fs::write(&manual, b"manual").unwrap();
        rotate(root.path(), &mut list, today).unwrap();
        assert_eq!(list.len(), 61);
        assert!(manual.exists());
    }
}
