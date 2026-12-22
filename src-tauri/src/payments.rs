use crate::{inventory::run, new_order::MAX_MONEY};
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    id: i64,
    amount: i64,
    method: String,
    paid_at: String,
    voided_at: Option<String>,
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Customer,
    Supplier,
}

#[tauri::command]
pub async fn list_payments(app: AppHandle, kind: Kind, id: i64) -> Result<Vec<Payment>, String> {
    run(app, move |db| payment_history(db, kind, id)).await
}

fn payment_history(db: &Connection, kind: Kind, id: i64) -> rusqlite::Result<Vec<Payment>> {
    let sql = match kind {
        Kind::Customer => "SELECT id,amount,method,paid_at,voided_at FROM customer_payments WHERE order_id=?1 ORDER BY id DESC",
        Kind::Supplier => "SELECT id,amount,'supplier',paid_at,voided_at FROM supplier_batch_payments WHERE batch_id=?1 ORDER BY id DESC",
    };
    let mut stmt = db.prepare(sql)?;
    let rows = stmt.query_map([id], |r| {
        Ok(Payment {
            id: r.get(0)?,
            amount: r.get(1)?,
            method: r.get(2)?,
            paid_at: r.get(3)?,
            voided_at: r.get(4)?,
        })
    })?;
    rows.collect()
}

fn record(
    db: &Connection,
    kind: Kind,
    id: i64,
    amount: i64,
    method: &str,
) -> rusqlite::Result<Result<Vec<Payment>, String>> {
    if !(1..=MAX_MONEY).contains(&amount) {
        return Ok(Err("Укажите положительную сумму.".into()));
    }
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    match kind {
        Kind::Customer => {
            if !matches!(method, "cash" | "card") {
                return Ok(Err("Выберите способ оплаты.".into()));
            }
            let (total,paid):(i64,i64)=tx.query_row(
                "SELECT coalesce((SELECT sum(price*quantity) FROM order_items WHERE order_id=?1),0)
                    + coalesce((SELECT legacy_price_adjustment FROM orders WHERE id=?1),0),
                    coalesce((SELECT sum(amount) FROM customer_payments WHERE order_id=?1 AND voided_at IS NULL),0)",[id],|r|Ok((r.get(0)?,r.get(1)?)))?;
            if amount > total - paid {
                return Ok(Err("Сумма превышает остаток к оплате по заказу.".into()));
            }
            tx.execute(
                "INSERT INTO customer_payments(order_id,amount,method) VALUES(?1,?2,?3)",
                params![id, amount, method],
            )?;
        }
        Kind::Supplier => {
            let (eligible,total,paid):(bool,i64,i64)=tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM supplier_batches WHERE id=?1 AND status IN ('ordered','received'))
                 AND NOT EXISTS(SELECT 1 FROM supplier_batch_items WHERE batch_id=?1 AND cost IS NULL),
                    coalesce((SELECT sum(cost*quantity) FROM supplier_batch_items WHERE batch_id=?1),0),
                    coalesce((SELECT sum(amount) FROM supplier_batch_payments WHERE batch_id=?1 AND voided_at IS NULL),0)",[id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
            if !eligible {
                return Ok(Err(
                    "Оплата доступна для оформленной закупки с известной суммой.".into(),
                ));
            }
            if amount > total - paid {
                return Ok(Err("Сумма превышает остаток к оплате по закупке.".into()));
            }
            tx.execute(
                "INSERT INTO supplier_batch_payments(batch_id,amount) VALUES(?1,?2)",
                params![id, amount],
            )?;
        }
    }
    let owner = match kind {
        Kind::Customer => "customer",
        Kind::Supplier => "supplier",
    };
    tx.execute(
        "DELETE FROM settings WHERE key=?1",
        [format!("draft:close:v1:payment:{owner}:{id}")],
    )?;
    let history = payment_history(&tx, kind, id)?;
    tx.commit()?;
    Ok(Ok(history))
}

#[tauri::command]
pub async fn record_payment(
    app: AppHandle,
    kind: Kind,
    id: i64,
    amount: i64,
    method: String,
) -> Result<Vec<Payment>, String> {
    run(app, move |db| record(db, kind, id, amount, &method)).await?
}


fn void_entry(
    db: &Connection,
    kind: Kind,
    id: i64,
    payment_id: i64,
) -> rusqlite::Result<Result<Vec<Payment>, String>> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let sql = match kind {
        Kind::Customer => "UPDATE customer_payments SET voided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id=?1 AND order_id=?2 AND voided_at IS NULL",
        Kind::Supplier => "UPDATE supplier_batch_payments SET voided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id=?1 AND batch_id=?2 AND voided_at IS NULL",
    };
    if tx.execute(sql, params![payment_id, id])? != 1 {
        return Ok(Err("Платёж уже отменён или не найден. Откройте запись заново.".into()));
    }
    let history = payment_history(&tx, kind, id)?;
    tx.commit()?;
    Ok(Ok(history))
}

#[tauri::command]
pub async fn void_payment(
    app: AppHandle,
    kind: Kind,
    id: i64,
    payment_id: i64,
) -> Result<Vec<Payment>, String> {
    run(app, move |db| void_entry(db, kind, id, payment_id)).await?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentEntry {
    target_id: i64,
    amount: i64,
    method: String,
    paid_at: String,
    notes: Option<String>,
}

#[tauri::command]
pub async fn payment_statistics(
    app: AppHandle,
    start: String,
    end: String,
) -> Result<Vec<PaymentEntry>, String> {
    run(app,move|db|{
        let mut stmt=db.prepare("SELECT order_id,amount,method,paid_at,NULL FROM customer_payments WHERE voided_at IS NULL AND paid_at>=?1 AND paid_at<?2
            UNION ALL SELECT batch_id,amount,'supplier',paid_at,NULL FROM supplier_batch_payments WHERE voided_at IS NULL AND paid_at>=?1 AND paid_at<?2
            UNION ALL SELECT old_id,amount,'legacy_supplier',paid_at,notes FROM legacy_supplier_payments WHERE paid_at>=?1 AND paid_at<?2
            ORDER BY paid_at DESC")?;
        let rows=stmt.query_map(params![start,end],|r|Ok(PaymentEntry{target_id:r.get(0)?,amount:r.get(1)?,method:r.get(2)?,paid_at:r.get(3)?,notes:r.get(4)?}))?.collect();
        rows
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_payments_are_recorded_and_cannot_exceed_the_total() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute_batch("INSERT INTO clients(name,phone) VALUES('Клиент','+79000000000');
            INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
            INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
            INSERT INTO order_items(order_id,kind,name,default_price,price,quantity) VALUES(1,'custom','Работа',10000,10000,1);
            INSERT INTO special_order_products(name,name_key,price) VALUES('Товар','товар',200);
            INSERT INTO supplier_batches(status) VALUES('ordered');
            INSERT INTO supplier_batch_items(batch_id,source_id,source_order_id,supplier_product_id,name,quantity,cost)
              VALUES(1,-1,0,1,'Товар',2,5000);").unwrap();
        assert!(record(&db, Kind::Customer, 1, 3000, "card")
            .unwrap()
            .is_ok());
        let history = record(&db, Kind::Customer, 1, 7000, "cash").unwrap().unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].amount, 7000);
        assert_eq!(history[1].amount, 3000);
        assert!(record(&db, Kind::Customer, 1, 1, "cash").unwrap().is_err());
        assert!(record(&db, Kind::Supplier, 1, 4000, "supplier")
            .unwrap()
            .is_ok());
        assert!(record(&db, Kind::Supplier, 1, 6001, "supplier")
            .unwrap()
            .is_err());
        let totals:(i64,i64)=db.query_row("SELECT (SELECT sum(amount) FROM customer_payments),(SELECT sum(amount) FROM supplier_batch_payments)",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(totals, (10000, 4000));
        for (kind, amount, method) in [(Kind::Customer, 7000, "cash"), (Kind::Supplier, 4000, "supplier")] {
            let payment = payment_history(&db, kind, 1).unwrap().remove(0);
            assert!(void_entry(&db, kind, 2, payment.id).unwrap().is_err());
            let history = void_entry(&db, kind, 1, payment.id).unwrap().unwrap();
            assert!(history[0].voided_at.is_some());
            assert!(void_entry(&db, kind, 1, payment.id).unwrap().is_err());
            assert!(record(&db, kind, 1, amount, method).unwrap().is_ok());
        }
    }
}
