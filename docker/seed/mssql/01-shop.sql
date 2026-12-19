-- DBStudio Web sample schema for SQL Server 2022. big_events has 1,000,000 rows.
CREATE DATABASE shop;
GO
USE master;
IF SUSER_ID('dbstudio') IS NULL CREATE LOGIN dbstudio WITH PASSWORD = 'Dbstudio_pw1!', CHECK_POLICY = OFF;
GRANT VIEW SERVER STATE TO dbstudio;
-- Server monitor (KILL, sp_configure) and the user manager (logins). Test server only.
GRANT ALTER ANY CONNECTION, ALTER SETTINGS, ALTER ANY LOGIN TO dbstudio;
GO
USE shop;
GO
CREATE USER dbstudio FOR LOGIN dbstudio;
ALTER ROLE db_owner ADD MEMBER dbstudio;
GO
CREATE SCHEMA sales;
GO
CREATE TABLE dbo._digits (d TINYINT PRIMARY KEY);
INSERT INTO dbo._digits VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9);
SELECT a.d + b.d*10 + c.d*100 + e.d*1000 + 1 AS n INTO dbo._seq FROM _digits a, _digits b, _digits c, _digits e;
GO
CREATE SEQUENCE dbo.invoice_number_seq START WITH 1000 INCREMENT BY 1;

CREATE TABLE dbo.categories (
  id INT IDENTITY(1,1) PRIMARY KEY,
  name NVARCHAR(100) NOT NULL CONSTRAINT uq_categories_name UNIQUE,
  description NVARCHAR(MAX) NULL,
  parent_id INT NULL CONSTRAINT fk_categories_parent REFERENCES dbo.categories(id)
);

CREATE TABLE dbo.products (
  id INT IDENTITY(1,1) PRIMARY KEY,
  sku VARCHAR(32) NOT NULL CONSTRAINT uq_products_sku UNIQUE,
  name NVARCHAR(200) NOT NULL,
  category_id INT NOT NULL CONSTRAINT fk_products_category REFERENCES dbo.categories(id) ON UPDATE CASCADE,
  price DECIMAL(10,2) NOT NULL CONSTRAINT chk_products_price CHECK (price >= 0),
  stock INT NOT NULL CONSTRAINT df_products_stock DEFAULT 0,
  status VARCHAR(20) NOT NULL CONSTRAINT df_products_status DEFAULT 'active',
  attributes NVARCHAR(MAX) NULL CONSTRAINT chk_products_json CHECK (attributes IS NULL OR ISJSON(attributes) = 1),
  image VARBINARY(MAX) NULL,
  created_at DATETIME2(3) NOT NULL CONSTRAINT df_products_created DEFAULT SYSUTCDATETIME()
);
CREATE INDEX idx_products_name ON dbo.products (name);

CREATE TABLE sales.customers (
  id INT IDENTITY(1,1) PRIMARY KEY,
  email VARCHAR(254) NOT NULL CONSTRAINT uq_customers_email UNIQUE,
  first_name NVARCHAR(60) NOT NULL,
  last_name NVARCHAR(60) NOT NULL,
  country CHAR(2) NOT NULL,
  birth_date DATE NULL,
  is_vip BIT NOT NULL CONSTRAINT df_customers_vip DEFAULT 0,
  created_at DATETIMEOFFSET NOT NULL CONSTRAINT df_customers_created DEFAULT SYSDATETIMEOFFSET()
);

CREATE TABLE sales.orders (
  id INT IDENTITY(1,1) PRIMARY KEY,
  customer_id INT NOT NULL CONSTRAINT fk_orders_customer REFERENCES sales.customers(id) ON DELETE CASCADE,
  order_date DATETIME2(0) NOT NULL,
  status VARCHAR(20) NOT NULL CONSTRAINT df_orders_status DEFAULT 'pending',
  total DECIMAL(12,2) NOT NULL CONSTRAINT df_orders_total DEFAULT 0,
  notes NVARCHAR(MAX) NULL,
  invoice_no BIGINT NULL CONSTRAINT df_orders_invoice DEFAULT (NEXT VALUE FOR dbo.invoice_number_seq)
);
CREATE INDEX idx_orders_date ON sales.orders (order_date);

CREATE TABLE sales.order_items (
  order_id INT NOT NULL CONSTRAINT fk_items_order REFERENCES sales.orders(id) ON DELETE CASCADE,
  product_id INT NOT NULL CONSTRAINT fk_items_product REFERENCES dbo.products(id),
  quantity SMALLINT NOT NULL CONSTRAINT chk_items_qty CHECK (quantity > 0),
  unit_price DECIMAL(10,2) NOT NULL,
  line_total AS (quantity * unit_price) PERSISTED,
  CONSTRAINT pk_order_items PRIMARY KEY (order_id, product_id)
);

CREATE TABLE dbo.audit_log (
  id BIGINT IDENTITY(1,1) PRIMARY KEY,
  table_name SYSNAME NOT NULL,
  row_id INT NOT NULL,
  action VARCHAR(10) NOT NULL,
  old_value NVARCHAR(255) NULL,
  new_value NVARCHAR(255) NULL,
  changed_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE TABLE dbo.big_events (
  id BIGINT PRIMARY KEY,
  user_id INT NOT NULL,
  event_type VARCHAR(20) NOT NULL,
  value FLOAT NOT NULL,
  created_at DATETIME2(0) NOT NULL
);
GO
-- ---------- data ----------
SET IDENTITY_INSERT dbo.categories ON;
INSERT INTO dbo.categories (id, name, description, parent_id) VALUES
 (1,'Electronics','Devices and gadgets',NULL),(2,'Computers','Laptops and desktops',1),
 (3,'Phones','Smartphones',1),(4,'Home','Home and kitchen',NULL),(5,'Kitchen','Cookware',4),
 (6,'Garden','Outdoor',4),(7,'Books','Printed and e-books',NULL),(8,'Toys','Kids and games',NULL);
SET IDENTITY_INSERT dbo.categories OFF;

INSERT INTO dbo.products (sku, name, category_id, price, stock, status, attributes, created_at)
SELECT 'SKU-' + RIGHT('00000' + CAST(n AS VARCHAR(5)), 5),
       CHOOSE(1 + n % 6, 'Classic','Smart','Eco','Pro','Mini','Ultra') + ' ' +
       CHOOSE(1 + n % 8, 'Lamp','Phone','Kettle','Novel','Drone','Chair','Laptop','Puzzle') + ' ' + CAST(n AS VARCHAR(5)),
       1 + n % 8,
       ROUND(4.99 + (n * 37) % 500 + (n % 100) / 100.0, 2),
       (n * 13) % 300,
       CASE WHEN n % 17 = 0 THEN 'discontinued' WHEN n % 23 = 0 THEN 'draft' ELSE 'active' END,
       CASE WHEN n % 3 = 0 THEN '{"color":"' + CHOOSE(1 + n % 4, 'red','green','blue','black') + '"}' END,
       DATEADD(DAY, n, '2024-01-01')
FROM dbo._seq WHERE n <= 120;

INSERT INTO sales.customers (email, first_name, last_name, country, birth_date, is_vip, created_at)
SELECT 'customer' + CAST(n AS VARCHAR(5)) + '@example.com',
       CHOOSE(1 + n % 10, 'Ava','Liam','Mia','Noah','Zoe','Ethan','Lea','Omar','Yuki','Sara'),
       CHOOSE(1 + (n * 7) % 10, 'Smith','Garcia','Chen',N'Müller','Kim','Rossi','Dubois','Silva','Sato','Nowak'),
       CHOOSE(1 + n % 8, 'US','DE','FR','JP','BR','KH','GB','IN'),
       CASE WHEN n % 11 <> 0 THEN DATEADD(DAY, (n * 97) % 15000, '1960-01-01') END,
       CASE WHEN n % 13 = 0 THEN 1 ELSE 0 END,
       DATEADD(DAY, (n * 3) % 700, CAST('2023-01-01' AS DATETIMEOFFSET))
FROM dbo._seq WHERE n <= 500;

INSERT INTO sales.orders (customer_id, order_date, status, notes)
SELECT 1 + (n * 7) % 500,
       DATEADD(SECOND, (n * 37) % 86400, DATEADD(DAY, (n * 11) % 365, CAST('2024-01-01' AS DATETIME2(0)))),
       CHOOSE(1 + n % 4, 'pending','paid','shipped','cancelled'),
       CASE WHEN n % 9 = 0 THEN 'Gift wrap, order #' + CAST(n AS VARCHAR(5)) END
FROM dbo._seq WHERE n <= 3000;

INSERT INTO sales.order_items (order_id, product_id, quantity, unit_price)
SELECT o.id, p.id, 1 + (o.id + k.d) % 5, p.price
FROM sales.orders o
JOIN dbo._digits k ON k.d < 1 + o.id % 4
JOIN dbo.products p ON p.id = 1 + (o.id * 7 + k.d * 31) % 120;

UPDATE o SET total = t.s
FROM sales.orders o JOIN (SELECT order_id, SUM(line_total) s FROM sales.order_items GROUP BY order_id) t ON t.order_id = o.id;

INSERT INTO dbo.big_events WITH (TABLOCK) (id, user_id, event_type, value, created_at)
SELECT CAST(s.n AS BIGINT) + (d1.d + d2.d * 10) * 10000,
       1 + (s.n * 31 + d1.d) % 50000,
       CHOOSE(1 + (s.n + d2.d) % 5, 'view','click','purchase','signup','logout'),
       ((CAST(s.n AS BIGINT) * 7919 + d1.d * 104729) % 100000) / 100.0,
       DATEADD(SECOND, (s.n + d1.d * 997 + d2.d * 9973) % 31536000, CAST('2024-01-01' AS DATETIME2(0)))
FROM dbo._seq s, dbo._digits d1, dbo._digits d2;
CREATE INDEX idx_big_events_user ON dbo.big_events (user_id);
DROP TABLE dbo._seq;
DROP TABLE dbo._digits;
GO
-- ---------- programmable objects ----------
CREATE VIEW sales.v_order_summary AS
SELECT o.id AS order_id, o.order_date, o.status, c.email, c.first_name + ' ' + c.last_name AS customer,
       COUNT(i.product_id) AS item_count, o.total
FROM sales.orders o
JOIN sales.customers c ON c.id = o.customer_id
LEFT JOIN sales.order_items i ON i.order_id = o.id
GROUP BY o.id, o.order_date, o.status, c.email, c.first_name, c.last_name, o.total;
GO
CREATE FUNCTION sales.fn_customer_lifetime_value (@customer_id INT) RETURNS DECIMAL(14,2) AS
BEGIN
  RETURN (SELECT COALESCE(SUM(total), 0) FROM sales.orders WHERE customer_id = @customer_id AND status <> 'cancelled');
END;
GO
CREATE PROCEDURE sales.sp_customer_orders @customer_id INT, @count INT OUTPUT AS
BEGIN
  SET NOCOUNT ON;
  SELECT * FROM sales.orders WHERE customer_id = @customer_id ORDER BY order_date DESC;
  SELECT @count = COUNT(*) FROM sales.orders WHERE customer_id = @customer_id;
END;
GO
CREATE TRIGGER sales.trg_orders_status_audit ON sales.orders AFTER UPDATE AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO dbo.audit_log (table_name, row_id, action, old_value, new_value)
  SELECT 'orders', i.id, 'UPDATE', d.status, i.status
  FROM inserted i JOIN deleted d ON d.id = i.id WHERE d.status <> i.status;
END;
GO
CREATE SYNONYM dbo.orders FOR sales.orders;
GO
-- Marker read by seed.sh: seeding finished.
CREATE TABLE dbo.seed_done (ok INT);
INSERT INTO dbo.seed_done VALUES (1);
GO
