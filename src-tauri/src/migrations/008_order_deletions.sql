CREATE TABLE order_deletions (
    order_id INTEGER PRIMARY KEY,
    actor TEXT NOT NULL,
    deleted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    snapshot TEXT NOT NULL
) STRICT;
ALTER TABLE orders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
