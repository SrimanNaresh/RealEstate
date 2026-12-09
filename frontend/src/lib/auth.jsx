import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onAuthLost, refresh, setToken } from './api.js';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    try { setMe(await api.get('/auth/me')); } catch { setMe(null); }
  }, []);

  useEffect(() => {
    (async () => {
      try { await refresh(); await loadMe(); } catch { setMe(null); }
      setLoading(false);
    })();
    return onAuthLost(() => setMe(null));
  }, [loadMe]);

  const login = useCallback(async (email, password, tenant_id) => {
    const r = await api.post('/auth/login', { email, password, tenant_id });
    if (r.select_tenant) return r;
    setToken(r.access_token); await loadMe(); return r;
  }, [loadMe]);

  const acceptToken = useCallback(async token => { setToken(token); await loadMe(); }, [loadMe]);

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout'); } catch { /* ignore */ }
    setToken(null); setMe(null);
  }, []);

  const switchTenant = useCallback(async tenant_id => {
    const r = await api.post('/auth/switch-tenant', { tenant_id });
    setToken(r.access_token); await loadMe();
  }, [loadMe]);

  const value = useMemo(() => {
    const perms = new Set(me?.permissions || []);
    const can = (...keys) => !!me?.user?.is_super_admin && !me?.tenant ? false : keys.some(k => perms.has(k) || perms.has(`${k.split('.')[0]}.admin`));
    return { me, loading, login, logout, switchTenant, acceptToken, reload: loadMe, can, readOnly: !!me?.tenant?.read_only };
  }, [me, loading, login, logout, switchTenant, acceptToken, loadMe]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
