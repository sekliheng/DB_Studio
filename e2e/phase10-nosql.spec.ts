import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { expand, signInAdmin, treeNode } from './helpers';

// Needs the MongoDB and Redis containers of `pnpm db:up`.
const MONGO = {
  name: 'E2E Mongo',
  engine: 'mongodb',
  host: '127.0.0.1',
  port: 27018,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'shop',
};
const REDIS = { name: 'E2E Redis', engine: 'redis', host: '127.0.0.1', port: 16379 };

/** Create (or reuse) a connection and run something on it through the API. */
async function connection(page: Page, data: { name: string }): Promise<string> {
  const list = (await (await page.request.get('/api/connections')).json()) as {
    connections: { id: string; name: string }[];
  };
  const found = list.connections.find((c) => c.name === data.name);
  if (found) return found.id;
  const res = await page.request.post('/api/connections', { data });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}
const dropCollection = async (page: Page, id: string) =>
  page.request.post(`/api/connections/${id}/mongo/change`, {
    data: {
      change: { kind: 'dropCollection', database: 'dbs_e2e', collection: 'people' },
      execute: true,
      confirm: true,
    },
  });
const redisCommand = async (page: Page, id: string, command: string) =>
  page.request.post(`/api/connections/${id}/redis/command`, {
    data: { database: 'db12', command, confirm: true },
  });

/** Type into the document editor, at the end of the line showing `after`. */
async function typeDocument(page: Page, text: string, after?: string) {
  const lines = page.getByRole('dialog').locator('.monaco-editor .view-lines');
  if (after) await lines.getByText(after).click();
  else await lines.click();
  await page.keyboard.insertText(text);
}
const execute = (page: Page) => page.getByRole('button', { name: 'Execute' }).click();

test.describe('MongoDB and Redis', () => {
  test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message, e.stack?.slice(0, 900)));
    await signInAdmin(page);
  });

  test('creates a MongoDB connection in the dialog and browses a collection', async ({
    page,
  }, info) => {
    await page.getByRole('toolbar', { name: 'Main toolbar' }).getByText('Connection').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'MongoDB' }).click();
    await dialog.getByLabel('Connection name').fill(MONGO.name);
    await dialog.getByLabel('Host', { exact: true }).fill(MONGO.host);
    await dialog.getByLabel('Port', { exact: true }).fill(String(MONGO.port));
    await dialog.getByLabel('User name').fill(MONGO.username);
    await dialog.locator('#conn-password').fill(MONGO.password);
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByRole('status')).toContainText('MongoDB 7');
    await dialog.getByRole('button', { name: 'Save' }).click();

    await treeNode(page, MONGO.name).dblclick();
    await expand(page, 'shop');
    await expand(page, 'Collections');
    await treeNode(page, 'customers').dblclick();
    await expect(page.getByTestId('mongo-range')).toHaveText('1–50 of 500');
    await page
      .getByLabel('Filter', { exact: true })
      .fill('country: "DE", "address.city": { $exists: true }');
    await page.getByLabel('Sort', { exact: true }).fill('{ _id: -1 }');
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await expect(page.getByTestId('mongo-range')).not.toContainText('500');
    await page.screenshot({ path: info.outputPath('mongo-grid.png') });
    await page.getByRole('radio', { name: 'Tree' }).click();
    await page.getByTestId('mongo-doc').first().getByRole('button', { name: 'address' }).click();
    await expect(page.getByTestId('mongo-doc').first()).toContainText('city');
    await page.screenshot({ path: info.outputPath('mongo-tree.png') });
    await page.getByLabel('Filter', { exact: true }).fill('{ broken: ');
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Filter:');
  });

  test('inserts, edits, deletes and indexes documents', async ({ page }, info) => {
    const id = await connection(page, MONGO);
    await dropCollection(page, id);
    const seed = await page.request.post(`/api/connections/${id}/mongo/change`, {
      data: {
        change: {
          kind: 'insert',
          database: 'dbs_e2e',
          collection: 'people',
          docs: [{ _id: 1, name: 'Ada', age: 36 }],
        },
        execute: true,
      },
    });
    expect(seed.ok()).toBe(true);
    await page.reload();
    await treeNode(page, MONGO.name).dblclick();
    await expand(page, 'dbs_e2e');
    await expand(page, 'Collections');
    await treeNode(page, 'people').dblclick();
    await page.getByRole('radio', { name: 'JSON' }).click();

    await page.getByRole('button', { name: 'Insert document' }).click();
    await typeDocument(
      page,
      '[{ _id: 2, name: "Bo", at: ISODate("2024-05-01") }, { _id: 3, name: "Cy" }]',
    );
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByTestId('sql-preview')).toContainText('insertMany');
    await execute(page);
    await expect(page.getByTestId('mongo-doc')).toHaveCount(3);

    await page
      .getByTestId('mongo-doc')
      .first()
      .getByRole('button', { name: 'Edit document' })
      .click();
    // The click puts the cursor in the middle of the number: 36 becomes 3…6 with digits between.
    await typeDocument(page, '0', '36');
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByTestId('sql-preview')).toContainText('$set');
    await page.screenshot({ path: info.outputPath('mongo-edit-preview.png') });
    await execute(page);
    await expect(page.getByTestId('mongo-doc').first()).toContainText(/age: (306|360|036)/);

    await page.getByTestId('mongo-doc').nth(2).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('sql-preview')).toContainText('deleteOne({ _id: 3 })');
    await execute(page);
    await expect(page.getByTestId('mongo-doc')).toHaveCount(2);

    await page.getByRole('tab', { name: 'Indexes' }).click();
    await page.getByRole('button', { name: 'New index' }).click();
    await page.getByLabel('Field 1', { exact: true }).fill('name');
    await page.getByRole('checkbox', { name: 'Unique' }).check();
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByTestId('sql-preview')).toContainText(
      'createIndex({ name: 1 }, { unique: true })',
    );
    await execute(page);
    await expect(page.getByTestId('index-row')).toHaveCount(2);

    await page.getByRole('tab', { name: 'Schema' }).click();
    await page.getByRole('button', { name: 'Analyze' }).click();
    await expect(page.getByTestId('schema-field').filter({ hasText: 'age' })).toContainText('50%');
    await page.screenshot({ path: info.outputPath('mongo-schema.png') });
  });

  test('builds a pipeline with stage previews, exports and imports', async ({ page }, info) => {
    const id = await connection(page, MONGO);
    await page.reload();
    await treeNode(page, MONGO.name).dblclick();
    await expand(page, 'shop');
    await expand(page, 'Collections');
    await treeNode(page, 'orders').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open aggregation' }).click();
    await page.getByLabel('Stage 1', { exact: true }).fill('{ status: "paid" }');
    await page.getByLabel('New stage type').selectOption('$group');
    await page.getByRole('button', { name: 'Add stage' }).click();
    await page.getByLabel('Stage 2', { exact: true }).fill('{ _id: "$status", n: { $sum: 1 } }');
    await page.getByRole('button', { name: 'Preview after stage 1' }).click();
    await expect(page.getByTestId('pipeline-result')).toContainText('After stage 1 ($match): 10+');
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByTestId('mongo-doc').first()).toContainText('n: 750');
    await page.screenshot({ path: info.outputPath('mongo-pipeline.png') });
    await page.getByLabel('New stage type').selectOption('$out');
    await page.getByRole('button', { name: 'Add stage' }).click();
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('writes data');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    await treeNode(page, 'customers').dblclick();
    await page.getByLabel('Filter', { exact: true }).fill('{ _id: { $lte: 3 } }');
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(dialog.getByTestId('job-status')).toHaveText('Done');
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: /Download/ }).click();
    const text = await readFile(await (await download).path(), 'utf8');
    expect(JSON.parse(text)).toHaveLength(3);
    await dialog.getByRole('button', { name: 'Close' }).first().click();

    await dropCollection(page, id);
    await page.request.post(`/api/connections/${id}/mongo/change`, {
      data: {
        change: { kind: 'createCollection', database: 'dbs_e2e', collection: 'people' },
        execute: true,
      },
    });
    await page.reload();
    await treeNode(page, MONGO.name)
      .getByRole('button', { name: /Expand|Collapse/ })
      .waitFor();
    await openPeople(page);
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await dialog
      .getByLabel('File')
      .setInputFiles({ name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await dialog.getByRole('button', { name: 'Preview' }).click();
    await expect(dialog.getByTestId('sql-preview')).toContainText('insertMany');
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog.getByTestId('job-status')).toHaveText('Done');
    await dialog.getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByTestId('mongo-range')).toContainText('of 3');
    await dropCollection(page, id);
  });

  test('browses and edits Redis keys, and uses the console', async ({ page }, info) => {
    const id = await connection(page, REDIS);
    await redisCommand(page, id, 'FLUSHDB');
    await redisCommand(page, id, 'HSET user:1 name Ada');
    await redisCommand(page, id, 'RPUSH jobs a b');
    await redisCommand(page, id, 'SET config \'{"on":true}\' EX 5000');
    await page.reload();
    await treeNode(page, REDIS.name).dblclick();
    await treeNode(page, 'db12').dblclick();
    await expect(page.getByTestId('redis-count')).toHaveText('3 keys');
    await page.getByLabel('Key pattern').fill('user:*');
    await page.getByRole('button', { name: 'Search keys' }).click();
    await expect(page.getByTestId('redis-count')).toHaveText('1 key');
    await page.getByRole('gridcell', { name: 'user:1' }).click();
    await expect(page.getByTestId('redis-key')).toHaveText('user:1');

    await page.getByRole('button', { name: 'Add entry' }).click();
    await page.getByLabel('Field').fill('role');
    await page.getByLabel('Value').fill('admin user');
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByTestId('sql-preview')).toHaveText('HSET user:1 role "admin user"');
    await execute(page);
    await expect(page.getByTestId('redis-row')).toHaveCount(2);

    await page.getByRole('button', { name: 'Set TTL' }).click();
    await page.getByLabel('Seconds to live').fill('600');
    await page.getByRole('button', { name: 'Preview' }).click();
    await execute(page);
    await expect(page.getByTestId('redis-meta')).toContainText('expires in');
    await page.screenshot({ path: info.outputPath('redis-hash.png') });

    await page.getByLabel('Key pattern').fill('');
    await page.getByRole('button', { name: 'Search keys' }).click();
    await page.getByRole('gridcell', { name: 'config' }).click();
    await expect(page.getByLabel('Value')).toHaveValue('{\n  "on": true\n}');
    await page.getByLabel('Value').fill('{\n  "on": false\n}');
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect(page.getByTestId('sql-preview')).toContainText('KEEPTTL');
    await execute(page);
    await page.screenshot({ path: info.outputPath('redis-json.png') });

    await page.getByRole('tab', { name: 'Console' }).click();
    const console = page.getByLabel('Command');
    await console.fill('GET config');
    await console.press('Enter');
    await expect(page.getByRole('log')).toContainText('{\\"on\\":false}');
    await console.fill('FLUSHDB');
    await console.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('Run this command?');
    await execute(page);
    await expect(page.getByRole('log')).toContainText('OK');
    await page.screenshot({ path: info.outputPath('redis-console.png') });
    await page.getByRole('tab', { name: 'Keys' }).click();
    await page.getByRole('button', { name: 'Refresh' }).first().click();
    await expect(page.getByText('No keys match.')).toBeVisible();
  });
});

/** Open dbs_e2e.people after a reload, when parts of the tree may already be open. */
async function openPeople(page: Page) {
  for (const label of [MONGO.name, 'dbs_e2e']) {
    const node = treeNode(page, label);
    await node.waitFor();
    if ((await node.getAttribute('aria-expanded')) !== 'true')
      await node.getByRole('button', { name: 'Expand' }).click();
  }
  const people = treeNode(page, 'people');
  if (!(await people.isVisible())) {
    const db = treeNode(page, 'dbs_e2e');
    const prefix = await db.getAttribute('data-node-id');
    const folder = page.locator(`[data-node-id="${prefix}/f:collection"]`);
    if ((await folder.getAttribute('aria-expanded')) !== 'true')
      await folder.getByRole('button', { name: 'Expand' }).click();
  }
  await people.dblclick();
}
