CREATE TABLE order_items_v4 (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('service', 'product', 'custom')),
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
        OR (kind = 'custom' AND service_id IS NULL AND product_id IS NULL AND special_order_product_id IS NULL)
    ),
    CHECK ((purchase_status IS NULL) = (special_order_product_id IS NULL))
) STRICT;

INSERT INTO order_items_v4 (id, order_id, kind, service_id, product_id, special_order_product_id, name, default_price, price, quantity, completed, purchase_status)
SELECT id, order_id, kind, service_id, product_id, special_order_product_id, name, default_price, price, quantity, completed, purchase_status
FROM order_items;
DROP TABLE order_items;
ALTER TABLE order_items_v4 RENAME TO order_items;
CREATE INDEX order_items_order ON order_items(order_id);
