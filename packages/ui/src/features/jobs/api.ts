import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ImportInspectInput,
  ImportInspectResult,
  JobDetail,
  JobKind,
  JobPreview,
  JobProfile,
  JobSpec,
  JobSummary,
  SaveProfileInput,
  StartJobInput,
  StoredFile,
  TypeMapResult,
} from '@dbstudio/shared';
import { isJobFinished } from '@dbstudio/shared';
import { api, ApiRequestError } from '@/lib/api';
import { serverSocket } from '@/lib/socket';

export const jobKeys = {
  all: ['jobs'] as const,
  one: (id: string) => ['jobs', id] as const,
  profiles: (kind?: JobKind) => ['job-profiles', kind ?? 'all'] as const,
};

/** Keep the jobs list and open job details current from `job.update` socket messages. */
export function useJobUpdates(): void {
  const qc = useQueryClient();
  useEffect(
    () =>
      serverSocket.subscribe((msg) => {
        if (msg.type !== 'job.update') return;
        const job = msg.job;
        qc.setQueryData<JobSummary[]>(jobKeys.all, (list) => {
          if (!list) return list;
          const i = list.findIndex((j) => j.id === job.id);
          return i < 0 ? [job, ...list] : list.map((j) => (j.id === job.id ? job : j));
        });
        qc.setQueryData<JobDetail>(jobKeys.one(job.id), (d) => (d ? { ...d, ...job } : d));
        // The log is only in the detail: refetch it while running (throttled by the server).
        if (isJobFinished(job.status)) void qc.invalidateQueries({ queryKey: jobKeys.one(job.id) });
        // Last result, next run and run history of automations.
        if (job.kind === 'automation' && (isJobFinished(job.status) || job.status === 'queued'))
          void qc.invalidateQueries({ queryKey: ['automations'] });
      }),
    [qc],
  );
}

export function useJobs() {
  return useQuery({
    queryKey: jobKeys.all,
    queryFn: async () => (await api<{ jobs: JobSummary[] }>('GET', '/jobs')).jobs,
  });
}

export function useJob(id: string | undefined) {
  return useQuery({
    queryKey: jobKeys.one(id ?? ''),
    queryFn: async () => (await api<{ job: JobDetail }>('GET', `/jobs/${id}`)).job,
    enabled: Boolean(id),
    // The log grows while the job runs.
    refetchInterval: (q) => (q.state.data && !isJobFinished(q.state.data.status) ? 1500 : false),
  });
}

export function previewJob(spec: JobSpec): Promise<JobPreview> {
  return api<{ preview: JobPreview }>('POST', '/jobs/preview', spec).then((r) => r.preview);
}

export function useStartJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: StartJobInput) =>
      (await api<{ job: JobSummary }>('POST', '/jobs', input)).job,
    onSuccess: (job) => {
      qc.setQueryData<JobSummary[]>(jobKeys.all, (l) =>
        l ? [job, ...l.filter((j) => j.id !== job.id)] : l,
      );
    },
  });
}

export function useJobActions() {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: jobKeys.all });
  return {
    cancel: useMutation({
      mutationFn: (id: string) => api<void>('POST', `/jobs/${id}/cancel`),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>('DELETE', `/jobs/${id}`),
      onSuccess: refresh,
    }),
  };
}

/** Upload with progress (XHR: fetch has no upload progress). The body is streamed as is. */
export function uploadFile(
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<StoredFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/files?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let body: unknown;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = undefined;
      }
      if (xhr.status === 201) resolve((body as { file: StoredFile }).file);
      else
        reject(
          new ApiRequestError(
            xhr.status,
            (body as { error?: ApiRequestError['body'] })?.error ?? {
              code: `HTTP_${xhr.status}`,
              message: xhr.statusText || 'Upload failed',
            },
          ),
        );
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.send(file);
  });
}

export const fileUrl = (id: string) => `/api/files/${id}`;

/** Start a browser download of a stored file. */
export function downloadFile(file: StoredFile): void {
  const a = document.createElement('a');
  a.href = fileUrl(file.id);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function inspectImport(input: ImportInspectInput): Promise<ImportInspectResult> {
  return api<ImportInspectResult>('POST', '/import/inspect', input);
}

export function transferTypes(body: {
  source: { connectionId: string; database?: string; schema?: string };
  target: { connectionId: string; database?: string; schema?: string };
  tables: string[];
}): Promise<TypeMapResult> {
  return api<TypeMapResult>('POST', '/transfer/types', body);
}

export function useProfiles(kind?: JobKind) {
  return useQuery({
    queryKey: jobKeys.profiles(kind),
    queryFn: async () =>
      (await api<{ profiles: JobProfile[] }>('GET', `/profiles${kind ? `?kind=${kind}` : ''}`))
        .profiles,
  });
}

export function useProfileMutations() {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: ['job-profiles'] });
  return {
    save: useMutation({
      mutationFn: async ({ id, ...body }: SaveProfileInput & { id?: string }) =>
        (
          await api<{ profile: JobProfile }>(
            id ? 'PUT' : 'POST',
            id ? `/profiles/${id}` : '/profiles',
            body,
          )
        ).profile,
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>('DELETE', `/profiles/${id}`),
      onSuccess: refresh,
    }),
    run: useMutation({
      mutationFn: async ({ id, confirm }: { id: string; confirm?: boolean }) =>
        (
          await api<{ job: JobSummary }>('POST', `/profiles/${id}/run`, {
            confirm: Boolean(confirm),
          })
        ).job,
      onSuccess: () => void qc.invalidateQueries({ queryKey: jobKeys.all }),
    }),
  };
}
