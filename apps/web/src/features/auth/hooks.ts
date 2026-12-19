import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AuthConfigResponse,
  LoginRequest,
  MeResponse,
  RegisterRequest,
} from '@dbstudio/shared';
import { api, ApiRequestError } from '@/lib/api';
import i18n from '@/i18n';
import { releaseWorkspace } from '@/stores/workspace-sync';

export const authKeys = { me: ['auth', 'me'] as const, config: ['auth', 'config'] as const };

export function useMe() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async () => {
      try {
        return (await api<MeResponse>('GET', '/auth/me')).user;
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useAuthConfig() {
  return useQuery({
    queryKey: authKeys.config,
    queryFn: () => api<AuthConfigResponse>('GET', '/auth/config'),
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginRequest) => api<MeResponse>('POST', '/auth/login', body),
    onSuccess: (res) => qc.setQueryData(authKeys.me, res.user),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RegisterRequest) => api<MeResponse>('POST', '/auth/register', body),
    onSuccess: (res) => {
      qc.setQueryData(authKeys.me, res.user);
      void qc.invalidateQueries({ queryKey: authKeys.config });
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await releaseWorkspace();
      await api<void>('POST', '/auth/logout');
    },
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(authKeys.me, null);
    },
  });
}

/** Product name: "DBStudio" in the desktop app, "DBStudio Web" in the browser. */
export function useAppName(): string {
  const desktop = useAuthConfig().data?.desktop ?? false;
  return i18n.t(desktop ? 'app.desktopName' : 'app.name');
}
