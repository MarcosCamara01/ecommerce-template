SET search_path = app_private;
INSERT INTO "user" (id, name, email, role, email_verified) VALUES
  ('alice', 'Alice', 'alice@example.test', 'user', true),
  ('bob', 'Bob', 'bob@example.test', 'admin', true);
INSERT INTO products_items (name, description, price, category, img, archived_at)
  SELECT 'Shirt ' || i, 'Cotton', 15.99, 't-shirts', '/shirt.jpg',
    CASE WHEN i = 23 THEN now() END FROM generate_series(1, 23) i;
INSERT INTO products_variants (product_id, stripe_id, color, sizes, images, archived_at) VALUES
  (1, 'price_private', 'blue', '{S,M}', '{}', NULL),
  (1, 'price_archived', 'red', '{M}', '{}', now());
INSERT INTO cart_items (user_id, variant_id, size, stripe_id) VALUES
  ('alice', 1, 'S', 'price_private'), ('bob', 1, 'M', 'price_private');
INSERT INTO order_items (user_id, delivery_date, order_number) VALUES
  ('alice', now(), 1001), ('bob', now(), 1002);
INSERT INTO order_products
  (order_id, variant_id, quantity, size, unit_amount, currency, product_name, variant_color, image_url)
VALUES
  (1, 1, 1, 'S', 1599, 'eur', 'Tee', 'blue', '/shirt.jpg'),
  (2, 1, 1, 'M', 1599, 'eur', 'Private', 'blue', '/shirt.jpg');
INSERT INTO checkout_intents (id, user_id, items, expires_at) VALUES
  ('a', 'alice', '[]', now()), ('b', 'bob', '[]', now());
INSERT INTO fulfillment_work (checkout_session_id, state) VALUES ('cs_private', 'needs_attention');
INSERT INTO catalog_sync_operations (id, product_id, active_product_id, action, state, target)
  VALUES (gen_random_uuid(), 1, 1, 'upsert', 'pending', '{}');
