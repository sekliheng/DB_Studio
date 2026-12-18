import pg from 'pg';

/** Direct access to the Docker PostgreSQL, for setting up and checking test tables. */
export async function withPg<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({
    host: '127.0.0.1',
    port: 15432,
    user: 'dbstudio',
    password: 'dbstudio_pw',
    database: 'dbstudio',
  });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Recreate the data-editor test tables in schema shop. */
export async function resetDataTables(): Promise<void> {
  await withPg(async (c) => {
    await c.query(`
      DROP TABLE IF EXISTS shop.e2e_people;
      DROP TABLE IF EXISTS shop.e2e_nopk;
      CREATE TABLE shop.e2e_people (
        id int PRIMARY KEY,
        name text NOT NULL,
        email text,
        category_id int REFERENCES shop.categories(id),
        active boolean NOT NULL DEFAULT true,
        notes text
      );
      INSERT INTO shop.e2e_people (id, name, email, category_id)
      SELECT g, 'Person ' || lpad(g::text, 2, '0'), 'p' || g || '@example.com', NULL
      FROM generate_series(1, 30) g;
      CREATE TABLE shop.e2e_nopk (a int, b text);
      INSERT INTO shop.e2e_nopk VALUES (1, 'x'), (2, 'y');
    `);
  });
}

/** Drop the data-editor test tables again (other suites list the schema's tables). */
export async function dropDataTables(): Promise<void> {
  await withPg((c) => c.query('DROP TABLE IF EXISTS shop.e2e_people, shop.e2e_nopk'));
}
