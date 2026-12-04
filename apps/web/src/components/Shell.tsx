import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { auth, ago } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useScope } from '../lib/scope';
import { Icon } from './icons';
import { Logo } from './Logo';
import { Menu, Status } from './ui';

const sections = {
  compute: {
    title: 'Compute',
    links: [
      { to: '/compute/vms', label: 'Virtual machines', icon: <Icon.cube size={18} /> },
      { to: '/compute/containers', label: 'Containers', icon: <Icon.box size={18} /> },
      { to: '/compute/images', label: 'Images', icon: <Icon.disc size={18} /> },
      { to: '/compute/volumes', label: 'Volumes', icon: <Icon.drive size={18} /> },
      { to: '/compute/networks', label: 'Networks', icon: <Icon.network size={18} /> },
      { to: '/compute/ssh-keys', label: 'SSH keys', icon: <Icon.key size={18} /> },
    ],
  },
  infra: {
    title: 'Infrastructure',
    links: [
      { to: '/infra/tenants', label: 'Tenants', icon: <Icon.users size={18} /> },
      { to: '/infra/nodes', label: 'Nodes', icon: <Icon.server size={18} /> },
      { to: '/infra/storage', label: 'Storage policies', icon: <Icon.layers size={18} /> },
      { to: '/infra/placement', label: 'Placement', icon: <Icon.sliders size={18} /> },
      { to: '/infra/activity', label: 'Activity log', icon: <Icon.list size={18} /> },
    ],
  },
};

export function Shell() {
  const loc = useLocation();
  const nav = useNavigate();
  const { tenantId, setTenantId } = useScope();
  const { data: tenants } = useApi<any[]>('/tenants', 30000);
  const { data: jobs } = useApi<any[]>('/jobs?limit=8', 8000);
  const [collapsed, setCollapsed] = useState(false);
  const key = loc.pathname.startsWith('/compute') ? 'compute' : loc.pathname.startsWith('/infra') ? 'infra' : null;
  const section = key ? sections[key] : null;
  const current = tenants?.find(t => t.id === tenantId);
  const busy = jobs?.some(j => j.status === 'running' || j.status === 'queued');

  return (
    <div className="shell">
      <header className="header">
        <Logo />
        <span className="grow" />
        <Menu trigger={<button className="scope">{current?.name ?? 'All tenants'}<Icon.chevron size={16} /></button>}>
          {close => <>
            <div className="pop-title">Work in tenant</div>
            <button onClick={() => { setTenantId(''); close(); }}>All tenants</button>
            <div className="sep" />
            {tenants?.map(t => <button key={t.id} onClick={() => { setTenantId(t.id); close(); }}>{t.name}</button>)}
          </>}
        </Menu>
        <Menu trigger={<button className="icon-btn" aria-label="Activity"><Icon.bell size={24} />{busy && <span className="badge-dot" />}</button>}>
          {close => <div style={{ width: 360 }}>
            <div className="pop-title">Recent activity</div>
            {jobs?.slice(0, 6).map(j => (
              <div key={j.id} style={{ padding: '8px 16px', display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13.5 }}>
                <span><b>{j.kind}</b> {j.vm_name ?? ''}<div className="muted">{ago(j.created_at)}</div></span>
                <Status state={j.status === 'running' ? 'running-job' : j.status} />
              </div>
            ))}
            <div className="sep" />
            <button onClick={() => { close(); nav('/infra/activity'); }}>Show all activity</button>
          </div>}
        </Menu>
        <Menu trigger={<button className="icon-btn" aria-label="Account"><Icon.user size={26} /></button>}>
          {() => <><div className="pop-title">Signed in as admin</div><button onClick={() => { auth.clear(); nav('/login'); }}>Sign out</button></>}
        </Menu>
      </header>
      <div className="body">
        <nav className="rail">
          <NavLink to="/" end><Icon.pulse size={24} /><span className="tip">Dashboard</span></NavLink>
          <NavLink to="/compute/vms" className={() => (key === 'compute' ? 'active' : '')}><Icon.cube size={24} /><span className="tip">Compute</span></NavLink>
          <NavLink to="/infra/tenants" className={() => (key === 'infra' ? 'active' : '')}><Icon.gear size={24} /><span className="tip">Infrastructure</span></NavLink>
        </nav>
        {section ? (
          <aside className={`side ${collapsed ? 'collapsed' : ''}`}>
            <div className="side-head"><h2>{section.title}</h2>
              <button className="icon-btn" onClick={() => setCollapsed(!collapsed)} aria-label="Collapse">{collapsed ? <Icon.expand size={24} /> : <Icon.collapse size={24} />}</button></div>
            {section.links.map(l => <NavLink key={l.to} to={l.to} className="side-link" title={l.label}>{l.icon}<span>{l.label}</span></NavLink>)}
          </aside>
        ) : <span />}
        <main className="main"><Outlet /></main>
      </div>
    </div>
  );
}
