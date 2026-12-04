import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/** Fetches a resource, with optional polling and a manual reload. */
export function useApi<T>(path: string | null, pollMs?: number) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(undefined);
    } catch (e: any) {
      setError(e.message);
    }
  }, [path]);
  useEffect(() => {
    load();
    // Refresh when something of the same kind changed anywhere in the app.
    const root = (p: string) => p.split(/[/?]/)[1];
    const onChange = (e: Event) => { if (path && root((e as CustomEvent).detail) === root(path)) load(); };
    window.addEventListener('pp:changed', onChange);
    const t = pollMs ? setInterval(load, pollMs) : undefined;
    return () => { window.removeEventListener('pp:changed', onChange); if (t) clearInterval(t); };
  }, [load, pollMs, path]);
  return { data, error, reload: load };
}
