import { useCallback, useEffect, useState } from 'react';

const KEY = 'neverdark.token';
export const token = () => sessionStorage.getItem(KEY) ?? '';
export const setToken = (t: string) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY));

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: { ...(token() ? { authorization: `Bearer ${token()}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new ApiError(0, 'The gateway is not reachable. Is it still running?');
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error?.message ?? `request failed (${res.status})`);
  return json;
}

/** Loads a resource, optionally refreshing on an interval. `data` stays undefined until it really arrives. */
export function useApi<T = any>(path: string, refreshMs = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const reload = useCallback(
    () => api<T>(path).then((d) => (setData(d), setError('')), (e: Error) => setError(e.message)),
    [path],
  );
  useEffect(() => {
    void reload();
    if (!refreshMs) return;
    const timer = setInterval(reload, refreshMs);
    return () => clearInterval(timer);
  }, [reload, refreshMs]);
  return { data, error, reload };
}

/** Read-modify-write of the config, validated by the server. */
export async function updateConfig(mutate: (c: any) => void) {
  const config = await api('config');
  mutate(config);
  return api('config', 'PUT', config);
}
