import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../api.ts';

type Snapshot = { status?: any; recent?: any[]; agents?: any[]; tokens?: any[] };
type Key = keyof Snapshot;
type Ctx = Snapshot & { error: string; refresh: (key?: Key | 'all') => Promise<void>; tick: number };

const StoreCtx = createContext<Ctx>({ error: '', refresh: async () => {}, tick: 0 });
export const useStore = () => useContext(StoreCtx);

const PATHS: Record<Key, string> = {
  status: 'status',
  recent: 'requests?limit=100',
  agents: 'agents',
  tokens: 'tokens',
};

/** One polling source for the state every screen shares, so pages never disagree about the gateway. */
export function Store({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot>({});
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const alive = useRef(true);

  const refresh = async (key?: Key | 'all') => {
    const keys: Key[] = key && key !== 'all' ? [key] : (Object.keys(PATHS) as Key[]);
    const results = await Promise.all(keys.map((k) => api(PATHS[k]).then((v) => [k, v] as const, (e: Error) => [k, e] as const)));
    if (!alive.current) return;
    const next: Snapshot = {};
    let failure = '';
    for (const [k, v] of results) {
      if (v instanceof Error) failure ||= v.message;
      else (next as any)[k] = v;
    }
    setSnap((prev) => ({ ...prev, ...next }));
    setError(failure);
    setTick((t) => t + 1);
  };

  useEffect(() => {
    alive.current = true;
    void refresh('all');
    const fast = setInterval(() => void refresh('status').then(() => refresh('recent')), 5000);
    const slow = setInterval(() => void refresh('all'), 20_000);
    return () => {
      alive.current = false;
      clearInterval(fast);
      clearInterval(slow);
    };
  }, []);

  return <StoreCtx.Provider value={{ ...snap, error, refresh, tick }}>{children}</StoreCtx.Provider>;
}
