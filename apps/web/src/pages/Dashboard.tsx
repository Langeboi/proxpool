import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtGiB, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { scoped, useScope } from '../lib/scope';
import { Icon } from '../components/icons';
import { Spinner } from '../components/ui';

function Big({ title, value, unit, used, total, of }: { title: string; value: string; unit: string; used: number; total?: number; of?: string }) {
  const pct = total ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div className="widget">
      <h3>{title}</h3>
      <div className="big">
        <div className="n">{value}</div>
        <div className="u">{unit}</div>
        {total ? <>
          <div className={`ring ${pct > 90 ? 'bad' : pct > 75 ? 'warn' : ''}`}><span style={{ width: `${pct}%` }} /></div>
          <div className="of">{of}</div>
        </> : null}
      </div>
    </div>
  );
}

export function Dashboard() {
  const nav = useNavigate();
  const { tenantId } = useScope();
  const { data: o } = useApi<any>('/overview', 10000);
  const { data: vms } = useApi<any[]>(scoped('/vms', tenantId), 8000);
  const { data: classes } = useApi<any[]>('/storage-classes');
  const { data: tenants } = useApi<any[]>('/tenants');
  const [top, setTop] = useState<'vcpu' | 'mem' | 'disk'>('vcpu');
  if (!o || !vms) return null;

  const t = tenants?.find(x => x.id === tenantId);
  const vcpu = vms.reduce((a, v) => a + v.vcpu, 0);
  const mem = vms.reduce((a, v) => a + v.mem_mib, 0);
  const disk = vms.reduce((a, v) => a + v.disk_gib, 0);
  const vcpuCap = t ? t.quota_vcpu : o.pool.cpu_threads * o.policy.cpuOvercommit;
  const memCap = t ? t.quota_mem_mib : Number(o.pool.mem_total_mib) * o.policy.memOvercommit;
  const diskCap = t ? t.quota_disk_gib : Number(o.disk.total);
  const capLabel = t ? 'of tenant quota' : 'of pool capacity';

  const byClass = new Map<string, number>();
  for (const v of vms) byClass.set(v.storage_class ?? '', (byClass.get(v.storage_class ?? '') ?? 0) + v.disk_gib);
  const count = (s: string[]) => vms.filter(v => s.includes(v.state)).length;
  const status = [
    { label: 'Running', n: count(['running']), icon: <span style={{ color: 'var(--accent)' }}><Icon.play size={14} /></span>, color: 'var(--accent)' },
    { label: 'In progress', n: count(['pending', 'provisioning', 'migrating']), icon: <span className="muted"><Spinner /></span>, color: 'var(--ink)' },
    { label: 'Stopped', n: count(['stopped']), icon: <span className="muted"><Icon.stop size={18} /></span>, color: '#b5bcc5' },
    { label: 'Error', n: count(['error']), icon: <span className="st-icon st-bad" style={{ width: 16, height: 16 }}><Icon.x size={10} /></span>, color: 'var(--bad)' },
  ];
  const metric = { vcpu: (v: any) => v.vcpu, mem: (v: any) => v.mem_mib, disk: (v: any) => v.disk_gib }[top];
  const fmt = { vcpu: (n: number) => `${n}`, mem: fmtMiB, disk: fmtGiB }[top];
  const topVms = [...vms].sort((a, b) => metric(b) - metric(a)).slice(0, 5);

  return (
    <>
      <div className="dash-head"><span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15 }}>
        {t ? <>Showing tenant <b style={{ color: 'var(--text)' }}>{t.name}</b></> : <>Showing all tenants · {o.pool.nodes_online} of {o.pool.nodes_total} nodes online</>}
      </span></div>
      <div className="widgets">
        <Big title="CPU" value={`${vcpu}`} unit="vCPU used" used={vcpu} total={vcpuCap} of={`${vcpu} of ${vcpuCap} vCPU ${capLabel}`} />
        <Big title="RAM" value={fmtMiB(mem)} unit="used" used={mem} total={memCap} of={memCap ? `${fmtMiB(mem)} of ${fmtMiB(memCap)} ${capLabel}` : ''} />
        <Big title="Storage" value={fmtGiB(disk)} unit="provisioned" used={disk} total={diskCap} of={diskCap ? `${fmtGiB(disk)} of ${fmtGiB(diskCap)} ${capLabel}` : ''} />

        <div className="widget">
          <h3>Compute storage space</h3>
          {[...byClass].map(([id, gib]) => (
            <div key={id} className="kv-line"><span><b>{fmtGiB(gib)}</b> used</span><span>{classes?.find(c => c.id === id)?.name ?? 'Default storage'}</span></div>
          ))}
          {!byClass.size && <div className="muted">No volumes yet</div>}
        </div>

        <div className="widget">
          <h3>VMs status</h3>
          <div style={{ fontSize: 16 }}>Total VMs: <Link to="/compute/vms">{vms.length}</Link></div>
          <div className="vm-status-bar" style={{ background: vms.length ? undefined : '#e3e6ea' }}>
            {status.map(s => s.n > 0 && <span key={s.label} style={{ flex: s.n, background: s.color }} />)}
          </div>
          <div className="vm-status-grid">
            {status.map(s => <div key={s.label}>{s.label}<div className="cnt">{s.icon}{s.n}</div></div>)}
          </div>
        </div>

        <div className="widget">
          <h3>Top VMs</h3>
          <div className="tabs-line">
            {(['vcpu', 'mem', 'disk'] as const).map(k => <button key={k} className={top === k ? 'on' : ''} onClick={() => setTop(k)}>{{ vcpu: 'vCPU', mem: 'RAM', disk: 'Storage' }[k]}</button>)}
          </div>
          <div className="top-list">
            {topVms.map(v => (
              <div key={v.id}><Icon.cube size={20} /><a href="#" onClick={e => { e.preventDefault(); nav(`/compute/vms/${v.id}`); }}>{v.name}</a><span className="val">{fmt(metric(v))}</span></div>
            ))}
          </div>
          <Link to="/compute/vms" className="show-all" style={{ display: 'block' }}>Show all</Link>
        </div>
      </div>
    </>
  );
}
