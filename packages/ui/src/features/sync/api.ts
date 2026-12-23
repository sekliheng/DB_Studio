import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BackupInfo,
  ObjectDdlInput,
  StructureCompareInput,
  StructureCompareResult,
} from '@dbstudio/shared';
import { scriptStatement, type Dialect } from '@dbstudio/sql-tools';
import { api } from '@/lib/api';

export const syncKeys = {
  backups: ['backups'] as const,
};

export function compareStructures(input: StructureCompareInput): Promise<StructureCompareResult> {
  return api<StructureCompareResult>('POST', '/sync/structure/compare', input);
}

export async function objectDdl(input: ObjectDdlInput): Promise<string> {
  return (await api<{ ddl: string }>('POST', '/sync/structure/ddl', input)).ddl;
}

export function useBackups() {
  return useQuery({
    queryKey: syncKeys.backups,
    queryFn: async () => (await api<{ backups: BackupInfo[] }>('GET', '/backups')).backups,
  });
}

export function useDeleteBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>('DELETE', `/backups/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: syncKeys.backups }),
  });
}

/** Save statements as a .sql script the engine's own client can run. */
export function downloadScript(statements: string[], dialect: Dialect, name: string): void {
  const text = statements.map((s) => scriptStatement(s, dialect)).join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'application/sql' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
