ALTER TABLE vehicles ADD COLUMN legacy_plate TEXT;
ALTER TABLE orders ADD COLUMN legacy_price_adjustment INTEGER NOT NULL DEFAULT 0;
