CREATE TABLE price_lists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    price_date TEXT,
    imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    is_current INTEGER NOT NULL CHECK (is_current IN (0, 1)),
    items_count INTEGER NOT NULL CHECK (items_count >= 0)
) STRICT;
CREATE UNIQUE INDEX price_lists_current ON price_lists(is_current) WHERE is_current = 1;

INSERT INTO price_lists (id, file_name, price_date, is_current, items_count)
SELECT 0, '', NULL, 0, count(*) FROM special_order_products;

CREATE TABLE special_order_products_v5 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    price_list_id INTEGER NOT NULL DEFAULT 0 REFERENCES price_lists(id) ON DELETE CASCADE,
    sku TEXT,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    cost INTEGER CHECK (cost >= 0),
    price INTEGER CHECK (price >= 0),
    stock INTEGER CHECK (stock >= 0),
    section TEXT NOT NULL DEFAULT '',
    subsection TEXT NOT NULL DEFAULT '',
    detail_section TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    short_name TEXT NOT NULL DEFAULT '',
    source_row INTEGER CHECK (source_row > 0),
    availability TEXT NOT NULL DEFAULT '',
    available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(price_list_id, sku),
    UNIQUE(price_list_id, source_row)
) STRICT;

INSERT INTO special_order_products_v5 (id, sku, name, name_key, category, price, availability, available, updated_at, short_name)
SELECT id, sku, name, name_key, category, price, availability, available, updated_at, name
FROM special_order_products;

CREATE TABLE price_headings (
    heading_key TEXT PRIMARY KEY,
    level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 3),
    title TEXT NOT NULL
) STRICT;

CREATE TABLE order_items_v5 (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('service', 'product', 'custom')),
    service_id INTEGER REFERENCES services(id),
    product_id INTEGER REFERENCES products(id),
    special_order_product_id INTEGER REFERENCES special_order_products_v5(id),
    name TEXT NOT NULL,
    default_price INTEGER NOT NULL CHECK (default_price >= 0),
    price INTEGER NOT NULL CHECK (price >= 0),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    purchase_status TEXT CHECK (purchase_status IN ('needed', 'ordered', 'received')),
    CHECK (
        (kind = 'service' AND service_id IS NOT NULL AND product_id IS NULL AND special_order_product_id IS NULL)
        OR (kind = 'product' AND service_id IS NULL AND (product_id IS NULL) != (special_order_product_id IS NULL))
        OR (kind = 'custom' AND service_id IS NULL AND product_id IS NULL AND special_order_product_id IS NULL)
    ),
    CHECK ((purchase_status IS NULL) = (special_order_product_id IS NULL))
) STRICT;

INSERT INTO order_items_v5 (id, order_id, kind, service_id, product_id, special_order_product_id, name, default_price, price, quantity, completed, purchase_status)
SELECT id, order_id, kind, service_id, product_id, special_order_product_id, name, default_price, price, quantity, completed, purchase_status
FROM order_items;
DROP TABLE order_items;
DROP TABLE special_order_products;
ALTER TABLE special_order_products_v5 RENAME TO special_order_products;
ALTER TABLE order_items_v5 RENAME TO order_items;
CREATE INDEX order_items_order ON order_items(order_id);

CREATE UNIQUE INDEX special_products_legacy_name ON special_order_products(name_key)
WHERE price_list_id = 0 AND sku IS NULL;
CREATE INDEX special_products_list_sort ON special_order_products(price_list_id, sort_order, id);
CREATE INDEX order_items_special_product ON order_items(special_order_product_id)
WHERE special_order_product_id IS NOT NULL;
