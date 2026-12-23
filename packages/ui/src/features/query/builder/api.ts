import type { BuilderQuery } from '@dbstudio/shared';
import { api } from '@/lib/api';

/** The connection's engine renders the builder query as SQL. */
export async function builderSql(connectionId: string, query: BuilderQuery): Promise<string> {
  return (await api<{ sql: string }>('POST', `/connections/${connectionId}/builder/sql`, { query }))
    .sql;
}
