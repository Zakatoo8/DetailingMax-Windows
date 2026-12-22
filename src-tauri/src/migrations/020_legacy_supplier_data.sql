CREATE TABLE legacy_supplier_payments (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    old_id INTEGER NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    notes TEXT,
    paid_at TEXT NOT NULL,
    UNIQUE(source, old_id)
) STRICT;

ALTER TABLE special_order_products ADD COLUMN legacy_details TEXT;
