import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, fmtMiB, fmtGiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useScope } from '../lib/scope';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Meter, Modal, Page, useToast } from '../components/ui';

const quota = (used: number, q: number | null, fmt: (n: number) => string = String) =>
  q ? <Meter used={used} total={Number(q)} label={<><b>{fmt(used)}</b> <span className="muted">of {fmt(Number(q))}</span></>} /> : <span>{fmt(used)} <span className="muted">(no limit)</span></span>;

function TenantForm({ initial, onClose, onDone }: { initial?: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? '', description: initial?.description ?? '',
    vcpu: initial?.quota_vcpu ?? '', mem: initial?.quota_mem_mib ? initial.quota_mem_mib / 1024 : '', disk: initial?.quota_disk_gib ?? '', vms: initial?.quota_vms ?? '',
  });
  const [error, setError] = useState<string>();
  const n = (v: any) => (v === '' ? null : Number(v));
  const save = async () => {
    try {
      await api(initial ? `/tenants/${initial.id}` : '/tenants', { method: initial ? 'PATCH' : 'POST', body: {
        name: f.name, description: f.description, quotaVcpu: n(f.vcpu), quotaMemMiB: f.mem === '' ? null : Number(f.mem) * 1024, quotaDiskGiB: n(f.disk), quotaVms: n(f.vms),
      } });
      onDone();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title={initial ? `Edit ${initial.name}` : 'Create tenant'} size="sm" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!f.name} onClick={save}>{initial ? 'Save' : 'Create'}</button></>}>
      <div className="form">
        <Field label="Name" required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus />
        <Field label="Description" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
        <div className="muted">Quotas. Leave a field empty for no limit.</div>
        <div className="row2">
          <Field label="vCPU" type="number" value={f.vcpu} onChange={e => setF({ ...f, vcpu: e.target.value })} />
          <Field label="RAM (GiB)" type="number" value={f.mem} onChange={e => setF({ ...f, mem: e.target.value })} />
          <Field label="Storage (GiB)" type="number" value={f.disk} onChange={e => setF({ ...f, disk: e.target.value })} />
          <Field label="Virtual machines" type="number" value={f.vms} onChange={e => setF({ ...f, vms: e.target.value })} />
        </div>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export function Tenants() {
  const nav = useNavigate();
  const { setTenantId } = useScope();
  const { data, reload } = useApi<any[]>('/tenants', 10000);
  const [modal, setModal] = useState<any>(null);
  const { toast, toastNode } = useToast();
  const open = (t: any) => { setTenantId(t.id); nav('/compute/vms'); };
  return (
    <Page title="Tenants">
      <DataTable
        rows={data}
        rowKey={t => t.id}
        icon={<Icon.users size={22} />}
        onRowClick={open}
        createLabel="Create tenant"
        onCreate={() => setModal({ create: true })}
        columns={[
          { key: 'name', label: 'Name', render: t => t.name, value: t => t.name },
          { key: 'vms', label: 'VMs', render: t => quota(t.vm_count, t.quota_vms), value: t => t.vm_count, width: 150 },
          { key: 'vcpu', label: 'vCPU', render: t => quota(t.vcpu_used, t.quota_vcpu), value: t => t.vcpu_used, width: 190 },
          { key: 'ram', label: 'RAM', render: t => quota(Number(t.mem_used_mib), t.quota_mem_mib, fmtMiB), value: t => Number(t.mem_used_mib), width: 210 },
          { key: 'disk', label: 'Storage', render: t => quota(Number(t.disk_used_gib), t.quota_disk_gib, fmtGiB), value: t => Number(t.disk_used_gib), width: 210 },
          { key: 'nets', label: 'Networks', render: t => t.network_count, value: t => t.network_count },
          { key: 'pool', label: 'Proxmox pool', render: t => <span className="mono muted">{t.pve_pool}</span>, hidden: true },
        ]}
        actions={[
          { label: 'Open tenant', onClick: open },
          { label: 'Edit quotas', onClick: t => setModal({ edit: t }) },
          { label: 'Delete', danger: true, onClick: async t => {
            if (!confirm(`Delete tenant ${t.name}?`)) return;
            try { await api(`/tenants/${t.id}`, { method: 'DELETE' }); reload(); toast('Tenant deleted'); } catch (e: any) { toast(e.message); }
          } },
        ]}
        emptyText="No tenants yet"
      />
      {(modal?.create || modal?.edit) && <TenantForm initial={modal.edit} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); toast('Saved'); }} />}
      {toastNode}
    </Page>
  );
}
