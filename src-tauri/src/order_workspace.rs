use crate::{
    new_order::{insert_line, Line, SaveError, MAX_MONEY},
    settings::with_db,
};
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    id: i64,
    client_id: i64,
    vehicle_id: i64,
    name: String,
    phone: String,
    plate: String,
    brand: String,
    model: String,
    generation: String,
    year_from: Option<i64>,
    year_to: Option<i64>,
    status: String,
    received_at: String,
    status_changed_at: String,
    note: String,
    total: i64,
    legacy_price_adjustment: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    id: i64,
    source: String,
    source_id: i64,
    name: String,
    default_price: i64,
    price: i64,
    quantity: i64,
    completed: bool,
    stock: Option<i64>,
    purchase_status: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    id: i64,
    actor: String,
    changed_at: String,
    kind: String,
    previous_value: Option<String>,
    new_value: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    revision: i64,
    items: Vec<Item>,
    changes: Vec<Change>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditedLine {
    item_id: Option<i64>,
    purchase_status: Option<String>,
    #[serde(flatten)]
    line: Line,
}

#[derive(Deserialize)]
pub struct Edit {
    id: i64,
    note: String,
    status: String,
    items: Vec<EditedLine>,
    vehicle_id: Option<i64>,
    revision: Option<i64>,
}

async fn read<T: Send + 'static>(
    app: AppHandle,
    op: impl FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || with_db(&app, op))
        .await
        .map_err(|e| {
            eprintln!("{e}");
            "Не удалось прочитать заказ.".to_owned()
        })?
}

#[tauri::command]
pub async fn list_order_summaries(app: AppHandle) -> Result<Vec<Summary>, String> {
    read(app, summaries).await
}

fn summaries(db: &Connection) -> rusqlite::Result<Vec<Summary>> {
    let mut statement = db.prepare(
            "SELECT o.id,o.client_id,o.vehicle_id,c.name,c.phone,coalesce(v.legacy_plate,v.plate),b.name,m.name,g.name,g.year_from,g.year_to,
                o.status, o.received_at, o.status_changed_at, o.note,
                coalesce(i.total, 0) + o.legacy_price_adjustment, o.legacy_price_adjustment
             FROM orders o JOIN clients c ON c.id=o.client_id JOIN vehicles v ON v.id=o.vehicle_id
             JOIN vehicle_catalog g ON g.id=v.generation_id
             JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id
             LEFT JOIN (SELECT order_id, sum(price*quantity) AS total FROM order_items GROUP BY order_id) i ON i.order_id=o.id
             ORDER BY o.received_at DESC, o.id DESC",
        )?;
    let rows = statement.query_map([], |r| {
        Ok(Summary {
            id: r.get(0)?,
            client_id: r.get(1)?,
            vehicle_id: r.get(2)?,
            name: r.get(3)?,
            phone: r.get(4)?,
            plate: r.get(5)?,
            brand: r.get(6)?,
            model: r.get(7)?,
            generation: r.get(8)?,
            year_from: r.get(9)?,
            year_to: r.get(10)?,
            status: r.get(11)?,
            received_at: r.get(12)?,
            status_changed_at: r.get(13)?,
            note: r.get(14)?,
            total: r.get(15)?,
            legacy_price_adjustment: r.get(16)?,
        })
    })?;
    rows.collect()
}

fn read_item(r: &Row<'_>) -> rusqlite::Result<Item> {
    Ok(Item {
        id: r.get(0)?,
        source: r.get(1)?,
        source_id: r.get(2)?,
        name: r.get(3)?,
        default_price: r.get(4)?,
        price: r.get(5)?,
        quantity: r.get(6)?,
        completed: r.get(7)?,
        stock: r.get(8)?,
        purchase_status: r.get(9)?,
    })
}

fn items(db: &Connection, id: i64) -> rusqlite::Result<Vec<Item>> {
    let mut statement = db.prepare(
        "SELECT i.id, CASE WHEN i.kind='custom' THEN 'custom' WHEN i.service_id IS NOT NULL THEN 'service'
                WHEN i.product_id IS NOT NULL THEN 'stock' ELSE 'special' END,
                coalesce(i.service_id,i.product_id,i.special_order_product_id,-i.id),
                i.name,i.default_price,i.price,i.quantity,i.completed,p.stock,i.purchase_status
         FROM order_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.order_id=?1 ORDER BY i.id",
    )?;
    let rows = statement.query_map([id], read_item)?;
    rows.collect()
}

#[tauri::command]
pub async fn read_order_details(app: AppHandle, id: i64) -> Result<Details, String> {
    read(app, move |db| {
        let mut statement = db.prepare(
            "SELECT id,actor,changed_at,kind,previous_value,new_value
             FROM order_changes WHERE order_id=?1 ORDER BY id DESC",
        )?;
        let changes = statement
            .query_map([id], |r| {
                Ok(Change {
                    id: r.get(0)?,
                    actor: r.get(1)?,
                    changed_at: r.get(2)?,
                    kind: r.get(3)?,
                    previous_value: r.get(4)?,
                    new_value: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Details {
            revision: db.query_row("SELECT revision FROM orders WHERE id=?1", [id], |r| {
                r.get(0)
            })?,
            items: items(db, id)?,
            changes,
        })
    })
    .await
}

fn stock_delta(tx: &Transaction<'_>, id: i64, delta: i64) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE products SET stock=stock+?1 WHERE id=?2",
        params![delta, id],
    )?;
    Ok(())
}

fn log(
    tx: &Transaction<'_>,
    id: i64,
    actor: &str,
    kind: &str,
    before: &str,
    after: &str,
) -> rusqlite::Result<()> {
    tx.execute("INSERT INTO order_changes(order_id,actor,kind,previous_value,new_value) VALUES(?1,?2,?3,?4,?5)",
        params![id,actor,kind,before,after])?;
    Ok(())
}

fn batch_controls_item(
    tx: &Transaction<'_>,
    order: i64,
    item: i64,
    check_received: bool,
) -> rusqlite::Result<bool> {
    tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM supplier_batch_items b JOIN supplier_batches s ON s.id=b.batch_id
         WHERE b.source_id=?1 AND b.source_order_id=?2
         AND (s.status='ordered' OR (?3 AND s.status='received')))",
        params![item,order,check_received], |r| r.get(0),
    )
}

fn status_step(current: &str, next: &str) -> bool {
    current == next
        || matches!(
            (current, next),
            ("planned", "in_progress")
                | ("in_progress", "planned")
                | ("planned", "archived")
                | ("in_progress", "ready")
                | ("ready", "in_progress")
                | ("ready", "archived")
                | ("archived", "ready")
        )
}

fn save(db: &Connection, edit: Edit) -> Result<(), SaveError> {
    let total = edit.items.iter().try_fold(0_i64, |total, item| {
        let line = &item.line;
        if line.quantity <= 0 || line.price < 0 {
            return None;
        }
        total
            .checked_add(line.price.checked_mul(line.quantity)?)
            .filter(|amount| *amount <= MAX_MONEY)
    });
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let (current, revision, adjustment): (String, i64, i64) = tx
        .query_row(
            "SELECT status,revision,legacy_price_adjustment FROM orders WHERE id=?1",
            [edit.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or(SaveError::Invalid("Заказ не найден."))?;
    let total = total
        .and_then(|subtotal| subtotal.checked_add(adjustment))
        .filter(|amount| (0..=MAX_MONEY).contains(amount))
        .ok_or(SaveError::Invalid("Проверьте цены и количество позиций."))?;
    if edit.revision.is_some_and(|expected| expected != revision) {
        return Err(SaveError::Invalid(
            "Заказ уже изменён. Откройте карточку заново.",
        ));
    }
    if !status_step(&current, &edit.status) {
        return Err(SaveError::Invalid(
            "Обновите карточку и повторите смену статуса.",
        ));
    }
    let actor: String = tx
        .query_row(
            "SELECT value FROM settings WHERE key='user_name'",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(|| "Владелец".into());
    if let Some(vehicle_id) = edit.vehicle_id {
        let current: (i64, i64) = tx.query_row(
            "SELECT client_id,vehicle_id FROM orders WHERE id=?1",
            [edit.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if current.1 != vehicle_id {
            let owner: Option<i64> = tx
                .query_row(
                    "SELECT v.client_id FROM vehicles v JOIN clients c ON c.id=v.client_id
                 WHERE v.id=?1 AND v.archived=0 AND c.archived=0",
                    [vehicle_id],
                    |r| r.get(0),
                )
                .optional()?;
            let owner = owner.ok_or(SaveError::Invalid(
                "Автомобиль или клиент больше недоступны.",
            ))?;
            let snapshot = |client, vehicle| {
                tx.query_row(
                "SELECT json_object('name',c.name,'phone',c.phone,'plate',coalesce(v.legacy_plate,v.plate),'generationId',v.generation_id)
                 FROM clients c CROSS JOIN vehicles v WHERE c.id=?1 AND v.id=?2",
                params![client,vehicle], |r| r.get::<_,String>(0),
            )
            };
            log(
                &tx,
                edit.id,
                &actor,
                "identity",
                &snapshot(current.0, current.1)?,
                &snapshot(owner, vehicle_id)?,
            )?;
            tx.execute(
                "UPDATE orders SET client_id=?1,vehicle_id=?2 WHERE id=?3",
                params![owner, vehicle_id, edit.id],
            )?;
            tx.execute(
                "UPDATE appointments SET client_id=?1,vehicle_id=?2 WHERE order_id=?3",
                params![owner, vehicle_id, edit.id],
            )?;
        }
    }
    let mut history: HashMap<_, _> = items(&tx, edit.id)?
        .into_iter()
        .map(|item| (item.id, item))
        .collect();
    for item in edit.items {
        let line = item.line;
        let renamed = line.name.as_deref().map(str::trim);
        if renamed.is_some_and(|name| name.is_empty() || name.chars().count() > 160) {
            return Err(SaveError::Invalid(
                "Введите название позиции до 160 символов.",
            ));
        }
        if let Some(status) = &item.purchase_status {
            if line.source.key() != "special"
                || !matches!(status.as_str(), "needed" | "ordered" | "received")
            {
                return Err(SaveError::Invalid("Проверьте статус закупки."));
            }
        }
        if let Some(id) = item.item_id {
            let before = history.remove(&id).ok_or(SaveError::Invalid(
                "Позиция изменена. Откройте карточку заново.",
            ))?;
            let changes_status = item
                .purchase_status
                .as_ref()
                .is_some_and(|status| Some(status) != before.purchase_status.as_ref());
            if changes_status || before.quantity != line.quantity {
                let locked = batch_controls_item(&tx, edit.id, id, changes_status)?;
                if locked {
                    return Err(SaveError::Invalid(
                        "Количество и статус этой позиции управляются закупкой.",
                    ));
                }
            }
            if before.source_id != line.id || before.source != line.source.key() {
                return Err(SaveError::Invalid("Источник существующей позиции изменён."));
            }
            if before.source == "stock" {
                stock_delta(&tx, before.source_id, before.quantity - line.quantity)?;
            }
            if before.price != line.price {
                log(
                    &tx,
                    edit.id,
                    &actor,
                    "price",
                    &format!("{}\n{}", before.name, before.price),
                    &line.price.to_string(),
                )?;
            }
            tx.execute(
                "UPDATE order_items SET price=?1,quantity=?2,completed=?3,purchase_status=coalesce(?5,purchase_status),name=coalesce(?6,name) WHERE id=?4",
                params![line.price, line.quantity, line.completed, id,item.purchase_status,renamed],
            )?;
        } else {
            let renamed = renamed.map(str::to_owned);
            insert_line(&tx, edit.id, line)?;
            if let Some(name) = renamed {
                tx.execute(
                    "UPDATE order_items SET name=?1 WHERE id=?2",
                    params![name, tx.last_insert_rowid()],
                )?;
            }
        }
    }
    for old in history.into_values() {
        if batch_controls_item(&tx, edit.id, old.id, false)? {
            return Err(SaveError::Invalid(
                "Сначала отмените закупку позиции, затем удалите её из заказа.",
            ));
        }
        if old.source == "stock" {
            stock_delta(&tx, old.source_id, old.quantity)?;
        }
        tx.execute("DELETE FROM order_items WHERE id=?1", [old.id])?;
    }
    if current != edit.status {
        log(&tx, edit.id, &actor, "status", &current, &edit.status)?;
        tx.execute("UPDATE orders SET status=?1,status_changed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?2",
            params![edit.status,edit.id])?;
    }
    let paid: i64 = tx.query_row(
        "SELECT coalesce(sum(amount),0) FROM customer_payments WHERE order_id=?1 AND voided_at IS NULL",
        [edit.id],
        |r| r.get(0),
    )?;
    if total < paid {
        return Err(SaveError::Invalid(
            "Итог заказа не может быть меньше уже оплаченной суммы.",
        ));
    }
    tx.execute(
        "UPDATE orders SET note=?1,revision=revision+1 WHERE id=?2",
        params![edit.note, edit.id],
    )?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn change_order_status(
    app: AppHandle,
    id: i64,
    expected: String,
    next: String,
) -> Result<(), String> {
    crate::inventory::run(app, move |db| {
        let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
        let current: Option<String> = tx.query_row("SELECT status FROM orders WHERE id=?1", [id], |r| r.get(0)).optional()?;
        if current.as_deref() != Some(expected.as_str()) || !status_step(&expected,&next) {
            return Ok(Err("Статус заказа изменился. Откройте запись заново.".to_owned()));
        }
        if expected != next {
            let actor: String = tx.query_row(
                "SELECT coalesce((SELECT value FROM settings WHERE key='user_name'),'Владелец')", [], |r|r.get(0))?;
            log(&tx,id,&actor,"status",&expected,&next)?;
            tx.execute("UPDATE orders SET status=?1,status_changed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),revision=revision+1 WHERE id=?2",params![next,id])?;
        }
        tx.commit()?;
        Ok(Ok(()))
    }).await?
}

#[tauri::command]
pub async fn update_order(app: AppHandle, edit: Edit) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || with_db(&app, |db| Ok(save(db, edit))))
        .await
        .map_err(|e| {
            eprintln!("{e}");
            "Не удалось сохранить изменения.".to_owned()
        })??
        .map_err(SaveError::message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::new_order::Source;
    #[test]
    fn edits_prices_and_stock_and_logs_status_steps() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute_batch("INSERT INTO clients(name,phone) VALUES ('Имя','+79000000000');
           INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
           INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
           INSERT INTO products(name,stock,sale_price) VALUES('Товар',4,100);
           INSERT INTO order_items(order_id,kind,product_id,name,default_price,price,quantity)
             VALUES (1,'product',1,'Товар',100,100,2);").unwrap();
        assert!(!status_step("in_progress", "archived"));
        save(
            &db,
            Edit {
                id: 1,
                vehicle_id: None,
                revision: None,
                note: "Заметка".into(),
                status: "ready".into(),
                items: vec![EditedLine {
                    item_id: Some(1),
                    purchase_status: None,
                    line: Line {
                        source: Source::Stock,
                        name: Some("Снимок заказа".into()),
                        id: 1,
                        quantity: 3,
                        price: 150,
                        completed: true,
                    },
                }],
            },
        )
        .unwrap();
        let row: (i64, i64, i64, String) = db
            .query_row(
                "SELECT (SELECT stock FROM products), (SELECT price*quantity FROM order_items),
                    (SELECT count(*) FROM order_changes),status FROM orders",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(row, (3, 450, 2, "ready".into()));
        let names: (String, String) = db
            .query_row(
                "SELECT i.name,p.name FROM order_items i JOIN products p ON p.id=i.product_id",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(names, ("Снимок заказа".into(), "Товар".into()));
        let stale = save(
            &db,
            Edit {
                id: 1,
                vehicle_id: None,
                revision: Some(0),
                note: String::new(),
                status: "ready".into(),
                items: vec![],
            },
        );
        assert!(matches!(stale, Err(SaveError::Invalid(_))));
        let count: i64 = db
            .query_row("SELECT count(*) FROM order_items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        save(
            &db,
            Edit {
                id: 1,
                vehicle_id: None,
                revision: None,
                note: String::new(),
                status: "archived".into(),
                items: vec![],
            },
        )
        .unwrap();
        let stock: i64 = db
            .query_row("SELECT stock FROM products", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stock, 6);
    }

    #[test]
    fn large_database_queries_return_complete_results() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;PRAGMA journal_mode=MEMORY;")
            .unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let seed_started = std::time::Instant::now();
        let tx = db.transaction().unwrap();
        {
            let mut product = tx
                .prepare("INSERT INTO products(id,name,stock,sale_price) VALUES(?1,?2,?3,?4)")
                .unwrap();
            for id in 1_i64..=50_000 {
                product
                    .execute(params![id, format!("Товар {id}"), id % 17, id * 100])
                    .unwrap();
            }
            let mut client = tx
                .prepare("INSERT INTO clients(id,name,phone) VALUES(?1,?2,?3)")
                .unwrap();
            let mut vehicle = tx
                .prepare("INSERT INTO vehicles(id,client_id,generation_id,plate) VALUES(?1,?1,'lada/2114/I-2001',?2)")
                .unwrap();
            let mut order = tx
                .prepare(
                    "INSERT INTO orders(id,client_id,vehicle_id,received_at) VALUES(?1,?1,?1,?2)",
                )
                .unwrap();
            let mut item = tx
                .prepare("INSERT INTO order_items(order_id,kind,name,default_price,price,quantity) VALUES(?1,'custom',?2,10000,10000,1)")
                .unwrap();
            for id in 1_i64..=10_000 {
                client
                    .execute(params![id, format!("Клиент {id}"), format!("+7{id:010}")])
                    .unwrap();
                vehicle
                    .execute(params![id, format!("ТЕСТ{id:05}")])
                    .unwrap();
                order
                    .execute(params![id, format!("2026-01-01T00:{:02}:00Z", id % 60)])
                    .unwrap();
                item.execute(params![id, format!("Работа {id}")]).unwrap();
            }
        }
        tx.commit().unwrap();
        let seeded_in = seed_started.elapsed();
        let orders_started = std::time::Instant::now();
        let all_orders = summaries(&db).unwrap();
        let orders_in = orders_started.elapsed();
        let products_started = std::time::Instant::now();
        let product_count: i64 = db
            .query_row(
                "SELECT count(*) FROM products WHERE archived=0",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let products_in = products_started.elapsed();
        assert_eq!(all_orders.len(), 10_000);
        assert_eq!(product_count, 50_000);
        assert!(all_orders.iter().all(|order| order.total == 10_000));
        eprintln!(
            "large database: seed={seeded_in:?}, summaries={orders_in:?}, product_count={products_in:?}"
        );
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Removal {
    Removed,
    Missing,
    Paid,
}

fn remove_order(db: &Connection, id: i64) -> rusqlite::Result<Removal> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let paid: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM customer_payments WHERE order_id=?1 AND voided_at IS NULL)",
        [id],
        |row| row.get(0),
    )?;
    if paid {
        return Ok(Removal::Paid);
    }
    let saved = tx.execute(
        "INSERT INTO order_deletions(order_id,actor,snapshot)
         SELECT o.id,coalesce((SELECT value FROM settings WHERE key='user_name'),'Владелец'),
            json_object('clientId',o.client_id,'vehicleId',o.vehicle_id,'status',o.status,
                'note',o.note,'receivedAt',o.received_at,'legacyPriceAdjustment',o.legacy_price_adjustment,'items',
                (SELECT json_group_array(json_object('name',name,'price',price,'quantity',quantity,'productId',product_id))
                 FROM order_items WHERE order_id=o.id),'changes',
                (SELECT json_group_array(json_object('actor',actor,'time',changed_at,'kind',kind,'before',previous_value,'after',new_value))
                 FROM order_changes WHERE order_id=o.id),'voidedPayments',
                (SELECT json_group_array(json_object('id',id,'amount',amount,'method',method,'paidAt',paid_at,'voidedAt',voided_at))
                 FROM customer_payments WHERE order_id=o.id))
         FROM orders o WHERE o.id=?1", [id],
    )?;
    if saved == 0 {
        return Ok(Removal::Missing);
    }
    for item in items(&tx, id)? {
        if item.source == "stock" {
            stock_delta(&tx, item.source_id, item.quantity)?;
        }
    }
    tx.execute("DELETE FROM customer_payments WHERE order_id=?1 AND voided_at IS NOT NULL", [id])?;
    tx.execute("DELETE FROM orders WHERE id=?1", [id])?;
    tx.commit()?;
    Ok(Removal::Removed)
}

#[tauri::command]
pub async fn delete_order(app: AppHandle, id: i64) -> Result<(), String> {
    match crate::inventory::run(app, move |db| remove_order(db, id)).await? {
        Removal::Removed => Ok(()),
        Removal::Paid => Err("У заказа уже есть оплаты. Удаление недоступно.".into()),
        Removal::Missing => Err("Заказ уже удалён или не найден.".into()),
    }
}

#[cfg(test)]
mod deletion_tests {
    use super::*;

    #[test]
    fn deletion_restores_stock_detaches_calendar_and_keeps_audit() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute_batch("INSERT INTO clients(name,phone) VALUES('Клиент','+79000000000');
          INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
          INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
          INSERT INTO products(name,stock,sale_price) VALUES('Товар',-1,0);
          INSERT INTO order_items(order_id,kind,product_id,name,default_price,price,quantity)
            VALUES(1,'product',1,'Товар',0,0,2);
          INSERT INTO appointments(starts_at,duration_minutes,client_id,vehicle_id,order_id)
            VALUES('2026-11-29T09:00:00Z',60,1,1,1);
          INSERT INTO customer_payments(order_id,amount,method) VALUES(1,1,'cash');").unwrap();
        assert_eq!(remove_order(&db, 1).unwrap(), Removal::Paid);
        assert_eq!(
            db.query_row("SELECT stock FROM products", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            -1
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM order_deletions", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        db.execute("UPDATE customer_payments SET voided_at=CURRENT_TIMESTAMP", []).unwrap();
        assert_eq!(remove_order(&db, 1).unwrap(), Removal::Removed);
        assert_eq!(remove_order(&db, 1).unwrap(), Removal::Missing);
        let result: (i64, Option<i64>, i64) = db
            .query_row(
                "SELECT (SELECT stock FROM products),order_id,
                    (SELECT json_extract(snapshot,'$.items[0].price') FROM order_deletions)
             FROM appointments",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(result, (1, None, 0));
        assert_eq!(db.query_row("SELECT json_extract(snapshot,'$.voidedPayments[0].amount') FROM order_deletions",
            [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    }
}
