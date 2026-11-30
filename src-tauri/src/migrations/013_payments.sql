CREATE TABLE customer_payments (
 id INTEGER PRIMARY KEY,
 order_id INTEGER NOT NULL REFERENCES orders(id),
 amount INTEGER NOT NULL CHECK(amount>0),
 method TEXT NOT NULL CHECK(method IN ('cash','card')),
 paid_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX customer_payments_order ON customer_payments(order_id);
CREATE TABLE supplier_batch_payments (
 id INTEGER PRIMARY KEY,
 batch_id INTEGER NOT NULL REFERENCES supplier_batches(id),
 amount INTEGER NOT NULL CHECK(amount>0),
 paid_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX supplier_batch_payments_batch ON supplier_batch_payments(batch_id);
