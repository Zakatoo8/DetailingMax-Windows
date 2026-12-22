use crate::{
    inventory::run,
    supplier_price::{self, Parsed},
};
use chrono::NaiveDate;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use tauri::AppHandle;

pub const CURRENT_PRODUCTS: &str =
    "available=1 AND price_list_id=coalesce((SELECT id FROM price_lists WHERE is_current=1),0)";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceList {
    pub id: i64,
    date: Option<String>,
    items_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub current: Option<PriceList>,
    can_restore: bool,
}

pub fn status(db: &Connection) -> rusqlite::Result<Status> {
    let current = db
        .query_row(
            "SELECT id,price_date,items_count FROM price_lists WHERE is_current=1",
            [],
            |row| {
                Ok(PriceList {
                    id: row.get(0)?,
                    date: row.get(1)?,
                    items_count: row.get(2)?,
                })
            },
        )
        .optional()?;
    let can_restore = current
        .as_ref()
        .map(|list| previous(db, list.id))
        .transpose()?
        .flatten()
        .is_some();
    Ok(Status {
        current,
        can_restore,
    })
}

fn previous(db: &Connection, current: i64) -> rusqlite::Result<Option<i64>> {
    db.query_row(
        "SELECT id FROM price_lists WHERE id<?1 AND (id<>0 OR items_count>0) ORDER BY id DESC LIMIT 1",
        [current], |row| row.get(0),
    ).optional()
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ComparedItem {
    pub name: String,
    pub sku: Option<String>,
    pub cost: Option<i64>,
    pub price: Option<i64>,
    pub stock: Option<i64>,
}

impl ComparedItem {
    fn key(&self) -> (bool, String) {
        (
            self.sku.is_some(),
            supplier_price::key(self.sku.as_deref().unwrap_or(&self.name)),
        )
    }
}

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Difference {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub prices_changed: usize,
    pub stock_changed: usize,
    pub updated: usize,
}

pub fn active_items(db: &Connection) -> rusqlite::Result<Vec<ComparedItem>> {
    let mut stmt = db.prepare(&format!(
        "SELECT name,sku,cost,price,stock FROM special_order_products WHERE {CURRENT_PRODUCTS} ORDER BY sort_order,id"
    ))?;
    let rows = stmt.query_map([], |row| {
        Ok(ComparedItem {
            name: row.get(0)?,
            sku: row.get(1)?,
            cost: row.get(2)?,
            price: row.get(3)?,
            stock: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn compare(old: Vec<ComparedItem>, new: Vec<ComparedItem>) -> Difference {
    let mut groups = BTreeMap::<_, (Vec<ComparedItem>, Vec<ComparedItem>)>::new();
    for item in old {
        groups.entry(item.key()).or_default().0.push(item);
    }
    for item in new {
        groups.entry(item.key()).or_default().1.push(item);
    }
    let mut result = Difference::default();
    for (_, (mut old, mut new)) in groups {
        // Repeated names can be different goods. Match identical rows, then equal prices, then source order.
        for exact in [true, false] {
            let mut index = 0;
            while index < new.len() {
                let matched = old.iter().position(|item| {
                    item.cost == new[index].cost
                        && item.price == new[index].price
                        && (!exact || item.stock == new[index].stock)
                });
                if let Some(matched) = matched {
                    let before = old.remove(matched);
                    let after = new.remove(index);
                    result.stock_changed += usize::from(before.stock != after.stock);
                    result.updated += usize::from(before.stock != after.stock);
                } else {
                    index += 1;
                }
            }
        }
        let pairs = old.len().min(new.len());
        for (before, after) in old.drain(..pairs).zip(new.drain(..pairs)) {
            result.prices_changed +=
                usize::from(before.price != after.price || before.cost != after.cost);
            result.stock_changed += usize::from(before.stock != after.stock);
            result.updated += usize::from(
                before.cost != after.cost
                    || before.price != after.price
                    || before.stock != after.stock,
            );
        }
        result.removed.extend(old.into_iter().map(|item| item.name));
        result.added.extend(new.into_iter().map(|item| item.name));
    }
    result
}

pub fn open_list(
    tx: &Transaction<'_>,
    filename: &str,
    date: NaiveDate,
    count: usize,
) -> rusqlite::Result<i64> {
    tx.execute("UPDATE price_lists SET is_current=0 WHERE is_current=1", [])?;
    tx.execute(
        "INSERT INTO price_lists(file_name,price_date,is_current,items_count) VALUES(?1,?2,1,?3)",
        params![filename, date.to_string(), count as i64],
    )?;
    Ok(tx.last_insert_rowid())
}

pub fn prune(tx: &Transaction<'_>) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM price_lists WHERE id<>0 AND is_current=0
           AND NOT EXISTS(SELECT 1 FROM legacy_import_rows WHERE kind='supplier_catalog' AND new_id=price_lists.id)
           AND id NOT IN (SELECT id FROM price_lists WHERE id<>0 ORDER BY id DESC LIMIT 3)
           AND NOT EXISTS (
             SELECT 1 FROM special_order_products p JOIN order_items i ON i.special_order_product_id=p.id
             WHERE p.price_list_id=price_lists.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM special_order_products p
             WHERE p.price_list_id=price_lists.id AND (
               EXISTS(SELECT 1 FROM supplier_batch_items b WHERE b.supplier_product_id=p.id)
               OR EXISTS(SELECT 1 FROM supplier_stock_links l WHERE l.supplier_product_id=p.id)
             )
           )",
        [],
    )?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Replacement {
    pub date: String,
    pub expected_current: Option<i64>,
    pub allow_older: bool,
    levels: HashMap<String, u8>,
}

pub fn replacement_date(
    tx: &Transaction<'_>,
    date: &str,
    expected_current: Option<i64>,
    allow_older: bool,
) -> rusqlite::Result<Result<NaiveDate, &'static str>> {
    let Ok(date) = NaiveDate::parse_from_str(date, "%Y-%m-%d") else {
        return Ok(Err("Укажите дату прайса."));
    };
    let current = status(tx)?.current;
    if current.as_ref().map(|list| list.id) != expected_current {
        return Ok(Err("Текущий прайс изменился. Откройте файл заново, чтобы сравнить его с актуальным прайсом."));
    }
    if current
        .as_ref()
        .and_then(|list| list.date.as_deref())
        .and_then(|value| NaiveDate::parse_from_str(value, "%Y-%m-%d").ok())
        .is_some_and(|current| date < current && !allow_older)
    {
        return Ok(Err("Подтвердите замену прайса более старым файлом."));
    }
    Ok(Ok(date))
}

fn replacement(
    db: &Connection,
    filename: &str,
    parsed: Parsed,
    draft: Replacement,
) -> Result<Result<Status, &'static str>, rusqlite::Error> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let date = match replacement_date(&tx, &draft.date, draft.expected_current, draft.allow_older)?
    {
        Ok(date) => date,
        Err(error) => return Ok(Err(error)),
    };

    let id = open_list(&tx, filename, date, parsed.items.len())?;
    let rules = supplier_price::saved_rules(&tx)?;
    let mut headings = parsed.headings.into_iter().peekable();
    let mut section = String::new();
    let mut subsection = String::new();
    let mut detail = String::new();
    let mut has_subsection = false;
    {
        let mut insert = tx.prepare(
            "INSERT INTO special_order_products(price_list_id,name,name_key,cost,price,stock,
              section,subsection,detail_section,sort_order,short_name,source_row,source_url)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?10,?12)",
        )?;
        let mut save_heading = tx.prepare(
            "INSERT INTO price_headings(heading_key,level,title) VALUES(?1,?2,?3)
             ON CONFLICT(heading_key) DO UPDATE SET level=excluded.level,title=excluded.title",
        )?;
        for item in parsed.items {
            while headings
                .peek()
                .is_some_and(|heading| heading.source_row < item.source_row)
            {
                let heading = headings.next().expect("checked next heading");
                let level = draft
                    .levels
                    .get(&heading.key)
                    .or_else(|| rules.get(&heading.key))
                    .copied()
                    .unwrap_or(heading.level);
                if level > 3 {
                    return Ok(Err("Проверьте уровни разделов."));
                }
                save_heading.execute(params![heading.key, level, heading.title])?;
                if level == 0 {
                    continue;
                }
                if level == 1 || section.is_empty() {
                    section = heading.title;
                    subsection.clear();
                    detail.clear();
                    has_subsection = false;
                } else if level == 2 || !has_subsection {
                    subsection = heading.title;
                    detail.clear();
                    has_subsection = level == 2;
                } else {
                    detail = heading.title;
                }
            }
            let short = supplier_price::short_name(&item.name, &section);
            insert.execute(params![
                id,
                item.name,
                supplier_price::key(&item.name),
                item.cost,
                item.price,
                item.stock,
                section,
                subsection,
                detail,
                item.source_row,
                short,
                item.source_url
            ])?;
        }
        for heading in headings {
            let level = draft
                .levels
                .get(&heading.key)
                .or_else(|| rules.get(&heading.key))
                .copied()
                .unwrap_or(heading.level);
            if level > 3 {
                return Ok(Err("Проверьте уровни разделов."));
            }
            save_heading.execute(params![heading.key, level, heading.title])?;
        }
    }
    prune(&tx)?;
    let updated = status(&tx)?;
    tx.commit()?;
    Ok(Ok(updated))
}

fn restore(
    db: &Connection,
    expected_current: i64,
) -> rusqlite::Result<Result<Status, &'static str>> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let current = status(&tx)?.current;
    if current.map(|list| list.id) != Some(expected_current) {
        return Ok(Err(
            "Текущий прайс изменился. Обновите список и попробуйте снова.",
        ));
    }
    let Some(previous) = previous(&tx, expected_current)? else {
        return Ok(Err("Предыдущий прайс не найден."));
    };
    tx.execute(
        "UPDATE price_lists SET is_current=0 WHERE id=?1",
        [expected_current],
    )?;
    tx.execute(
        "UPDATE price_lists SET is_current=1 WHERE id=?1",
        [previous],
    )?;
    let updated = status(&tx)?;
    tx.commit()?;
    Ok(Ok(updated))
}

#[tauri::command]
pub async fn supplier_price_status(app: AppHandle) -> Result<Status, String> {
    run(app, status).await
}

#[tauri::command]
pub async fn restore_supplier_price(
    app: AppHandle,
    expected_current: i64,
) -> Result<Status, String> {
    run(app, move |db| restore(db, expected_current))
        .await?
        .map_err(str::to_owned)
}

#[tauri::command]
pub async fn replace_supplier_price(
    app: AppHandle,
    filename: String,
    bytes: Vec<u8>,
    draft: Replacement,
) -> Result<Status, String> {
    let (filename, parsed) = tauri::async_runtime::spawn_blocking(move || {
        let parsed = supplier_price::parse(&filename, bytes)?;
        Ok::<_, String>((filename, parsed))
    })
    .await
    .map_err(|_| "Не удалось прочитать прайс.")??;
    let count = parsed.items.len();
    let skipped = parsed.skipped.len();
    let result = run(app.clone(), move |db| {
        replacement(db, &filename, parsed, draft)
    })
    .await?
    .map_err(str::to_owned);
    crate::diagnostics::event(
        &app,
        if result.is_ok() { "INFO" } else { "ERROR" },
        "price_import",
        serde_json::json!({"count":count,"skipped":skipped,"success":result.is_ok()}),
    );
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::supplier_price::tests::{AUGUST, SEPTEMBER};

    fn draft(date: &str, expected_current: Option<i64>) -> Replacement {
        Replacement {
            date: date.to_owned(),
            expected_current,
            allow_older: false,
            levels: HashMap::new(),
        }
    }

    #[test]
    fn replaces_and_restores_without_changing_order_snapshots() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let parsed = |bytes: &[u8]| supplier_price::parse("supplier.xlsx", bytes.to_vec()).unwrap();
        replacement(
            &db,
            "august.xlsx",
            parsed(AUGUST),
            draft("2026-08-13", None),
        )
        .unwrap()
        .unwrap();
        let august = status(&db).unwrap().current.unwrap().id;
        let before = active_items(&db).unwrap();
        db.execute_batch(
            "INSERT INTO clients(name,phone) VALUES('Тест','+79000000000');
             INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
             INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
             INSERT INTO order_items(order_id,kind,special_order_product_id,name,default_price,price,quantity,purchase_status)
             SELECT 1,'product',id,name,price,price+100,1,'ordered' FROM special_order_products
             WHERE name='Усилитель AMP PRO 1.500' LIMIT 1;",
        ).unwrap();
        db.execute_batch("CREATE TRIGGER reject_import BEFORE INSERT ON special_order_products BEGIN SELECT RAISE(ABORT, 'QA'); END;").unwrap();
        assert!(replacement(
            &db,
            "september.xlsx",
            parsed(SEPTEMBER),
            draft("2026-09-23", Some(august))
        )
        .is_err());
        assert_eq!(status(&db).unwrap().current.unwrap().id, august);
        assert_eq!(active_items(&db).unwrap(), before);
        db.execute_batch("DROP TRIGGER reject_import").unwrap();
        let september = replacement(
            &db,
            "september.xlsx",
            parsed(SEPTEMBER),
            draft("2026-09-23", Some(august)),
        )
        .unwrap()
        .unwrap()
        .current
        .unwrap()
        .id;
        let after = active_items(&db).unwrap();
        assert_eq!(after.len(), 382);
        let changes = compare(before.clone(), after);
        assert_eq!(
            (
                changes.added.len(),
                changes.removed.len(),
                changes.prices_changed,
                changes.stock_changed
            ),
            (28, 24, 5, 165)
        );
        let snapshot: (i64, String, i64, i64) = db
            .query_row(
                "SELECT p.price_list_id,i.name,i.price,p.price FROM order_items i
             JOIN special_order_products p ON p.id=i.special_order_product_id",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(snapshot.0, august);
        assert_eq!(snapshot.1, "Усилитель AMP PRO 1.500");
        assert_eq!(snapshot.2, snapshot.3 + 100);
        let archived_id = db
            .query_row(
                "SELECT special_order_product_id FROM order_items",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let missing_price_id = db.query_row(
            "SELECT id FROM special_order_products WHERE price_list_id=?1 AND name='fsd 2ga' AND price IS NULL",
            [september], |row| row.get(0),
        ).unwrap();
        {
            use crate::new_order::{insert_line, Line, SaveError, Source};
            let tx = db.unchecked_transaction().unwrap();
            let line = |id| Line {
                source: Source::Special,
                id,
                name: None,
                quantity: 1,
                price: 12000,
                completed: false,
            };
            assert!(matches!(
                insert_line(&tx, 1, line(archived_id)),
                Err(SaveError::Invalid(_))
            ));
            insert_line(&tx, 1, line(missing_price_id)).unwrap();
            tx.commit().unwrap();
        }
        assert_eq!(
            db.query_row(
                "SELECT default_price FROM order_items WHERE special_order_product_id=?1",
                [missing_price_id],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
            12000
        );
        assert!(replacement(
            &db,
            "older.xlsx",
            parsed(AUGUST),
            draft("2026-08-13", Some(september))
        )
        .unwrap()
        .is_err());
        assert_eq!(
            restore(&db, september)
                .unwrap()
                .unwrap()
                .current
                .unwrap()
                .id,
            august
        );
        assert_eq!(active_items(&db).unwrap(), before);
    }

    #[test]
    fn keeps_three_recent_lists_and_old_orders() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let mut current = None;
        let mut protected = 0;
        for day in 1..=5 {
            let content = format!("Наименование;ОПТ;РОЗНИЦА\nТовар {day};500;800");
            let parsed = supplier_price::parse("price.csv", content.into_bytes()).unwrap();
            let price = replacement(
                &db,
                "price.csv",
                parsed,
                draft(&format!("2026-09-{day:02}"), current),
            )
            .unwrap()
            .unwrap()
            .current
            .unwrap();
            current = Some(price.id);
            if day == 1 {
                protected = price.id;
                db.execute_batch(
                    "INSERT INTO clients(name,phone) VALUES('Тест','+79000000000');
                     INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
                     INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
                     INSERT INTO order_items(order_id,kind,special_order_product_id,name,default_price,price,quantity,purchase_status)
                     SELECT 1,'product',id,name,price,price,1,'needed' FROM special_order_products;",
                ).unwrap();
            }
        }
        let current = current.unwrap();
        let mut query = db
            .prepare("SELECT id FROM price_lists WHERE id>0 ORDER BY id")
            .unwrap();
        let ids = query
            .query_map([], |row| row.get::<_, i64>(0))
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(ids, vec![protected, current - 2, current - 1, current]);
        assert!(!db
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .exists([])
            .unwrap());
    }
}

#[cfg(test)]
mod batch_price_history_tests {
    use super::*;
    #[test]
    fn pruning_keeps_price_lists_referenced_by_manual_purchases() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute_batch("INSERT INTO price_lists(id,file_name,is_current,items_count)
            VALUES(1,'used',0,1),(2,'old',0,0),(3,'new',0,0),(4,'newer',0,0),(5,'active',1,0);
            INSERT INTO special_order_products(id,price_list_id,name,name_key,cost) VALUES(1,1,'Товар','товар',100);
            INSERT INTO supplier_batches(status) VALUES('ordered');
            INSERT INTO supplier_batch_items(batch_id,source_id,source_order_id,supplier_product_id,name,quantity,cost)
              VALUES(1,-1,0,1,'Товар',2,100);").unwrap();
        let tx = db.transaction().unwrap();
        prune(&tx).unwrap();
        tx.commit().unwrap();
        let ids: (bool, bool) = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM price_lists WHERE id=1),
            EXISTS(SELECT 1 FROM price_lists WHERE id=2)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(ids, (true, false));
    }
}
