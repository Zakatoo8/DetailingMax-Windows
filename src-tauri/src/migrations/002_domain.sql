CREATE TABLE vehicle_catalog (
    id TEXT PRIMARY KEY NOT NULL,
    parent_id TEXT REFERENCES vehicle_catalog(id),
    kind TEXT NOT NULL CHECK (kind IN ('brand', 'model', 'generation')),
    name TEXT NOT NULL,
    aliases TEXT NOT NULL DEFAULT '[]',
    year_from INTEGER,
    year_to INTEGER
) STRICT;
CREATE INDEX vehicle_catalog_parent ON vehicle_catalog(parent_id);

CREATE TABLE clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE vehicles (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    generation_id TEXT NOT NULL REFERENCES vehicle_catalog(id),
    plate TEXT NOT NULL UNIQUE
) STRICT;
CREATE INDEX vehicles_client ON vehicles(client_id);

CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'ready', 'archived')),
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    status_changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    note TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX orders_status_received_at ON orders(status, received_at);
CREATE INDEX orders_received_at ON orders(received_at);
CREATE INDEX orders_client ON orders(client_id);

CREATE TABLE services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    default_price INTEGER NOT NULL CHECK (default_price >= 0),
    description TEXT NOT NULL DEFAULT '',
    duration_minutes INTEGER CHECK (duration_minutes > 0),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;

CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    stock INTEGER NOT NULL DEFAULT 0,
    purchase_price INTEGER CHECK (purchase_price >= 0),
    sale_price INTEGER NOT NULL CHECK (sale_price >= 0),
    low_stock_threshold INTEGER NOT NULL DEFAULT 2 CHECK (low_stock_threshold >= 0),
    note TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;

CREATE TABLE special_order_products (
    id INTEGER PRIMARY KEY,
    sku TEXT UNIQUE,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL CHECK (price >= 0),
    availability TEXT NOT NULL DEFAULT '',
    available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE UNIQUE INDEX special_products_without_sku ON special_order_products(name_key) WHERE sku IS NULL;

CREATE TABLE order_items (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('service', 'product')),
    service_id INTEGER REFERENCES services(id),
    product_id INTEGER REFERENCES products(id),
    special_order_product_id INTEGER REFERENCES special_order_products(id),
    name TEXT NOT NULL,
    default_price INTEGER NOT NULL CHECK (default_price >= 0),
    price INTEGER NOT NULL CHECK (price >= 0),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    purchase_status TEXT CHECK (purchase_status IN ('needed', 'ordered', 'received')),
    CHECK (
        (kind = 'service' AND service_id IS NOT NULL AND product_id IS NULL AND special_order_product_id IS NULL)
        OR (kind = 'product' AND service_id IS NULL AND (product_id IS NULL) != (special_order_product_id IS NULL))
    ),
    CHECK ((purchase_status IS NULL) = (special_order_product_id IS NULL))
) STRICT;
CREATE INDEX order_items_order ON order_items(order_id);

CREATE TABLE appointments (
    id INTEGER PRIMARY KEY,
    starts_at TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    client_id INTEGER NOT NULL REFERENCES clients(id),
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    comment TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX appointments_starts_at ON appointments(starts_at);

CREATE TABLE import_profiles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    sheet TEXT,
    header_row INTEGER NOT NULL CHECK (header_row >= 0),
    mapping TEXT NOT NULL
) STRICT;

CREATE TABLE order_changes (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    kind TEXT NOT NULL,
    previous_value TEXT,
    new_value TEXT
) STRICT;
CREATE INDEX order_changes_order ON order_changes(order_id);
