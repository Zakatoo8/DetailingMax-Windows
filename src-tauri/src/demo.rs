use rusqlite::{Connection, OptionalExtension, TransactionBehavior};

pub fn run(identifier: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let directory = match std::env::var_os("DETAILINGMAX_TEST_DATA") {
        Some(path) => std::path::PathBuf::from(path),
        None => std::path::PathBuf::from(std::env::var_os("APPDATA").ok_or("APPDATA is missing")?)
            .join(identifier),
    };
    let mut db = crate::settings::open(&directory)?;
    if seed(&mut db)? {
        println!("Демо-данные добавлены.");
    } else {
        println!("Демо-данные уже добавлены.");
    }
    Ok(())
}

fn seed(db: &mut Connection) -> rusqlite::Result<bool> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let marker: Option<String> = tx
        .query_row(
            "SELECT value FROM settings WHERE key='demo_seed_v1'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if marker.is_some() {
        return Ok(false);
    }
    tx.execute_batch(include_str!("migrations/demo.sql"))?;
    tx.execute("INSERT INTO settings VALUES ('demo_seed_v1', '1')", [])?;
    tx.commit()?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_is_opt_in_and_idempotent() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        crate::migrations::migrate(&mut db).unwrap();
        assert!(seed(&mut db).unwrap());
        assert!(!seed(&mut db).unwrap());
        for table in ["clients", "vehicles", "orders"] {
            let count: u32 = db
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(count, 4);
        }
    }
}
