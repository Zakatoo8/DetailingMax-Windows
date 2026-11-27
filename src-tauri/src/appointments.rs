use crate::inventory::run;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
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
    starts_at: String,
    duration_minutes: i64,
    name: String,
    phone: String,
    plate: String,
    generation_id: String,
    order_id: Option<i64>,
    comment: String,
}

fn valid_phone(phone: &str) -> bool {
    phone.as_bytes().len() == 12
        && phone.starts_with("+79")
        && phone.as_bytes()[3..].iter().all(u8::is_ascii_digit)
}

#[tauri::command]
pub async fn list_appointments(
    app: AppHandle,
    start: String,
    end: String,
) -> Result<Vec<Appointment>, String> {
    run(app,move|db|{
        let mut statement=db.prepare("SELECT a.id,a.starts_at,a.duration_minutes,a.client_id,a.vehicle_id,a.order_id,a.comment,
          c.name,c.phone,v.plate,b.name,m.name,g.id FROM appointments a JOIN clients c ON c.id=a.client_id
          JOIN vehicles v ON v.id=a.vehicle_id JOIN vehicle_catalog g ON g.id=v.generation_id
          JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id
          WHERE a.starts_at<?2 AND julianday(a.starts_at)+a.duration_minutes/1440.0>julianday(?1) ORDER BY a.starts_at")?;
        let result=statement.query_map([start,end],|r|Ok(Appointment{id:r.get(0)?, starts_at:r.get(1)?, duration_minutes:r.get(2)?,
            client_id:r.get(3)?,vehicle_id:r.get(4)?,order_id:r.get(5)?,comment:r.get(6)?,name:r.get(7)?,phone:r.get(8)?,
            plate:r.get(9)?,brand:r.get(10)?,model:r.get(11)?,generation_id:r.get(12)?}))?.collect();
        result
    }).await
}

#[tauri::command]
pub async fn save_appointment(app: AppHandle, draft: Draft) -> Result<(), String> {
    if !valid_phone(&draft.phone)
        || !crate::new_order::valid_plate(&draft.plate)
        || draft.name.trim().is_empty()
        || draft.name.trim().chars().count() > 80
        || !(1..=1440).contains(&draft.duration_minutes)
    {
        return Err("Проверьте данные записи.".into());
    }
    run(app,move|db|{
        let tx=Transaction::new_unchecked(db,TransactionBehavior::Immediate)?;
        let valid:bool=tx.query_row("SELECT julianday(?1) IS NOT NULL AND EXISTS(SELECT 1 FROM vehicle_catalog WHERE kind='generation' AND id=?2)",
          params![draft.starts_at,draft.generation_id],|r|r.get(0))?;
        if !valid{return Ok(Err("Проверьте дату и поколение автомобиля.".into()));}
        tx.execute("INSERT INTO clients(name,phone) VALUES(?1,?2) ON CONFLICT(phone) DO NOTHING",params![draft.name.trim(),draft.phone])?;
        let client:i64=tx.query_row("SELECT id FROM clients WHERE phone=?1",[&draft.phone],|r|r.get(0))?;
        tx.execute("INSERT INTO vehicles(client_id,plate,generation_id) VALUES(?1,?2,?3) ON CONFLICT(plate) DO NOTHING",
          params![client,draft.plate,draft.generation_id])?;
        let (vehicle,generation):(i64,String)=tx.query_row("SELECT id,generation_id FROM vehicles WHERE plate=?1",[&draft.plate],|r|Ok((r.get(0)?,r.get(1)?)))?;
        if generation!=draft.generation_id{return Ok(Err("Этот госномер уже зарегистрирован за другим поколением.".into()));}
        if let Some(order)=draft.order_id {
            let matches:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM orders WHERE id=?1 AND client_id=?2 AND vehicle_id=?3)",[order,client,vehicle],|r|r.get(0))?;
            if !matches{return Ok(Err("Заказ относится к другому клиенту или автомобилю.".into()));}
        }
        if let Some(id)=draft.id{
            if tx.execute("UPDATE appointments SET starts_at=?1,duration_minutes=?2,client_id=?3,vehicle_id=?4,order_id=?5,comment=?6 WHERE id=?7",
                params![draft.starts_at,draft.duration_minutes,client,vehicle,draft.order_id,draft.comment,id])?==0{
                return Ok(Err("Запись больше не существует.".into()));
            }
        }else{
            tx.execute("INSERT INTO appointments(starts_at,duration_minutes,client_id,vehicle_id,order_id,comment) VALUES(?1,?2,?3,?4,?5,?6)",
                params![draft.starts_at,draft.duration_minutes,client,vehicle,draft.order_id,draft.comment])?;
        }
        tx.commit()?;Ok(Ok(()))
    }).await?
}

#[tauri::command]
pub async fn delete_appointment(app: AppHandle, id: i64) -> Result<(), String> {
    run(app, move |db| {
        db.execute("DELETE FROM appointments WHERE id=?1", [id])?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn update_client(
    app: AppHandle,
    id: i64,
    name: String,
    phone: String,
    notes: String,
) -> Result<(), String> {
    if !valid_phone(&phone) || name.trim().is_empty() || name.trim().chars().count() > 80 {
        return Err("Проверьте ФИО и телефон.".into());
    }
    run(app,move|db|{
      let tx=Transaction::new_unchecked(db,TransactionBehavior::Immediate)?;
      let duplicate:Option<i64>=tx.query_row("SELECT id FROM clients WHERE phone=?1 AND id<>?2",params![phone,id],|r|r.get(0)).optional()?;
      if duplicate.is_some(){return Ok(Err("Этот телефон уже используется другим клиентом.".into()));}
      if tx.execute("UPDATE clients SET name=?1,phone=?2,notes=?3,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?4",
          params![name.trim(),phone,notes,id])?==0{return Ok(Err("Клиент не найден.".into()));}
      tx.commit()?;Ok(Ok(()))
    }).await?
}

#[tauri::command]
pub async fn delete_client(app: AppHandle, id: i64) -> Result<(), String> {
    run(app,move|db|{
        let tx=Transaction::new_unchecked(db,TransactionBehavior::Immediate)?;
        let used:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM orders o JOIN vehicles v ON v.id=o.vehicle_id WHERE o.client_id=?1 OR v.client_id=?1)",[id],|r|r.get(0))?;
        if used{return Ok(Err("Клиент или его автомобиль используется в заказе.".into()));}
        tx.execute("DELETE FROM appointments WHERE client_id=?1 OR vehicle_id IN (SELECT id FROM vehicles WHERE client_id=?1)",[id])?;
        tx.execute("DELETE FROM vehicles WHERE client_id=?1",[id])?;
        tx.execute("DELETE FROM clients WHERE id=?1",[id])?;
        tx.commit()?;Ok(Ok(()))
    }).await?
}
