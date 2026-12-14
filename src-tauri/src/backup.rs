use crate::{
    inventory::run,
    settings::{data_dir, with_db_mut},
};
use rusqlite::{
    backup::{Backup, StepResult},
    Connection, OpenFlags,
};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;

type Error = Box<dyn std::error::Error + Send + Sync>;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub(crate) fn vacuum(db: &Connection, to: &Path) -> Result<(), Error> {
    if to.exists() {
        return Err("Выберите имя для нового файла копии.".into());
    }
    let value = to.to_str().ok_or("Недопустимый путь.")?;
    db.execute("VACUUM INTO ?1", [value])?;
    Ok(())
}

pub(crate) fn before_migration(db: &Connection, data: &Path, version: u32) -> Result<(), Error> {
    let folder = data.join("Backups");
    fs::create_dir_all(&folder)?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let name = format!(
        "pre-migration-v{version}-{stamp:039}-{}",
        std::process::id()
    );
    let partial = folder.join(format!("{name}.partial"));
    let result: Result<(), Error> = (|| {
        let mut copy = Connection::open(&partial)?;
        {
            let backup = Backup::new(db, &mut copy)?;
            let start = Instant::now();
            loop {
                match backup.step(128)? {
                    StepResult::Done => break,
                    StepResult::Busy | StepResult::Locked => {
                        if start.elapsed() >= Duration::from_secs(15) {
                            return Err("База занята, копию создать не удалось.".into());
                        }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    _ => {}
                }
            }
        }
        let check: String = copy.query_row("PRAGMA quick_check", [], |row| row.get(0))?;
        if check != "ok" {
            return Err("Проверка резервной копии не пройдена.".into());
        }
        copy.close().map_err(|(_, e)| e)?;
        fs::rename(&partial, folder.join(format!("{name}.sqlite3")))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

pub(crate) fn rotate_migration_backups(data: &Path) -> std::io::Result<()> {
    let mut files = fs::read_dir(data.join("Backups"))?
        .filter_map(Result::ok)
        .filter_map(|file| {
            let name = file.file_name();
            let name = name.to_str()?;
            let version_and_stamp = name
                .strip_prefix("pre-migration-v")?
                .strip_suffix(".sqlite3")?;
            let (version, rest) = version_and_stamp.split_once('-')?;
            let (stamp, pid) = rest.split_once('-')?;
            version.parse::<u32>().ok()?;
            pid.parse::<u32>().ok()?;
            Some((stamp.parse::<u128>().ok()?, file.path()))
        })
        .collect::<Vec<_>>();
    files.sort_unstable_by_key(|file| std::cmp::Reverse(file.0));
    for (_, path) in files.into_iter().skip(3) {
        fs::remove_file(path)?;
    }
    Ok(())
}

fn schema_columns(db: &Connection) -> rusqlite::Result<Vec<(String, String, String, i64, i64)>> {
    let mut statement = db.prepare(
        "SELECT t.name, c.name, c.type, c.pk, c.[notnull]
         FROM sqlite_schema AS t JOIN pragma_table_info(t.name) AS c
         WHERE t.type='table' AND t.name NOT GLOB 'sqlite_*'
         ORDER BY t.name, c.name",
    )?;
    let rows = statement.query_map([], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
    })?;
    rows.collect()
}

fn validate(path: &Path) -> Result<Connection, Error> {
    let from = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    from.execute_batch("PRAGMA trusted_schema=OFF; BEGIN;")?;
    let version: u32 = from.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if !(3..=crate::migrations::LATEST).contains(&version) {
        return Err("Несовместимая версия базы DetailingMax.".into());
    }
    // Сверяем с миграциями именно этой версии, включая старые резервные копии.
    let mut reference = Connection::open_in_memory()?;
    crate::migrations::migrate_to(&mut reference, version)?;
    if schema_columns(&from)? != schema_columns(&reference)? {
        return Err("Структура копии не соответствует версии DetailingMax.".into());
    }
    let result: String = from.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if result != "ok" {
        return Err("Копия повреждена.".into());
    }
    let broken = from.prepare("PRAGMA foreign_key_check")?.exists([])?;
    if broken {
        return Err("В копии повреждены связи между записями.".into());
    }
    Ok(from)
}

#[tauri::command]
pub async fn create_backup(app: AppHandle, path: String) -> Result<(), String> {
    run(app, move |db| {
        Ok(vacuum(db, Path::new(&path)).map_err(|e| e.to_string()))
    })
    .await?
}

#[tauri::command]
pub async fn validate_backup(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate(Path::new(&path))
            .map(|_| ())
            .map_err(|_| "Выберите целую резервную копию DetailingMax.".to_owned())
    })
    .await
    .map_err(|_| "Не удалось проверить копию.".to_owned())?
}

fn restore(db: &mut Connection, source: &Path, directory: &Path) -> Result<(), Error> {
    let from = validate(source)?;
    fs::create_dir_all(directory)?;
    let original = directory.join(format!(
        "before-restore-{}-{}.sqlite3",
        now(),
        std::process::id()
    ));
    vacuum(db, &original)?;
    Backup::new(&from, db)?.run_to_completion(100, Duration::from_millis(10), None)?;
    Ok(())
}

#[tauri::command]
pub async fn restore_backup(app: AppHandle, path: String) -> Result<(), String> {
    let directory = data_dir(&app)?;
    let source = PathBuf::from(path);
    if fs::canonicalize(&source)
        .ok()
        .zip(fs::canonicalize(directory.join("detailingmax.sqlite3")).ok())
        .is_some_and(|(a, b)| a == b)
    {
        return Err("Выберите файл резервной копии.".into());
    }
    let context = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        with_db_mut(&context, |db| {
            Ok(
                restore(db, &source, &directory.join("Backups")).map_err(|e| {
                    eprintln!("{e}");
                    "Не удалось восстановить копию.".to_owned()
                }),
            )
        })
    })
    .await
    .map_err(|_| "Не удалось восстановить копию.".to_owned())???;
    app.request_restart();
    Ok(())
}

#[derive(serde::Serialize)]
pub struct AppInfo {
    version: String,
    path: String,
}
#[tauri::command]
pub fn get_app_info(app: AppHandle) -> Result<AppInfo, String> {
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        path: data_dir(&app)?.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub fn open_app_folder(app: AppHandle, location: String) -> Result<(), String> {
    let data = data_dir(&app)?;
    let folder = match location.as_str() {
        "data" => data,
        "backup" => crate::auto_backups::backup_status(app)?.map_or_else(
            || data.join("Backups"),
            |status| PathBuf::from(status.actual_directory),
        ),
        _ => return Err("Неизвестная папка.".into()),
    };
    if !folder.is_dir() {
        return Err("Папка недоступна.".into());
    }
    crate::diagnostics::explorer(&folder, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backups_match_each_supported_version_and_reject_missing_payment_data() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("versions.sqlite3");
        let mut source = Connection::open(&file).unwrap();
        for version in 3..=crate::migrations::LATEST {
            crate::migrations::migrate_to(&mut source, version).unwrap();
            validate(&file).unwrap();
        }
        source.execute_batch("ALTER TABLE supplier_batch_items RENAME COLUMN retail TO missing;").unwrap();
        assert!(validate(&file).is_err());
        source.execute_batch("ALTER TABLE supplier_batch_items RENAME COLUMN missing TO retail;
                              DROP TABLE customer_payments;").unwrap();
        let mut live = Connection::open_in_memory().unwrap();
        crate::migrations::migrate(&mut live).unwrap();
        live.execute("INSERT INTO settings VALUES('test','original')", []).unwrap();
        assert!(restore(&mut live, &file, dir.path()).is_err());
        assert_eq!(live.query_row("SELECT value FROM settings WHERE key='test'", [],
            |r| r.get::<_, String>(0)).unwrap(), "original");
    }

    #[test]
    fn backup_restores_data_and_rejects_invalid_files() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute("INSERT INTO settings VALUES('user_name','Максим')", [])
            .unwrap();
        let file = dir.path().join("manual.sqlite3");
        vacuum(&db, &file).unwrap();
        db.execute(
            "UPDATE settings SET value='Другое' WHERE key='user_name'",
            [],
        )
        .unwrap();
        restore(&mut db, &file, dir.path()).unwrap();
        assert_eq!(
            db.query_row(
                "SELECT value FROM settings WHERE key='user_name'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "Максим"
        );
        assert!(file.exists());
        let bad = dir.path().join("bad.sqlite3");
        fs::write(&bad, b"invalid").unwrap();
        assert!(validate(&bad).is_err());

        let future = dir.path().join("future.sqlite3");
        let future_db = Connection::open(&future).unwrap();
        future_db
            .pragma_update(None, "user_version", crate::migrations::LATEST + 1)
            .unwrap();
        drop(future_db);
        assert!(validate(&future).is_err());

        let incomplete = dir.path().join("incomplete.sqlite3");
        let incomplete_db = Connection::open(&incomplete).unwrap();
        incomplete_db
            .pragma_update(None, "user_version", crate::migrations::LATEST)
            .unwrap();
        incomplete_db
            .execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);")
            .unwrap();
        drop(incomplete_db);
        assert!(validate(&incomplete).is_err());
    }
}
