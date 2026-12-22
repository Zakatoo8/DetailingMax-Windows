use rusqlite::{
    backup::Backup, params, Connection, OpenFlags, OptionalExtension, Transaction,
    TransactionBehavior,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs::File, io, path::Path, time::Duration};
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
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN;")?;
    let journal_mode: String = db.query_row("PRAGMA journal_mode", [], |r| r.get(0))?;
    let mut hash = Sha256::new();
    // Pin the read transaction before calculating the fingerprint.
    db.query_row("SELECT count(*) FROM sqlite_schema", [], |r| {
        r.get::<_, i64>(0)
    })?;
    if journal_mode == "wal" {
        // SQLite materializes a consistent read of both the database and its WAL.
        let snapshot = tempfile::NamedTempFile::new()?;
        let mut copy = Connection::open(snapshot.path())?;
        let result = Backup::new(&db, &mut copy)?.step(-1)?;
        if !matches!(result, rusqlite::backup::StepResult::Done) {
            return Err("Старая база занята. Закройте DetailingManager и повторите.".into());
        }
        io::copy(&mut snapshot.reopen()?, &mut hash)?;
    } else {
        // Keep the existing import identity for standalone exports.
        io::copy(&mut File::open(path)?, &mut hash)?;
    }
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
    id: impl ToString,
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
    id: impl ToString,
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

fn legacy_generation(tx: &Transaction<'_>, brand: &str, model: &str) -> rusqlite::Result<String> {
    let brand_key = format!("legacy/{:x}", Sha256::digest(brand.as_bytes()));
    let model_key = format!("{brand_key}/{:x}", Sha256::digest(model.as_bytes()));
    let generation_key = format!("{model_key}/unknown");
    for (id, parent, kind, name) in [
        (&brand_key, None, "brand", brand),
        (&model_key, Some(&brand_key), "model", model),
        (
            &generation_key,
            Some(&model_key),
            "generation",
            "Поколение не указано",
        ),
    ] {
        tx.execute(
            "INSERT INTO vehicle_catalog(id,parent_id,kind,name) VALUES(?1,?2,?3,?4)
             ON CONFLICT(id) DO NOTHING",
            params![id, parent, kind, name],
        )?;
    }
    Ok(generation_key)
}

fn catalog_name_matches(input: &str, name: &str, aliases: &str) -> bool {
    let input = input.trim().to_lowercase();
    name.trim().to_lowercase() == input
        || serde_json::from_str::<Vec<String>>(aliases)
            .unwrap_or_default()
            .iter()
            .any(|alias| alias.trim().to_lowercase() == input)
}

fn catalog_generation(
    tx: &Transaction<'_>,
    brand: &str,
    model: &str,
) -> rusqlite::Result<Option<String>> {
    let mut stmt = tx.prepare(
        "SELECT b.name,b.aliases,m.id,m.name,m.aliases,g.id,g.name,g.aliases
         FROM vehicle_catalog b JOIN vehicle_catalog m ON m.parent_id=b.id
         JOIN vehicle_catalog g ON g.parent_id=m.id
         WHERE b.kind='brand' AND m.kind='model' AND g.kind='generation'
           AND b.id NOT GLOB 'legacy/*' AND g.id NOT GLOB '*/unknown'
           AND g.id NOT GLOB '*/open-data-*'",
    )?;
    let mut rows = stmt.query([])?;
    let mut exact = Vec::new();
    let mut generations = Vec::new();
    while let Some(row) = rows.next()? {
        if !catalog_name_matches(brand, &row.get::<_, String>(0)?, &row.get::<_, String>(1)?) {
            continue;
        }
        let parent: String = row.get(2)?;
        let id: String = row.get(5)?;
        if catalog_name_matches(model, &row.get::<_, String>(6)?, &row.get::<_, String>(7)?) {
            exact.push((parent.clone(), id.clone()));
        }
        if catalog_name_matches(model, &row.get::<_, String>(3)?, &row.get::<_, String>(4)?) {
            generations.push((parent, id));
        }
    }
    if let [(parent, id)] = exact.as_slice() {
        if generations.iter().all(|(candidate, _)| candidate == parent) {
            return Ok(Some(id.clone()));
        }
    }
    match generations.as_slice() {
        [(_, id)] if exact.is_empty() => Ok(Some(id.clone())),
        [(parent, _), rest @ ..] if !rest.is_empty() && rest.iter().all(|(id, _)| id == parent) => {
            let id = format!("{parent}/unknown");
            tx.execute(
                "INSERT INTO vehicle_catalog(id,parent_id,kind,name)
                 VALUES(?1,?2,'generation','Поколение не указано') ON CONFLICT(id) DO NOTHING",
                params![id, parent],
            )?;
            Ok(Some(id))
        }
        _ => Ok(None),
    }
}

pub(crate) fn resolve_imported_vehicles(tx: &Transaction<'_>) -> rusqlite::Result<()> {
    let mut stmt = tx.prepare(
        "SELECT v.id,b.name,m.name FROM vehicles v
         JOIN vehicle_catalog g ON g.id=v.generation_id
         JOIN vehicle_catalog m ON m.id=g.parent_id
         JOIN vehicle_catalog b ON b.id=m.parent_id
         WHERE g.id GLOB 'legacy/*/unknown'",
    )?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, brand, model) in rows {
        // Earlier imports retained this spelling before they could consult the linked orders.
        let (brand, model) = match (brand.as_str(), model.as_str()) {
            ("chevrolertУАЗ", r"c\\Aveo") => ("Chevrolet", "Aveo"),
            original => original,
        };
        if let Some(generation) = catalog_generation(tx, brand, model)? {
            tx.execute("UPDATE vehicles SET generation_id=?1 WHERE id=?2", params![generation, id])?;
        }
    }
    Ok(())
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
    let mut order_models = old.prepare(
        "SELECT DISTINCT trim(brand),trim(model) FROM orders
         WHERE car_id=?1 AND trim(brand)<>'' AND trim(model)<>''",
    )?;
    let mut rows = cars.query([])?;
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        if mapped(&tx, &report.source, "car", id)?.is_some() {
            report.merged += 1;
            continue;
        }
        let Some(client) = mapped(&tx, &report.source, "client", r.get::<_, i64>(1)?)? else {
            report.issue(format!("Автомобиль №{id}: клиент не сопоставлен."));
            continue;
        };
        let original_plate: String = r.get(4)?;
        let plate = plate(&original_plate);
        let valid_plate = crate::new_order::valid_plate(&plate);
        let brand: String = r.get(2)?;
        let model: String = r.get(3)?;
        let generation = match catalog_generation(&tx, &brand, &model)? {
            Some(generation) => generation,
            None => {
                let hints = order_models
                    .query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                let resolved = match hints.as_slice() {
                    [(brand, model)] => catalog_generation(&tx, brand, model)?,
                    _ => None,
                };
                match resolved {
                    Some(generation) => generation,
                    None => legacy_generation(&tx, &brand, &model)?,
                }
            }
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
            Some((found, owner, gen)) if valid_plate && owner == client && gen == generation => {
                report.merged += 1;
                found
            }
            existing => {
                let key = if valid_plate && existing.is_none() {
                    plate
                } else {
                    format!("legacy:{}:{id}", report.source)
                };
                let keep_original =
                    !valid_plate || generation.ends_with("/unknown") || existing.is_some();
                let original = keep_original.then_some(original_plate);
                tx.execute(
                    "INSERT INTO vehicles(client_id,plate,generation_id,notes,legacy_plate)
                     VALUES(?1,?2,?3,?4,?5)",
                    params![client, key, generation, r.get::<_, String>(5)?, original],
                )?;
                report.added += 1;
                tx.last_insert_rowid()
            }
        };
        record(&tx, &report.source, "car", id, new_id)?;
    }
    import_products(&tx, old, &mut report)?;
    import_supplier_catalog(&tx, old, &mut report)?;
    import_orders(&tx, old, &mut report)?;
    import_supplier_history(&tx, old, &mut report)?;
    import_supplier_payments(&tx, old, &mut report)?;
    for table in ["app_settings"] {
        let count = report.tables[table] as usize;
        if count > 0 {
            report.skipped += count;
            report.issues.push(format!(
                "{table}: {count} записей оставлены в копии. Сопоставление не подтверждено."
            ));
        }
    }
    if report.tables["order_services"] > 0 {
        report.issues.push("Названия из order_services сохранены в заметках перенесённых заказов. Отдельный справочник услуг не создаётся.".into());
    }
    if commit {
        tx.commit()?;
    }
    Ok(report)
}

async fn execute(
    app: AppHandle,
    path: Option<String>,
    token: Option<String>,
    backup: Option<String>,
) -> Result<Report, String> {
    crate::inventory::run(app, move |db| {
        let work = || -> Result<Report, Error> {
            let path = match path {
                Some(path) => path.into(),
                None => std::env::var_os("LOCALAPPDATA")
                    .map(std::path::PathBuf::from)
                    .ok_or("Не удалось определить папку %LOCALAPPDATA%.")?
                    .join("DetailingManager")
                    .join("detailing.db"),
            };
            if !path.try_exists()? {
                return Err("Файл detailing.db не найден. Выберите старую базу вручную.".into());
            }
            let (old, source) = open_source(&path)?;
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
pub async fn preview_legacy(app: AppHandle, path: Option<String>) -> Result<Report, String> {
    execute(app, path, None, None).await
}

#[tauri::command]
pub async fn import_legacy(
    app: AppHandle,
    path: Option<String>,
    source: String,
    backup: String,
) -> Result<Report, String> {
    execute(app, path, Some(source), Some(backup)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_wal_and_detects_changes_after_preview() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("detailing.db");
        let writer = Connection::open(&path).unwrap();
        writer
            .execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
            .unwrap();
        writer
            .execute_batch(include_str!("../tests/fixtures/legacy-0.3.1-schema.sql"))
            .unwrap();
        writer.execute("INSERT INTO clients(full_name,phone,created_at) VALUES('Клиент','89000000000','2026-01-01')", []).unwrap();
        assert!(dir.path().join("detailing.db-wal").exists());
        let (snapshot, token) = open_source(&path).unwrap();
        let count = |db: &Connection| {
            db.query_row("SELECT count(*) FROM clients", [], |r| r.get::<_, i64>(0))
                .unwrap()
        };
        assert_eq!(count(&snapshot), 1);
        assert_eq!(open_source(&path).unwrap().1, token);

        writer
            .execute("UPDATE clients SET full_name='Новое имя'", [])
            .unwrap();
        let (updated, new_token) = open_source(&path).unwrap();
        assert_ne!(new_token, token);
        assert_eq!(count(&updated), 1);
        let name: String = snapshot
            .query_row("SELECT full_name FROM clients", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "Клиент");
    }

    #[test]
    fn preserves_legacy_vehicles_and_order_totals() {
        let old = Connection::open_in_memory().unwrap();
        old.execute_batch(include_str!("../tests/fixtures/legacy-0.3.1-schema.sql"))
            .unwrap();
        old.execute_batch(
            "INSERT INTO clients(full_name,phone,created_at)
               VALUES('Первый','89000000000','2026-01-01'),('Второй','89000000001','2026-01-01');
             INSERT INTO cars(client_id,brand,model,plate,created_at)
               VALUES(1,'Марка','Модель','Без номера','2026-01-01'),
                     (2,'Другая марка','Другая модель','Без номера','2026-01-01');
             INSERT INTO orders(id,client_id,car_id,bay_number,bay_name,total_price,status,created_at)
               VALUES('#1',1,1,1,'Пост',180,'completed','2026-01-01T09:00:00Z'),
                     ('#2',2,2,1,'Пост',20,'completed','2026-01-01T09:00:00Z');
             INSERT INTO order_checklist(order_id,task,done,price) VALUES('#1','Работа',1,100);
             INSERT INTO order_items(order_id,name,client_price,cost_price)
               VALUES('#1','Работа',100,0),('#1','Работа',100,0),('#2','Товар',10,0);",
        )
        .unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let report = migrate_rows(&db, &old, "fixture".into(), true).unwrap();
        assert_eq!((report.added, report.skipped), (6, 0));
        let duplicate_plate: i64 = db
            .query_row("SELECT count(*) FROM vehicles WHERE legacy_plate='Без номера'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(duplicate_plate, 2);
        assert_eq!(
            db.query_row("SELECT name FROM vehicle_catalog WHERE id=(SELECT generation_id FROM vehicles WHERE id=1)", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "Поколение не указано"
        );
        let mut stmt = db
            .prepare(
                "SELECT count(i.id), sum(i.price) + o.legacy_price_adjustment
                 FROM orders o JOIN order_items i ON i.order_id=o.id GROUP BY o.id ORDER BY o.id",
            )
            .unwrap();
        let totals = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(totals, [(2, 18_000), (1, 2_000)]);
        assert_eq!(migrate_rows(&db, &old, "fixture".into(), true).unwrap().added, 0);
    }

    #[test]
    fn preview_rolls_back_and_reimport_does_not_duplicate() {
        let old = Connection::open_in_memory().unwrap();
        old.execute_batch(include_str!("../tests/fixtures/legacy-0.3.1-schema.sql"))
            .unwrap();
        old.execute_batch("INSERT INTO clients(full_name,phone,created_at) VALUES('Клиент','8 (900) 000-00-00','2026-01-01');
            INSERT INTO cars(client_id,brand,model,plate,created_at) VALUES(1,'LADA','2114','A111AA77','2026-01-01');
            INSERT INTO products(name,category,price,created_at) VALUES('Старый товар','Склад',100,'2026-01-01');
            INSERT INTO orders(id,client_id,car_id,bay_number,bay_name,total_price,status,created_at)
              VALUES('#1',1,1,1,'Пост',100,'completed','2026-01-01T09:00:00Z');
            INSERT INTO order_checklist(order_id,task,done,price) VALUES('#1','Старый товар',1,100);
            INSERT INTO order_items(order_id,name,client_price,cost_price) VALUES('#1','Старый товар',100,30);
            INSERT INTO supplier_orders(total_amount,items,status,created_at)
              VALUES(60,json_array(json_object('name','Старый товар','quantity',2,'purchasePrice',30)),'arrived','2026-01-01T09:00:00Z');").unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let preview = migrate_rows(&db, &old, "fixture".to_owned(), false).unwrap();
        assert_eq!((preview.added, preview.skipped), (5, 0));
        let count: i64 = db
            .query_row("SELECT count(*) FROM clients", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
        let imported = migrate_rows(&db, &old, "fixture".to_owned(), true).unwrap();
        assert_eq!(imported.added, 5);
        let order: (String,i64,i64,i64) = db.query_row(
            "SELECT o.status,i.price,i.completed,(SELECT stock FROM products) FROM orders o JOIN order_items i ON i.order_id=o.id",
            [],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)),
        ).unwrap();
        assert_eq!(order, ("archived".into(), 10000, 1, 1));
        let repeat = migrate_rows(&db, &old, "fixture".to_owned(), true).unwrap();
        assert_eq!((repeat.added, repeat.merged), (0, 5));
        let car: (String, String) = db
            .query_row("SELECT plate,generation_id FROM vehicles", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(car, ("А111АА77".into(), "lada/2114/I-2001".into()));
    }
}

fn cents(rubles: i64) -> Option<i64> {
    rubles
        .checked_mul(100)
        .filter(|n| (0..=crate::new_order::MAX_MONEY).contains(n))
}

fn import_products(
    tx: &Transaction<'_>,
    old: &Connection,
    report: &mut Report,
) -> Result<(), Error> {
    let mut query=old.prepare("SELECT id,name,category,price,in_stock,description,purchase_price,is_consignment FROM products WHERE is_supplier_item=0 ORDER BY id")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        if mapped(tx, &report.source, "product", id)?.is_some() {
            report.merged += 1;
            continue;
        }
        let name: String = row.get(1)?;
        let stock: i64 = row.get(4)?;
        let price = cents(row.get(3)?);
        let cost = cents(row.get(6)?);
        if row.get::<_, i64>(7)? != 0 {
            report.issue(format!("Товар №{id}: комиссионный товар или каталог поставщика требуют отдельного сопоставления."));
            continue;
        }
        let (Some(price), Some(cost)) = (price, cost) else {
            report.issue(format!("Товар №{id}: некорректная цена."));
            continue;
        };
        if name.trim().is_empty() || stock.unsigned_abs() > crate::new_order::MAX_MONEY as u64 {
            report.issue(format!("Товар №{id}: некорректное название или остаток."));
            continue;
        }
        tx.execute("INSERT INTO products(name,category,stock,purchase_price,sale_price,note) VALUES(?1,?2,?3,?4,?5,?6)",
           params![name.trim(),row.get::<_,String>(2)?,stock,cost,price,row.get::<_,String>(5)?])?;
        record(tx, &report.source, "product", id, tx.last_insert_rowid())?;
        report.added += 1;
    }
    Ok(())
}

fn import_supplier_catalog(
    tx: &Transaction<'_>,
    old: &Connection,
    report: &mut Report,
) -> Result<(), Error> {
    let mut query = old.prepare(
        "SELECT id,name,category,price,purchase_price,in_stock,supplier_url,is_consignment,
                json_object('description',description,'createdAt',created_at,'speakerSize',speaker_size,
                            'speakerType',speaker_type,'amplifierType',amplifier_type)
         FROM products WHERE is_supplier_item<>0 ORDER BY id",
    )?;
    let mut rows = query.query([])?;
    let mut list = mapped(tx, &report.source, "supplier_catalog", 0)?;
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        if mapped(tx, &report.source, "supplier_product", id)?.is_some() {
            report.merged += 1;
            continue;
        }
        let name: String = row.get(1)?;
        let category: String = row.get(2)?;
        let stock: i64 = row.get(5)?;
        let price = cents(row.get(3)?);
        let cost = cents(row.get(4)?);
        if row.get::<_, i64>(7)? != 0 || name.trim().is_empty() || stock < 0
            || price.is_none() || cost.is_none() {
            report.issue(format!("Товар поставщика №{id}: несовместимые исходные данные."));
            continue;
        }
        let list_id = match list {
            Some(id) => id,
            None => {
                tx.execute(
                    "INSERT INTO price_lists(file_name,is_current,items_count)
                     VALUES('Каталог DetailingManager',NOT EXISTS(SELECT 1 FROM price_lists WHERE is_current=1),0)",
                    [],
                )?;
                let id = tx.last_insert_rowid();
                record(tx, &report.source, "supplier_catalog", 0, id)?;
                list = Some(id);
                id
            }
        };
        tx.execute(
            "INSERT INTO special_order_products(price_list_id,name,name_key,category,short_name,
                 cost,price,stock,section,sort_order,source_url,legacy_details)
             VALUES(?1,?2,?3,?4,?2,?5,?6,?7,?4,?8,?9,?10)",
            params![list_id,name,crate::supplier_price::key(&name),category,cost,price,stock,id,
                    row.get::<_, Option<String>>(6)?,row.get::<_, String>(8)?],
        )?;
        record(tx, &report.source, "supplier_product", id, tx.last_insert_rowid())?;
        report.added += 1;
    }
    if let Some(id) = list {
        tx.execute(
            "UPDATE price_lists SET items_count=(SELECT count(*) FROM special_order_products WHERE price_list_id=?1)
             WHERE id=?1",
            [id],
        )?;
    }
    Ok(())
}

fn import_supplier_payments(
    tx: &Transaction<'_>,
    old: &Connection,
    report: &mut Report,
) -> Result<(), Error> {
    let mut query = old.prepare("SELECT id,amount,notes,created_at FROM supplier_payments ORDER BY id")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        let paid_at: String = row.get(3)?;
        let amount = cents(row.get(1)?).filter(|amount| *amount > 0);
        if amount.is_none() || chrono::DateTime::parse_from_rfc3339(&paid_at).is_err() {
            report.issue(format!("Платёж поставщику №{id}: неверная сумма или дата."));
            continue;
        }
        let inserted = tx.execute(
            "INSERT INTO legacy_supplier_payments(source,old_id,amount,notes,paid_at)
             VALUES(?1,?2,?3,?4,?5) ON CONFLICT(source,old_id) DO NOTHING",
            params![report.source,id,amount,row.get::<_, Option<String>>(2)?,paid_at],
        )?;
        report.added += inserted;
        report.merged += 1 - inserted;
    }
    Ok(())
}

fn import_orders(tx: &Transaction<'_>, old: &Connection, report: &mut Report) -> Result<(), Error> {
    let mut query=old.prepare("SELECT id,client_id,car_id,total_price,status,created_at,coalesce(notes,''),coalesce(master_notes,''),
      date,start_time,ready_time,bay_name,assigned_master FROM orders ORDER BY id")?;
    let mut services =
        old.prepare("SELECT name FROM order_services WHERE order_id=?1 ORDER BY id")?;
    let mut checklist =
        old.prepare("SELECT task,done,price FROM order_checklist WHERE order_id=?1 ORDER BY id")?;
    let mut products =
        old.prepare("SELECT name,client_price FROM order_items WHERE order_id=?1 ORDER BY id")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if mapped(tx, &report.source, "order", &id)?.is_some() {
            report.merged += 1;
            continue;
        }
        let saved_client = row
            .get::<_, Option<i64>>(1)?
            .map(|key| mapped(tx, &report.source, "client", key))
            .transpose()?
            .flatten();
        let saved_vehicle = row
            .get::<_, Option<i64>>(2)?
            .map(|key| mapped(tx, &report.source, "car", key))
            .transpose()?
            .flatten();
        let (Some(client), Some(vehicle)) = (saved_client, saved_vehicle) else {
            report.issue(format!("Заказ {id}: клиент или автомобиль не сопоставлен."));
            continue;
        };
        let matches: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM vehicles WHERE id=?1 AND client_id=?2)",
            params![vehicle, client],
            |r| r.get(0),
        )?;
        let status = match row.get::<_, String>(4)?.as_str() {
            "scheduled" => "planned",
            "in_progress" => "in_progress",
            "ready" => "ready",
            "completed" => "archived",
            _ => {
                report.issue(format!("Заказ {id}: неизвестный статус."));
                continue;
            }
        };
        let timestamp: String = row.get(5)?;
        let valid_time = chrono::DateTime::parse_from_rfc3339(&timestamp).is_ok();
        if !matches || !valid_time {
            report.issue(format!("Заказ {id}: несовместимая связь или дата."));
            continue;
        }
        let mut lines = checklist
            .query_map([&id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)? != 0,
                    r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let inventory = products
            .query_map([&id], |r| {
                Ok((r.get::<_, String>(0)?, false, r.get::<_, i64>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let Some(total) = cents(row.get(3)?) else {
            report.issue(format!("Заказ {id}: некорректная исходная сумма."));
            continue;
        };
        // The old application can record the same product in both collections.
        // Match copies one to one so repeated identical lines are preserved.
        let mut remaining = BTreeMap::new();
        for (name, _, price) in &lines {
            *remaining.entry((name.clone(), *price)).or_insert(0_usize) += 1;
        }
        for line in inventory {
            if let Some(count) = remaining.get_mut(&(line.0.clone(), line.2)) {
                if *count > 0 {
                    *count -= 1;
                    continue;
                }
            }
            lines.push(line);
        }
        let mut subtotal = 0;
        let mut imported_lines = Vec::new();
        let mut rejected_lines = Vec::new();
        for (name, done, price) in lines {
            match cents(price).filter(|amount| {
                !name.trim().is_empty() && *amount <= crate::new_order::MAX_MONEY - subtotal
            }) {
                Some(amount) => {
                    subtotal += amount;
                    imported_lines.push((name, done, amount));
                }
                None => rejected_lines.push(format!("«{name}» ({price} ₽)")),
            }
        }
        let adjustment = total - subtotal;
        let service_names = services
            .query_map([&id], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut note = format!(
            "Старый заказ {id}\n{}\n{}\n{} {}–{} · {} · {}",
            row.get::<_, String>(6)?,
            row.get::<_, String>(7)?,
            row.get::<_, String>(8)?,
            row.get::<_, String>(9)?,
            row.get::<_, String>(10)?,
            row.get::<_, String>(11)?,
            row.get::<_, String>(12)?
        );
        if !service_names.is_empty() {
            note.push_str(&format!("\nУслуги: {}", service_names.join(", ")));
        }
        if adjustment != 0 {
            note.push_str(&format!(
                "\nИсходный итог: {} ₽. Сумма перенесённых позиций: {} ₽.",
                total / 100,
                subtotal / 100
            ));
        }
        if !rejected_lines.is_empty() {
            note.push_str(&format!(
                "\nПозиции с некорректным названием или ценой: {}",
                rejected_lines.join(", ")
            ));
        }
        tx.execute("INSERT INTO orders(id,client_id,vehicle_id,status,received_at,status_changed_at,note,legacy_price_adjustment)
          SELECT max(coalesce((SELECT max(id) FROM orders),0),coalesce((SELECT max(order_id) FROM order_deletions),0))+1,?1,?2,?3,?4,?4,?5,?6",
          params![client,vehicle,status,timestamp,note,adjustment])?;
        let new_id = tx.last_insert_rowid();
        for (name, done, price) in imported_lines {
            tx.execute(
                "INSERT INTO order_items(order_id,kind,name,default_price,price,quantity,completed)
                VALUES(?1,'custom',?2,?3,?3,1,?4)",
                params![new_id, name, price, done],
            )?;
        }
        record(tx, &report.source, "order", &id, new_id)?;
        report.added += 1;
    }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct OldSupplierItem {
    name: String,
    quantity: i64,
    purchase_price: i64,
}

#[derive(Serialize, serde::Deserialize)]
struct HistoricalLine {
    name: String,
    quantity: i64,
    cost: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricalPurchase {
    source: String,
    old_id: i64,
    status: String,
    created_at: String,
    received_at: Option<String>,
    notes: String,
    total: i64,
    items: Vec<HistoricalLine>,
}

fn import_supplier_history(
    tx: &Transaction<'_>,
    old: &Connection,
    report: &mut Report,
) -> Result<(), Error> {
    let mut stmt=old.prepare("SELECT id,status,created_at,received_at,notes,total_amount,items FROM supplier_orders ORDER BY id")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        let present: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM legacy_supplier_history WHERE source=?1 AND old_id=?2)",
            params![report.source, id],
            |r| r.get(0),
        )?;
        if present {
            report.merged += 1;
            continue;
        }
        let status: String = row.get(1)?;
        let created: String = row.get(2)?;
        let received: Option<String> = row.get(3)?;
        let raw: String = row.get(6)?;
        let validated = serde_json::from_str::<Vec<OldSupplierItem>>(&raw)
            .ok()
            .and_then(|items| {
                if items.is_empty() {
                    return None;
                }
                items
                    .into_iter()
                    .map(|item| {
                        let cost = cents(item.purchase_price)?;
                        if item.name.trim().is_empty()
                            || !(1..=crate::new_order::MAX_MONEY).contains(&item.quantity)
                        {
                            return None;
                        }
                        Some(HistoricalLine {
                            name: item.name,
                            quantity: item.quantity,
                            cost,
                        })
                    })
                    .collect::<Option<Vec<_>>>()
            });
        let Some(items) = validated else {
            report.issue(format!("Закупка №{id}: неполные или некорректные позиции."));
            continue;
        };
        let total = items
            .iter()
            .try_fold(0_i64, |sum, i| {
                sum.checked_add(i.cost.checked_mul(i.quantity)?)
            })
            .filter(|n| *n <= crate::new_order::MAX_MONEY);
        let declared: i64 = row.get(5)?;
        if !matches!(status.as_str(), "pending" | "arrived")
            || !total.is_some_and(|amount| declared == 0 || cents(declared) == Some(amount))
        {
            report.issue(format!(
                "Закупка №{id}: неизвестный статус или не сходится сумма."
            ));
            continue;
        }
        tx.execute(
            "INSERT INTO legacy_supplier_history VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                report.source,
                id,
                status,
                created,
                received,
                row.get::<_, String>(4)?,
                total,
                serde_json::to_string(&items)?
            ],
        )?;
        report.added += 1;
    }
    Ok(())
}

#[tauri::command]
pub async fn legacy_supplier_history(app: AppHandle) -> Result<Vec<HistoricalPurchase>, String> {
    crate::inventory::run(app, |db| {
        let mut stmt = db.prepare(
            "SELECT source,old_id,status,created_at,received_at,notes,total,items
            FROM legacy_supplier_history ORDER BY created_at DESC,old_id DESC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let json: String = r.get(7)?;
                let items = serde_json::from_str(&json).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        7,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?;
                Ok(HistoricalPurchase {
                    source: r.get(0)?,
                    old_id: r.get(1)?,
                    status: r.get(2)?,
                    created_at: r.get(3)?,
                    received_at: r.get(4)?,
                    notes: r.get(5)?,
                    total: r.get(6)?,
                    items,
                })
            })?
            .collect();
        rows
    })
    .await
}
