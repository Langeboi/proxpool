import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { PageHead, Pill } from '../components/ui';
import { CreateVm } from './CreateVm';

export function Vms() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data: tenants } = useApi<any[]>('/tenants');
  const [tenant, setTenant] = useState('');
  const [q, setQ] = useState('');
  const { data, reload } = useApi<any[]>(`/vms${tenant ? `?tenantId=${tenant}` : ''}`, 5000);
  const open = params.get('new') === '1';
  const rows = data?.filter(v => !q || v.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead title="Virtual machines" sub="Every VM across all tenants and nodes.">
        <button className="primary" onClick={() => setParams({ new: '1' })}>Create VM</button>
      </PageHead>
      <div className="card table-card">
        <div className="table-head">
          <div className="btn-row">
            <input placeholder="Search by name" value={q} onChange={e => setQ(e.target.value)} />
            <select value={tenant} onChange={e => setTenant(e.target.value)}><option value="">All tenants</option>{tenants?.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </div>
          <span className="muted">{rows?.length ?? 0} VMs</span>
        </div>
        <table>
          <thead><tr><th>Name</th><th>Tenant</th><th>State</th><th>vCPU</th><th>Memory</th><th>Disk</th><th>Node</th><th>ID</th></tr></thead>
          <tbody>
            {rows?.map(v => (
              <tr key={v.id} className="click" onClick={() => nav(`/vms/${v.id}`)}>
                <td><b>{v.name}</b>{v.pinned && <span className="tag" style={{ marginLeft: 6 }}>pinned</span>}</td>
                <td>{v.tenant_name}</td><td><Pill state={v.state} /></td>
                <td>{v.vcpu}</td><td>{fmtMiB(v.mem_mib)}</td><td>{v.disk_gib} GiB</td>
                <td className="muted">{v.node_name ?? 'unplaced'}</td><td className="mono muted">{v.vmid ?? ''}</td>
              </tr>
            ))}
            {rows && !rows.length && <tr><td colSpan={8} className="empty">No virtual machines.</td></tr>}
          </tbody>
        </table>
      </div>
      {open && <CreateVm onClose={() => setParams({})} onCreated={vm => { setParams({}); reload(); nav(`/vms/${vm.id}`); }} />}
    </>
  );
}
