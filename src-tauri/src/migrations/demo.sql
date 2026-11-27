INSERT INTO clients (name, phone) VALUES
 ('Демо · Алексей', '+79000000131'), ('Демо · Елена', '+79000000132'),
 ('Демо · Дмитрий', '+79000000133'), ('Демо · Иван', '+79000000134');

INSERT INTO vehicles (client_id, generation_id, plate)
 SELECT id, 'bmw/3-series/E90-2005', 'А777АА77' FROM clients WHERE phone = '+79000000131'
 UNION ALL SELECT id, 'toyota/camry/XV70-2017', 'К482ТН99' FROM clients WHERE phone = '+79000000132'
 UNION ALL SELECT id, 'kia/k5/DL3-2019', 'Р090ОС177' FROM clients WHERE phone = '+79000000133'
 UNION ALL SELECT id, 'mercedes-benz/e-class/W213-2016', 'М555ММ77' FROM clients WHERE phone = '+79000000134';

INSERT INTO orders (client_id, vehicle_id, status)
 SELECT client_id, id, CASE plate WHEN 'К482ТН99' THEN 'ready'
                                 WHEN 'М555ММ77' THEN 'archived' ELSE 'in_progress' END
 FROM vehicles
 WHERE plate IN ('А777АА77', 'К482ТН99', 'Р090ОС177', 'М555ММ77');

INSERT INTO services (name, category, default_price) VALUES
 ('Полировка кузова', 'Кузов', 1200000),
 ('Химчистка салона', 'Салон', 900000),
 ('Установка сабвуфера', 'Установка', 700000);

INSERT INTO products (name, category, stock, sale_price) VALUES
 ('Магнитола Pioneer', 'Мультимедиа', 4, 1850000),
 ('Видеорегистратор 70mai', 'Электроника', 2, 790000);

INSERT INTO special_order_products (sku, name, name_key, category, price) VALUES
 ('FC-210', 'Сабвуфер Focal', 'сабвуферfocal', 'Мультимедиа', 2940000),
 ('AL-4402', 'Камера Alpine', 'камераalpine', 'Электроника', 650000);

INSERT INTO order_items (order_id, kind, service_id, name, default_price, price, quantity, completed)
 SELECT orders.id, 'service', services.id, services.name, services.default_price, services.default_price, 1,
        orders.status != 'in_progress'
 FROM orders JOIN vehicles ON vehicles.id = orders.vehicle_id
 CROSS JOIN services
 WHERE vehicles.plate IN ('А777АА77', 'К482ТН99', 'Р090ОС177', 'М555ММ77')
   AND services.id = (SELECT max(id) FROM services WHERE name='Полировка кузова');
