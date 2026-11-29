CREATE TABLE work_resources (
 id INTEGER PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('bay','worker')),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))
) STRICT;
CREATE UNIQUE INDEX work_resources_name ON work_resources(kind, lower(trim(name)));
ALTER TABLE appointments ADD COLUMN bay_id INTEGER REFERENCES work_resources(id);
ALTER TABLE appointments ADD COLUMN worker_id INTEGER REFERENCES work_resources(id);
CREATE INDEX appointments_bay_time ON appointments(bay_id, starts_at);
CREATE TABLE appointment_changes (
 id INTEGER PRIMARY KEY,
 appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
 order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
 actor TEXT NOT NULL,
 changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 previous_value TEXT,
 new_value TEXT NOT NULL
) STRICT;

-- Preserve dependants while extending the order status constraint.
CREATE TEMP TABLE saved_items AS SELECT * FROM order_items;
CREATE TEMP TABLE saved_order_changes AS SELECT * FROM order_changes;
CREATE TEMP TABLE saved_links AS SELECT id,order_id FROM appointments;
CREATE TEMP TABLE saved_schedule_changes AS SELECT id,order_id FROM appointment_changes;
CREATE TABLE orders_v7 (
 id INTEGER PRIMARY KEY,
 client_id INTEGER NOT NULL REFERENCES clients(id),
 vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
 status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('planned','in_progress','ready','archived')),
 received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 status_changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 note TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO orders_v7 SELECT * FROM orders;
DROP TABLE orders;
ALTER TABLE orders_v7 RENAME TO orders;
INSERT INTO order_items SELECT * FROM saved_items;
INSERT INTO order_changes SELECT * FROM saved_order_changes;
UPDATE appointments SET order_id=(SELECT order_id FROM saved_links WHERE saved_links.id=appointments.id);
UPDATE appointment_changes SET order_id=(SELECT order_id FROM saved_schedule_changes WHERE saved_schedule_changes.id=appointment_changes.id);
DROP TABLE saved_items;
DROP TABLE saved_order_changes;
DROP TABLE saved_links;
DROP TABLE saved_schedule_changes;
CREATE INDEX orders_status_received_at ON orders(status,received_at);
CREATE INDEX orders_received_at ON orders(received_at);
CREATE INDEX orders_client ON orders(client_id);
