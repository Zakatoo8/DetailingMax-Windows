CREATE TABLE legacy_supplier_history (
    source TEXT NOT NULL,
    old_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','arrived')),
    created_at TEXT NOT NULL,
    received_at TEXT,
    notes TEXT NOT NULL,
    total INTEGER NOT NULL CHECK(total>=0),
    items TEXT NOT NULL,
    PRIMARY KEY(source,old_id)
) STRICT;
