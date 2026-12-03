import { Link } from 'react-router-dom';
import { fmtGiB, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Meter, PageHead, Pill } from '../components/ui';

export function Overview() {
  const { data: o } = useApi<any>('/overview', 10000);
  const { data: nodes } = useApi<any[]>('/nodes', 10000);
  if (!o) return null;
  const vcpuCap = o.pool.cpu_threads * o.policy.cpuOvercommit;
  const memCap = Number(o.pool.mem_total_mib) * o.policy.memOvercommit;
  return (
    <>
      <PageHead title="Overview" sub="All nodes form one pool. VMs are placed and moved automatically.">
        <Link to="/vms?new=1"><button className="primary">Create VM</button></Link>
      </PageHead>
      <div className="grid cols-4">
        <div className="card stat"><div className="label">Virtual machines</div><div className="value">{o.usage.vms}</div><div className="sub">{o.usage.running} running</div></div>
        <div className="card stat"><div className="label">Tenants</div><div className="value">{o.tenants}</div><div className="sub"><Link to="/tenants">Manage tenants</Link></div></div>
        <div className="card stat"><div className="label">Nodes online</div><div className="value">{o.pool.nodes_online}<span className="muted" style={{ fontSize: 16 }}> / {o.pool.nodes_total}</span></div><div className="sub">{o.pool.cpu_threads} threads, {fmtMiB(o.pool.mem_total_mib)} RAM</div></div>
        <div className="card stat"><div className="label">Placement</div><div className="value" style={{ textTransform: 'capitalize' }}>{o.policy.strategy}</div><div className="sub">CPU overcommit {o.policy.cpuOvercommit}x</div></div>
      </div>
      <div className="card">
        <h2>Pool capacity</h2>
        <div className="grid cols-3">
          <Meter label="vCPU committed" used={o.usage.vcpu} total={vcpuCap} />
          <Meter label="Memory committed" used={Number(o.usage.mem_mib)} total={memCap} fmt={fmtMiB} />
          <Meter label="Storage used" used={Number(o.disk.used)} total={Number(o.disk.total)} fmt={fmtGiB} />
        </div>
      </div>
      <div className="card table-card">
        <div className="table-head"><h2>Nodes</h2><Link to="/infra/clusters">Infrastructure</Link></div>
        <table>
          <thead><tr><th>Node</th><th>State</th><th>VMs</th><th style={{ width: '26%' }}>vCPU</th><th style={{ width: '26%' }}>Memory</th></tr></thead>
          <tbody>
            {nodes?.map(n => (
              <tr key={n.id}>
                <td><b>{n.name}</b> <span className="muted">{n.cluster}</span></td>
                <td><Pill state={n.maintenance ? 'maintenance' : n.online ? 'online' : 'offline'} /></td>
                <td>{n.vm_count}</td>
                <td><Meter label={`${n.cpu_threads} threads`} used={n.vcpu_alloc} total={n.cpu_threads * o.policy.cpuOvercommit} /></td>
                <td><Meter label="" used={Number(n.mem_alloc_mib)} total={Number(n.mem_total_mib) - o.policy.memReservedMiB} fmt={fmtMiB} /></td>
              </tr>
            ))}
            {!nodes?.length && <tr><td colSpan={5} className="empty">No nodes yet. <Link to="/infra/clusters">Add a Proxmox cluster</Link> to start.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
