use crate::settings::with_db;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use tauri::AppHandle;

pub(crate) const MAX_MONEY: i64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Source {
    Service,
    Stock,
    Special,
    Custom,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Line {
    pub(crate) source: Source,
    pub(crate) id: i64,
    pub(crate) name: Option<String>,
    pub(crate) quantity: i64,
    pub(crate) price: i64,
    pub(crate) completed: bool,
}

impl Source {
    pub(crate) fn key(&self) -> &'static str {
        match self {
            Self::Service => "service",
            Self::Stock => "stock",
            Self::Special => "special",
            Self::Custom => "custom",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewOrder {
    name: String,
    phone: String,
    generation_id: String,
    plate: String,
    items: Vec<Line>,
    draft_key: Option<String>,
    client_note: Option<String>,
    vehicle_note: Option<String>,
    order_note: Option<String>,
}

#[derive(Debug)]
pub(crate) enum SaveError {
    Invalid(&'static str),
    Database(rusqlite::Error),
}

impl From<rusqlite::Error> for SaveError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

impl SaveError {
    pub(crate) fn message(self) -> String {
        match self {
            Self::Invalid(message) => message.into(),
            Self::Database(error) => {
                eprintln!("{error}");
                "Не удалось сохранить заказ. Попробуйте ещё раз.".into()
            }
        }
    }
}

pub(crate) fn valid_plate(plate: &str) -> bool {
    let chars: Vec<_> = plate.chars().collect();
    let letters = "АВЕКМНОРСТУХ";
    matches!(chars.len(), 8 | 9)
        && [0, 4, 5].iter().all(|&i| letters.contains(chars[i]))
        && chars[1..4].iter().all(char::is_ascii_digit)
        && chars[6..].iter().all(char::is_ascii_digit)
        && chars[chars.len() - 2..] != ['0', '0']
        && (chars.len() == 8 || chars[6] != '0')
}

fn save(db: &Connection, input: NewOrder) -> Result<i64, SaveError> {
    let name = input.name.trim();
    let client_note = input.client_note.as_deref().map(str::trim);
    let vehicle_note = input.vehicle_note.as_deref().map(str::trim);
    let order_note = input.order_note.as_deref().unwrap_or("").trim();
    if [client_note, vehicle_note, Some(order_note)]
        .into_iter()
        .flatten()
        .any(|note| note.chars().count() > 4000)
    {
        return Err(SaveError::Invalid(
            "Заметка должна быть не длиннее 4000 символов.",
        ));
    }
    let phone = input.phone.as_bytes();
    if name.is_empty()
        || name.chars().count() > 80
        || phone.len() != 12
        || !phone.starts_with(b"+79")
        || !phone[3..].iter().all(u8::is_ascii_digit)
        || !valid_plate(&input.plate)
    {
        return Err(SaveError::Invalid(
            "Проверьте данные заказчика и автомобиля.",
        ));
    }
    let total = input.items.iter().try_fold(0_i64, |total, line| {
        if line.quantity < 1 || line.price < 0 || line.price > MAX_MONEY {
            return None;
        }
        total
            .checked_add(line.price.checked_mul(line.quantity)?)
            .filter(|total| *total <= MAX_MONEY)
    });
    if input.items.is_empty() || total.is_none() {
        return Err(SaveError::Invalid(
            "Проверьте количество, цены и итог заказа.",
        ));
    }
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    if input
        .draft_key
        .as_deref()
        .is_some_and(|key| !valid_draft_key(key))
    {
        return Err(SaveError::Invalid("Недопустимый черновик заказа."));
    }
    let generation_exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM vehicle_catalog WHERE id=?1 AND kind='generation')",
        [&input.generation_id],
        |row| row.get(0),
    )?;
    if !generation_exists {
        return Err(SaveError::Invalid("Выберите поколение из справочника."));
    }
    tx.execute(
        "INSERT INTO clients (name, phone) VALUES (?1, ?2) ON CONFLICT(phone) DO NOTHING",
        params![name, input.phone],
    )?;
    let client_id: i64 = tx.query_row(
        "SELECT id FROM clients WHERE phone=?1",
        [&input.phone],
        |row| row.get(0),
    )?;
    tx.execute(
        "UPDATE clients SET archived=0,notes=coalesce(?2,notes),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1",
        params![client_id, client_note],
    )?;
    let existing: Option<(i64, String, i64)> = tx
        .query_row(
            "SELECT id,generation_id,client_id FROM vehicles WHERE plate=?1",
            [&input.plate],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let vehicle_id = match existing {
        Some((id, generation, owner))
            if generation == input.generation_id && owner == client_id =>
        {
            tx.execute(
                "UPDATE vehicles SET archived=0,notes=coalesce(?2,notes) WHERE id=?1",
                params![id, vehicle_note],
            )?;
            id
        }
        Some(_) => {
            return Err(SaveError::Invalid(
                "Этот госномер уже связан с другим владельцем или автомобилем.",
            ))
        }
        None => {
            tx.execute(
                "INSERT INTO vehicles (client_id, generation_id, plate, notes) VALUES (?1, ?2, ?3, coalesce(?4,''))",
                params![client_id, input.generation_id, input.plate, vehicle_note],
            )?;
            tx.last_insert_rowid()
        }
    };
    tx.execute(
        "INSERT INTO orders (id, client_id, vehicle_id, note) SELECT max(coalesce((SELECT max(id) FROM orders),0),coalesce((SELECT max(order_id) FROM order_deletions),0))+1,?1,?2,?3",
        params![client_id, vehicle_id, order_note],
    )?;
    let order_id = tx.last_insert_rowid();
    for line in input.items {
        insert_line(&tx, order_id, line)?;
    }
    if let Some(key) = input.draft_key {
        tx.execute("DELETE FROM settings WHERE key=?1", [key])?;
    }
    tx.commit()?;
    Ok(order_id)
}

fn valid_draft_key(key: &str) -> bool {
    key.strip_prefix("draft:new-order:").is_some_and(|scope| {
        scope == "default"
            || scope
                .parse::<i64>()
                .is_ok_and(|id| id > 0 && id.to_string() == scope)
    })
}

#[tauri::command]
pub async fn store_order_draft(
    app: AppHandle,
    key: String,
    payload: Option<String>,
) -> Result<(), String> {
    if !valid_draft_key(&key)
        || payload.as_ref().is_some_and(|value| {
            value.len() > 2_000_000 || serde_json::from_str::<serde_json::Value>(value).is_err()
        })
    {
        return Err("Не удалось сохранить черновик заказа.".into());
    }
    crate::inventory::run(app, move |db| {
        if let Some(payload) = payload {
            db.execute(
                "INSERT INTO settings(key,value) VALUES(?1,?2)
                ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key, payload],
            )?;
        } else {
            db.execute("DELETE FROM settings WHERE key=?1", [key])?;
        }
        Ok(())
    })
    .await
}

pub(crate) fn insert_line(
    tx: &Transaction<'_>,
    order_id: i64,
    line: Line,
) -> Result<(), SaveError> {
    if matches!(line.source, Source::Custom) {
        let name = line.name.as_deref().unwrap_or("").trim();
        if name.is_empty() || name.chars().count() > 160 {
            return Err(SaveError::Invalid(
                "Введите название своей позиции, до 160 символов.",
            ));
        }
        tx.execute(
            "INSERT INTO order_items (order_id,kind,name,default_price,price,quantity,completed)
            VALUES(?1,'custom',?2,?3,?3,?4,?5)",
            params![order_id, name, line.price, line.quantity, line.completed],
        )?;
        return Ok(());
    }
    let (query, kind, service_id, product_id, special_id, status) = match line.source {
        Source::Custom => unreachable!(),
        Source::Service => (
            "SELECT name, default_price FROM services WHERE id=?1 AND archived=0",
            "service",
            Some(line.id),
            None,
            None,
            None,
        ),
        Source::Stock => (
            "SELECT name, sale_price FROM products WHERE id=?1 AND archived=0",
            "product",
            None,
            Some(line.id),
            None,
            None,
        ),
        Source::Special => (
            "SELECT name, price FROM special_order_products WHERE id=?1 AND available=1
             AND price_list_id=coalesce((SELECT id FROM price_lists WHERE is_current=1),0)",
            "product",
            None,
            None,
            Some(line.id),
            Some("needed"),
        ),
    };
    let (name, default_price): (String, Option<i64>) = tx
        .query_row(query, [line.id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?
        .ok_or(SaveError::Invalid(
            "Одна из позиций больше недоступна. Откройте заказ заново.",
        ))?;
    let name = match line.name.as_deref().map(str::trim) {
        Some(renamed) if renamed.is_empty() || renamed.chars().count() > 160 => {
            return Err(SaveError::Invalid(
                "Введите название позиции, до 160 символов.",
            ));
        }
        Some(renamed) => renamed,
        None => &name,
    };
    if let Some(id) = product_id {
        tx.execute(
            "UPDATE products SET stock=stock-?1 WHERE id=?2",
            params![line.quantity, id],
        )?;
    }
    tx.execute(
        "INSERT INTO order_items (order_id, kind, service_id, product_id, special_order_product_id,
         name, default_price, price, quantity, completed, purchase_status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            order_id,
            kind,
            service_id,
            product_id,
            special_id,
            name,
            default_price.unwrap_or(line.price),
            line.price,
            line.quantity,
            line.completed,
            status
        ],
    )?;
    Ok(())
}

#[tauri::command]
pub async fn create_order(app: AppHandle, input: NewOrder) -> Result<i64, String> {
    tauri::async_runtime::spawn_blocking(move || with_db(&app, |db| Ok(save(db, input))))
        .await
        .map_err(|error| {
            eprintln!("{error}");
            "Не удалось сохранить заказ.".to_owned()
        })??
        .map_err(SaveError::message)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> NewOrder {
        NewOrder {
            name: "Филиппов Роман".into(),
            phone: "+79050306552".into(),
            generation_id: "lada/2114/I-2001".into(),
            plate: "Н016КМ164".into(),
            draft_key: None,
            client_note: None,
            vehicle_note: None,
            order_note: None,
            items: vec![Line {
                source: Source::Stock,
                name: None,
                id: 1,
                quantity: 3,
                price: 10_000,
                completed: true,
            }],
        }
    }

    #[test]
    fn saves_snapshots_and_reuses_client_and_vehicle() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute(
            "INSERT INTO products (name, stock, sale_price) VALUES ('Магнитола', 1, 9999)",
            [],
        )
        .unwrap();
        let mut first = input();
        first.client_note = Some("Писать в мессенджер".into());
        first.vehicle_note = Some("Проверить зеркало".into());
        first.order_note = Some("Заберут к 18:00".into());
        let order = save(&db, first).unwrap();
        let item: (i64, i64, i64, bool) = db.query_row(
            "SELECT default_price, price, quantity, completed FROM order_items WHERE order_id=?1",
            [order], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)),
        ).unwrap();
        assert_eq!(item, (9999, 10_000, 3, true));
        assert_eq!(
            db.query_row("SELECT stock FROM products", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            -2
        );
        let mut next = input();
        next.name = "Другое имя".into();
        let next_order = save(&db, next).unwrap();
        let notes: (String, String, String, String) = db
            .query_row(
                "SELECT (SELECT notes FROM clients), (SELECT notes FROM vehicles),
                    (SELECT note FROM orders WHERE id=?1), (SELECT note FROM orders WHERE id=?2)",
                params![order, next_order],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(
            notes,
            (
                "Писать в мессенджер".into(),
                "Проверить зеркало".into(),
                "Заберут к 18:00".into(),
                String::new()
            )
        );
        let counts: (i64, i64, i64, String) = db
            .query_row(
                "SELECT (SELECT count(*) FROM clients), (SELECT count(*) FROM vehicles),
                    (SELECT count(*) FROM orders), (SELECT name FROM clients)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(counts, (1, 1, 2, "Филиппов Роман".into()));
    }

    #[test]
    fn rollback_restores_stock_and_removes_partial_records() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute(
            "INSERT INTO products (name, stock, sale_price) VALUES ('Магнитола', 1, 9999)",
            [],
        )
        .unwrap();
        let mut order = input();
        order.items.push(Line {
            source: Source::Service,
            name: None,
            id: 99,
            quantity: 1,
            price: 100,
            completed: false,
        });
        assert!(save(&db, order).is_err());
        let counts: (i64, i64, i64, i64) = db
            .query_row(
                "SELECT (SELECT count(*) FROM clients), (SELECT count(*) FROM vehicles),
                    (SELECT count(*) FROM orders), (SELECT stock FROM products)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(counts, (0, 0, 0, 1));
    }
}
