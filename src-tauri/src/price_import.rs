use crate::inventory::run;
use crate::supplier_store::{active_items, compare, open_list, prune, replacement_date};
use calamine::{open_workbook_auto_from_rs, Reader};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, io::Cursor};
use tauri::AppHandle;

type Rows = Vec<Vec<String>>;
#[derive(Serialize, Deserialize, Clone, Default)]
struct Mapping {
    name: Option<usize>,
    sku: Option<usize>,
    price: Option<usize>,
    availability: Option<usize>,
    category: Option<usize>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Profile {
    sheet: String,
    header: usize,
    mapping: Mapping,
}
#[derive(Serialize)]
pub struct Preview {
    sheets: Vec<String>,
    profile: Profile,
    headers: Vec<String>,
    rows: Rows,
    date: String,
}
#[derive(Serialize, Default)]
pub struct Report {
    added: usize,
    updated: usize,
    removed: usize,
    skipped: Vec<String>,
}

pub(crate) fn read_file(
    bytes: Vec<u8>,
    filename: &str,
    sheet: Option<&str>,
) -> Result<(Vec<String>, String, Rows), String> {
    if bytes.len() > 32 * 1024 * 1024 {
        return Err("Размер файла превышает 32 МБ.".into());
    }
    let extension = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if extension == "csv" {
        let contents = String::from_utf8(bytes).map_err(|_| "Сохраните CSV в кодировке UTF-8.")?;
        let contents = contents.trim_start_matches('\u{feff}');
        let header = contents.lines().take(10).collect::<Vec<_>>().join("\n");
        let delimiter = b";\t,"
            .iter()
            .copied()
            .max_by_key(|d| {
                header
                    .lines()
                    .map(|line| line.bytes().filter(|c| *c == *d).count())
                    .max()
                    .unwrap_or(0)
            })
            .unwrap_or(b',');
        let rows = csv::ReaderBuilder::new()
            .has_headers(false)
            .flexible(true)
            .delimiter(delimiter)
            .from_reader(contents.as_bytes())
            .records()
            .map(|row| row.map(|row| row.iter().map(str::to_owned).collect()))
            .collect::<Result<Rows, _>>()
            .map_err(|e| format!("Ошибка чтения CSV: {e}"))?;
        return Ok((vec!["CSV".into()], "CSV".into(), rows));
    }
    if !matches!(extension.as_str(), "xls" | "xlsx") {
        return Err("Поддерживаются XLSX, XLS и CSV.".into());
    }
    let mut book =
        open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(|_| "Не удалось открыть Excel.")?;
    let names = book.sheet_names();
    let title = sheet
        .filter(|s| names.iter().any(|n| n == s))
        .or_else(|| names.first().map(String::as_str))
        .ok_or("В книге нет листов.")?
        .to_owned();
    let range = book
        .worksheet_range(&title)
        .map_err(|_| "Не удалось прочитать лист.")?;
    let mut rows = vec![Vec::new(); range.start().map_or(0, |(row, _)| row as usize)];
    rows.extend(
        range
            .rows()
            .map(|row| row.iter().map(ToString::to_string).collect::<Vec<_>>()),
    );
    Ok((names, title, rows))
}

fn key(source: &str) -> String {
    source
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}
fn auto(headers: &[String]) -> Mapping {
    let find = |keys: &[&str]| {
        headers
            .iter()
            .position(|label| keys.contains(&key(label).as_str()))
    };
    Mapping {
        name: find(&["название", "наименование", "товар", "name", "product"]),
        sku: find(&["артикул", "код", "sku"]),
        price: find(&["цена", "розница", "стоимость", "price", "ценаруб"]),
        availability: find(&["наличие", "остаток", "срок", "срокпоставки", "availability"]),
        category: find(&["категория", "группа", "category"]),
    }
}
pub(crate) fn parse_price(value: &str) -> Option<i64> {
    let value = value.trim().to_lowercase();
    let value = value
        .strip_suffix("руб.")
        .or_else(|| value.strip_suffix("руб"))
        .or_else(|| value.strip_suffix('₽'))
        .unwrap_or(&value);
    let cleaned: String = value.chars().filter(|c| !c.is_whitespace()).collect();
    let (whole, fraction) = cleaned.split_once([',', '.']).unwrap_or((&cleaned, ""));
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || fraction.len() > 2
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let cents = match fraction.len() {
        0 => 0,
        1 => fraction.parse::<i64>().ok()? * 10,
        _ => fraction.parse().ok()?,
    };
    whole
        .parse::<i64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(cents)
        .filter(|n| *n <= crate::new_order::MAX_MONEY)
}

#[tauri::command]
pub async fn preview_price_list(
    app: AppHandle,
    filename: String,
    bytes: Vec<u8>,
    sheet: Option<String>,
    header: Option<usize>,
    modified_ms: Option<i64>,
) -> Result<Preview, String> {
    let saved = if sheet.is_none() && header.is_none() {
        run(app, |db| {
            db.query_row(
                "SELECT mapping FROM import_profiles WHERE name='supplier'",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()
        })
        .await?
        .and_then(|json| serde_json::from_str::<Profile>(&json).ok())
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let date = crate::supplier_price::file_date(&filename, modified_ms.unwrap_or(0))
            .ok_or("Не удалось определить дату прайса.")?
            .to_string();
        let preferred = sheet
            .as_deref()
            .or_else(|| saved.as_ref().map(|p| p.sheet.as_str()));
        let (sheets, sheet, rows) = read_file(bytes, &filename, preferred)?;
        let guessed = rows
            .iter()
            .take(25)
            .position(|row| {
                let m = auto(row);
                m.name.is_some() && m.price.is_some()
            })
            .unwrap_or(0);
        let saved = saved.filter(|p| p.sheet == sheet && p.header < rows.len());
        let header = header
            .or_else(|| saved.as_ref().map(|p| p.header))
            .unwrap_or(guessed);
        let headers = rows
            .get(header)
            .ok_or("Выберите существующую строку заголовка.")?
            .clone();
        let mapping = saved.map(|p| p.mapping).unwrap_or_else(|| auto(&headers));
        Ok(Preview {
            sheets,
            profile: Profile {
                sheet,
                header,
                mapping,
            },
            headers,
            date,
            rows: rows.into_iter().skip(header + 1).take(10).collect(),
        })
    })
    .await
    .map_err(|_| "Не удалось прочитать файл.".to_owned())?
}

fn apply(
    db: &Connection,
    profile: Profile,
    rows: Rows,
    filename: &str,
    draft: ManualReplacement,
) -> rusqlite::Result<Result<Report, String>> {
    let (Some(name_column), Some(price_column)) = (profile.mapping.name, profile.mapping.price)
    else {
        return Ok(Err("Укажите столбцы названия и цены.".into()));
    };
    if !rows
        .get(profile.header)
        .is_some_and(|headers| name_column < headers.len() && price_column < headers.len())
    {
        return Ok(Err("Проверьте строку заголовков и сопоставление.".into()));
    }
    if name_column == price_column {
        return Ok(Err("Название и цена должны быть в разных столбцах.".into()));
    }
    let mut report = Report::default();
    let mut seen = HashSet::new();
    let mut products = Vec::new();
    for (index, row) in rows.iter().enumerate().skip(profile.header + 1) {
        if row.iter().all(|value| value.trim().is_empty()) {
            continue;
        }
        let cell = |column: Option<usize>| column.and_then(|i| row.get(i)).map_or("", |s| s.trim());
        let name = crate::supplier_price::clean(cell(Some(name_column)));
        let raw_price = cell(Some(price_column));
        let price = parse_price(raw_price);
        if name.is_empty() || (!raw_price.is_empty() && price.is_none()) {
            report.skipped.push(format!(
                "Строка {} · отсутствует название или неверная цена",
                index + 1
            ));
            continue;
        }
        let sku = cell(profile.mapping.sku);
        let normalized = crate::supplier_price::key(&name);
        if !seen.insert((
            sku.is_empty(),
            if sku.is_empty() {
                normalized.clone()
            } else {
                sku.to_owned()
            },
        )) {
            report
                .skipped
                .push(format!("Строка {} · повтор позиции", index + 1));
            continue;
        }
        let availability = cell(profile.mapping.availability);
        products.push((
            index + 1,
            name,
            normalized,
            sku,
            cell(profile.mapping.category),
            price,
            availability,
        ));
    }
    if products.is_empty() {
        return Ok(Err(
            "В файле нет подходящих позиций. Проверьте пример и столбцы.".into(),
        ));
    }
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let date = match replacement_date(&tx, &draft.date, draft.expected_current, draft.allow_older)?
    {
        Ok(date) => date,
        Err(error) => return Ok(Err(error.into())),
    };
    let before = active_items(&tx)?;
    let id = open_list(&tx, filename, date, products.len())?;
    for (row, name, normalized, sku, category, price, availability) in products {
        let stock = availability.parse::<i64>().ok().filter(|value| *value >= 0);
        tx.execute(
            "INSERT INTO special_order_products(price_list_id,sku,name,name_key,category,price,availability,stock,section,short_name,source_row,sort_order)
             VALUES(?1,NULLIF(?2,''),?3,?4,?5,?6,?7,?8,?5,?3,?9,?9)",
            params![id,sku,name,normalized,category,price,availability,stock,row as i64],
        )?;
    }
    let changes = compare(before, active_items(&tx)?);
    report.added = changes.added.len();
    report.removed = changes.removed.len();
    report.updated = changes.updated;
    let json = serde_json::to_string(&profile)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    tx.execute("INSERT INTO import_profiles(name,sheet,header_row,mapping) VALUES('supplier',?1,?2,?3) ON CONFLICT(name) DO UPDATE SET sheet=excluded.sheet,header_row=excluded.header_row,mapping=excluded.mapping",params![profile.sheet,profile.header as i64,json])?;
    prune(&tx)?;
    tx.commit()?;
    Ok(Ok(report))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualReplacement {
    date: String,
    expected_current: Option<i64>,
    allow_older: bool,
}

#[tauri::command]
pub async fn import_price_list(
    app: AppHandle,
    filename: String,
    bytes: Vec<u8>,
    profile: Profile,
    draft: ManualReplacement,
) -> Result<Report, String> {
    let preferred = profile.sheet.clone();
    let (filename, rows) = tauri::async_runtime::spawn_blocking(move || {
        let rows = read_file(bytes, &filename, Some(&preferred))?.2;
        Ok::<_, String>((filename, rows))
    })
    .await
    .map_err(|_| "Не удалось прочитать файл.".to_owned())??;
    let result = run(app.clone(), move |db| {
        apply(db, profile, rows, &filename, draft)
    })
    .await?;
    if let Ok(report) = &result {
        crate::diagnostics::event(
            &app,
            "INFO",
            "price_import",
            serde_json::json!({"added":report.added,"updated":report.updated,"removed":report.removed,"skipped":report.skipped.len()}),
        );
    } else {
        crate::diagnostics::event(
            &app,
            "ERROR",
            "price_import",
            serde_json::json!({"success":false}),
        );
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn maps_parses_and_reimports() {
        for (value, price) in [
            ("12 500", Some(1250000)),
            ("12500,50", Some(1250050)),
            ("12 500 ₽", Some(1250000)),
            ("мусор", None),
        ] {
            assert_eq!(parse_price(value), price);
        }
        let file = "Наименование;Код;Цена\nКамера;A1;12000\nКоврик;A2;12 500 ₽\nБрак;;мусор";
        let (_, sheet, rows) = read_file(file.as_bytes().to_vec(), "прайс.csv", None).unwrap();
        let profile = Profile {
            header: 0,
            mapping: auto(&rows[0]),
            sheet,
        };
        let mut db = Connection::open_in_memory().unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        let draft = || ManualReplacement {
            date: "2026-08-13".into(),
            expected_current: crate::supplier_store::status(&db)
                .unwrap()
                .current
                .map(|p| p.id),
            allow_older: false,
        };
        let report = apply(&db, profile.clone(), rows.clone(), "прайс.csv", draft())
            .unwrap()
            .unwrap();
        assert_eq!((report.added, report.skipped.len()), (2, 1));
        let report = apply(&db, profile.clone(), rows.clone(), "прайс.csv", draft())
            .unwrap()
            .unwrap();
        assert_eq!((report.added, report.updated, report.removed), (0, 0, 0));
        let report = apply(
            &db,
            profile,
            vec![
                rows[0].clone(),
                vec!["Камера".into(), "A1".into(), "12300".into()],
            ],
            "прайс.csv",
            draft(),
        )
        .unwrap()
        .unwrap();
        assert_eq!((report.updated, report.removed), (1, 1));
    }
}
