use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::Deserialize;

const INITIAL_SCHEMA: &str = "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);";
const DOMAIN_SCHEMA: &str = include_str!("migrations/002_domain.sql");
const CATALOG: &str = include_str!("../../src/lib/vehicle-catalog.json");
pub(crate) const LATEST: u32 = 3;

type MigrationError = Box<dyn std::error::Error + Send + Sync>;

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
    generations: Vec<Generation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Generation {
    name: String,
    year_from: u32,
    year_to: Option<u32>,
}

pub fn migrate(db: &mut Connection) -> Result<(), MigrationError> {
    loop {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current: u32 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if current >= LATEST {
            if current > LATEST {
                return Err("База данных создана более новой версией DetailingMax.".into());
            }
            return Ok(());
        }
        let next = current + 1;
        match next {
            1 => tx.execute_batch(INITIAL_SCHEMA)?,
            2 => tx.execute_batch(DOMAIN_SCHEMA)?,
            3 => install_catalog(&tx)?,
            _ => unreachable!(),
        }
        tx.pragma_update(None, "user_version", next)?;
        tx.commit()?;
    }
}

fn install_catalog(tx: &Transaction<'_>) -> Result<(), MigrationError> {
    let brands: Vec<Brand> = serde_json::from_str(CATALOG)?;
    let mut insert = tx.prepare(
        "INSERT INTO vehicle_catalog (id, parent_id, kind, name, aliases, year_from, year_to)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for brand in brands {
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
                "[]",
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
                    "[]",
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
