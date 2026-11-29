use crate::inventory::run;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Serialize, Deserialize)]
pub struct Resource {
    id: Option<i64>,
    kind: String,
    name: String,
    archived: bool,
}

#[tauri::command]
pub async fn list_work_resources(app: AppHandle) -> Result<Vec<Resource>, String> {
    run(app, |db| {
        let mut query = db.prepare(
            "SELECT id,kind,name,archived FROM work_resources ORDER BY archived,kind,name",
        )?;
        let rows = query
            .query_map([], |r| {
                Ok(Resource {
                    id: Some(r.get(0)?),
                    kind: r.get(1)?,
                    name: r.get(2)?,
                    archived: r.get(3)?,
                })
            })?
            .collect();
        rows
    })
    .await
}

#[tauri::command]
pub async fn save_work_resource(app: AppHandle, draft: Resource) -> Result<(), String> {
    if !matches!(draft.kind.as_str(), "bay" | "worker")
        || draft.name.trim().is_empty()
        || draft.name.trim().chars().count() > 80
    {
        return Err("Введите название до 80 символов.".into());
    }
    run(app, move |db| {
        let duplicate = db.query_row("SELECT id FROM work_resources WHERE kind=?1 AND lower(trim(name))=lower(trim(?2)) AND id!=coalesce(?3,-1)", params![draft.kind,draft.name,draft.id], |r| r.get::<_,i64>(0)).optional()?;
        if duplicate.is_some() { return Ok(Err("Такое название уже существует.".to_owned())); }
        if let Some(id) = draft.id {
            if db.execute("UPDATE work_resources SET name=?1,archived=?2 WHERE id=?3 AND kind=?4", params![draft.name.trim(),draft.archived,id,draft.kind])? == 0 {return Ok(Err("Запись не найдена.".to_owned()));}
        } else {
            db.execute("INSERT INTO work_resources(kind,name,archived) VALUES(?1,?2,?3)",params![draft.kind,draft.name.trim(),draft.archived])?;
        }
        Ok(Ok(()))
    }).await?
}
