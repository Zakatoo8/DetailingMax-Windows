use crate::settings::with_db;
use rusqlite::{
    types::{FromSql, FromSqlError, FromSqlResult, ValueRef},
    Connection, OptionalExtension, Params, Row,
};
use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum OrderStatus {
    Planned,
    InProgress,
    Ready,
    Archived,
}

impl FromSql for OrderStatus {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "planned" => Ok(Self::Planned),
            "in_progress" => Ok(Self::InProgress),
            "ready" => Ok(Self::Ready),
            "archived" => Ok(Self::Archived),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

macro_rules! record {
    ($name:ident, $($field:ident: $kind:ty),+ $(,)?) => {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $( $field: $kind ),+ }
        impl $name {
            fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
                Ok(Self { $( $field: row.get(stringify!($field))? ),+ })
            }
        }
    };
}

record!(Client,
    id: i64,
    name: String,
    phone: String,
    notes: String,
    created_at: String,
    updated_at: String,
    archived: bool,
);

record!(Vehicle,
    id: i64,
    client_id: i64,
    generation_id: String,
    plate: String,
    notes: String,
    archived: bool,
    created_at: String,
    updated_at: String,
    brand: String,
    model: String,
    generation: String,
    year_from: Option<i64>,
    year_to: Option<i64>,
);

record!(Order,
    id: i64,
    client_id: i64,
    vehicle_id: i64,
    status: OrderStatus,
    received_at: String,
    status_changed_at: String,
    note: String,
);

record!(Service,
    id: i64,
    name: String,
    category: String,
    default_price: i64,
    archived: bool,
);

record!(Product,
    id: i64,
    name: String,
    category: String,
    stock: i64,
    purchase_price: Option<i64>,
    sale_price: i64,
    low_stock_threshold: i64,
    note: String,
    archived: bool,
);

record!(SpecialOrderProduct,
    id: i64,
    sku: Option<String>,
    name: String,
    section: String,
    subsection: String,
    detail_section: String,
    short_name: String,
    supplier_stock: Option<i64>,
    cost: Option<i64>,
    price: Option<i64>,
    availability: String,
    source_url: Option<String>,
);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    id: String,
    parent_id: Option<String>,
    kind: String,
    name: String,
    aliases: Vec<String>,
    year_from: Option<i64>,
    year_to: Option<i64>,
}

impl CatalogEntry {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        let raw: String = row.get("aliases")?;
        let aliases = serde_json::from_str(&raw).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                4,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        Ok(Self {
            id: row.get("id")?,
            parent_id: row.get("parent_id")?,
            kind: row.get("kind")?,
            name: row.get("name")?,
            aliases,
            year_from: row.get("year_from")?,
            year_to: row.get("year_to")?,
        })
    }
}

fn query<T>(
    db: &Connection,
    sql: &str,
    args: impl Params,
    read: fn(&Row<'_>) -> rusqlite::Result<T>,
) -> rusqlite::Result<Vec<T>> {
    let mut statement = db.prepare(sql)?;
    let records = statement.query_map(args, read)?.collect();
    records
}

async fn read_db<T: Send + 'static>(
    app: AppHandle,
    read: impl FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || with_db(&app, read))
        .await
        .map_err(|error| {
            eprintln!("{error}");
            "Не удалось прочитать данные.".to_owned()
        })?
}

#[tauri::command]
pub async fn list_clients(app: AppHandle) -> Result<Vec<Client>, String> {
    read_db(app, |db| query(db, "SELECT id, name, phone, notes, created_at, updated_at, archived FROM clients ORDER BY archived, name COLLATE NOCASE, id", [], Client::read)).await
}

#[tauri::command]
pub async fn list_vehicles(app: AppHandle) -> Result<Vec<Vehicle>, String> {
    read_db(app, |db| {
        query(
            db,
            "SELECT v.id,v.client_id,v.generation_id,coalesce(v.legacy_plate,v.plate) AS plate,v.notes,v.archived,v.created_at,v.updated_at,
                    b.name AS brand,m.name AS model,g.name AS generation,g.year_from,g.year_to
             FROM vehicles v JOIN vehicle_catalog g ON g.id=v.generation_id
             JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id
             ORDER BY v.archived,b.name COLLATE NOCASE,m.name COLLATE NOCASE,v.id",
            [],
            Vehicle::read,
        )
    })
    .await
}

#[tauri::command]
pub async fn list_orders(app: AppHandle) -> Result<Vec<Order>, String> {
    read_db(app, |db| query(db, "SELECT id, client_id, vehicle_id, status, received_at, status_changed_at, note FROM orders ORDER BY received_at DESC, id DESC", [], Order::read)).await
}

#[tauri::command]
pub async fn list_services(app: AppHandle) -> Result<Vec<Service>, String> {
    read_db(app, |db| query(db, "SELECT id, name, category, default_price, archived FROM services WHERE archived = 0 ORDER BY id", [], Service::read)).await
}

#[tauri::command]
pub async fn list_products(app: AppHandle) -> Result<Vec<Product>, String> {
    read_db(app, |db| query(db, "SELECT id, name, category, stock, purchase_price, sale_price, low_stock_threshold, note, archived FROM products WHERE archived = 0 ORDER BY id", [], Product::read)).await
}

#[tauri::command]
pub async fn list_special_order_products(
    app: AppHandle,
) -> Result<Vec<SpecialOrderProduct>, String> {
    read_db(app, |db| query(db, &format!(
        "SELECT id, sku, name, coalesce(nullif(section,''),category) AS section, subsection, detail_section,
                coalesce(nullif(short_name,''),name) AS short_name, stock AS supplier_stock, cost, price, availability, source_url
         FROM special_order_products WHERE {} ORDER BY sort_order,id", crate::supplier_store::CURRENT_PRODUCTS
    ), [], SpecialOrderProduct::read)).await
}

#[tauri::command]
pub async fn find_client_by_phone(app: AppHandle, phone: String) -> Result<Option<Client>, String> {
    read_db(app, move |db| {
        db.query_row(
            "SELECT id,name,phone,notes,created_at,updated_at,archived FROM clients WHERE phone = ?1",
            [phone],
            Client::read,
        )
        .optional()
    })
    .await
}

#[tauri::command]
pub async fn find_vehicle_by_plate(
    app: AppHandle,
    plate: String,
) -> Result<Option<Vehicle>, String> {
    read_db(app, move |db| {
        db.query_row(
            "SELECT v.id,v.client_id,v.generation_id,coalesce(v.legacy_plate,v.plate) AS plate,v.notes,v.archived,v.created_at,v.updated_at,
                    b.name AS brand,m.name AS model,g.name AS generation,g.year_from,g.year_to
             FROM vehicles v JOIN vehicle_catalog g ON g.id=v.generation_id
             JOIN vehicle_catalog m ON m.id=g.parent_id JOIN vehicle_catalog b ON b.id=m.parent_id
             WHERE v.plate=?1",
            [plate],
            Vehicle::read,
        )
        .optional()
    })
    .await
}

#[tauri::command]
pub async fn get_order(app: AppHandle, id: i64) -> Result<Option<Order>, String> {
    read_db(app, move |db| {
        db.query_row("SELECT * FROM orders WHERE id = ?1", [id], Order::read)
            .optional()
    })
    .await
}

#[tauri::command]
pub async fn list_vehicle_catalog_children(
    app: AppHandle,
    parent_id: Option<String>,
) -> Result<Vec<CatalogEntry>, String> {
    read_db(app, move |db| {
        query(
            db,
            "SELECT id, parent_id, kind, name, aliases, year_from, year_to FROM vehicle_catalog
                   WHERE parent_id IS ?1 ORDER BY name COLLATE NOCASE, year_from",
            [parent_id],
            CatalogEntry::read,
        )
    })
    .await
}
