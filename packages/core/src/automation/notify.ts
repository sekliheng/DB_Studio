import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { JobSummary, NotifySettings } from '@dbstudio/shared';
import type { NetworkPolicyService } from '../services/network.js';
import type { SmtpService } from '../services/smtp.js';

export interface RunReport {
  automation: { id: string; name: string };
  job: Pick<
    JobSummary,
    'id' | 'status' | 'title' | 'startedAt' | 'finishedAt' | 'done' | 'failed'
  > & {
    error?: string;
  };
  /** Link to the app, when PUBLIC_URL is set. */
  url?: string;
}

export function shouldNotify(n: NotifySettings, succeeded: boolean): boolean {
  if (n.when === 'never' || (!n.emails.length && !n.webhookUrl)) return false;
  if (n.when === 'always') return true;
  return n.when === (succeeded ? 'success' : 'failure');
}

/**
 * POST the report as JSON. The host is checked against the network policy and the connection
 * goes to the checked address (no second DNS lookup), with the URL's name for TLS and Host.
 */
export async function postWebhook(
  url: string,
  body: RunReport,
  network: NetworkPolicyService,
): Promise<void> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const address = await network.resolveAllowed(host);
  const family = isIP(address) === 6 ? 6 : 4;
  const payload = JSON.stringify(body);
  const send = u.protocol === 'https:' ? httpsRequest : httpRequest;
  await new Promise<void>((resolve, reject) => {
    const req = send(
      u,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          'user-agent': 'DBStudio-Webhook/1',
        },
        timeout: 10_000,
        lookup: (_h, opts, cb) => {
          // Node asks for all addresses when `all` is set (autoSelectFamily).
          if ((opts as { all?: boolean }).all) cb(null, [{ address, family }] as never, family);
          else cb(null, address, family);
        },
      },
      (res) => {
        res.resume();
        res.on('end', () =>
          res.statusCode && res.statusCode < 300
            ? resolve()
            : reject(new Error(`Webhook answered HTTP ${res.statusCode}`)),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error('Webhook timed out')));
    req.on('error', reject);
    req.end(payload);
  });
}

export function emailText(r: RunReport): { subject: string; text: string } {
  const ok = r.job.status === 'succeeded';
  const subject = `[DBStudio] ${r.automation.name}: ${ok ? 'succeeded' : r.job.status}`;
  const lines = [
    `Automation: ${r.automation.name}`,
    `Status: ${r.job.status}`,
    r.job.startedAt && `Started: ${r.job.startedAt}`,
    r.job.finishedAt && `Finished: ${r.job.finishedAt}`,
    `Rows: ${r.job.done}${r.job.failed ? `, failed: ${r.job.failed}` : ''}`,
    r.job.error && `Error: ${r.job.error}`,
    r.url && `Open: ${r.url}`,
  ].filter(Boolean);
  return { subject, text: lines.join('\n') };
}

/** Send every notification; returns the errors (they never fail the run). */
export async function notifyRun(
  n: NotifySettings,
  report: RunReport,
  deps: { network: NetworkPolicyService; smtp: SmtpService },
): Promise<string[]> {
  const errors: string[] = [];
  if (n.emails.length) {
    const { subject, text } = emailText(report);
    await deps.smtp
      .send(n.emails, subject, text)
      .catch((e: unknown) => errors.push(`E-mail: ${e instanceof Error ? e.message : String(e)}`));
  }
  if (n.webhookUrl)
    await postWebhook(n.webhookUrl, report, deps.network).catch((e: unknown) =>
      errors.push(`Webhook: ${e instanceof Error ? e.message : String(e)}`),
    );
  return errors;
}
