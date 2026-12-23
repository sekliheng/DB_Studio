import type { ApiError } from '@dbstudio/shared';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError['error'],
  ) {
    super(body.message);
    this.name = 'ApiRequestError';
  }
  get code(): string {
    return this.body.code;
  }
  get dbError() {
    return this.body.dbError;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function api<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = (data as ApiError | undefined)?.error ?? {
      code: 'HTTP_' + res.status,
      message: res.statusText,
    };
    throw new ApiRequestError(res.status, err);
  }
  return data as T;
}
