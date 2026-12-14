use crate::inventory::run;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    id: i64,
    status: String,
    created_at: String,
    ordered_at: Option<String>,
    paid: i64,
    items: Vec<BatchItem>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchItem {
    product_id: i64,
    name: String,
    quantity: i64,
    manual_quantity: i64,
    cost: Option<i64>,
    retail: Option<i64>,
}

#[tauri::command]
pub async fn list_batches(app: AppHandle) -> Result<Vec<Batch>, String> {
    run(app, |db| {
        let mut batches = db.prepare("SELECT id,status,created_at,ordered_at,coalesce((SELECT sum(amount) FROM supplier_batch_payments WHERE batch_id=s.id AND voided_at IS NULL),0) FROM supplier_batches s ORDER BY id DESC")?;
        let mut items = db.prepare("SELECT supplier_product_id,min(name),sum(quantity),sum(CASE WHEN source_order_id=0 THEN quantity ELSE 0 END),cost,retail
            FROM supplier_batch_items WHERE batch_id=?1 GROUP BY supplier_product_id,cost,retail
            ORDER BY CASE WHEN ?2 THEN min(rowid) END,min(name),supplier_product_id,cost,retail")?;
        let result = batches.query_map([], |r| {
            let id = r.get(0)?;
            let status: String = r.get(1)?;
            let rows = items.query_map(params![id, status == "draft"], |r| Ok(BatchItem {product_id:r.get(0)?,name:r.get(1)?,quantity:r.get(2)?,manual_quantity:r.get(3)?,cost:r.get(4)?,retail:r.get(5)?}))?.collect::<rusqlite::Result<_>>()?;
            Ok(Batch {id,status,created_at:r.get(2)?,ordered_at:r.get(3)?,paid:r.get(4)?,items:rows})
        })?.collect();
        result
    }).await
}

#[tauri::command]
pub async fn collect_batch(app: AppHandle) -> Result<(), String> {
    run(app, |db| {
        let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
        tx.execute("INSERT OR IGNORE INTO supplier_batches(status) VALUES('draft')", [])?;
        let id:i64=tx.query_row("SELECT id FROM supplier_batches WHERE status='draft'", [], |r|r.get(0))?;
        tx.execute("WITH eligible AS (
            SELECT i.id FROM order_items i JOIN special_order_products p ON p.id=i.special_order_product_id
            JOIN orders o ON o.id=i.order_id WHERE i.purchase_status='needed' AND o.status!='archived'
            AND NOT EXISTS(SELECT 1 FROM supplier_batch_items b JOIN supplier_batches s ON s.id=b.batch_id
                WHERE b.source_id=i.id AND b.source_order_id=i.order_id AND s.status='ordered')
            ) DELETE FROM supplier_batch_items
            WHERE batch_id=?1 AND source_order_id!=0 AND source_id NOT IN eligible",[id])?;
        tx.execute("INSERT INTO supplier_batch_items(batch_id,source_id,source_order_id,supplier_product_id,name,quantity,cost,retail)
            SELECT ?1,i.id,i.order_id,i.special_order_product_id,p.name,i.quantity,p.cost,i.price
            FROM order_items i JOIN special_order_products p ON p.id=i.special_order_product_id
            JOIN orders o ON o.id=i.order_id WHERE i.purchase_status='needed' AND o.status!='archived'
            AND NOT EXISTS(SELECT 1 FROM supplier_batch_items b JOIN supplier_batches s ON s.id=b.batch_id
                WHERE b.source_id=i.id AND b.source_order_id=i.order_id AND s.status='ordered')
            ON CONFLICT(batch_id,source_id) DO UPDATE SET source_order_id=excluded.source_order_id,
                supplier_product_id=excluded.supplier_product_id,name=excluded.name,quantity=excluded.quantity,cost=excluded.cost,retail=excluded.retail",[id])?;
        tx.execute("DELETE FROM supplier_batches WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM supplier_batch_items WHERE batch_id=?1)",[id])?;
        tx.commit()
    }).await
}

#[tauri::command]
pub async fn transition_batch(app: AppHandle, id: i64, next: String) -> Result<(), String> {
    run(app, move |db| transition(db, id, &next)).await?
}
fn transition(db: &Connection, id: i64, next: &str) -> rusqlite::Result<Result<(), String>> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let current: Option<String> = tx
        .query_row(
            "SELECT status FROM supplier_batches WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    if !matches!(
        (current.as_deref(), next),
        (Some("draft"), "ordered" | "cancelled") | (Some("ordered"), "received" | "cancelled")
    ) {
        return Ok(Err("Этот переход недоступен. Обновите список.".to_owned()));
    }
    if next == "cancelled"
        && tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM supplier_batch_payments WHERE batch_id=?1 AND voided_at IS NULL)",
            [id],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Ok(Err("У закупки уже есть платежи. Отмена недоступна.".into()));
    }
    if next == "ordered" {
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM supplier_batch_items WHERE batch_id=?1)",
            [id],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(Err("В корзине пока нет товаров.".into()));
        }
        let stale:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM supplier_batch_items b LEFT JOIN order_items i ON i.id=b.source_id AND i.order_id=b.source_order_id
              LEFT JOIN orders o ON o.id=i.order_id WHERE b.batch_id=?1 AND b.source_order_id!=0 AND (i.purchase_status IS NOT 'needed' OR i.quantity IS NOT b.quantity OR i.special_order_product_id IS NOT b.supplier_product_id OR o.status='archived'))",[id],|r|r.get(0))?;
        if stale {
            return Ok(Err(
                "Заказы изменились. Соберите черновик заново.".to_owned()
            ));
        }
    }
    if next == "received" {
        let mut query=tx.prepare("SELECT supplier_product_id,min(name),sum(quantity),max(cost) FROM supplier_batch_items WHERE batch_id=?1 GROUP BY supplier_product_id")?;
        let rows = query.query_map([id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, Option<i64>>(3)?,
            ))
        })?;
        for row in rows {
            let (supplier, name, quantity, cost) = row?;
            if let Some(product) = tx
                .query_row(
                    "SELECT product_id FROM supplier_stock_links WHERE supplier_product_id=?1",
                    [supplier],
                    |r| r.get::<_, i64>(0),
                )
                .optional()?
            {
                tx.execute(
                    "UPDATE products SET stock=stock+?1,archived=0 WHERE id=?2",
                    params![quantity, product],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO products(name,stock,purchase_price,sale_price) VALUES(?1,?2,?3,0)",
                    params![name, quantity, cost],
                )?;
                tx.execute(
                    "INSERT INTO supplier_stock_links VALUES(?1,?2)",
                    params![supplier, tx.last_insert_rowid()],
                )?;
            }
        }
    }
    let status = match (current.as_deref(), next) {
        (_, "ordered") => Some(("needed", "ordered")),
        (_, "received") => Some(("ordered", "received")),
        (Some("ordered"), "cancelled") => Some(("ordered", "needed")),
        _ => None,
    };
    if let Some((before, after)) = status {
        tx.execute("UPDATE orders SET revision=revision+1 WHERE id IN (
            SELECT i.order_id FROM order_items i JOIN supplier_batch_items b
            ON b.source_id=i.id AND b.source_order_id=i.order_id AND b.supplier_product_id=i.special_order_product_id
            WHERE b.batch_id=?1 AND i.purchase_status=?2)",params![id,before])?;
        tx.execute("UPDATE order_items AS i SET purchase_status=?3 WHERE purchase_status=?2 AND EXISTS(
                SELECT 1 FROM supplier_batch_items b WHERE b.batch_id=?1 AND b.source_id=i.id AND b.source_order_id=i.order_id AND b.supplier_product_id=i.special_order_product_id)",params![id,before,after])?;
    }
    tx.execute(
        "UPDATE supplier_batches SET status=?2, ordered_at=CASE WHEN ?2='ordered' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE ordered_at END WHERE id=?1",
        params![id, next],
    )?;
    tx.commit()?;
    Ok(Ok(()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batch_item_uses_the_cart_contract() {
        let line = BatchItem {
            product_id: 7,
            name: "Плёнка".into(),
            quantity: 3,
            manual_quantity: 1,
            cost: Some(49000),
            retail: Some(65000),
        };
        let serialized = serde_json::to_value(line).unwrap();
        assert_eq!(serialized["productId"], 7);
        assert_eq!(serialized["manualQuantity"], 1);
        assert_eq!(serialized["quantity"], 3);
    }

    #[test]
    fn receipt_updates_inventory_only_once() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute_batch("INSERT INTO special_order_products(name,name_key,price,cost) VALUES('Товар','товар',300,100);
            INSERT INTO clients(name,phone) VALUES('Клиент','+79000000000');
            INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
            INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
            INSERT INTO order_items(id,order_id,kind,special_order_product_id,name,default_price,price,quantity,purchase_status)
              VALUES(5,1,'product',1,'Товар',300,300,2,'ordered');
            INSERT INTO supplier_batches(status) VALUES('ordered');
            INSERT INTO supplier_batch_items(batch_id,source_id,source_order_id,supplier_product_id,name,quantity,cost)
              VALUES(1,5,1,1,'Товар',2,100),(1,6,2,1,'Товар',3,100);").unwrap();
        assert!(transition(&db, 1, "received").unwrap().is_ok());
        assert!(transition(&db, 1, "received").unwrap().is_err());
        let stock: i64 = db
            .query_row("SELECT stock FROM products", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stock, 5);
        let (status,revision):(String,i64)=db.query_row(
            "SELECT i.purchase_status,o.revision FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.id=5",
            [], |r|Ok((r.get(0)?,r.get(1)?)),
        ).unwrap();
        assert_eq!((status.as_str(), revision), ("received", 1));
    }

    #[test]
    fn manual_cart_updates_keep_price_snapshots_and_leave_history_intact() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute("INSERT INTO special_order_products(name,name_key,price,cost) VALUES('Плёнка','пленка',65000,49000)", []).unwrap();
        assert!(adjust_cart(&db, 1, 1).unwrap().is_ok());
        db.execute(
            "UPDATE special_order_products SET price=66000 WHERE id=1",
            [],
        )
        .unwrap();
        assert!(adjust_cart(&db, 1, 1).unwrap().is_ok());
        assert!(adjust_cart(&db, 1, -3).unwrap().is_err());
        let line: (i64, i64) = db
            .query_row(
                "SELECT quantity,retail FROM supplier_batch_items",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(line, (2, 65000));
        assert!(transition(&db, 1, "ordered").unwrap().is_ok());
        assert!(adjust_cart(&db, 1, 1).unwrap().is_ok());
        assert!(adjust_cart(&db, 1, -1).unwrap().is_ok());
        let history: (i64, bool) = db.query_row(
            "SELECT quantity,ordered_at IS NOT NULL FROM supplier_batch_items JOIN supplier_batches ON id=batch_id", [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).unwrap();
        assert_eq!(history, (2, true));
    }
}

#[derive(serde::Deserialize)]
pub struct CartLine {
    id: i64,
    quantity: i64,
}

#[tauri::command]
pub async fn save_supplier_cart(
    app: AppHandle,
    lines: Vec<CartLine>,
    ignore_missing: Option<bool>,
) -> Result<i64, String> {
    if lines.is_empty()
        || lines.len() > 1000
        || lines
            .iter()
            .any(|i| i.id < 1 || !(1..=10000).contains(&i.quantity))
    {
        return Err("Проверьте состав и количество товаров в корзине.".into());
    }
    run(app, move |db| {
        let tx=Transaction::new_unchecked(db,TransactionBehavior::Immediate)?;
        tx.execute("INSERT OR IGNORE INTO supplier_batches(status) VALUES('draft')",[])?;
        let id:i64=tx.query_row("SELECT id FROM supplier_batches WHERE status='draft'",[],|r|r.get(0))?;
        let mut seen=std::collections::HashSet::new();
        for line in lines {
            if !seen.insert(line.id) {return Ok(Err("Одна позиция указана дважды.".to_owned()));}
            let changed=tx.execute("INSERT INTO supplier_batch_items(batch_id,source_id,source_order_id,supplier_product_id,name,quantity,cost,retail)
                SELECT ?1,-id,0,id,name,?3,cost,price FROM special_order_products WHERE id=?2
                ON CONFLICT(batch_id,source_id) DO UPDATE SET quantity=max(quantity,excluded.quantity)",
                params![id,line.id,line.quantity])?;
            if changed==0 && ignore_missing!=Some(true) {
                return Ok(Err("Товар больше не доступен. Обновите корзину.".to_owned()));
            }
        }
        tx.execute("DELETE FROM supplier_batches WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM supplier_batch_items WHERE batch_id=?1)",[id])?;
        tx.commit()?;
        Ok(Ok(id))
    }).await?
}

#[tauri::command]
pub async fn supplier_cart_quantities(app: AppHandle) -> Result<Vec<(i64, i64)>, String> {
    run(app, |db| {
        let mut query = db.prepare("SELECT i.supplier_product_id,i.quantity FROM supplier_batch_items i
            JOIN supplier_batches b ON b.id=i.batch_id WHERE b.status='draft' AND i.source_order_id=0")?;
        let rows = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?.collect();
        rows
    }).await
}

#[tauri::command]
pub async fn adjust_supplier_cart(
    app: AppHandle,
    product_id: i64,
    delta: i64,
) -> Result<i64, String> {
    run(app, move |db| adjust_cart(db, product_id, delta)).await?
}

fn adjust_cart(
    db: &Connection,
    product_id: i64,
    delta: i64,
) -> rusqlite::Result<Result<i64, String>> {
    if product_id < 1 || !matches!(delta, -10000..=-1 | 1) {
        return Ok(Err("Проверьте количество товара в корзине.".into()));
    }
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    tx.execute(
        "INSERT OR IGNORE INTO supplier_batches(status) VALUES('draft')",
        [],
    )?;
    let id: i64 = tx.query_row(
        "SELECT id FROM supplier_batches WHERE status='draft'",
        [],
        |r| r.get(0),
    )?;
    let old: i64 = tx
        .query_row(
            "SELECT quantity FROM supplier_batch_items WHERE batch_id=?1 AND source_id=?2",
            params![id, -product_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let quantity = old + delta;
    if !(0..=10000).contains(&quantity) {
        return Ok(Err("Проверьте количество товара в корзине.".into()));
    }
    if quantity == 0 {
        tx.execute(
            "DELETE FROM supplier_batch_items WHERE batch_id=?1 AND source_id=?2",
            params![id, -product_id],
        )?;
        tx.execute("DELETE FROM supplier_batches WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM supplier_batch_items WHERE batch_id=?1)",[id])?;
    } else {
        let changed = tx.execute(
            "INSERT INTO supplier_batch_items(batch_id,source_id,source_order_id,supplier_product_id,name,quantity,cost,retail)
             SELECT ?1,-id,0,id,name,?3,cost,price FROM special_order_products WHERE id=?2
             ON CONFLICT(batch_id,source_id) DO UPDATE SET quantity=excluded.quantity",
            params![id,product_id,quantity],
        )?;
        if changed == 0 {
            return Ok(Err("Товар больше не доступен.".into()));
        }
    }
    tx.commit()?;
    Ok(Ok(quantity))
}
