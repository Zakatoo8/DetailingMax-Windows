use crate::inventory::run;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use tauri::AppHandle;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientDraft {
    id: Option<i64>,
    name: String,
    phone: String,
    notes: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VehicleDraft {
    id: Option<i64>,
    client_id: i64,
    generation_id: String,
    plate: Option<String>,
    notes: String,
}

fn valid_phone(phone: &str) -> bool {
    phone.len() == 12
        && phone.starts_with("+79")
        && phone.as_bytes()[3..].iter().all(u8::is_ascii_digit)
}

fn valid_text(name: &str, notes: &str) -> bool {
    !name.trim().is_empty() && name.trim().chars().count() <= 80 && notes.chars().count() <= 4000
}

fn save_client_record(
    db: &Connection,
    draft: ClientDraft,
) -> rusqlite::Result<Result<i64, String>> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let duplicate: Option<(i64, bool)> = tx
        .query_row(
            "SELECT id,archived FROM clients WHERE phone=?1 AND id<>coalesce(?2,-1)",
            params![draft.phone, draft.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some((_, archived)) = duplicate {
        return Ok(Err(if archived {
            "Этот телефон принадлежит клиенту в архиве. Восстановите его карточку.".into()
        } else {
            "Этот телефон уже используется другим клиентом.".into()
        }));
    }
    let id = if let Some(id) = draft.id {
        if tx.execute(
            "UPDATE clients SET name=?1,phone=?2,notes=?3,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?4",
            params![draft.name.trim(), draft.phone, draft.notes, id],
        )? == 0
        {
            return Ok(Err("Клиент не найден.".into()));
        }
        id
    } else {
        tx.execute(
            "INSERT INTO clients(name,phone,notes) VALUES(?1,?2,?3)",
            params![draft.name.trim(), draft.phone, draft.notes],
        )?;
        tx.last_insert_rowid()
    };
    tx.commit()?;
    Ok(Ok(id))
}

fn save_vehicle_record(
    db: &Connection,
    draft: VehicleDraft,
) -> rusqlite::Result<Result<i64, String>> {
    let invalid_plate = draft
        .plate
        .as_deref()
        .map_or(draft.id.is_none(), |plate| !crate::new_order::valid_plate(plate));
    if invalid_plate || draft.notes.chars().count() > 4000 {
        return Ok(Err("Проверьте госномер и заметки автомобиля.".into()));
    }
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let valid_owner: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM clients WHERE id=?1 AND archived=0)",
        [draft.client_id],
        |row| row.get(0),
    )?;
    let valid_generation: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM vehicle_catalog WHERE id=?1 AND kind='generation')",
        [&draft.generation_id],
        |row| row.get(0),
    )?;
    if !valid_owner || !valid_generation {
        return Ok(Err("Проверьте владельца и поколение автомобиля.".into()));
    }
    let duplicate: Option<(i64, bool)> = tx
        .query_row(
            "SELECT id,archived FROM vehicles WHERE plate=?1 AND id<>coalesce(?2,-1)",
            params![draft.plate, draft.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some((_, archived)) = duplicate {
        return Ok(Err(if archived {
            "Этот госномер принадлежит автомобилю в архиве. Восстановите его карточку.".into()
        } else {
            "Этот госномер уже используется другим автомобилем.".into()
        }));
    }
    let id =
        if let Some(id) = draft.id {
            if tx.execute(
            "UPDATE vehicles SET generation_id=?1,plate=coalesce(?2,plate),notes=?3,
             legacy_plate=CASE WHEN ?2 IS NULL THEN legacy_plate END WHERE id=?4 AND client_id=?5",
            params![draft.generation_id, draft.plate, draft.notes, id, draft.client_id],
        )? == 0
        {
            return Ok(Err("Автомобиль не найден.".into()));
        }
            id
        } else {
            tx.execute(
                "INSERT INTO vehicles(client_id,generation_id,plate,notes) VALUES(?1,?2,?3,?4)",
                params![
                    draft.client_id,
                    draft.generation_id,
                    draft.plate,
                    draft.notes
                ],
            )?;
            tx.last_insert_rowid()
        };
    tx.commit()?;
    Ok(Ok(id))
}

fn dispose_client_record(db: &Connection, id: i64) -> rusqlite::Result<Result<String, String>> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM clients WHERE id=?1)",
        [id],
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(Err("Клиент не найден.".into()));
    }
    let history: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM orders WHERE client_id=?1 OR vehicle_id IN (SELECT id FROM vehicles WHERE client_id=?1))
             OR EXISTS(SELECT 1 FROM appointments WHERE client_id=?1 OR vehicle_id IN (SELECT id FROM vehicles WHERE client_id=?1))",
        [id],
        |row| row.get(0),
    )?;
    let outcome = if history {
        tx.execute("UPDATE clients SET archived=1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1", [id])?;
        tx.execute("UPDATE vehicles SET archived=1 WHERE client_id=?1", [id])?;
        "archived"
    } else {
        tx.execute("DELETE FROM vehicles WHERE client_id=?1", [id])?;
        tx.execute("DELETE FROM clients WHERE id=?1", [id])?;
        "deleted"
    };
    tx.commit()?;
    Ok(Ok(outcome.into()))
}

fn dispose_vehicle_record(db: &Connection, id: i64) -> rusqlite::Result<Result<String, String>> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM vehicles WHERE id=?1)",
        [id],
        |row| row.get(0),
    )?;
    if !exists {
        return Ok(Err("Автомобиль не найден.".into()));
    }
    let history: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM orders WHERE vehicle_id=?1) OR EXISTS(SELECT 1 FROM appointments WHERE vehicle_id=?1)",
        [id],
        |row| row.get(0),
    )?;
    let outcome = if history {
        tx.execute("UPDATE vehicles SET archived=1 WHERE id=?1", [id])?;
        "archived"
    } else {
        tx.execute("DELETE FROM vehicles WHERE id=?1", [id])?;
        "deleted"
    };
    tx.commit()?;
    Ok(Ok(outcome.into()))
}

#[tauri::command]
pub async fn save_client(app: AppHandle, draft: ClientDraft) -> Result<i64, String> {
    if !valid_phone(&draft.phone) || !valid_text(&draft.name, &draft.notes) {
        return Err("Проверьте ФИО, телефон и заметки.".into());
    }
    run(app, move |db| save_client_record(db, draft)).await?
}

#[tauri::command]
pub async fn save_vehicle(app: AppHandle, draft: VehicleDraft) -> Result<i64, String> {
    run(app, move |db| save_vehicle_record(db, draft)).await?
}

#[tauri::command]
pub async fn dispose_client(app: AppHandle, id: i64) -> Result<String, String> {
    run(app, move |db| dispose_client_record(db, id)).await?
}

#[tauri::command]
pub async fn dispose_vehicle(app: AppHandle, id: i64) -> Result<String, String> {
    run(app, move |db| dispose_vehicle_record(db, id)).await?
}

#[tauri::command]
pub async fn restore_client(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, move |db| {
        let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
        tx.execute("UPDATE clients SET archived=0,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1", [id])?;
        tx.execute("UPDATE vehicles SET archived=0 WHERE client_id=?1", [id])?;
        tx.commit()
    })
    .await
}

#[tauri::command]
pub async fn restore_vehicle(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, move |db| {
        db.execute(
            "UPDATE vehicles SET archived=0 WHERE id=?1 AND EXISTS(SELECT 1 FROM clients c WHERE c.id=vehicles.client_id AND c.archived=0)",
            [id],
        )?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn database() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        db
    }

    fn client(id: Option<i64>, phone: &str) -> ClientDraft {
        ClientDraft {
            id,
            name: "Иван Петров".into(),
            phone: phone.into(),
            notes: "Заметка".into(),
        }
    }

    fn vehicle(id: Option<i64>, client_id: i64, plate: &str) -> VehicleDraft {
        VehicleDraft {
            id,
            client_id,
            generation_id: "lada/2114/I-2001".into(),
            plate: Some(plate.into()),
            notes: "Кузов".into(),
        }
    }

    #[test]
    fn creates_updates_and_rejects_duplicate_directory_records() {
        let db = database();
        let first = save_client_record(&db, client(None, "+79000000000"))
            .unwrap()
            .unwrap();
        assert_eq!(first, 1);
        assert!(save_client_record(&db, client(None, "+79000000000"))
            .unwrap()
            .is_err());
        let car = save_vehicle_record(&db, vehicle(None, first, "А111АА77"))
            .unwrap()
            .unwrap();
        assert_eq!(car, 1);
        assert!(save_vehicle_record(&db, vehicle(None, first, "А111АА77"))
            .unwrap()
            .is_err());
        let mut changed = client(Some(first), "+79000000001");
        changed.name = "Пётр Иванов".into();
        save_client_record(&db, changed).unwrap().unwrap();
        let saved: (String, String) = db
            .query_row("SELECT name,phone FROM clients WHERE id=1", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!(saved, ("Пётр Иванов".into(), "+79000000001".into()));
    }

    #[test]
    fn saves_confirmed_generation_without_replacing_imported_plate() {
        let db = database();
        let owner = save_client_record(&db, client(None, "+79000000000")).unwrap().unwrap();
        db.execute(
            "INSERT INTO vehicles(client_id,generation_id,plate,legacy_plate)
             VALUES(?1,'lada/2114/I-2001','legacy:fixture:1','Без номера')",
            [owner],
        ).unwrap();
        let mut draft = vehicle(Some(1), owner, "");
        draft.generation_id = "bmw/3-series/E46-1997".into();
        draft.plate = None;
        assert_eq!(save_vehicle_record(&db, draft).unwrap().unwrap(), 1);
        let actual: (String, String, String) = db.query_row(
            "SELECT generation_id,plate,legacy_plate FROM vehicles WHERE id=1",
            [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).unwrap();
        assert_eq!(actual, ("bmw/3-series/E46-1997".into(), "legacy:fixture:1".into(), "Без номера".into()));
    }

    #[test]
    fn deletes_empty_records_but_archives_history() {
        let db = database();
        let empty = save_client_record(&db, client(None, "+79000000000"))
            .unwrap()
            .unwrap();
        assert_eq!(
            dispose_client_record(&db, empty).unwrap().unwrap(),
            "deleted"
        );
        let owner = save_client_record(&db, client(None, "+79000000001"))
            .unwrap()
            .unwrap();
        let car = save_vehicle_record(&db, vehicle(None, owner, "А111АА77"))
            .unwrap()
            .unwrap();
        db.execute(
            "INSERT INTO orders(client_id,vehicle_id) VALUES(?1,?2)",
            [owner, car],
        )
        .unwrap();
        assert_eq!(
            dispose_vehicle_record(&db, car).unwrap().unwrap(),
            "archived"
        );
        assert_eq!(
            dispose_client_record(&db, owner).unwrap().unwrap(),
            "archived"
        );
        let state: (bool, bool) = db.query_row("SELECT c.archived,v.archived FROM clients c JOIN vehicles v ON v.client_id=c.id WHERE c.id=?1", [owner], |row| Ok((row.get(0)?,row.get(1)?))).unwrap();
        assert_eq!(state, (true, true));
    }
}
