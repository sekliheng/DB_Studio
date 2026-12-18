import { useQuery } from '@tanstack/react-query';
import type { JobSpec } from '@dbstudio/shared';
import { previewJob } from './api';

/** Fetch the job's SQL Preview (the DDL and first data statements) for the last step. */
export function usePreview(spec: JobSpec | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['job-preview', spec],
    queryFn: () => previewJob(spec!),
    enabled: Boolean(spec) && enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}
