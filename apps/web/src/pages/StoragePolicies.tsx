import { useState } from 'react';
import { api, fmtGiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Meter, Modal, Page, useToast } from '../components/ui';

export function StoragePolicies() {
  const { data: storages } = useApi<any[]>('/storages', 15000);
  const { data: classes, reload } = useApi<any[]>('/storage-classes');
  const { data: vms } = useApi<any[]>('/vms');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<{ name: string; description: string; storageIds: string[] }>({ name: '', description: '', storageIds: [] });
  const [error, setError] = useState<string>();
  const [view, setView] = useState<'policies' | 'storages'>('policies');
  const { toast, toastNode } = useToast();
  const used = (c: any) => (vms ?? []).filter(v => v.storage_class === c.id).reduce((a, v) => a + v.disk_gib, 0);
  const backing = (c: any) => (storages ?? []).filter(s => c.storage_ids.includes(s.id));
  return (
    <Page title="Storage policies">
      <div className="detail-tabs">
        <button className={view === 'policies' ? 'on' : ''} onClick={() => setView('policies')}>Policies</button>
        <button className={view === 'storages' ? 'on' : ''} onClick={() => setView('storages')}>Proxmox storages</button>
      </div>
      {view === 'policies' ? <DataTable
        rows={classes}
        rowKey={c => c.id}
        icon={<Icon.layers size={22} />}
        createLabel="Create policy"
        onCreate={() => setOpen(true)}
        columns={[
          { key: 'name', label: 'Name', render: c => c.name, value: c => c.name },
          { key: 'desc', label: 'Description', render: c => <span className="muted">{c.description || '—'}</span> },
          { key: 'backing', label: 'Backed by', render: c => backing(c).map(s => s.name).join(', ') },
          { key: 'kind', label: 'Live moves', render: c => (backing(c).every(s => s.shared) ? 'Fast (shared)' : 'Copies disks (local)') },
          { key: 'used', label: 'Provisioned', render: c => fmtGiB(used(c)), value: used },
        ]}
        actions={[{ label: 'Delete', danger: true, onClick: async c => { if (confirm(`Delete policy ${c.name}?`)) { await api(`/storage-classes/${c.id}`, { method: 'DELETE' }); reload(); toast('Policy deleted'); } } }]}
        emptyText="No policies yet. Without one, VMs can use any storage."
      /> : <DataTable
        rows={storages}
        rowKey={s => s.id}
        icon={<Icon.drive size={22} />}
        columns={[
          { key: 'name', label: 'Name', render: s => s.name, value: s => s.name },
          { key: 'type', label: 'Type', render: s => <span className="mono">{s.type}</span>, value: s => s.type },
          { key: 'shared', label: 'Scope', render: s => (s.shared ? 'Shared' : 'Local'), value: s => (s.shared ? 1 : 0) },
          { key: 'content', label: 'Content', render: s => s.content.join(', ') },
          { key: 'nodes', label: 'Nodes', render: s => s.nodes.join(', ') },
          { key: 'usage', label: 'Usage', width: 220, value: s => Number(s.used_gib) / Number(s.total_gib || 1),
            render: s => <Meter used={Number(s.used_gib)} total={Number(s.total_gib)} label={<><b>{fmtGiB(s.used_gib)}</b> <span className="muted">of {fmtGiB(s.total_gib)}</span></>} /> },
        ]}
      />}
      {open && <Modal title="Create storage policy" size="sm" onClose={() => setOpen(false)} footer={<><button onClick={() => setOpen(false)}>Cancel</button>
        <button className="primary" disabled={!f.name || !f.storageIds.length} onClick={async () => {
          try { await api('/storage-classes', { body: f }); setOpen(false); setF({ name: '', description: '', storageIds: [] }); reload(); toast('Policy created'); } catch (e: any) { setError(e.message); }
        }}>Create</button></>}>
        <div className="form">
          <div className="row2">
            <Field label="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="NVMe replica" autoFocus />
            <Field label="Description" value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
          </div>
          <div className="panel">
            {storages?.filter(s => s.content.includes('images')).map(s => (
              <label key={s.id} className="panel-row check" style={{ fontWeight: 400, minHeight: 56, justifyContent: 'flex-start' }}>
                <input type="checkbox" checked={f.storageIds.includes(s.id)} onChange={() => setF({ ...f, storageIds: f.storageIds.includes(s.id) ? f.storageIds.filter(x => x !== s.id) : [...f.storageIds, s.id] })} />
                <b>{s.name}</b><span className="muted">{s.type}, {s.shared ? 'shared' : 'local on each node'}</span>
              </label>))}
          </div>
          <div className="muted">Shared storage (Ceph, NFS) makes live moves fast. Local storage works, but every move copies the disk.</div>
          <ErrorBox error={error} />
        </div>
      </Modal>}
      {toastNode}
    </Page>
  );
}
