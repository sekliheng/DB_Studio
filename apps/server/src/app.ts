import { QueryRunner } from './services/query-runner.js';
import { queryRoutes } from './routes/queries.js';
import { dataRoutes } from './routes/data.js';
import { designRoutes } from './routes/design.js';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import swagger from '@fastify/swagger';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { AppConfig } from './config.js';
import { openAppDb, type AppDb, type AppDbHandle } from './db/client.js';
import { SessionStore } from './auth/sessions.js';
import { SecretBox } from './security/crypto.js';
import { errorsPlugin } from './plugins/errors.js';
import { authPlugin } from './plugins/auth.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { FileStore } from './services/files.js';
import { JobService } from './jobs/service.js';
import { jobRoutes } from './routes/jobs.js';
import { syncRoutes } from './routes/sync.js';
import { modelRoutes } from './routes/models.js';
import { monitorRoutes } from './routes/monitor.js';
import { nosqlRoutes } from './routes/nosql.js';
import { generateRoutes } from './routes/generate.js';
import { wsRoutes } from './ws/index.js';
import { connectionRoutes } from './routes/connections.js';
import { metaRoutes } from './routes/meta.js';
import { adminRoutes } from './routes/admin.js';
import { registerBuiltinDrivers } from '@dbstudio/drivers';
import { ProjectService } from './services/projects.js';
import { shareRoutes } from './routes/shares.js';
import { projectRoutes } from './routes/projects.js';
import { invitationRoutes } from './routes/invitations.js';
import { auditRoutes } from './routes/audit.js';
import { workspaceRoutes } from './routes/workspace.js';
import { ConnectionService } from './services/connections.js';
import { NetworkPolicyService } from './services/network.js';
import { SqliteFilePolicy } from './services/sqlite-files.js';
import { delimiter } from 'node:path';
import { SessionPool } from './services/pool.js';
import { APP_VERSION } from './version.js';
import { staticWebApp } from './plugins/static.js';
import { AiSettingsService } from './ai/settings.js';
import { aiRoutes } from './routes/ai.js';
import { SmtpService } from './services/smtp.js';
import { Scheduler } from './automation/scheduler.js';
import { chartRoutes } from './routes/charts.js';
import { automationRoutes } from './routes/automations.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
    appDb: AppDbHandle;
    db: AppDb;
    sessions: SessionStore;
    secrets: SecretBox;
    connections: ConnectionService;
    projects: ProjectService;
    network: NetworkPolicyService;
    sqliteFiles: SqliteFilePolicy;
    pool: SessionPool;
    runner: QueryRunner;
    files: FileStore;
    jobs: JobService;
    smtp: SmtpService;
    ai: AiSettingsService;
    scheduler: Scheduler;
  }
}

/** Fields pino must never print. */
const REDACT = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.privateKey',
  '*.passphrase',
  '*.apiKey',
];

export async function buildApp(config: AppConfig): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      config.LOG_LEVEL === 'silent'
        ? false
        : { level: config.LOG_LEVEL, redact: { paths: REDACT, censor: '[redacted]' } },
    trustProxy: true,
    bodyLimit: 10 * 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  // JSON-only bodies: with SameSite=Strict cookies this closes the cross-site form-post CSRF vector.
  app.removeContentTypeParser('text/plain');
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const appDb = await openAppDb(config.APP_DB_URL, config.APP_MIGRATIONS_DIR);
  await appDb.migrate();
  app.decorate('config', config);
  app.decorate('appDb', appDb);
  app.decorate('db', appDb.db);
  app.decorate('sessions', new SessionStore(appDb.db, config.SESSION_TTL_HOURS * 3600_000));
  const secrets = new SecretBox(config.APP_MASTER_KEY);
  app.decorate('secrets', secrets);
  registerBuiltinDrivers();
  const projectService = new ProjectService(appDb.db);
  app.decorate('projects', projectService);
  const connectionService = new ConnectionService(appDb.db, secrets, projectService);
  const network = new NetworkPolicyService(appDb.db);
  app.decorate('connections', connectionService);
  app.decorate('network', network);
  const sqliteFiles = new SqliteFilePolicy(
    config.APP_MODE === 'desktop'
      ? 'any'
      : config.SQLITE_DIRS.split(delimiter).filter((d) => d.trim()),
  );
  app.decorate('sqliteFiles', sqliteFiles);
  const pool = new SessionPool({
    connections: connectionService,
    network,
    sqliteFiles,
    log: app.log,
  });
  app.decorate('pool', pool);
  app.decorate(
    'runner',
    new QueryRunner({ db: appDb.db, pool, connections: connectionService, log: app.log }),
  );
  const fileStore = new FileStore(appDb.db, config.FILES_DIR, {
    uploadHours: config.UPLOAD_TTL_HOURS,
    exportHours: config.EXPORT_TTL_HOURS,
  });
  await fileStore.init();
  app.decorate('files', fileStore);
  const jobService = new JobService({
    db: appDb.db,
    pool,
    connections: connectionService,
    files: fileStore,
    log: app.log,
    concurrency: config.JOB_CONCURRENCY,
  });
  await jobService.init();
  app.decorate('jobs', jobService);
  const smtp = new SmtpService(appDb.db, secrets, network);
  app.decorate('smtp', smtp);
  app.decorate('ai', new AiSettingsService(appDb.db, secrets));
  const scheduler = new Scheduler({
    db: appDb.db,
    jobs: jobService,
    smtp,
    network,
    log: app.log,
    tickMs: config.SCHEDULER_TICK_MS,
    publicUrl: config.PUBLIC_URL,
  });
  app.decorate('scheduler', scheduler);
  app.addHook('onReady', async () => scheduler.start());
  app.addHook('onClose', async () => {
    scheduler.stop();
    await app.jobs.close();
    app.files.close();
    await app.pool.closeAll();
    await appDb.close();
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(websocket);
  await app.register(errorsPlugin);
  await app.register(authPlugin);
  await app.register(swagger, {
    openapi: { info: { title: 'DBStudio Web API', version: APP_VERSION } },
    transform: jsonSchemaTransform,
  });

  await app.register(
    async (api) => {
      await api.register(healthRoutes);
      await api.register(authRoutes);
      await api.register(userRoutes);
      await api.register(connectionRoutes);
      await api.register(metaRoutes);
      await api.register(adminRoutes);
      await api.register(queryRoutes);
      await api.register(dataRoutes);
      await api.register(designRoutes);
      await api.register(monitorRoutes);
      await api.register(nosqlRoutes);
      await api.register(generateRoutes);
      await api.register(automationRoutes);
      await api.register(chartRoutes);
      await api.register(jobRoutes);
      await api.register(syncRoutes);
      await api.register(modelRoutes);
      await api.register(shareRoutes);
      await api.register(projectRoutes);
      await api.register(invitationRoutes);
      await api.register(auditRoutes);
      await api.register(workspaceRoutes);
      await api.register(aiRoutes);
      api.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
    },
    { prefix: '/api' },
  );
  await app.register(wsRoutes);
  if (config.STATIC_DIR) await app.register(staticWebApp, { root: config.STATIC_DIR });

  return app;
}
