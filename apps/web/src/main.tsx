import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles.css';
import { auth } from './lib/api';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { Tenants, TenantDetail } from './pages/Tenants';
import { Vms } from './pages/Vms';
import { VmDetail } from './pages/VmDetail';
import { Networks } from './pages/Networks';
import { Jobs } from './pages/Jobs';
import { Clusters } from './pages/infra/Clusters';
import { Storage } from './pages/infra/Storage';
import { Isos } from './pages/infra/Isos';
import { Policy } from './pages/infra/Policy';

function Protected() {
  return auth.token ? <Layout /> : <Navigate to="/login" replace />;
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Protected />}>
        <Route index element={<Overview />} />
        <Route path="tenants" element={<Tenants />} />
        <Route path="tenants/:id" element={<TenantDetail />} />
        <Route path="vms" element={<Vms />} />
        <Route path="vms/:id" element={<VmDetail />} />
        <Route path="networks" element={<Networks />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="infra/clusters" element={<Clusters />} />
        <Route path="infra/storage" element={<Storage />} />
        <Route path="infra/isos" element={<Isos />} />
        <Route path="infra/policy" element={<Policy />} />
      </Route>
    </Routes>
  </BrowserRouter>,
);
