const TOKEN_KEY = 'proxpool.token';

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  set(token: string) { localStorage.setItem(TOKEN_KEY, token); },
  clear() { localStorage.removeItem(TOKEN_KEY); },
};

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && !path.startsWith('/auth')) {
    auth.clear();
    location.href = '/login';
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText);
  // Any change tells open lists of the same kind to refresh (e.g. a new tenant shows in the header switcher at once).
  if (opts.method !== 'GET' && (opts.method || opts.body)) window.dispatchEvent(new CustomEvent('pp:changed', { detail: path }));
  return data as T;
}

export const fmtMiB = (mib: number | string) => {
  const n = Number(mib);
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} TiB` : n >= 1024 ? `${(n / 1024).toFixed(n % 1024 ? 1 : 0)} GiB` : `${n} MiB`;
};
export const fmtGiB = (gib: number | string) => (Number(gib) >= 1024 ? `${(Number(gib) / 1024).toFixed(1)} TiB` : `${gib} GiB`);
export const ago = (iso?: string) => {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(iso).toLocaleDateString();
};
