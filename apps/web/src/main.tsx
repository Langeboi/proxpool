import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import '@fontsource/orbitron/900.css';
import './styles.css';
import { auth } from './lib/api';
import { ScopeProvider } from './lib/scope';
import { Shell } from './components/Shell';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Vms } from './pages/Vms';
import { VmDetail } from './pages/VmDetail';
import { Images } from './pages/Images';
import { Volumes } from './pages/Volumes';
import { Networks } from './pages/Networks';
import { SshKeys } from './pages/SshKeys';
import { Tenants } from './pages/Tenants';
import { Nodes } from './pages/Nodes';
import { StoragePolicies } from './pages/StoragePolicies';
import { Placement } from './pages/Placement';
import { Activity } from './pages/Activity';

function Protected() {
  return auth.token ? <Shell /> : <Navigate to="/login" replace />;
}

createRoot(document.getElementById('root')!).render(
  <ScopeProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<Protected />}>
          <Route index element={<Dashboard />} />
          <Route path="compute/vms" element={<Vms key="qemu" />} />
          <Route path="compute/vms/:id" element={<VmDetail />} />
          <Route path="compute/containers" element={<Vms kind="lxc" key="lxc" />} />
          <Route path="compute/images" element={<Images />} />
          <Route path="compute/volumes" element={<Volumes />} />
          <Route path="compute/networks" element={<Networks />} />
          <Route path="compute/ssh-keys" element={<SshKeys />} />
          <Route path="infra/tenants" element={<Tenants />} />
          <Route path="infra/nodes" element={<Nodes />} />
          <Route path="infra/storage" element={<StoragePolicies />} />
          <Route path="infra/placement" element={<Placement />} />
          <Route path="infra/activity" element={<Activity />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </ScopeProvider>,
);
