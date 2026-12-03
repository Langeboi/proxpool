import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { auth } from '../lib/api';

const icon = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const I = {
  overview: icon('M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z'),
  tenants: icon('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8'),
  vms: icon('M2 4h20v12H2zM8 20h8M12 16v4'),
  networks: icon('M5 12h14M12 5v14M5 5h4v4H5zM15 15h4v4h-4zM15 5h4v4h-4zM5 15h4v4H5z'),
  jobs: icon('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
  clusters: icon('M2 3h20v6H2zM2 15h20v6H2zM6 6h.01M6 18h.01'),
  storage: icon('M3 5c0-1.7 4-3 9-3s9 1.3 9 3-4 3-9 3-9-1.3-9-3zM3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5M3 12c0 1.7 4 3 9 3s9-1.3 9-3'),
  iso: icon('M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'),
  policy: icon('M12 3v3M12 18v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M3 12h3M18 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1'),
};

const titles: Record<string, string> = {
  '': 'Overview', tenants: 'Tenants', vms: 'Virtual machines', networks: 'Networks', jobs: 'Activity',
  'infra/clusters': 'Clusters and nodes', 'infra/storage': 'Storage', 'infra/isos': 'ISO library', 'infra/policy': 'Placement policy',
};

export function Layout() {
  const nav = useNavigate();
  const loc = useLocation();
  const path = loc.pathname.slice(1);
  const section = path.startsWith('infra') ? 'Infrastructure admin' : 'Management console';
  const title = titles[path] ?? titles[path.split('/')[0]] ?? '';
  return (
    <div className="app">
      <nav className="rail">
        <div className="brand"><span className="brand-mark">P</span>Proxpool</div>
        <div className="rail-section">Management</div>
        <NavLink to="/" end>{I.overview}Overview</NavLink>
        <NavLink to="/tenants">{I.tenants}Tenants</NavLink>
        <NavLink to="/vms">{I.vms}Virtual machines</NavLink>
        <NavLink to="/networks">{I.networks}Networks</NavLink>
        <NavLink to="/jobs">{I.jobs}Activity</NavLink>
        <div className="rail-section">Infrastructure</div>
        <NavLink to="/infra/clusters">{I.clusters}Clusters and nodes</NavLink>
        <NavLink to="/infra/storage">{I.storage}Storage</NavLink>
        <NavLink to="/infra/isos">{I.iso}ISO library</NavLink>
        <NavLink to="/infra/policy">{I.policy}Placement policy</NavLink>
        <div className="spacer" />
        <div className="who"><span>admin</span><a href="#" onClick={e => { e.preventDefault(); auth.clear(); nav('/login'); }}>Sign out</a></div>
      </nav>
      <div className="main">
        <header className="topbar"><span className="crumbs">{section}</span><span>/</span><b>{title}</b><span className="grow" /></header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
