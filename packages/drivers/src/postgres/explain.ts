import { NotSupportedError } from '../common/errors.js';
import type { ExplainResult } from '../types.js';
import type { PgSession } from './session.js';

/** Visual explain arrives in Phase 2. */
export async function explainPostgres(
  _s: PgSession,
  _sql: string,
  _opts: { analyze?: boolean },
): Promise<ExplainResult> {
  throw new NotSupportedError('Explain', 'postgres');
}
