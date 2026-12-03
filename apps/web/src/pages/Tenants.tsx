import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtGiB, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { ErrorBox, Field, Meter, Modal, PageHead, Pill } from '../components/ui';
import { CreateVm } from './CreateVm';
import { CreateNetwork } from './Networks';

const num = (v: string) => (v === '' ? null : Number(v));

function TenantForm({ initial, onDone }: { initial?: any; onDone: () => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? '', description: initial?.description ?? '',
    quotaVcpu: initial?.quota_vcpu ?? '', quotaMemGiB: initial?.quota_mem_mib ? initial.quota_mem_mib / 1024 : '',
    quotaDiskGiB: initial?.quota_disk_gib ?? '', quotaVms: initial?.quota_vms ?? '',
  });
  const [error, setError] = useState<string>();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const body = {
      name: f.name, description: f.description, quotaVcpu: num(String(f.quotaVcpu)),
      quotaMemMiB: f.quotaMemGiB === '' ? null : Number(f.quotaMemGiB) * 1024, quotaDiskGiB: num(String(f.quotaDiskGiB)), quotaVms: num(String(f.quotaVms)),
    };
    try {
      await api(initial ? `/tenants/${initial.id}` : '/tenants', { method: initial ? 'PATCH' : 'POST', body });
      onDone();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <div className="form">
      <Field label="Name"><input value={f.name} onChange={set('name')} placeholder="Customer or project name" /></Field>
      <Field label="Description"><input value={f.description} onChange={set('description')} /></Field>
      <div className="muted">Quotas (leave empty for unlimited)</div>
      <div className="form-row">
        <Field label="vCPU"><input type="number" value={f.quotaVcpu} onChange={set('quotaVcpu')} /></Field>
        <Field label="Memory (GiB)"><input type="number" value={f.quotaMemGiB} onChange={set('quotaMemGiB')} /></Field>
        <Field label="Disk (GiB)"><input type="number" value={f.quotaDiskGiB} onChange={set('quotaDiskGiB')} /></Field>
        <Field label="VMs"><input type="number" value={f.quotaVms} onChange={set('quotaVms')} /></Field>
      </div>
      <ErrorBox error={error} />
      <button className="primary" onClick={save} disabled={!f.name}>{initial ? 'Save' : 'Create tenant'}</button>
    </div>
  );
}

export function Tenants() {
  const nav = useNavigate();
  const { data, reload } = useApi<any[]>('/tenants');
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHead title="Tenants" sub="Each tenant has its own networks, VMs and quotas, isolated from the others.">
        <button className="primary" onClick={() => setOpen(true)}>New tenant</button>
      </PageHead>
      <div className="card table-card">
        <table>
          <thead><tr><th>Tenant</th><th>VMs</th><th>Networks</th><th>vCPU</th><th>Memory</th><th>Disk</th></tr></thead>
          <tbody>
            {data?.map(t => (
              <tr key={t.id} className="click" onClick={() => nav(`/tenants/${t.id}`)}>
                <td><b>{t.name}</b><div className="muted">{t.description}</div></td>
                <td>{t.vm_count}{t.quota_vms ? <span className="muted"> / {t.quota_vms}</span> : null}</td>
                <td>{t.network_count}</td>
                <td>{t.vcpu_used}{t.quota_vcpu ? <span className="muted"> / {t.quota_vcpu}</span> : null}</td>
                <td>{fmtMiB(t.mem_used_mib)}{t.quota_mem_mib ? <span className="muted"> / {fmtMiB(t.quota_mem_mib)}</span> : null}</td>
                <td>{fmtGiB(t.disk_used_gib)}{t.quota_disk_gib ? <span className="muted"> / {fmtGiB(t.quota_disk_gib)}</span> : null}</td>
              </tr>
            ))}
            {data && !data.length && <tr><td colSpan={6} className="empty">No tenants yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {open && <Modal title="New tenant" onClose={() => setOpen(false)}><TenantForm onDone={() => { setOpen(false); reload(); }} /></Modal>}
    </>
  );
}

export function TenantDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: tenants, reload } = useApi<any[]>('/tenants');
  const { data: vms, reload: reloadVms } = useApi<any[]>(`/vms?tenantId=${id}`, 5000);
  const { data: nets, reload: reloadNets } = useApi<any[]>(`/networks?tenantId=${id}`, 5000);
  const [modal, setModal] = useState<'edit' | 'vm' | 'net' | null>(null);
  const [error, setError] = useState<string>();
  const t = tenants?.find(x => x.id === id);
  if (!t) return null;
  const remove = async () => {
    if (!confirm(`Delete tenant ${t.name}?`)) return;
    try { await api(`/tenants/${t.id}`, { method: 'DELETE' }); nav('/tenants'); } catch (e: any) { setError(e.message); }
  };
  return (
    <>
      <PageHead title={t.name} sub={t.description || `Proxmox pool ${t.pve_pool}`}>
        <button onClick={() => setModal('edit')}>Edit</button>
        <button onClick={() => setModal('net')}>New network</button>
        <button className="primary" onClick={() => setModal('vm')}>Create VM</button>
      </PageHead>
      <ErrorBox error={error} />
      <div className="card grid cols-4">
        <Meter label="vCPU" used={t.vcpu_used} total={t.quota_vcpu ?? t.vcpu_used} />
        <Meter label="Memory" used={Number(t.mem_used_mib)} total={Number(t.quota_mem_mib ?? t.mem_used_mib)} fmt={fmtMiB} />
        <Meter label="Disk" used={Number(t.disk_used_gib)} total={Number(t.quota_disk_gib ?? t.disk_used_gib)} fmt={fmtGiB} />
        <Meter label="VMs" used={t.vm_count} total={t.quota_vms ?? t.vm_count} />
      </div>
      <div className="card table-card">
        <div className="table-head"><h2>Virtual machines</h2></div>
        <table>
          <thead><tr><th>Name</th><th>State</th><th>Size</th><th>Node</th></tr></thead>
          <tbody>
            {vms?.map(v => (
              <tr key={v.id} className="click" onClick={() => nav(`/vms/${v.id}`)}>
                <td><b>{v.name}</b></td><td><Pill state={v.state} /></td>
                <td>{v.vcpu} vCPU, {fmtMiB(v.mem_mib)}, {v.disk_gib} GiB</td><td className="muted">{v.node_name ?? 'unplaced'}</td>
              </tr>
            ))}
            {vms && !vms.length && <tr><td colSpan={4} className="empty">No VMs yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card table-card">
        <div className="table-head"><h2>Networks</h2></div>
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>Subnet</th><th>IPs used</th></tr></thead>
          <tbody>
            {nets?.map(n => (
              <tr key={n.id}><td><b>{n.name}</b> {!n.tenant_id && <span className="tag">global</span>}</td>
                <td className="mono">{n.kind}{n.vnet ? ` ${n.vnet}` : ''}{n.bridge ? ` ${n.bridge}` : ''}</td>
                <td className="mono">{n.cidr ?? 'none'}</td><td>{n.ips_used}</td></tr>
            ))}
            {nets && !nets.length && <tr><td colSpan={4} className="empty">No networks yet. Create one before adding VMs.</td></tr>}
          </tbody>
        </table>
      </div>
      <div><button className="danger" onClick={remove}>Delete tenant</button></div>
      {modal === 'edit' && <Modal title="Edit tenant" onClose={() => setModal(null)}><TenantForm initial={t} onDone={() => { setModal(null); reload(); }} /></Modal>}
      {modal === 'vm' && <CreateVm tenantId={t.id} onClose={() => setModal(null)} onCreated={() => { setModal(null); reloadVms(); reload(); }} />}
      {modal === 'net' && <CreateNetwork tenantId={t.id} onClose={() => setModal(null)} onCreated={() => { setModal(null); reloadNets(); reload(); }} />}
    </>
  );
}
