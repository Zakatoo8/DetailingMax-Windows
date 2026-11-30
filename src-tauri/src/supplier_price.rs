use crate::price_import::{parse_price, read_file};
use calamine::{Data, Dimensions, Reader, Xls, Xlsx};
use chrono::{DateTime, NaiveDate, Utc};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{Cursor, Read},
    sync::LazyLock,
};

const MAX_FILE_BYTES: usize = 32 * 1024 * 1024;
static FILE_DATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|[^0-9])([0-9]{1,2})_([0-9]{1,2})_([0-9]{4}|[0-9]{2})(?:[^0-9]|$)").unwrap()
});
static RETAIL_FORMULA: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^=?\s*\$?B\$?([0-9]+)\s*\+\s*([0-9]+(?:[.,][0-9]{1,2})?)\s*$").unwrap()
});

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    pub key: String,
    pub title: String,
    pub level: u8,
    pub known: bool,
    pub source_row: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub name: String,
    pub short_name: String,
    pub source_url: Option<String>,
    pub cost: Option<i64>,
    pub price: Option<i64>,
    pub stock: Option<i64>,
    pub source_row: u32,
}

#[derive(Debug, Serialize)]
pub struct Issue {
    pub row: u32,
    pub reason: &'static str,
}

#[derive(Debug, Serialize)]
pub struct Parsed {
    pub items: Vec<Item>,
    pub headings: Vec<Heading>,
    pub skipped: Vec<Issue>,
    pub warnings: Vec<Issue>,
}

#[derive(Default)]
struct Sheet {
    rows: Vec<Vec<String>>,
    formulas: HashMap<(u32, u32), String>,
    merges: Vec<Dimensions>,
    styles: HashMap<u32, Style>,
    links: HashMap<u32, String>,
}

#[derive(Clone, Copy, Default)]
struct Style {
    fill: u32,
    size: f32,
}

#[derive(Deserialize)]
struct StyleSheet {
    fonts: Fonts,
    #[serde(rename = "cellXfs")]
    formats: Formats,
}
#[derive(Deserialize)]
struct Fonts {
    font: Vec<Font>,
}
#[derive(Deserialize)]
struct Font {
    sz: Option<FontSize>,
}
#[derive(Deserialize)]
struct FontSize {
    #[serde(rename = "@val")]
    value: f32,
}
#[derive(Deserialize)]
struct Formats {
    xf: Vec<Format>,
}
#[derive(Deserialize)]
struct Format {
    #[serde(default, rename = "@fontId")]
    font_id: usize,
    #[serde(default, rename = "@fillId")]
    fill: u32,
}
#[derive(Deserialize)]
struct SheetXml {
    #[serde(rename = "sheetData")]
    data: SheetData,
    hyperlinks: Option<Hyperlinks>,
}
#[derive(Deserialize)]
struct SheetData {
    #[serde(default, rename = "row")]
    rows: Vec<SheetRow>,
}
#[derive(Deserialize)]
struct SheetRow {
    #[serde(default, rename = "c")]
    cells: Vec<SheetCell>,
}
#[derive(Deserialize)]
struct SheetCell {
    #[serde(default, rename = "@r")]
    address: String,
    #[serde(default, rename = "@s")]
    style: usize,
}

#[derive(Deserialize)]
struct Hyperlinks {
    #[serde(default)]
    hyperlink: Vec<Hyperlink>,
}
#[derive(Deserialize)]
struct Hyperlink {
    #[serde(rename = "@ref")]
    cell: String,
    #[serde(rename = "@id")]
    id: Option<String>,
}
#[derive(Deserialize)]
struct Relationships {
    #[serde(default, rename = "Relationship")]
    rows: Vec<Relationship>,
}
#[derive(Deserialize)]
struct Relationship {
    #[serde(rename = "@Id")]
    id: String,
    #[serde(rename = "@Target")]
    target: String,
    #[serde(rename = "@TargetMode")]
    mode: Option<String>,
}

fn web_url(value: &str) -> Option<String> {
    let url = tauri::Url::parse(value.trim()).ok()?;
    (matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none())
    .then(|| url.to_string())
}

fn xlsx_links(bytes: &[u8]) -> Option<HashMap<u32, String>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let mut read = |path| {
        let mut xml = String::new();
        zip.by_name(path)
            .ok()?
            .take(16 * 1024 * 1024)
            .read_to_string(&mut xml)
            .ok()?;
        Some(xml)
    };
    let refs: SheetXml = quick_xml::de::from_str(&read("xl/worksheets/sheet1.xml")?).ok()?;
    let rels: Relationships =
        quick_xml::de::from_str(&read("xl/worksheets/_rels/sheet1.xml.rels")?).ok()?;
    let targets: HashMap<_, _> = rels
        .rows
        .into_iter()
        .filter_map(|row| {
            if row.mode.as_deref() != Some("External") {
                return None;
            }
            Some((row.id, web_url(&row.target)?))
        })
        .collect();
    Some(
        refs.hyperlinks?
            .hyperlink
            .into_iter()
            .filter_map(|link| {
                let row = link.cell.strip_prefix('A')?.parse::<u32>().ok()?;
                Some((row, targets.get(&link.id?)?.clone()))
            })
            .collect(),
    )
}

#[tauri::command]
pub fn open_supplier_link(value: String) -> Result<(), String> {
    let url = web_url(&value).ok_or("Недопустимая ссылка на товар.")?;
    std::process::Command::new("explorer.exe")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Не удалось открыть браузер.".into())
}

fn xlsx_styles(bytes: &[u8], sheet_index: usize) -> Option<HashMap<u32, Style>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).ok()?;
    let mut read = |path| {
        let mut xml = String::new();
        zip.by_name(path)
            .ok()?
            .take(16 * 1024 * 1024)
            .read_to_string(&mut xml)
            .ok()?;
        Some(xml)
    };
    let style_xml = read("xl/styles.xml")?;
    let sheet_path = format!("xl/worksheets/sheet{}.xml", sheet_index + 1);
    let sheet_xml = read(&sheet_path)?;
    let styles: StyleSheet = quick_xml::de::from_str(&style_xml).ok()?;
    let sheet: SheetXml = quick_xml::de::from_str(&sheet_xml).ok()?;
    Some(
        sheet
            .data
            .rows
            .into_iter()
            .flat_map(|row| row.cells)
            .filter_map(|cell| {
                let row = cell
                    .address
                    .strip_prefix('A')?
                    .parse::<u32>()
                    .ok()?
                    .checked_sub(1)?;
                let format = styles.formats.xf.get(cell.style)?;
                let size = styles
                    .fonts
                    .font
                    .get(format.font_id)?
                    .sz
                    .as_ref()
                    .map_or(0.0, |sz| sz.value);
                Some((
                    row,
                    Style {
                        fill: format.fill,
                        size,
                    },
                ))
            })
            .collect(),
    )
}

fn sheet_from_ranges(
    range: calamine::Range<Data>,
    formulas: calamine::Range<String>,
    merges: Vec<Dimensions>,
) -> Sheet {
    let (row, column) = range.start().unwrap_or_default();
    let mut rows = vec![Vec::new(); row as usize];
    rows.extend(range.rows().map(|source| {
        let mut row = vec![String::new(); column as usize];
        row.extend(source.iter().map(ToString::to_string));
        row
    }));
    let (first_row, first_column) = formulas.start().unwrap_or_default();
    let formulas = formulas
        .used_cells()
        .map(|(row, column, formula)| {
            (
                (first_row + row as u32, first_column + column as u32),
                formula.clone(),
            )
        })
        .collect();
    Sheet {
        rows,
        formulas,
        merges,
        styles: HashMap::new(),
        links: HashMap::new(),
    }
}

pub fn clean(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn key(text: &str) -> String {
    clean(text).to_lowercase().replace('ё', "е")
}

pub fn file_date(filename: &str, modified_ms: i64) -> Option<NaiveDate> {
    FILE_DATE
        .captures_iter(filename)
        .find_map(|c| {
            let mut year: i32 = c[3].parse().ok()?;
            if c[3].len() == 2 {
                year += 2000;
            }
            NaiveDate::from_ymd_opt(year, c[2].parse().ok()?, c[1].parse().ok()?)
        })
        .or_else(|| {
            DateTime::<Utc>::from_timestamp_millis(modified_ms).map(|date| date.date_naive())
        })
}

pub fn short_name(name: &str, section: &str) -> String {
    let prefixes: &[&str] = match key(section).as_str() {
        "усилители" => &["усилитель", "усилители"],
        "шумоизоляция" => &["шумоизоляция"],
        "стелс короба" => &["короб стелс", "стелс короб"],
        _ => &[],
    };
    let trimmed = clean(name.trim_matches(|ch: char| ch.is_whitespace() || "·–—*".contains(ch)));
    let lower = trimmed.to_lowercase();
    for prefix in prefixes {
        if lower
            .strip_prefix(prefix)
            .is_some_and(|tail| tail.starts_with([' ', '-', ':']))
        {
            let rest = trimmed[prefix.len()..].trim_start_matches([' ', '-', ':', '–', '—']);
            if !rest.is_empty() {
                return rest.to_owned();
            }
        }
    }
    if trimmed.is_empty() {
        clean(name)
    } else {
        trimmed
    }
}

fn level(title: &str, style: Style, parent: &str, first: bool) -> u8 {
    let title = key(title);
    if first
        || style.fill == 3
        || [
            "усилители",
            "акустика",
            "сабвуферы",
            "регистраторы",
            "стелс короба",
            "шумоизоляция",
            "бронепленка",
            "андройд магнитолы",
            "проводка",
        ]
        .iter()
        .any(|prefix| {
            title.starts_with(prefix) && !title.starts_with("акустика ")
                || title.starts_with("акустика pin-to-pin")
        })
    {
        1
    } else if parent == "акустика"
        && !title.starts_with("акустика ")
        && !title.starts_with("твитеры,")
        && !title.starts_with("эстрадная")
        && (style.size <= 24.0 || style.fill != 2)
    {
        3
    } else {
        2
    }
}

fn cell(rows: &[Vec<String>], row: usize, col: usize) -> &str {
    rows.get(row)
        .and_then(|row| row.get(col))
        .map_or("", String::as_str)
}

fn retail(sheet: &Sheet, row: usize, col: usize) -> (Option<i64>, bool) {
    let cached = parse_price(cell(&sheet.rows, row, col));
    let formula = sheet.formulas.get(&(row as u32, col as u32));
    if cached.is_some() || formula.is_none() {
        return (cached, false);
    }
    let result = formula.and_then(|f| {
        let parts = RETAIL_FORMULA.captures(f)?;
        let source = parts[1].parse::<usize>().ok()?.checked_sub(1)?;
        let wholesale = parse_price(cell(&sheet.rows, source, 1))?;
        wholesale
            .checked_add(parse_price(&parts[2])?)
            .filter(|price| *price <= crate::new_order::MAX_MONEY)
    });
    (result, result.is_none())
}

pub fn parse(filename: &str, bytes: Vec<u8>) -> Result<Parsed, String> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err("Размер файла превышает 32 МБ.".into());
    }
    let extension = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let sheet = match extension.as_str() {
        "csv" => Sheet {
            rows: read_file(bytes, filename, None)?.2,
            ..Sheet::default()
        },
        "xlsx" => {
            let mut book = Xlsx::new(Cursor::new(bytes.as_slice()))
                .map_err(|_| "Не удалось открыть Excel.")?;
            let title = book
                .sheet_names()
                .first()
                .cloned()
                .ok_or("В книге нет листов.")?;
            let range = book
                .worksheet_range(&title)
                .map_err(|_| "Не удалось прочитать лист.")?;
            let formulas = book
                .worksheet_formula(&title)
                .map_err(|_| "Не удалось прочитать формулы.")?;
            let merges = book
                .merge_cells_by_sheet_name(&title)
                .map_err(|_| "Не удалось прочитать объединения ячеек.")?;
            let mut sheet = sheet_from_ranges(range, formulas, merges);
            sheet.links = xlsx_links(&bytes).unwrap_or_default();
            sheet.styles = xlsx_styles(&bytes, 0).unwrap_or_default();
            sheet
        }
        "xls" => {
            let mut book =
                Xls::new(Cursor::new(bytes.as_slice())).map_err(|_| "Не удалось открыть Excel.")?;
            let title = book
                .sheet_names()
                .first()
                .cloned()
                .ok_or("В книге нет листов.")?;
            let range = book
                .worksheet_range(&title)
                .map_err(|_| "Не удалось прочитать лист.")?;
            let formulas = book
                .worksheet_formula(&title)
                .map_err(|_| "Не удалось прочитать формулы.")?;
            let merges = book
                .merge_cells_by_sheet_name(&title)
                .map_err(|_| "Не удалось прочитать объединения ячеек.")?;
            sheet_from_ranges(range, formulas, merges)
        }
        _ => return Err("Поддерживаются XLSX, XLS и CSV.".into()),
    };
    let (header, name_col, cost_col, retail_col) = sheet
        .rows
        .iter()
        .enumerate()
        .find_map(|(index, row)| {
            let column = |label| row.iter().position(|value| key(value) == label);
            Some((
                index,
                column("наименование")?,
                column("опт")?,
                column("розница")?,
            ))
        })
        .ok_or("Не найдены заголовки «Наименование», «ОПТ» и «РОЗНИЦА».")?;
    let int_stock = |text: &str| {
        let text: String = text.chars().filter(|ch| !ch.is_whitespace()).collect();
        text.parse::<i64>().ok().filter(|n| *n >= 0)
    };
    let merged: std::collections::HashSet<_> = sheet
        .merges
        .iter()
        .filter(|range| range.start.0 == range.end.0 && range.start.1 == 0 && range.end.1 == 2)
        .map(|range| range.start.0)
        .collect();
    let mut result = Parsed {
        items: vec![],
        headings: vec![],
        skipped: vec![],
        warnings: vec![],
    };
    let mut parent = String::new();
    for row in header + 1..sheet.rows.len() {
        let source_row = row as u32 + 1;
        let name = clean(cell(&sheet.rows, row, name_col));
        let cost_text = cell(&sheet.rows, row, cost_col);
        let price_text = cell(&sheet.rows, row, retail_col);
        let stock_text = cell(&sheet.rows, row, retail_col + 1);
        if name.is_empty() {
            if [cost_text, price_text, stock_text]
                .iter()
                .any(|field| !field.trim().is_empty())
                || sheet
                    .formulas
                    .contains_key(&(row as u32, retail_col as u32))
            {
                result.skipped.push(Issue {
                    row: source_row,
                    reason: "Нет названия товара.",
                });
            }
            continue;
        }
        if key(&name) == "target.calculate" {
            continue;
        }
        if merged.contains(&(row as u32)) {
            let level = level(
                &name,
                sheet.styles.get(&(row as u32)).copied().unwrap_or_default(),
                &parent,
                result.headings.is_empty(),
            );
            if level == 1 {
                parent = key(&name);
            }
            result.headings.push(Heading {
                key: key(&name),
                title: name,
                level,
                known: false,
                source_row,
            });
            continue;
        }
        let cost = parse_price(cost_text);
        let stock = int_stock(stock_text);
        let (price, unsupported) = retail(&sheet, row, retail_col);
        if unsupported {
            result.warnings.push(Issue {
                row: source_row,
                reason: "Не удалось вычислить розничную цену.",
            });
        } else if (!cost_text.trim().is_empty() && cost.is_none())
            || (!price_text.trim().is_empty() && price.is_none())
            || (!stock_text.trim().is_empty() && stock.is_none())
        {
            result.warnings.push(Issue {
                row: source_row,
                reason: "Не удалось прочитать цену или остаток.",
            });
        }
        let short_name = short_name(&name, &parent);
        result.items.push(Item {
            source_url: sheet.links.get(&source_row).cloned(),
            name,
            short_name,
            cost,
            price,
            stock,
            source_row,
        });
    }
    if result.items.is_empty() {
        return Err("В файле нет позиций прайса.".into());
    }
    Ok(result)
}

#[derive(Serialize)]
pub struct Preview {
    date: String,
    current: Option<crate::supplier_store::PriceList>,
    difference: crate::supplier_store::Difference,
    #[serde(flatten)]
    parsed: Parsed,
}

#[tauri::command]
pub async fn preview_supplier_price(
    app: tauri::AppHandle,
    filename: String,
    modified_ms: i64,
    bytes: Vec<u8>,
) -> Result<Preview, String> {
    let preview = tauri::async_runtime::spawn_blocking(move || {
        let date = file_date(&filename, modified_ms)
            .ok_or("Не удалось определить дату прайса.")?
            .to_string();
        Ok::<_, String>((date, parse(&filename, bytes)?))
    })
    .await
    .map_err(|_| "Не удалось прочитать прайс.")??;
    let (date, mut parsed) = preview;
    let (rules, current, previous) = crate::inventory::run(app, |db| {
        let tx = db.unchecked_transaction()?;
        Ok((
            saved_rules(&tx)?,
            crate::supplier_store::status(&tx)?.current,
            crate::supplier_store::active_items(&tx)?,
        ))
    })
    .await?;
    for heading in &mut parsed.headings {
        if let Some(&level) = rules.get(&heading.key) {
            heading.known = true;
            heading.level = level;
        }
    }
    let difference = crate::supplier_store::compare(
        previous,
        parsed
            .items
            .iter()
            .map(|item| crate::supplier_store::ComparedItem {
                name: item.name.clone(),
                sku: None,
                cost: item.cost,
                price: item.price,
                stock: item.stock,
            })
            .collect(),
    );
    Ok(Preview {
        date,
        current,
        difference,
        parsed,
    })
}

pub(crate) fn saved_rules(db: &rusqlite::Connection) -> rusqlite::Result<HashMap<String, u8>> {
    let mut stmt = db.prepare("SELECT heading_key,level FROM price_headings")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) const AUGUST: &[u8] =
        include_bytes!("../../reference/excel-examples/prai_774_s_13_08_2026.xlsx");
    pub(crate) const SEPTEMBER: &[u8] =
        include_bytes!("../../reference/excel-examples/prai_774_s_23_09_26.xlsx");

    #[test]
    fn reads_both_supplier_files() {
        assert!(xlsx_links(AUGUST).is_some_and(|links| links.len() > 300));
        assert!(xlsx_links(SEPTEMBER).is_some_and(|links| links.len() > 300));
        let styles = xlsx_styles(SEPTEMBER, 0).unwrap();
        assert_eq!(styles[&84].fill, 3);
        assert_eq!(styles[&84].size, 26.0);
        for (name, bytes) in [
            ("prai_774_s_13_08_2026.xlsx", AUGUST),
            ("prai_774_s_23_09_26.xlsx", SEPTEMBER),
        ] {
            let price = parse(name, bytes.to_vec()).unwrap();
            println!(
                "{name}: {} items, {} headings, skipped {:?}, warnings {:?}",
                price.items.len(),
                price.headings.len(),
                price.skipped,
                price.warnings
            );
            assert!((350..420).contains(&price.items.len()));
            assert!((40..55).contains(&price.headings.len()));
            assert!(price
                .headings
                .iter()
                .any(|heading| heading.title == "Акустика" && heading.level == 1));
            assert!(price
                .headings
                .iter()
                .any(|heading| heading.title == "10,13 динамики" && heading.level == 3));
        }
        let price = parse("prai_774_s_23_09_26.xlsx", SEPTEMBER.to_vec()).unwrap();
        for name in ["экстрим 3", "fsd 2ga"] {
            let entry = price
                .items
                .iter()
                .find(|item| key(&item.name) == name)
                .unwrap();
            assert_eq!(entry.price, None);
        }
        assert!(price.skipped.iter().any(|item| item.row == 443));
        assert!(price
            .items
            .iter()
            .any(|item| item.name == "проводка на отрез" && item.price.is_none()));
        assert!(price.items.iter().all(|item| !item.name.contains('\u{a0}')));
        assert!(price
            .items
            .iter()
            .filter(|item| (368..=377).contains(&item.source_row))
            .any(|item| item
                .price
                .zip(item.cost)
                .is_some_and(|(price, cost)| price == cost + 400_000)));
    }

    #[test]
    fn extracts_dates_and_short_names() {
        assert_eq!(
            file_date("prai_774_s_13_08_2026.xlsx", 0)
                .unwrap()
                .to_string(),
            "2026-08-13"
        );
        assert_eq!(
            file_date("prai_774_s_23_09_26.xlsx", 0)
                .unwrap()
                .to_string(),
            "2026-09-23"
        );
        assert_eq!(file_date("new.xlsx", 0).unwrap().to_string(), "1970-01-01");
        assert_eq!(
            short_name(" Усилитель\u{a0} AMP PRO 1.500 ", "Усилители"),
            "AMP PRO 1.500"
        );
        assert_eq!(
            short_name("Шумоизоляция ComfortMat Vision", "Шумоизоляция"),
            "ComfortMat Vision"
        );
        assert_eq!(short_name("Короб Стелс 12", "стелс короба"), "12");
    }

    #[test]
    fn uses_formula_when_cached_price_is_missing() {
        let sheet = Sheet {
            rows: vec![vec!["Example".into(), "10".into()]],
            formulas: HashMap::from([((0, 2), "=B1+4000".into()), ((1, 2), "SUM(A1:A7)".into())]),
            ..Sheet::default()
        };
        assert_eq!(retail(&sheet, 0, 2), (Some(401_000), false));
        assert_eq!(retail(&sheet, 1, 2), (None, true));
    }
}
