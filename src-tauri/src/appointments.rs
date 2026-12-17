use crate::inventory::run;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Appointment {
    id: i64,
    starts_at: String,
    duration_minutes: i64,
    client_id: i64,
    vehicle_id: i64,
    order_id: Option<i64>,
    comment: String,
    bay_id: Option<i64>,
    worker_id: Option<i64>,
    name: String,
    phone: String,
    plate: String,
    brand: String,
    model: String,
    generation_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    id: Option<i64>,
    #[serde(default)]
    allow_overlap: bool,
    #[serde(default)]
    create_order: bool,
    starts_at: String,
    duration_minutes: i64,
    name: String,
    phone: String,
    plate: String,
    generation_id: String,
    order_id: Option<i64>,
    comment: String,
    bay_id: Option<i64>,
    worker_id: Option<i64>,
}

fn valid_phone(phone: &str) -> bool {
    phone.len() == 12
        && phone.starts_with("+79")
        && phone.as_bytes()[3..].iter().all(u8::is_ascii_digit)
}

#[tauri::command]
pub async fn list_appointments(
    app: AppHandle,
    start: String,
    end: String,
    order_id: Option<i64>,
) -> Result<Vec<Appointment>, String> {
    run(app,move|db|{
        let mut statement=db.prepare("SELECT a.id,a.starts_at,a.duration_minutes,a.client_id,a.vehicle_id,a.order_id,a.comment,
          c.name,c.phone,coalesce(v.legacy_plate,v.plate),b.name,m.name,g.id,a.bay_id,a.worker_id FROM appointments a JOIN clients c ON c.id=a.client_id
          JOIN vehicles v ON v.id=a.vehicle_id JOIN vehicle_catalog g ON g.id=v.generation_id
          JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id
          WHERE (?3 IS NOT NULL AND a.order_id=?3) OR (?3 IS NULL AND a.starts_at<?2 AND julianday(a.starts_at)+a.duration_minutes/1440.0>julianday(?1)) ORDER BY a.starts_at")?;
        let result=statement.query_map(params![start,end,order_id],|r|Ok(Appointment{id:r.get(0)?, starts_at:r.get(1)?, duration_minutes:r.get(2)?,
            client_id:r.get(3)?,vehicle_id:r.get(4)?,order_id:r.get(5)?,comment:r.get(6)?,name:r.get(7)?,phone:r.get(8)?,
            plate:r.get(9)?,brand:r.get(10)?,model:r.get(11)?,generation_id:r.get(12)?,bay_id:r.get(13)?,worker_id:r.get(14)?}))?.collect();
        result
    }).await
}

#[tauri::command]
pub async fn save_appointment(app: AppHandle, draft: Draft) -> Result<(), String> {
    run(app, move |db| save_record(db, draft)).await?
}

fn save_record(db: &Connection, mut draft: Draft) -> rusqlite::Result<Result<(), String>> {
    if !valid_phone(&draft.phone)
        || !crate::new_order::valid_plate(&draft.plate)
        || draft.name.trim().is_empty()
        || draft.name.trim().chars().count() > 80
        || !(1..=1440).contains(&draft.duration_minutes)
    {
        return Ok(Err("Проверьте данные записи.".into()));
    }
    let Ok(start) = chrono::DateTime::parse_from_rfc3339(&draft.starts_at) else {
        return Ok(Err("Укажите точную дату и время записи.".into()));
    };
    draft.starts_at = start
        .to_utc()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let valid:bool=tx.query_row("SELECT julianday(?1) IS NOT NULL AND EXISTS(SELECT 1 FROM vehicle_catalog WHERE kind='generation' AND id=?2)",
          params![draft.starts_at,draft.generation_id],|r|r.get(0))?;
    if !valid {
        return Ok(Err("Проверьте дату и поколение автомобиля.".into()));
    }
    for (resource, kind) in [(draft.bay_id, "bay"), (draft.worker_id, "worker")] {
        if let Some(id) = resource {
            let valid:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM work_resources WHERE id=?1 AND kind=?2 AND (archived=0 OR EXISTS(SELECT 1 FROM appointments WHERE id=?3 AND (bay_id=?1 OR worker_id=?1))))",params![id,kind,draft.id],|r|r.get(0))?;
            if !valid {
                return Ok(Err(
                    "Рабочее место или сотрудник недоступны. Обновите справочник.".into(),
                ));
            }
        }
    }
    if !draft.allow_overlap {
        let conflict:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM appointments WHERE id!=coalesce(?1,-1) AND bay_id=?2 AND julianday(starts_at)<julianday(?3)+?4/1440.0 AND julianday(starts_at)+duration_minutes/1440.0>julianday(?3))",params![draft.id,draft.bay_id,draft.starts_at,draft.duration_minutes],|r|r.get(0))?;
        if conflict {
            return Ok(Err("На выбранном рабочем месте уже есть запись. Подтвердите пересечение и повторите сохранение.".into()));
        }
    }
    tx.execute(
        "INSERT INTO clients(name,phone) VALUES(?1,?2) ON CONFLICT(phone) DO NOTHING",
        params![draft.name.trim(), draft.phone],
    )?;
    let client: i64 = tx.query_row(
        "SELECT id FROM clients WHERE phone=?1",
        [&draft.phone],
        |r| r.get(0),
    )?;
    tx.execute(
        "UPDATE clients SET archived=0,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1",
        [client],
    )?;
    tx.execute("INSERT INTO vehicles(client_id,plate,generation_id) VALUES(?1,?2,?3) ON CONFLICT(plate) DO NOTHING",
          params![client,draft.plate,draft.generation_id])?;
    let (vehicle, generation, owner): (i64, String, i64) = tx.query_row(
        "SELECT id,generation_id,client_id FROM vehicles WHERE plate=?1",
        [&draft.plate],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if generation != draft.generation_id || owner != client {
        return Ok(Err(
            "Этот госномер уже зарегистрирован за другим владельцем или поколением.".into(),
        ));
    }
    tx.execute("UPDATE vehicles SET archived=0 WHERE id=?1", [vehicle])?;
    if draft.id.is_none() {
        let duplicate: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM appointments WHERE vehicle_id=?1
             AND julianday(starts_at)=julianday(?2) AND duration_minutes=?3 AND bay_id IS ?4)",
            params![
                vehicle,
                draft.starts_at,
                draft.duration_minutes,
                draft.bay_id
            ],
            |r| r.get(0),
        )?;
        if duplicate {
            return Ok(Err("Для этого автомобиля уже есть такая запись.".into()));
        }
    }
    if draft.create_order && draft.order_id.is_none() {
        tx.execute(
            "INSERT INTO orders(id,client_id,vehicle_id,status) SELECT max(coalesce((SELECT max(id) FROM orders),0),coalesce((SELECT max(order_id) FROM order_deletions),0))+1,?1,?2,'planned'",
            params![client, vehicle],
        )?;
        draft.order_id = Some(tx.last_insert_rowid());
        tx.execute("INSERT INTO order_changes(order_id,actor,kind,new_value) VALUES(?1,coalesce((SELECT value FROM settings WHERE key='user_name'),'Владелец'),'status','planned')",params![draft.order_id])?;
    }
    if let Some(order) = draft.order_id {
        let matches: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM orders WHERE id=?1 AND client_id=?2 AND vehicle_id=?3)",
            [order, client, vehicle],
            |r| r.get(0),
        )?;
        if !matches {
            return Ok(Err(
                "Заказ относится к другому клиенту или автомобилю.".into()
            ));
        }
    }
    let before: Option<String> = if let Some(id) = draft.id {
        tx.query_row("SELECT json_object('startsAt',starts_at,'durationMinutes',duration_minutes,'bayId',bay_id,'workerId',worker_id,'orderId',order_id) FROM appointments WHERE id=?1",[id],|r|r.get(0)).optional()?
    } else {
        None
    };
    if let Some(id) = draft.id {
        if tx.execute("UPDATE appointments SET starts_at=?1,duration_minutes=?2,client_id=?3,vehicle_id=?4,order_id=?5,comment=?6 WHERE id=?7",
                params![draft.starts_at,draft.duration_minutes,client,vehicle,draft.order_id,draft.comment,id])?==0{
                return Ok(Err("Запись больше не существует.".into()));
            }
    } else {
        tx.execute("INSERT INTO appointments(starts_at,duration_minutes,client_id,vehicle_id,order_id,comment) VALUES(?1,?2,?3,?4,?5,?6)",
                params![draft.starts_at,draft.duration_minutes,client,vehicle,draft.order_id,draft.comment])?;
    }
    let id = draft.id.unwrap_or_else(|| tx.last_insert_rowid());
    tx.execute(
        "UPDATE appointments SET bay_id=?1,worker_id=?2 WHERE id=?3",
        params![draft.bay_id, draft.worker_id, id],
    )?;
    let after:String=tx.query_row("SELECT json_object('startsAt',starts_at,'durationMinutes',duration_minutes,'bayId',bay_id,'workerId',worker_id,'orderId',order_id) FROM appointments WHERE id=?1",[id],|r|r.get(0))?;
    if before.as_ref() != Some(&after) {
        tx.execute("INSERT INTO appointment_changes(appointment_id,order_id,actor,previous_value,new_value) VALUES(?1,?2,coalesce((SELECT value FROM settings WHERE key='user_name'),'Владелец'),?3,?4)",params![id,draft.order_id,before,after])?;
    }
    tx.commit()?;
    Ok(Ok(()))
}

#[tauri::command]
pub async fn delete_appointment(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, move |db| {
        db.execute("DELETE FROM appointments WHERE id=?1", [id])?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn draft(start: &str, bay: Option<i64>, allow: bool) -> Draft {
        Draft {
            id: None,
            allow_overlap: allow,
            create_order: false,
            starts_at: start.into(),
            duration_minutes: 60,
            name: "Клиент".into(),
            phone: "+79000000000".into(),
            plate: "А111АА77".into(),
            generation_id: "lada/2114/I-2001".into(),
            order_id: None,
            comment: String::new(),
            bay_id: bay,
            worker_id: None,
        }
    }
    #[test]
    fn collisions_use_bay_and_half_open_intervals_and_reject_without_writes() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db.execute_batch("INSERT INTO work_resources(kind,name) VALUES('bay','Пост 1'),('bay','Пост 2'),('worker','Мастер');").unwrap();
        let mut first = draft("2026-11-29T09:00:00.000Z", Some(1), false);
        first.create_order = true;
        assert!(save_record(&db, draft("now", None, false))
            .unwrap()
            .is_err());
        save_record(&db, first).unwrap().unwrap();
        let mut retry = draft("2026-11-29T12:00:00+03:00", Some(1), true);
        retry.create_order = true;
        assert!(save_record(&db, retry).unwrap().is_err());
        let orders: i64 = db
            .query_row("SELECT count(*) FROM orders", [], |r| r.get(0))
            .unwrap();
        assert_eq!(orders, 1);
        assert!(
            save_record(&db, draft("2026-11-29T09:30:00.000Z", Some(1), false))
                .unwrap()
                .is_err()
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM appointments", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        save_record(&db, draft("2026-11-29T10:00:00.000Z", Some(1), false))
            .unwrap()
            .unwrap();
        save_record(&db, draft("2026-11-29T09:30:00.000Z", Some(2), false))
            .unwrap()
            .unwrap();
        save_record(&db, draft("2026-11-29T09:30:00.000Z", Some(1), true))
            .unwrap()
            .unwrap();
        assert!(
            save_record(&db, draft("2026-11-29T12:00:00.000Z", Some(3), false))
                .unwrap()
                .is_err()
        );
        let linked: String = db
            .query_row(
                "SELECT o.status FROM appointments a JOIN orders o ON o.id=a.order_id WHERE a.id=1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(linked, "planned");
        db.execute("UPDATE work_resources SET archived=1 WHERE id=2", [])
            .unwrap();
        assert!(
            save_record(&db, draft("2026-11-29T12:00:00.000Z", Some(2), false))
                .unwrap()
                .is_err()
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM appointment_changes", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            4
        );
    }
}
