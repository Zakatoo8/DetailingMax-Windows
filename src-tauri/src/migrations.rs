use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::Deserialize;

const INITIAL_SCHEMA: &str = "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);";
const DOMAIN_SCHEMA: &str = include_str!("migrations/002_domain.sql");
const CATALOG: &str = include_str!("../../src/lib/vehicle-catalog.json");
const OPEN_CATALOG: &str = include_str!("../../src/lib/open-vehicle-catalog.json");
const CATALOG_GENERATIONS: &str = include_str!("../../src/lib/open-vehicle-generations.json");
const CATALOG_ADDITIONS: &[&str] = &[
    "bmw/3-series", "bmw/5-series", "byd/song-plus", "chevrolet/aveo", "chevrolet/cruze",
    "ford/focus", "gaz/gazelle-next", "honda/civic", "hyundai/accent", "hyundai/avante",
    "kia/ceed", "kia/rio", "kia/seltos", "lada/niva-legend", "mitsubishi/colt", "moskvich/3",
    "opel/astra", "peugeot/408", "renault/duster", "renault/megane", "sitrak/c7h",
    "toyota/avensis", "toyota/camry", "toyota/highlander",
];
pub(crate) const LATEST: u32 = 20;

type MigrationError = Box<dyn std::error::Error + Send + Sync>;
type OpenGeneration = (String, Option<i64>, Option<i64>);
type OpenModel = (String, Vec<OpenGeneration>);
type OpenBrand = (String, Vec<OpenModel>);
type ConfirmedModel = (String, String, String, Vec<OpenGeneration>);

#[derive(Deserialize)]
struct Brand {
    id: String,
    name: String,
    aliases: Vec<String>,
    models: Vec<Model>,
}

#[derive(Deserialize)]
struct Model {
    id: String,
    name: String,
    #[serde(default)]
    aliases: Vec<String>,
    generations: Vec<Generation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Generation {
    name: String,
    year_from: u32,
    year_to: Option<u32>,
    #[serde(default)]
    aliases: Vec<String>,
}

pub fn migrate(db: &mut Connection) -> Result<(), MigrationError> {
    migrate_to(db, LATEST)
}

pub(crate) fn migrate_to(db: &mut Connection, target: u32) -> Result<(), MigrationError> {
    if target > LATEST {
        return Err("Неизвестная версия схемы DetailingMax.".into());
    }
    loop {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current: u32 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if current >= target {
            if current > LATEST {
                return Err("База данных создана более новой версией DetailingMax.".into());
            }
            return Ok(());
        }
        let next = current + 1;
        match next {
            1 => tx.execute_batch(INITIAL_SCHEMA)?,
            2 => tx.execute_batch(DOMAIN_SCHEMA)?,
            3 => install_catalog(&tx, false)?,
            4 => tx.execute_batch(include_str!("migrations/004_custom_order_items.sql"))?,
            5 => tx.execute_batch(include_str!("migrations/005_supplier_price.sql"))?,
            6 => tx.execute_batch(include_str!("migrations/006_customer_directory.sql"))?,
            7 => tx.execute_batch(include_str!("migrations/007_scheduling.sql"))?,
            8 => tx.execute_batch(include_str!("migrations/008_order_deletions.sql"))?,
            9 => tx.execute_batch(include_str!("migrations/009_supplier_batches.sql"))?,
            10 => tx.execute_batch(include_str!("migrations/010_legacy_import.sql"))?,
            11 => tx.execute_batch(include_str!("migrations/011_legacy_supplier_history.sql"))?,
            12 => tx.execute_batch(include_str!("migrations/012_supplier_links.sql"))?,
            13 => tx.execute_batch(include_str!("migrations/013_payments.sql"))?,
            14 => tx.execute_batch(include_str!("migrations/014_supplier_cart.sql"))?,
            15 => tx.execute_batch(include_str!("migrations/015_payment_voids.sql"))?,
            16 => tx.execute_batch(include_str!("migrations/016_legacy_vehicle_and_total.sql"))?,
            17 => {
                install_catalog(&tx, true)?;
                crate::legacy_import::resolve_imported_vehicles(&tx)?;
            }
            18 => install_open_catalog(&tx)?,
            19 => install_confirmed_generations(&tx)?,
            20 => tx.execute_batch(include_str!("migrations/020_legacy_supplier_data.sql"))?,
            _ => unreachable!(),
        }
        tx.pragma_update(None, "user_version", next)?;
        tx.commit()?;
    }
}

fn install_confirmed_generations(tx: &Transaction<'_>) -> Result<(), MigrationError> {
    use std::collections::BTreeMap;

    let models: Vec<ConfirmedModel> = serde_json::from_str(CATALOG_GENERATIONS)?;
    let mut list = tx.prepare(
        "SELECT b.name,m.name,m.id FROM vehicle_catalog m JOIN vehicle_catalog b ON b.id=m.parent_id
         WHERE b.kind='brand' AND m.kind='model' AND b.id NOT GLOB 'legacy/*' ORDER BY m.id",
    )?;
    let mut by_name = BTreeMap::new();
    let mut rows = list.query([])?;
    while let Some(row) = rows.next()? {
        let brand: String = row.get(0)?;
        let model: String = row.get(1)?;
        let id: String = row.get(2)?;
        by_name.entry((brand.to_ascii_lowercase(), model.to_ascii_lowercase())).or_insert(id);
    }
    let mut insert = tx.prepare(
        "INSERT INTO vehicle_catalog(id,parent_id,kind,name,year_from,year_to)
         VALUES(?1,?2,'generation',?3,?4,?5)
         ON CONFLICT(id) DO NOTHING",
    )?;
    for (brand, model, _, generations) in models {
        let Some(model_id) = by_name.get(&(brand.to_ascii_lowercase(), model.to_ascii_lowercase())) else {
            continue;
        };
        for (index, (name, from, to)) in generations.iter().enumerate() {
            let id = format!("{model_id}/open-data-confirmed-{index}");
            insert.execute(params![id, model_id, name, from, to])?;
        }
    }
    Ok(())
}

fn install_open_catalog(tx: &Transaction<'_>) -> Result<(), MigrationError> {
    use rusqlite::OptionalExtension;
    let catalog: Vec<OpenBrand> = serde_json::from_str(OPEN_CATALOG)?;
    let mut existing = tx.prepare(
        "SELECT id FROM vehicle_catalog
         WHERE parent_id IS ?1 AND kind=?2 AND name=?3 COLLATE NOCASE
           AND id NOT GLOB 'legacy/*' AND id NOT GLOB '*open-data-*'
         ORDER BY id LIMIT 1",
    )?;
    let mut insert = tx.prepare(
        "INSERT INTO vehicle_catalog(id,parent_id,kind,name,year_from,year_to)
         VALUES(?1,?2,?3,?4,?5,?6)",
    )?;
    for (brand_index, (brand, models)) in catalog.iter().enumerate() {
        let brand_id: String = match existing
            .query_row(params![None::<&str>, "brand", brand], |row| row.get(0))
            .optional()?
        {
            Some(id) => id,
            None => {
                let id = format!("open-data-{brand_index}");
                insert.execute(params![id, None::<&str>, "brand", brand, None::<i64>, None::<i64>])?;
                id
            }
        };
        for (model_index, (model, generations)) in models.iter().enumerate() {
            let model_id: String = match existing
                .query_row(params![brand_id, "model", model], |row| row.get(0))
                .optional()?
            {
                Some(id) => id,
                None => {
                    let id = format!("{brand_id}/open-data-{model_index}");
                    insert.execute(params![id, brand_id, "model", model, None::<i64>, None::<i64>])?;
                    id
                }
            };
            for (index, (name, from, to)) in generations.iter().enumerate() {
                let id = format!("{model_id}/open-data-{brand_index}-{model_index}-{index}");
                insert.execute(params![id, model_id, "generation", name, from, to])?;
            }
        }
    }
    Ok(())
}

fn install_catalog(tx: &Transaction<'_>, additions_only: bool) -> Result<(), MigrationError> {
    let brands: Vec<Brand> = serde_json::from_str(CATALOG)?;
    let mut insert = tx.prepare(
        "INSERT INTO vehicle_catalog (id, parent_id, kind, name, aliases, year_from, year_to)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET aliases=(
            SELECT json_group_array(value) FROM (
                SELECT value FROM json_each(vehicle_catalog.aliases)
                UNION SELECT value FROM json_each(excluded.aliases)
            )
         ) WHERE vehicle_catalog.kind=excluded.kind AND vehicle_catalog.parent_id IS excluded.parent_id",
    )?;
    for mut brand in brands {
        if additions_only {
            brand.models.retain(|model| {
                CATALOG_ADDITIONS.contains(&format!("{}/{}", brand.id, model.id).as_str())
            });
            if brand.models.is_empty() {
                continue;
            }
        }
        insert.execute(params![
            brand.id,
            None::<String>,
            "brand",
            brand.name,
            serde_json::to_string(&brand.aliases)?,
            None::<u32>,
            None::<u32>
        ])?;
        for model in brand.models {
            let model_id = format!("{}/{}", brand.id, model.id);
            insert.execute(params![
                model_id,
                brand.id,
                "model",
                model.name,
                serde_json::to_string(&model.aliases)?,
                None::<u32>,
                None::<u32>
            ])?;
            for generation in model.generations {
                let id = format!("{}/{}-{}", model_id, generation.name, generation.year_from);
                insert.execute(params![
                    id,
                    model_id,
                    "generation",
                    generation.name,
                    serde_json::to_string(&generation.aliases)?,
                    generation.year_from,
                    generation.year_to
                ])?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_confirmed_generations_on_catalog_models() {
        let models: Vec<ConfirmedModel> = serde_json::from_str(CATALOG_GENERATIONS).unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        migrate(&mut db).unwrap();
        let mut query = db.prepare(
            "SELECT g.name,g.year_from,g.year_to FROM vehicle_catalog g
             JOIN vehicle_catalog m ON m.id=g.parent_id
             JOIN vehicle_catalog b ON b.id=m.parent_id
             WHERE b.name=?1 COLLATE NOCASE AND m.name=?2 COLLATE NOCASE
               AND g.id LIKE '%/open-data-confirmed-%' ORDER BY g.rowid",
        ).unwrap();
        assert!(!models.is_empty());
        for (brand, model, _, expected) in models {
            let actual: Vec<OpenGeneration> = query
                .query_map(params![brand, model], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
                .unwrap().collect::<rusqlite::Result<_>>().unwrap();
            assert_eq!(actual, expected, "{brand} {model}");
        }
    }

    #[test]
    fn open_catalog_preserves_every_source_generation() {
        let catalog: Vec<OpenBrand> = serde_json::from_str(OPEN_CATALOG).unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        migrate(&mut db).unwrap();
        let mut inserted = db.prepare(
            "SELECT g.name,g.year_from,g.year_to,m.name,b.name
             FROM vehicle_catalog g JOIN vehicle_catalog m ON m.id=g.parent_id
             JOIN vehicle_catalog b ON b.id=m.parent_id
             WHERE g.id GLOB '*/open-data-*' AND g.id NOT GLOB '*/open-data-confirmed-*'",
        ).unwrap().query_map([], |row| Ok((
            row.get::<_, String>(0)?, row.get::<_, Option<i64>>(1)?,
            row.get::<_, Option<i64>>(2)?, row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
        ))).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap();
        let mut expected = Vec::new();
        let mut model_exists = db.prepare(
            "SELECT EXISTS(SELECT 1 FROM vehicle_catalog m JOIN vehicle_catalog b ON b.id=m.parent_id
             WHERE m.kind='model' AND m.name=?1 COLLATE NOCASE AND b.name=?2 COLLATE NOCASE)",
        ).unwrap();
        for (brand, models) in catalog {
            for (model, generations) in models {
                let exists: bool = model_exists.query_row(params![model, brand], |row| row.get(0)).unwrap();
                assert!(exists, "{brand} {model}");
                for (name, from, to) in generations {
                    expected.push((name, from, to, model.to_lowercase(), brand.to_lowercase()));
                }
            }
        }
        for (_, _, _, model, brand) in &mut inserted {
            *model = model.to_lowercase();
            *brand = brand.to_lowercase();
        }
        expected.sort();
        inserted.sort();
        assert_eq!(inserted.len(), 8_102);
        assert!(inserted == expected);
    }

    #[test]
    fn opening_an_older_database_backs_it_up_before_upgrade() {
        let directory = tempfile::tempdir().unwrap();
        let file = directory.path().join("detailingmax.sqlite3");
        let mut db = Connection::open(&file).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")
            .unwrap();
        migrate_to(&mut db, 13).unwrap();
        db.execute(
            "INSERT INTO settings VALUES ('migration_probe', 'бережём')",
            [],
        )
        .unwrap();

        let backups = directory.path().join("Backups");
        std::fs::write(&backups, b"blocked").unwrap();
        assert!(crate::settings::open(directory.path()).is_err());
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .unwrap(),
            13
        );
        std::fs::remove_file(&backups).unwrap();

        let updated = crate::settings::open(directory.path()).unwrap();
        assert_eq!(
            updated
                .pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .unwrap(),
            LATEST
        );
        let copies: Vec<_> = std::fs::read_dir(backups).unwrap().collect();
        assert_eq!(copies.len(), 1);
        let saved = Connection::open(copies.into_iter().next().unwrap().unwrap().path()).unwrap();
        assert_eq!(
            saved
                .pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .unwrap(),
            13
        );
        assert_eq!(
            saved
                .query_row(
                    "SELECT value FROM settings WHERE key='migration_probe'",
                    [],
                    |row| row.get::<_, String>(0)
                )
                .unwrap(),
            "бережём"
        );
    }

    #[test]
    fn fresh_database_and_catalog() {
        let start = std::time::Instant::now();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();
        let version: u32 = db
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        let count: u32 = db
            .query_row(
                "SELECT count(*) FROM vehicle_catalog WHERE kind='brand'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let years: (u32, u32) = db
            .query_row(
                "SELECT year_from, year_to FROM vehicle_catalog WHERE id='lada/2114/I-2001'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        let templates: u32 = db
            .query_row("SELECT count(*) FROM clients", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST);
        assert!(count >= 40);
        assert_eq!(years, (2001, 2013));
        assert_eq!(templates, 0);
        eprintln!("Schema and catalog initialized in {:?}", start.elapsed());
    }

    #[test]
    fn upgrade_preserves_version_one_settings() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(INITIAL_SCHEMA).unwrap();
        db.execute_batch(
            "PRAGMA user_version = 1;
            INSERT INTO settings VALUES ('user_name', 'Максим'), ('theme', 'dark');",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        for (key, expected) in [("user_name", "Максим"), ("theme", "dark")] {
            let value: String = db
                .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(value, expected);
        }
    }

    #[test]
    fn upgrades_every_supported_schema_version() {
        for version in 1..=LATEST {
            let mut db = Connection::open_in_memory().unwrap();
            db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
            migrate_to(&mut db, version).unwrap();
            db.execute(
                "INSERT INTO settings(key,value) VALUES('migration_probe',?1)",
                [version.to_string()],
            )
            .unwrap();
            if version >= 2 {
                db.execute(
                    "INSERT INTO products(name,stock,sale_price) VALUES('Проверка',7,12500)",
                    [],
                )
                .unwrap();
            }
            migrate(&mut db).unwrap();
            migrate(&mut db).unwrap();
            let final_version: u32 = db
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .unwrap();
            let probe: String = db
                .query_row(
                    "SELECT value FROM settings WHERE key='migration_probe'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(final_version, LATEST, "исходная версия {version}");
            assert_eq!(probe, version.to_string());
            if version >= 2 {
                let product: (i64, i64) = db
                    .query_row(
                        "SELECT stock,sale_price FROM products WHERE name='Проверка'",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .unwrap();
                assert_eq!(product, (7, 12500));
            }
            assert!(!db
                .prepare("PRAGMA foreign_key_check")
                .unwrap()
                .exists([])
                .unwrap());
        }
    }

    #[test]
    fn legacy_fixture_matches_audited_schema_without_personal_data() {
        const LEGACY: &str = include_str!("../tests/fixtures/legacy-0.3.1-schema.sql");
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(LEGACY).unwrap();
        for table in [
            "clients",
            "cars",
            "orders",
            "products",
            "order_services",
            "order_checklist",
            "order_items",
            "supplier_orders",
            "supplier_payments",
            "app_settings",
        ] {
            let exists: i64 = db
                .query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            let rows: i64 = db
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!((exists, rows), (1, 0), "таблица {table}");
        }
        for (table, columns) in [
            ("clients", &["full_name", "phone"][..]),
            ("cars", &["client_id", "brand", "model", "plate"][..]),
            (
                "orders",
                &[
                    "bay_number",
                    "assigned_master",
                    "date",
                    "start_time",
                    "ready_time",
                    "master_notes",
                ][..],
            ),
            (
                "products",
                &[
                    "purchase_price",
                    "is_consignment",
                    "supplier_url",
                    "is_supplier_item",
                ][..],
            ),
        ] {
            let mut statement = db.prepare(&format!("PRAGMA table_info({table})")).unwrap();
            let actual = statement
                .query_map([], |row| row.get::<_, String>(1))
                .unwrap()
                .collect::<rusqlite::Result<std::collections::HashSet<_>>>()
                .unwrap();
            for column in columns {
                assert!(actual.contains(*column), "{table}.{column}");
            }
        }
    }

    #[test]
    fn upgrade_v3_preserves_existing_order_items_and_links() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        db.execute_batch(INITIAL_SCHEMA).unwrap();
        db.execute_batch(DOMAIN_SCHEMA).unwrap();
        let tx = db.transaction().unwrap();
        install_catalog(&tx, false).unwrap();
        tx.execute_batch("INSERT INTO clients(name,phone) VALUES('Клиент','+79000000000');
            INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');
            INSERT INTO orders(client_id,vehicle_id) VALUES(1,1);
            INSERT INTO services(name,default_price) VALUES('Работа',100);
            INSERT INTO order_items(id,order_id,kind,service_id,name,default_price,price,quantity,completed)
              VALUES(59,1,'service',1,'Работа',100,150,2,1);
            INSERT INTO special_order_products(id,sku,name,name_key,price,available)
              VALUES(37,'A37','Старая позиция','старая позиция',45000,0);
            INSERT INTO order_items(id,order_id,kind,special_order_product_id,name,default_price,price,quantity,purchase_status)
              VALUES(60,1,'product',37,'Старая позиция',45000,50000,1,'ordered');
            PRAGMA user_version=3;").unwrap();
        tx.commit().unwrap();
        migrate(&mut db).unwrap();
        let row: (i64, i64, i64, i64, i64) = db
            .query_row(
                "SELECT id,service_id,price,quantity,completed FROM order_items WHERE id=59",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(row, (59, 1, 150, 2, 1));
        let old_product: (i64, i64, i64, i64, i64) = db
            .query_row(
                "SELECT p.price_list_id,p.price,p.available,i.special_order_product_id,i.price
             FROM order_items i JOIN special_order_products p ON p.id=i.special_order_product_id
             WHERE i.id=60",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();
        assert_eq!(old_product, (0, 45000, 0, 37, 50000));
        assert!(!db
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .exists([])
            .unwrap());
    }

    #[test]
    fn customer_directory_migration_preserves_records() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        migrate_to(&mut db, 5).unwrap();
        db.execute_batch(
            "INSERT INTO clients(name,phone,notes) VALUES('Клиент','+79000000000','Важно');
             INSERT INTO vehicles(client_id,generation_id,plate) VALUES(1,'lada/2114/I-2001','А111АА77');",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        let client: (String, String, i64) = db
            .query_row(
                "SELECT name,notes,archived FROM clients WHERE id=1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        let vehicle: (String, String, i64, bool) = db
            .query_row(
                "SELECT plate,notes,archived,created_at<>'' FROM vehicles WHERE id=1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(client, ("Клиент".into(), "Важно".into(), 0));
        assert_eq!(vehicle, ("А111АА77".into(), String::new(), 0, true));
    }

    #[test]
    fn failed_migration_rolls_back_without_advancing_version() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(INITIAL_SCHEMA).unwrap();
        db.execute_batch("PRAGMA user_version = 1; CREATE TABLE clients (id INTEGER);")
            .unwrap();
        assert!(migrate(&mut db).is_err());
        let version: u32 = db
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        let catalog: u32 = db
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name='vehicle_catalog'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!((version, catalog), (1, 0));
    }
}
