CREATE TABLE supplier_batches (
 id INTEGER PRIMARY KEY,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','ordered','received','cancelled')),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE UNIQUE INDEX supplier_single_draft ON supplier_batches(status) WHERE status='draft';
CREATE TABLE supplier_batch_items (
 batch_id INTEGER NOT NULL REFERENCES supplier_batches(id),
 source_id INTEGER NOT NULL,
 source_order_id INTEGER NOT NULL,
 supplier_product_id INTEGER NOT NULL REFERENCES special_order_products(id),
 name TEXT NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity>0),
 cost INTEGER,
 PRIMARY KEY(batch_id,source_id)
) STRICT;
CREATE TABLE supplier_stock_links (
 supplier_product_id INTEGER PRIMARY KEY REFERENCES special_order_products(id),
 product_id INTEGER NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE
) STRICT;
