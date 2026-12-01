ALTER TABLE supplier_batch_items ADD COLUMN retail INTEGER;
ALTER TABLE supplier_batches ADD COLUMN ordered_at TEXT;

UPDATE supplier_batch_items AS line
SET retail = (
  SELECT CASE WHEN line.source_order_id = 0 THEN p.price ELSE i.price END
  FROM special_order_products p
  LEFT JOIN order_items i ON i.id = line.source_id AND i.order_id = line.source_order_id
  WHERE p.id = line.supplier_product_id
)
WHERE line.batch_id IN (SELECT id FROM supplier_batches WHERE status = 'draft');
