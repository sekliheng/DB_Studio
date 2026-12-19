import { create } from 'zustand';
import type { Engine, JobProfile } from '@dbstudio/shared';

export interface EndpointInit {
  connectionId?: string;
  database?: string;
  schema?: string;
}

export type WizardRequest =
  | (EndpointInit & {
      kind: 'export';
      tables?: string[];
      query?: { sql: string; name: string };
      format?: 'sql';
      profile?: JobProfile;
    })
  | (EndpointInit & { kind: 'import'; table?: string; profile?: JobProfile })
  | (EndpointInit & { kind: 'transfer'; tables?: string[]; profile?: JobProfile })
  | (EndpointInit & { kind: 'structureSync'; profile?: JobProfile })
  | (EndpointInit & { kind: 'dataSync'; tables?: string[]; profile?: JobProfile })
  | (EndpointInit & { kind: 'backup'; profile?: JobProfile })
  | { kind: 'restore'; backupId?: string; profile?: JobProfile }
  | (EndpointInit & { kind: 'reverseModel' })
  | (EndpointInit & { kind: 'modelSync'; modelId?: string; engine?: Engine; profile?: JobProfile })
  | (EndpointInit & { kind: 'generate'; tables?: string[]; profile?: JobProfile });

interface JobsUi {
  wizard: WizardRequest | null;
  openWizard(w: WizardRequest): void;
  closeWizard(): void;
}

/** Which job wizard is open, and what it starts with. */
export const useJobsUi = create<JobsUi>((set) => ({
  wizard: null,
  openWizard: (wizard) => set({ wizard }),
  closeWizard: () => set({ wizard: null }),
}));

/** True when the user switched to another connection, database or schema (not a default filled in). */
export function endpointMoved(a: EndpointInit, b: EndpointInit): boolean {
  const moved = (x?: string, y?: string) => x !== undefined && x !== y;
  return (
    moved(a.connectionId, b.connectionId) ||
    moved(a.database, b.database) ||
    moved(a.schema, b.schema)
  );
}
