use crate::inventory::run;
use rusqlite::{
    functions::FunctionFlags, params, OptionalExtension, Transaction, TransactionBehavior,
};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

pub fn search_key(value: &str) -> String {
    value
        .chars()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .map(|c| if c == 'ё' { 'е' } else { c })
        .collect()
}
fn keys(value: &str) -> Vec<String> {
    let en: Vec<_> = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`".chars().collect();
    let ru: Vec<_> = "йцукенгшщзхъфывапролджэячсмитьбюё".chars().collect();
    let text = value.to_lowercase();
    let convert = |from: &[char], to: &[char]| {
        text.chars()
            .map(|c| {
                from.iter()
                    .position(|n| *n == c)
                    .map_or(c, |index| to[index])
            })
            .collect::<String>()
    };
    vec![
        search_key(value),
        search_key(&convert(&en, &ru)),
        search_key(&convert(&ru, &en)),
    ]
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogDraft {
    parent_id: Option<String>,
    name: String,
    year_from: Option<i64>,
    year_to: Option<i64>,
}

fn duplicate(name: &str, aliases: &str, query: &[String]) -> bool {
    let aliases = serde_json::from_str::<Vec<String>>(aliases).unwrap_or_default();
    std::iter::once(name)
        .chain(aliases.iter().map(String::as_str))
        .any(|name| {
            keys(name)
                .iter()
                .any(|key| !key.is_empty() && query.contains(key))
        })
}

#[tauri::command]
pub async fn add_catalog_entry(app: AppHandle, draft: CatalogDraft) -> Result<(), String> {
    let name = draft.name.trim().to_owned();
    let query = keys(&name);
    if name.chars().count() > 80 || query[0].is_empty() {
        return Err("Введите название до 80 символов.".into());
    }
    run(app,move|db|{
        let tx=Transaction::new_unchecked(db,TransactionBehavior::Immediate)?;
        let kind=if let Some(parent)=&draft.parent_id{
            match tx.query_row("SELECT kind FROM vehicle_catalog WHERE id=?1",[parent],|r|r.get::<_,String>(0)).optional()?.as_deref(){
                Some("brand")=>"model",Some("model")=>"generation",_=>return Ok(Err("Выберите марку или модель.".into()))
            }
        }else{"brand"};
        if kind=="generation"&&(!draft.year_from.is_some_and(|year|(1886..=2199).contains(&year))
            ||draft.year_to.is_some_and(|year|year<draft.year_from.unwrap_or(1886)||year>2199)){
            return Ok(Err("Проверьте годы выпуска.".into()));
        }
        {
            let mut entries=tx.prepare("SELECT name,aliases,year_from,year_to FROM vehicle_catalog WHERE parent_id IS ?1")?;
            let mut rows=entries.query([&draft.parent_id])?;
            while let Some(row)=rows.next()? {
                let old:String=row.get(0)?;
                let same_period=kind!="generation"||(row.get::<_,Option<i64>>(2)?==draft.year_from&&row.get::<_,Option<i64>>(3)?==draft.year_to);
                if same_period&&duplicate(&old,&row.get::<_,String>(1)?,&query){return Ok(Err(format!("Уже есть: {old}")));}
            }
        }
        let suffix:String=tx.query_row("SELECT 'custom-'||lower(hex(randomblob(8)))",[],|r|r.get(0))?;
        let id=draft.parent_id.as_ref().map_or(suffix.clone(),|parent|format!("{parent}/{suffix}"));
        tx.execute("INSERT INTO vehicle_catalog(id,parent_id,kind,name,year_from,year_to) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id,draft.parent_id,kind,name,draft.year_from,draft.year_to])?;
        tx.commit()?;Ok(Ok(()))
    }).await?
}

#[tauri::command]
pub async fn delete_catalog_entry(app: AppHandle, id: String) -> Result<(), String> {
    run(app,move|db|{
        let tx=Transaction::new_unchecked(db,TransactionBehavior::Immediate)?;
        let used:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM vehicles WHERE generation_id=?1) OR EXISTS(SELECT 1 FROM vehicle_catalog WHERE parent_id=?1)",[&id],|r|r.get(0))?;
        if used{return Ok(Err("Позиция используется автомобилем или содержит дочерние записи.".into()));}
        tx.execute("DELETE FROM vehicle_catalog WHERE id=?1",[id])?;tx.commit()?;Ok(Ok(()))
    }).await?
}

#[derive(Serialize)]
pub struct Hit {
    kind: String,
    id: i64,
    name: String,
    detail: String,
}

#[tauri::command]
pub async fn global_search(app: AppHandle, query: String) -> Result<Vec<Hit>, String> {
    let variants = keys(&query);
    if variants[0].is_empty() {
        return Ok(vec![]);
    }
    let plate: String = query
        .to_uppercase()
        .chars()
        .map(|c| {
            "ABEKMHOPCTYX"
                .find(c)
                .and_then(|i| "АВЕКМНОРСТУХ".chars().nth(i))
                .unwrap_or(c)
        })
        .collect();
    run(app,move|db|{
        db.create_scalar_function("dm_key",1,FunctionFlags::SQLITE_UTF8|FunctionFlags::SQLITE_DETERMINISTIC,|ctx|
            Ok(search_key(&ctx.get::<String>(0)?)))?;
        let mut result=vec![];
        let queries=[
          ("client","SELECT DISTINCT c.id,c.name,c.phone FROM clients c LEFT JOIN vehicles v ON v.client_id=c.id AND v.archived=0
              WHERE c.archived=0 AND (instr(dm_key(c.name),?1)>0 OR instr(dm_key(c.name),?2)>0 OR instr(dm_key(c.name),?3)>0
                  OR instr(dm_key(c.phone),?1)>0 OR instr(dm_key(coalesce(v.legacy_plate,v.plate,'')),?4)>0) LIMIT 12"),
          ("order","SELECT o.id,b.name||' '||m.name,coalesce(v.legacy_plate,v.plate) FROM orders o JOIN vehicles v ON v.id=o.vehicle_id
              JOIN vehicle_catalog g ON g.id=v.generation_id JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id
              WHERE instr(dm_key(coalesce(v.legacy_plate,v.plate)),?4)>0 OR instr(dm_key(b.name||m.name),?1)>0
                  OR instr(dm_key(b.name||m.name),?2)>0 OR instr(dm_key(b.name||m.name),?3)>0 ORDER BY o.id DESC LIMIT 12"),
          ("stock","SELECT id,name,category FROM products WHERE archived=0 AND
              (instr(dm_key(name),?1)>0 OR instr(dm_key(name),?2)>0 OR instr(dm_key(name),?3)>0 OR instr(dm_key(name),?4)>0) LIMIT 12"),
          ("special","SELECT id,name,coalesce(sku,nullif(section,''),category) FROM special_order_products WHERE available=1
              AND price_list_id=coalesce((SELECT id FROM price_lists WHERE is_current=1),0) AND
              (instr(dm_key(name),?1)>0 OR instr(dm_key(name),?2)>0 OR instr(dm_key(name),?3)>0 OR instr(dm_key(coalesce(sku,'')),?4)>0) LIMIT 12"),
          ("service","SELECT id,name,category FROM services WHERE archived=0 AND
              (instr(dm_key(name),?1)>0 OR instr(dm_key(name),?2)>0 OR instr(dm_key(name),?3)>0 OR instr(dm_key(name),?4)>0) LIMIT 12"),
        ];
        let plate=search_key(&plate);
        let first=variants[0].as_str();
        let second=if variants[1].is_empty(){first}else{variants[1].as_str()};
        let third=if variants[2].is_empty(){first}else{variants[2].as_str()};
        let plate=if plate.is_empty(){first}else{plate.as_str()};
        for (kind,sql) in queries{
            let mut stmt=db.prepare(sql)?;
            for row in stmt.query_map(params![first,second,third,plate],|r|Ok(Hit{kind:kind.into(),id:r.get(0)?,name:r.get(1)?,detail:r.get(2)?}))?{
                result.push(row?);
            }
        }
        Ok(result)
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn detects_brand_aliases_and_other_keyboard_layout() {
        assert!(duplicate("LADA", r#"["лада","ваз"]"#, &keys("ВАЗ")));
        assert!(duplicate("LADA", r#"["лада","ваз"]"#, &keys("KFLF")));
        assert!(duplicate("BMW", r#"["бмв"]"#, &keys("bmw")));
        assert!(!duplicate("LADA", r#"["лада","ваз"]"#, &keys("Land Rover")));
    }
}
