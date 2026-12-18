-- DBStudio Web sample schema for MySQL 8 / MariaDB 11. Data is generated in SQL so the
-- file stays small. big_events has 1,000,000 rows for grid/paging tests.
CREATE DATABASE IF NOT EXISTS shop CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS hr CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON shop.* TO 'dbstudio'@'%' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON hr.* TO 'dbstudio'@'%' WITH GRANT OPTION;
-- The user & privilege manager needs to create accounts and read the grant tables.
GRANT PROCESS, CREATE USER ON *.* TO 'dbstudio'@'%';
GRANT SELECT ON mysql.* TO 'dbstudio'@'%';
FLUSH PRIVILEGES;
USE shop;

CREATE TABLE _digits (d TINYINT PRIMARY KEY);
INSERT INTO _digits VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9);
CREATE TABLE _seq (n INT PRIMARY KEY);
INSERT INTO _seq SELECT a.d + b.d*10 + c.d*100 + e.d*1000 + 1
FROM _digits a, _digits b, _digits c, _digits e;   -- 1..10000

CREATE TABLE categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  parent_id INT NULL,
  CONSTRAINT uq_categories_name UNIQUE (name),
  CONSTRAINT fk_categories_parent FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
) ENGINE=InnoDB COMMENT='Product categories (self-referencing tree)';

CREATE TABLE products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(32) NOT NULL,
  name VARCHAR(200) NOT NULL,
  category_id INT NOT NULL,
  price DECIMAL(10,2) NOT NULL,
  stock INT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('active','discontinued','draft') NOT NULL DEFAULT 'active',
  attributes JSON NULL,
  image BLOB NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NULL ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT uq_products_sku UNIQUE (sku),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories(id) ON UPDATE CASCADE,
  CONSTRAINT chk_products_price CHECK (price >= 0),
  INDEX idx_products_name (name),
  INDEX idx_products_cat_price (category_id, price DESC)
) ENGINE=InnoDB COMMENT='Product catalog';

CREATE TABLE customers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  first_name VARCHAR(60) NOT NULL,
  last_name VARCHAR(60) NOT NULL,
  country CHAR(2) NOT NULL,
  birth_date DATE NULL,
  is_vip BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_customers_email UNIQUE (email),
  INDEX idx_customers_country (country)
) ENGINE=InnoDB;

CREATE TABLE orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL,
  order_date DATETIME NOT NULL,
  status ENUM('pending','paid','shipped','cancelled') NOT NULL DEFAULT 'pending',
  total DECIMAL(12,2) NOT NULL DEFAULT 0,
  notes TEXT NULL,
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  INDEX idx_orders_date (order_date)
) ENGINE=InnoDB;

CREATE TABLE order_items (
  order_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity SMALLINT NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  line_total DECIMAL(12,2) AS (quantity * unit_price) STORED,
  PRIMARY KEY (order_id, product_id),
  CONSTRAINT fk_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_items_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT chk_items_qty CHECK (quantity > 0)
) ENGINE=InnoDB;

CREATE TABLE audit_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  table_name VARCHAR(64) NOT NULL,
  row_id INT NOT NULL,
  action VARCHAR(10) NOT NULL,
  old_value VARCHAR(255) NULL,
  new_value VARCHAR(255) NULL,
  changed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;

CREATE TABLE big_events (
  id BIGINT PRIMARY KEY,
  user_id INT NOT NULL,
  event_type VARCHAR(20) NOT NULL,
  value DOUBLE NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_big_events_user (user_id)
) ENGINE=InnoDB COMMENT='1M rows for paging/virtualization tests';

-- ---------- data ----------
INSERT INTO categories (id, name, description, parent_id) VALUES
 (1,'Electronics','Devices and gadgets',NULL),(2,'Computers','Laptops and desktops',1),
 (3,'Phones','Smartphones',1),(4,'Home','Home and kitchen',NULL),(5,'Kitchen','Cookware',4),
 (6,'Garden','Outdoor',4),(7,'Books','Printed and e-books',NULL),(8,'Toys','Kids and games',NULL);

INSERT INTO products (sku, name, category_id, price, stock, status, attributes, created_at)
SELECT CONCAT('SKU-', LPAD(n, 5, '0')),
       CONCAT(ELT(1 + n % 6, 'Classic','Smart','Eco','Pro','Mini','Ultra'), ' ',
              ELT(1 + n % 8, 'Lamp','Phone','Kettle','Novel','Drone','Chair','Laptop','Puzzle'), ' ', n),
       1 + n % 8,
       ROUND(4.99 + (n * 37) % 500 + (n % 100) / 100, 2),
       (n * 13) % 300,
       CASE WHEN n % 17 = 0 THEN 'discontinued' WHEN n % 23 = 0 THEN 'draft' ELSE 'active' END,
       IF(n % 3 = 0, JSON_OBJECT('color', ELT(1 + n % 4, 'red','green','blue','black'), 'weight_kg', (n % 50) / 10), NULL),
       '2024-01-01' + INTERVAL n DAY
FROM _seq WHERE n <= 120;

INSERT INTO customers (email, first_name, last_name, country, birth_date, is_vip, created_at)
SELECT CONCAT('customer', n, '@example.com'),
       ELT(1 + n % 10, 'Ava','Liam','Mia','Noah','Zoe','Ethan','Lea','Omar','Yuki','Sara'),
       ELT(1 + (n * 7) % 10, 'Smith','Garcia','Chen','Müller','Kim','Rossi','Dubois','Silva','Sato','Nowak'),
       ELT(1 + n % 8, 'US','DE','FR','JP','BR','KH','GB','IN'),
       IF(n % 11 = 0, NULL, '1960-01-01' + INTERVAL (n * 97) % 15000 DAY),
       n % 13 = 0,
       '2023-01-01' + INTERVAL (n * 3) % 700 DAY
FROM _seq WHERE n <= 500;

INSERT INTO orders (customer_id, order_date, status, total, notes)
SELECT 1 + (n * 7) % 500,
       '2024-01-01' + INTERVAL (n * 11) % 365 DAY + INTERVAL (n * 37) % 86400 SECOND,
       ELT(1 + n % 4, 'pending','paid','shipped','cancelled'),
       0,
       IF(n % 9 = 0, CONCAT('Gift wrap, order #', n), NULL)
FROM _seq WHERE n <= 3000;

INSERT INTO order_items (order_id, product_id, quantity, unit_price)
SELECT o.id, p.id, 1 + (o.id + k.d) % 5, p.price
FROM orders o
JOIN _digits k ON k.d < 1 + o.id % 4
JOIN products p ON p.id = 1 + (o.id * 7 + k.d * 31) % 120;

UPDATE orders o JOIN (SELECT order_id, SUM(line_total) s FROM order_items GROUP BY order_id) t
  ON t.order_id = o.id SET o.total = t.s;

INSERT INTO big_events (id, user_id, event_type, value, created_at)
SELECT s.n + (d1.d + d2.d * 10) * 10000,
       1 + (s.n * 31 + d1.d) % 50000,
       ELT(1 + (s.n + d2.d) % 5, 'view','click','purchase','signup','logout'),
       ((s.n * 7919 + d1.d * 104729) % 100000) / 100,
       '2024-01-01' + INTERVAL ((s.n + d1.d * 997 + d2.d * 9973) % 31536000) SECOND
FROM _seq s, _digits d1, _digits d2;

-- ---------- programmable objects ----------
CREATE VIEW v_order_summary AS
SELECT o.id AS order_id, o.order_date, o.status, c.email, CONCAT(c.first_name, ' ', c.last_name) AS customer,
       COUNT(i.product_id) AS item_count, o.total
FROM orders o
JOIN customers c ON c.id = o.customer_id
LEFT JOIN order_items i ON i.order_id = o.id
GROUP BY o.id, o.order_date, o.status, c.email, c.first_name, c.last_name, o.total;

DELIMITER //
CREATE FUNCTION fn_customer_lifetime_value(p_customer_id INT) RETURNS DECIMAL(14,2)
READS SQL DATA
BEGIN
  DECLARE v DECIMAL(14,2);
  SELECT COALESCE(SUM(total), 0) INTO v FROM orders WHERE customer_id = p_customer_id AND status <> 'cancelled';
  RETURN v;
END//

CREATE PROCEDURE sp_customer_orders(IN p_customer_id INT, OUT p_count INT)
BEGIN
  SELECT * FROM orders WHERE customer_id = p_customer_id ORDER BY order_date DESC;
  SELECT COUNT(*) INTO p_count FROM orders WHERE customer_id = p_customer_id;
END//

CREATE TRIGGER trg_orders_status_audit AFTER UPDATE ON orders
FOR EACH ROW
BEGIN
  IF NOT (OLD.status <=> NEW.status) THEN
    INSERT INTO audit_log (table_name, row_id, action, old_value, new_value)
    VALUES ('orders', NEW.id, 'UPDATE', OLD.status, NEW.status);
  END IF;
END//
DELIMITER ;

CREATE EVENT ev_purge_audit_log ON SCHEDULE EVERY 1 DAY DISABLE
  COMMENT 'Deletes audit rows older than 90 days'
  DO DELETE FROM audit_log WHERE changed_at < NOW() - INTERVAL 90 DAY;

DROP TABLE _seq;
DROP TABLE _digits;

-- ---------- hr: a second, small database ----------
USE hr;
CREATE TABLE departments (id INT PRIMARY KEY, name VARCHAR(80) NOT NULL);
CREATE TABLE employees (
  id INT AUTO_INCREMENT PRIMARY KEY,
  department_id INT NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  salary DECIMAL(10,2) NOT NULL,
  hired_on DATE NOT NULL,
  manager_id INT NULL,
  FOREIGN KEY (department_id) REFERENCES departments(id),
  FOREIGN KEY (manager_id) REFERENCES employees(id)
);
INSERT INTO departments VALUES (1,'Engineering'),(2,'Sales'),(3,'Support');
INSERT INTO employees (department_id, full_name, salary, hired_on, manager_id) VALUES
 (1,'Grace Hopper',150000,'2019-03-01',NULL),(1,'Alan Turing',140000,'2020-06-15',1),
 (2,'Ada Lovelace',120000,'2021-01-10',NULL),(3,'Linus Pauling',90000,'2022-09-01',3);

-- Marker read by the container healthcheck: seeding finished.
CREATE TABLE shop.seed_done (ok INT);
INSERT INTO shop.seed_done VALUES (1);
