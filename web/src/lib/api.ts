import { ApiRequestError } from './api-error.ts';
export { ApiRequestError } from './api-error.ts';

export function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)ndg_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

async function parseError(res: Response): Promise<ApiRequestError> {
  let message = `Request failed (${res.status})`;
  let code = 'request_failed';
  try {
    const body = await res.json();
    message = body?.error?.message ?? body?.message ?? message;
    code = body?.error?.code ?? body?.error?.type ?? code;
  } catch {
    /* non-JSON error */
  }
  return new ApiRequestError(message, res.status, code);
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (method !== 'GET' && method !== 'HEAD') headers.set('x-csrf-token', csrfToken());
  const res = await fetch(path, { ...init, method, headers, credentials: 'include' });
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const get = <T>(path: string) => api<T>(path);
export const post = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const del = <T>(path: string) => api<T>(path, { method: 'DELETE' });
