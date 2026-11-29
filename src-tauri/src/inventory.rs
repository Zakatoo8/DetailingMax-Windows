use crate::settings::with_db;
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

pub async fn run<T: Send + 'static>(
    app: AppHandle,
    op: impl FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || with_db(&app, op))
        .await
        .map_err(|e| {
            eprintln!("{e}");
            "Не удалось выполнить операцию.".to_owned()
        })?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockDraft {
    id: Option<i64>,
    name: String,
    category: String,
    stock: i64,
    purchase_price: Option<i64>,
    sale_price: i64,
    low_stock_threshold: i64,
    note: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceDraft {
    id: Option<i64>,
    name: String,
    category: String,
    default_price: i64,
}

fn valid_amount(amount: i64) -> bool {
    (0..=crate::new_order::MAX_MONEY).contains(&amount)
}

#[tauri::command]
pub async fn save_stock_product(app: AppHandle, draft: StockDraft) -> Result<(), String> {
    if draft.name.trim().is_empty()
        || !valid_amount(draft.sale_price)
        || !draft.purchase_price.is_none_or(valid_amount)
        || draft.low_stock_threshold < 0
        || !(-9_007_199_254_740_991..=9_007_199_254_740_991).contains(&draft.stock)
    {
        return Err("Проверьте название, количество и цены товара.".into());
    }
    run(app,move|db|{
        if let Some(id)=draft.id {
            db.execute("UPDATE products SET name=?1,category=?2,stock=?3,purchase_price=?4,sale_price=?5,
                low_stock_threshold=?6,note=?7 WHERE id=?8 AND archived=0",
                params![draft.name.trim(),draft.category.trim(),draft.stock,draft.purchase_price,draft.sale_price,draft.low_stock_threshold,draft.note,id])?;
        }else{
            db.execute("INSERT INTO products(name,category,stock,purchase_price,sale_price,low_stock_threshold,note) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                params![draft.name.trim(),draft.category.trim(),draft.stock,draft.purchase_price,draft.sale_price,draft.low_stock_threshold,draft.note])?;
        }
        Ok(())
    }).await
}
#[tauri::command]
pub async fn adjust_stock(app: AppHandle, id: i64, delta: i64) -> Result<(), String> {
    if !matches!(delta, -1 | 1) {
        return Err("Некорректное изменение остатка.".into());
    }
    run(app, move |db| {
        db.execute(
            "UPDATE products SET stock=stock+?2 WHERE id=?1 AND archived=0",
            [id, delta],
        )?;
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn delete_stock_product(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, move |db| {
        let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
        let used: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM order_items WHERE product_id=?1)",
            [id],
            |r| r.get(0),
        )?;
        tx.execute(
            if used {
                "UPDATE products SET archived=1 WHERE id=?1"
            } else {
                "DELETE FROM products WHERE id=?1"
            },
            [id],
        )?;
        tx.commit()
    })
    .await
}
#[tauri::command]
pub async fn save_service(app: AppHandle, draft: ServiceDraft) -> Result<(), String> {
    if draft.name.trim().is_empty() || !valid_amount(draft.default_price) {
        return Err("Проверьте название и цену услуги.".into());
    }
    run(app,move|db|{
        if let Some(id)=draft.id {
            db.execute("UPDATE services SET name=?1,category=?2,default_price=?3 WHERE id=?4 AND archived=0",
                params![draft.name.trim(),draft.category.trim(),draft.default_price,id])?;
        }else{
            db.execute("INSERT INTO services(name,category,default_price) VALUES (?1,?2,?3)",
                params![draft.name.trim(),draft.category.trim(),draft.default_price])?;
        }
        Ok(())
    }).await
}
#[tauri::command]
pub async fn archive_service(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, move |db| {
        db.execute("UPDATE services SET archived=1 WHERE id=?1", [id])?;
        Ok(())
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Purchase {
    id: i64,
    order_id: i64,
    name: String,
    quantity: i64,
    status: String,
}

#[tauri::command]
pub async fn list_purchases(app: AppHandle) -> Result<Vec<Purchase>, String> {
    run(app,|db|{
        let mut stmt=db.prepare("SELECT i.id,i.order_id,i.name,i.quantity,i.purchase_status FROM order_items i
            JOIN orders o ON o.id=i.order_id WHERE i.special_order_product_id IS NOT NULL
            AND (o.status!='archived' OR i.purchase_status!='received') ORDER BY i.purchase_status!='needed',i.id DESC")?;
        let result=stmt.query_map([],|r|Ok(Purchase{id:r.get(0)?,order_id:r.get(1)?,name:r.get(2)?,quantity:r.get(3)?,status:r.get(4)?}))?.collect();
        result
    }).await
}
#[tauri::command]
pub async fn set_purchase_status(app: AppHandle, id: i64, status: String) -> Result<(), String> {
    if !matches!(status.as_str(), "needed" | "ordered" | "received") {
        return Err("Неизвестный статус закупки.".into());
    }
    run(app, move |db| {
        let count = db.execute("UPDATE order_items AS i SET purchase_status=?2
            WHERE i.id=?1 AND i.special_order_product_id IS NOT NULL AND NOT EXISTS(
              SELECT 1 FROM supplier_batch_items b JOIN supplier_batches s ON s.id=b.batch_id
              WHERE b.source_id=i.id AND b.source_order_id=i.order_id AND s.status IN ('ordered','received'))",
            params![id,status])?;
        Ok(count != 0)
    }).await?.then_some(()).ok_or_else(|| "Позиция отсутствует или управляется закупкой у поставщика.".into())
}
