use rusqlite::{
    params, Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs::File, io, path::Path};
use tauri::AppHandle;

type Error = Box<dyn std::error::Error + Send + Sync>;
const TABLES: [&str; 10] = [
    "clients",
    "cars",
    "orders",
    "products",
    "order_services",
    "order_checklist",
    "order_items",
    "supplier_orders",
    "supplier_payments",
    "app_settings",
];

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    source: String,
    tables: BTreeMap<String, i64>,
    added: usize,
    merged: usize,
    skipped: usize,
    issues: Vec<String>,
}

impl Report {
    fn issue(&mut self, message: String) {
        self.skipped += 1;
        if self.issues.len() < 100 {
            self.issues.push(message);
        }
    }
}

fn open_source(path: &Path) -> Result<(Connection, String), Error> {
    let wal = path.with_file_name(format!(
        "{}-wal",
        path.file_name()
            .ok_or("Нет имени файла.")?
            .to_string_lossy()
    ));
    if wal.exists() {
        return Err("Выберите отдельную копию SQLite без файла WAL.".into());
    }
    let mut file = File::open(path)?;
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash)?;
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let integrity: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err("Копия старой базы повреждена.".into());
    }
    for name in TABLES {
        let present: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1)",
            [name],
            |r| r.get(0),
        )?;
        if !present {
            return Err(format!("Не найдена таблица старой базы: {name}.").into());
        }
    }
    Ok((db, format!("{:x}", hash.finalize())))
}

fn mapped(
    tx: &Transaction<'_>,
    source: &str,
    kind: &str,
    id: i64,
) -> rusqlite::Result<Option<i64>> {
    tx.query_row(
        "SELECT new_id FROM legacy_import_rows WHERE source=?1 AND kind=?2 AND old_id=?3",
        params![source, kind, id.to_string()],
        |r| r.get(0),
    )
    .optional()
}

fn record(
    tx: &Transaction<'_>,
    source: &str,
    kind: &str,
    id: i64,
    new_id: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO legacy_import_rows VALUES(?1,?2,?3,?4)",
        params![source, kind, id.to_string(), new_id],
    )?;
    Ok(())
}

fn phone(value: &str) -> Option<String> {
    if !value
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '+' | ' ' | '-' | '(' | ')'))
    {
        return None;
    }
    let digits: String = value.chars().filter(char::is_ascii_digit).collect();
    let local = match digits.as_bytes() {
        [b'7' | b'8', b'9', ..] if digits.len() == 11 => &digits[1..],
        [b'9', ..] if digits.len() == 10 => &digits,
        _ => return None,
    };
    Some(format!("+7{local}"))
}

fn plate(value: &str) -> String {
    value
        .to_uppercase()
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| {
            "ABEKMHOPCTYX"
                .find(c)
                .and_then(|i| "АВЕКМНОРСТУХ".chars().nth(i))
                .unwrap_or(c)
        })
        .collect()
}

fn migrate_rows(
    db: &Connection,
    old: &Connection,
    source: String,
    commit: bool,
) -> Result<Report, Error> {
    let mut report = Report {
        source,
        ..Report::default()
    };
    for table in TABLES {
        report.tables.insert(
            table.into(),
            old.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?,
        );
    }
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let mut clients =
        old.prepare("SELECT id,full_name,phone,coalesce(notes,'') FROM clients ORDER BY id")?;
    let mut rows = clients.query([])?;
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        if mapped(&tx, &report.source, "client", id)?.is_some() {
            report.merged += 1;
            continue;
        }
        let name: String = r.get(1)?;
        let Some(phone) = phone(&r.get::<_, String>(2)?) else {
            report.issue(format!("Клиент №{id}: неподдерживаемый телефон."));
            continue;
        };
        if name.trim().is_empty() || name.trim().chars().count() > 80 {
            report.issue(format!("Клиент №{id}: некорректное имя."));
            continue;
        }
        let notes: String = r.get(3)?;
        let present = tx
            .query_row("SELECT id FROM clients WHERE phone=?1", [&phone], |r| {
                r.get::<_, i64>(0)
            })
            .optional()?;
        let new_id = if let Some(found) = present {
            report.merged += 1;
            found
        } else {
            tx.execute(
                "INSERT INTO clients(name,phone,notes) VALUES(?1,?2,?3)",
                params![name.trim(), phone, notes],
            )?;
            report.added += 1;
            tx.last_insert_rowid()
        };
        record(&tx, &report.source, "client", id, new_id)?;
    }
    let mut cars = old.prepare(
        "SELECT id,client_id,brand,model,plate,coalesce(notes,'') FROM cars ORDER BY id",
    )?;
    let mut rows = cars.query([])?;
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        if mapped(&tx, &report.source, "car", id)?.is_some() {
            report.merged += 1;
            continue;
        }
        let Some(client) = mapped(&tx, &report.source, "client", r.get(1)?)? else {
            report.issue(format!("Автомобиль №{id}: клиент не сопоставлен."));
            continue;
        };
        let plate = plate(&r.get::<_, String>(4)?);
        if !crate::new_order::valid_plate(&plate) {
            report.issue(format!("Автомобиль №{id}: неподдерживаемый госномер."));
            continue;
        }
        let brand: String = r.get(2)?;
        let model: String = r.get(3)?;
        let matches=tx.prepare("SELECT g.id,m.name,b.name FROM vehicle_catalog g JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id WHERE g.kind='generation'")?
           .query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))?
           .filter_map(|row|match row {Ok((gen,m,b)) if m.trim().to_lowercase()==model.trim().to_lowercase()&&b.trim().to_lowercase()==brand.trim().to_lowercase()=>Some(Ok(gen)),Ok(_)=>None,Err(e)=>Some(Err(e))}).collect::<rusqlite::Result<Vec<_>>>()?;
        let [generation] = matches.as_slice() else {
            report.issue(format!(
                "Автомобиль №{id}: поколение не определено однозначно."
            ));
            continue;
        };
        let existing = tx
            .query_row(
                "SELECT id,client_id,generation_id FROM vehicles WHERE plate=?1",
                [&plate],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()?;
        let new_id = match existing {
            Some((found, owner, gen)) if owner == client && gen == *generation => {
                report.merged += 1;
                found
            }
            Some(_) => {
                report.issue(format!("Автомобиль №{id}: номер занят другой карточкой."));
                continue;
            }
            None => {
                tx.execute(
                    "INSERT INTO vehicles(client_id,plate,generation_id,notes) VALUES(?1,?2,?3,?4)",
                    params![client, plate, generation, r.get::<_, String>(5)?],
                )?;
                report.added += 1;
                tx.last_insert_rowid()
            }
        };
        record(&tx, &report.source, "car", id, new_id)?;
    }
    for table in TABLES.into_iter().skip(2) {
        let count = report.tables[table] as usize;
        if count > 0 {
            report.skipped += count;
            report.issues.push(format!(
                "{table}: {count} записей оставлены в копии. Сопоставление не подтверждено."
            ));
        }
    }
    if commit {
        tx.commit()?;
    }
    Ok(report)
}

async fn execute(
    app: AppHandle,
    path: String,
    token: Option<String>,
    backup: Option<String>,
) -> Result<Report, String> {
    crate::inventory::run(app, move |db| {
        let work = || -> Result<Report, Error> {
            let (old, source) = open_source(Path::new(&path))?;
            if let Some(expected) = token {
                if expected != source {
                    return Err("Копия изменилась. Повторите предпросмотр.".into());
                }
                let backup = backup.ok_or("Выберите файл резервной копии.")?;
                crate::backup::vacuum(db, Path::new(&backup))?;
                migrate_rows(db, &old, source, true)
            } else {
                migrate_rows(db, &old, source, false)
            }
        };
        Ok(work().map_err(|e| e.to_string()))
    })
    .await?
}

#[tauri::command]
pub async fn preview_legacy(app: AppHandle, path: String) -> Result<Report, String> {
    execute(app, path, None, None).await
}

#[tauri::command]
pub async fn import_legacy(
    app: AppHandle,
    path: String,
    source: String,
    backup: String,
) -> Result<Report, String> {
    execute(app, path, Some(source), Some(backup)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_rolls_back_and_reimport_does_not_duplicate() {
        let old = Connection::open_in_memory().unwrap();
        old.execute_batch(include_str!("../tests/fixtures/legacy-0.3.1-schema.sql"))
            .unwrap();
        old.execute_batch("INSERT INTO clients(full_name,phone,created_at) VALUES('Клиент','8 (900) 000-00-00','2026-01-01');
            INSERT INTO cars(client_id,brand,model,plate,created_at) VALUES(1,'LADA','2114','A111AA77','2026-01-01');
            INSERT INTO products(name,category,price,created_at) VALUES('Старый товар','Склад',100,'2026-01-01');").unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let preview = migrate_rows(&db, &old, "fixture".to_owned(), false).unwrap();
        assert_eq!((preview.added, preview.skipped), (2, 1));
        let count: i64 = db
            .query_row("SELECT count(*) FROM clients", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
        let imported = migrate_rows(&db, &old, "fixture".to_owned(), true).unwrap();
        assert_eq!(imported.added, 2);
        let repeat = migrate_rows(&db, &old, "fixture".to_owned(), true).unwrap();
        assert_eq!((repeat.added, repeat.merged), (0, 2));
        let car: (String, String) = db
            .query_row("SELECT plate,generation_id FROM vehicles", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(car, ("А111АА77".into(), "lada/2114/I-2001".into()));
    }
}
