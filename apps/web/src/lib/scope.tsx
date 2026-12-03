import { createContext, ReactNode, useContext, useState } from 'react';

/** The tenant the admin is working in. Empty string = all tenants. */
const Ctx = createContext<{ tenantId: string; setTenantId: (id: string) => void }>({ tenantId: '', setTenantId: () => {} });
const KEY = 'proxpool.tenant';

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [tenantId, set] = useState(localStorage.getItem(KEY) ?? '');
  const setTenantId = (id: string) => { localStorage.setItem(KEY, id); set(id); };
  return <Ctx.Provider value={{ tenantId, setTenantId }}>{children}</Ctx.Provider>;
}

export const useScope = () => useContext(Ctx);
/** Appends ?tenantId= when a tenant is selected. */
export const scoped = (path: string, tenantId: string) => (tenantId ? `${path}${path.includes('?') ? '&' : '?'}tenantId=${tenantId}` : path);
