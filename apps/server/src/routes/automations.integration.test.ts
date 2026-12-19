import { createServer, type Server } from 'node:http';
import { createServer as netServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import type { Automation, JobDetail, JobSummary } from '@dbstudio/shared';
import { automations } from '../db/schema.js';
import { register, testApp } from '../test/helpers.js';

// Needs `pnpm db:up` (PostgreSQL).
let app: FastifyInstance;
let cookie: string;
let userId: string;
let pg: string;
let hook: Server;
let hookUrl: string;
const received: { status: string; automation: { name: string }; job: { status: string } }[] = [];

async function api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: { cookie },
    payload: payload as Record<string, unknown> | undefined,
  });
}

async function waitJob(id: string): Promise<JobDetail> {
  for (let i = 0; i < 300; i++) {
    const job = (await api('GET', `/jobs/${id}`)).json().job as JobDetail;
    if (!['queued', 'running'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('job did not finish');
}

async function waitFor(fn: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('condition not met');
}

const run = (sql: string) =>
  app.pool.run(userId, pg, { database: 'dbstudio' }, (s) => s.query(sql));

beforeAll(async () => {
  app = await testApp();
  const reg = await register(app, 'automation@example.com');
  cookie = reg.cookie;
  userId = reg.body.user.id;
  pg = (
    await api('POST', '/connections', {
      name: 'pg',
      engine: 'postgres',
      host: '127.0.0.1',
      port: 15432,
      database: 'dbstudio',
      username: 'dbstudio',
      password: 'dbstudio_pw',
    })
  ).json().id as string;
  await run('DROP TABLE IF EXISTS public.dbs_auto');
  await run('CREATE TABLE public.dbs_auto (id serial PRIMARY KEY, note text)');
  hook = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push(JSON.parse(body));
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`;
});

afterAll(async () => {
  await run('DROP TABLE IF EXISTS public.dbs_auto').catch(() => undefined);
  hook.close();
  await app.close();
});

describe('automation', () => {
  it('previews cron schedules and rejects bad ones', async () => {
    const ok = await api('POST', '/automations/cron', { cron: '30 2 * * 1-5', timezone: 'UTC' });
    expect(ok.statusCode, ok.body).toBe(200);
    const runs = ok.json().runs as string[];
    expect(runs).toHaveLength(5);
    expect(runs[0]).toMatch(/T02:30:00\.000Z$/);
    expect((await api('POST', '/automations/cron', { cron: '61 * * * *' })).statusCode).toBe(400);
    expect(
      (await api('POST', '/automations/cron', { cron: '* * * * *', timezone: 'Mars/Base' }))
        .statusCode,
    ).toBe(400);
  });

  it(
    'asks to confirm destructive steps, runs SQL and profile steps, notifies',
    { timeout: 60_000 },
    async () => {
      // A saved export profile becomes the second step.
      const profile = await api('POST', '/profiles', {
        name: 'auto export',
        kind: 'export',
        spec: {
          connectionId: pg,
          schema: 'public',
          source: { kind: 'tables', tables: [{ name: 'dbs_auto' }] },
          format: 'csv',
        },
      });
      expect(profile.statusCode, profile.body).toBe(201);
      const body = {
        name: 'Nightly refresh',
        steps: [
          {
            type: 'sql',
            name: 'Reload',
            connectionId: pg,
            database: 'dbstudio',
            sql: "DELETE FROM public.dbs_auto;\nINSERT INTO public.dbs_auto (note) VALUES ('a'), ('b'), ('c');\nSELECT count(*) FROM public.dbs_auto",
          },
          { type: 'profile', profileId: profile.json().profile.id },
        ],
        schedule: { cron: '0 3 * * *', timezone: 'UTC' },
        notify: { when: 'always', emails: [], webhookUrl: hookUrl },
      };
      const refused = await api('POST', '/automations', body);
      expect(refused.statusCode).toBe(409);
      expect(JSON.stringify(refused.json())).toContain('deleteWithoutWhere');
      const saved = await api('POST', '/automations', { ...body, confirm: true });
      expect(saved.statusCode, saved.body).toBe(201);
      const a = saved.json().automation as Automation;
      expect(a.confirmed).toBe(true);
      expect(a.nextRunAt).toMatch(/T03:00:00\.000Z$/);

      const started = await api('POST', `/automations/${a.id}/run`);
      expect(started.statusCode, started.body).toBe(202);
      const job = await waitJob((started.json().job as JobSummary).id);
      expect(job.status, JSON.stringify(job.log)).toBe('succeeded');
      expect(job.items.map((i) => i.status)).toEqual(['done', 'done']);
      expect(job.file?.name).toMatch(/\.csv$/);
      expect(Number((await run('SELECT count(*) FROM public.dbs_auto')).rows[0]![0])).toBe(3);

      await waitFor(() => received.length === 1);
      expect(received[0]).toMatchObject({
        automation: { name: 'Nightly refresh' },
        job: { status: 'succeeded' },
      });
      await waitFor(
        async () =>
          ((await api('GET', `/automations/${a.id}`)).json().automation as Automation)
            .lastStatus === 'succeeded',
      );
      const runs = (await api('GET', `/automations/${a.id}/runs`)).json().jobs as JobSummary[];
      expect(runs.map((r) => r.id)).toEqual([job.id]);
    },
  );

  it('runs due schedules once and reports failures', { timeout: 60_000 }, async () => {
    const saved = await api('POST', '/automations', {
      name: 'Broken',
      steps: [
        { type: 'sql', connectionId: pg, database: 'dbstudio', sql: 'SELECT * FROM no_such_table' },
      ],
      schedule: { cron: '*/5 * * * *' },
      notify: { when: 'failure', emails: ['ops@example.com'], webhookUrl: hookUrl },
    });
    expect(saved.statusCode, saved.body).toBe(201);
    const a = saved.json().automation as Automation;
    // Make it due, then tick twice: the claim lets only one run start.
    await app.db
      .update(automations)
      .set({ nextRunAt: new Date(Date.now() - 1000) })
      .where(eq(automations.id, a.id));
    await Promise.all([app.scheduler.tick(), app.scheduler.tick()]);
    let after: Automation | undefined;
    await waitFor(async () => {
      after = (await api('GET', `/automations/${a.id}`)).json().automation as Automation;
      return after.lastStatus === 'failed' && Boolean(after.notifyError);
    });
    expect(new Date(after!.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
    const runs = (await api('GET', `/automations/${a.id}/runs`)).json().jobs as JobSummary[];
    expect(runs).toHaveLength(1);
    // No mail server is set up: the e-mail fails, the webhook still goes out.
    expect(after!.notifyError).toContain('No mail server');
    await waitFor(() => received.some((r) => r.automation.name === 'Broken'));
    expect(received.find((r) => r.automation.name === 'Broken')!.job.status).toBe('failed');
  });

  it('sends notification e-mail through the configured mail server', async () => {
    const none = await api('POST', '/admin/smtp/test', { to: 'x@example.com' });
    expect(none.statusCode).toBe(400);
    // A minimal SMTP server that accepts one message.
    const messages: string[] = [];
    const smtp = netServer((sock) => {
      let data = false;
      let buf = '';
      sock.write('220 test ESMTP\r\n');
      sock.on('data', (chunk) => {
        buf += chunk.toString();
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (data) {
            if (line === '.') {
              data = false;
              sock.write('250 queued\r\n');
            } else messages[messages.length - 1] += `${line}\n`;
          } else if (/^(EHLO|HELO)/i.test(line)) sock.write('250 test\r\n');
          else if (/^DATA/i.test(line)) {
            data = true;
            messages.push('');
            sock.write('354 go\r\n');
          } else if (/^QUIT/i.test(line)) sock.end('221 bye\r\n');
          else sock.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
    try {
      const port = (smtp.address() as AddressInfo).port;
      const set = await api('PUT', '/admin/smtp', {
        smtp: {
          host: '127.0.0.1',
          port,
          secure: false,
          from: 'dbstudio@example.com',
          password: 's3cret',
        },
      });
      expect(set.statusCode, set.body).toBe(200);
      expect(set.json().smtp).toMatchObject({ host: '127.0.0.1', hasPassword: true });
      expect(set.body).not.toContain('s3cret');
      const sent = await api('POST', '/admin/smtp/test', { to: 'ops@example.com' });
      expect(sent.statusCode, sent.body).toBe(200);
      expect(messages[0]).toContain('Subject: [DBStudio] Test message');
    } finally {
      smtp.close();
      await api('PUT', '/admin/smtp', { smtp: null });
    }
  });
});
