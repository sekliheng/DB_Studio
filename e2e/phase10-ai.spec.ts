import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { signInAdmin } from './helpers';

const PG = {
  name: 'AI PG',
  engine: 'postgres',
  host: '127.0.0.1',
  port: 15432,
  username: 'dbstudio',
  password: 'dbstudio_pw',
  database: 'dbstudio',
};
const ANSWER =
  'This counts the products:\n\n```sql\nSELECT count(*) AS n_products FROM shop.products;\n```';

let fake: Server;
let base: string;
const asked: { auth?: string; body: string }[] = [];

// A stand-in for an OpenAI-compatible server: no test ever talks to a real provider.
test.beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      asked.push({ auth: req.headers.authorization, body });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const content of ANSWER.match(/[\s\S]{1,20}/g)!)
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;
});
test.afterAll(async ({ browser }) => {
  // The installation is shared with the other tests: turn the assistant off again.
  const page = await browser.newPage();
  await signInAdmin(page);
  await page.request.put('/api/admin/ai', { data: { ai: null } });
  await page.close();
  fake.close();
});

test('set up the assistant, ask for SQL, insert it without running it', async ({ page }) => {
  await signInAdmin(page);
  const conn = await (await page.request.post('/api/connections', { data: PG })).json();
  await page.reload();

  // Not set up yet: an admin is led to the settings.
  await page.getByRole('button', { name: 'New Query' }).click();
  await page.getByRole('button', { name: 'Assistant' }).first().click();
  await page.getByRole('button', { name: 'Open settings' }).click();
  await page.getByLabel('Provider').selectOption('openai');
  await page.getByLabel('API address').fill(base);
  await page.getByLabel('Model').fill('test-model');
  await page.getByLabel('API key').fill('sk-e2e');
  const section = page.getByRole('region', { name: 'AI assistant' });
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  const stored = await (await page.request.get('/api/admin/ai')).text();
  expect(stored).not.toContain('sk-e2e');

  await page.getByRole('tab', { name: /Query 1/ }).click();
  await page.getByLabel('Connection', { exact: true }).selectOption(conn.id);
  const panel = page.getByTestId('ai-panel');
  await panel.getByRole('button', { name: 'Explain this SQL' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Put the cursor in a statement first.');

  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('SELECT 1 AS one');
  await panel.getByLabel('Question for the assistant').fill('How many products are there?');
  await panel.getByLabel('Question for the assistant').press('Enter');
  await expect(panel.getByText('This counts the products:')).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(asked[0]!.auth).toBe('Bearer sk-e2e');
  expect(asked[0]!.body).toContain('products(');

  // Inserted after the statement that was there, selected, and not run.
  await panel.getByRole('button', { name: 'Insert into editor' }).click();
  await expect(page.locator('.view-lines').first()).toContainText('n_products');
  await expect(page.locator('.view-lines').first()).toContainText('one;');
  await expect(page.getByRole('columnheader', { name: 'n_products' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/ai-panel.png' });

  await page.getByTestId('query-run').click();
  await expect(page.getByRole('columnheader', { name: /n_products/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /^one/ })).toHaveCount(0);
});
