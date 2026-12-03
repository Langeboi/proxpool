import { useState } from 'react';
import { api, fmtGiB } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { ErrorBox, Field, Meter, Modal, PageHead } from '../../components/ui';

export function Storage() {
  const { data: storages } = useApi<any[]>('/storages', 15000);
  const { data: classes, reload } = useApi<any[]>('/storage-classes');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<{ name: string; description: string; storageIds: string[] }>({ name: '', description: '', storageIds: [] });
  const [error, setError] = useState<string>();
  const vmStorages = storages?.filter(s => s.content.includes('images')) ?? [];
  const save = async () => {
    try { await api('/storage-classes', { body: f }); setOpen(false); setF({ name: '', description: '', storageIds: [] }); reload(); } catch (e: any) { setError(e.message); }
  };
  return (
    <>
      <PageHead title="Storage" sub="Group Proxmox storages into classes. VMs ask for a class, and the scheduler only uses nodes that can reach it.">
        <button className="primary" onClick={() => setOpen(true)}>New storage class</button>
      </PageHead>
      <div className="card table-card">
        <div className="table-head"><h2>Storage classes</h2></div>
        <table><thead><tr><th>Class</th><th>Description</th><th>Backed by</th><th /></tr></thead>
          <tbody>{classes?.map(c => (
            <tr key={c.id}><td><b>{c.name}</b></td><td className="muted">{c.description}</td>
              <td className="mono">{c.storage_ids.map((id: string) => storages?.find(s => s.id === id)?.name).join(', ')}</td>
              <td style={{ textAlign: 'right' }}><button className="danger" onClick={async () => { await api(`/storage-classes/${c.id}`, { method: 'DELETE' }); reload(); }}>Delete</button></td></tr>))}
            {classes && !classes.length && <tr><td colSpan={4} className="empty">No classes yet. Without one, VMs can use any storage.</td></tr>}
          </tbody></table>
      </div>
      <div className="card table-card">
        <div className="table-head"><h2>Proxmox storages</h2></div>
        <table><thead><tr><th>Storage</th><th>Type</th><th>Content</th><th>Reachable from</th><th style={{ width: '24%' }}>Usage</th></tr></thead>
          <tbody>{storages?.map(s => (
            <tr key={s.id}><td><b>{s.name}</b> {s.shared && <span className="tag">shared</span>}</td><td className="mono">{s.type}</td>
              <td className="muted">{s.content.join(', ')}</td><td className="muted">{s.nodes.join(', ')}</td>
              <td><Meter label="" used={Number(s.used_gib)} total={Number(s.total_gib)} fmt={fmtGiB} /></td></tr>))}
          </tbody></table>
      </div>
      {open && <Modal title="New storage class" onClose={() => setOpen(false)}>
        <div className="form">
          <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="fast-ssd" /></Field>
          <Field label="Description"><input value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field>
          <div className="muted">Storages in this class</div>
          {vmStorages.map(s => <label key={s.id} className="check"><input type="checkbox" checked={f.storageIds.includes(s.id)}
            onChange={() => setF({ ...f, storageIds: f.storageIds.includes(s.id) ? f.storageIds.filter(x => x !== s.id) : [...f.storageIds, s.id] })} />
            {s.name} <span className="muted">({s.type}{s.shared ? ', shared' : ', local'})</span></label>)}
          <div className="muted">Shared storage (Ceph, NFS) makes live moves fast. Local storage works but copies the disk on every move.</div>
          <ErrorBox error={error} />
          <button className="primary" onClick={save} disabled={!f.name || !f.storageIds.length}>Create class</button>
        </div>
      </Modal>}
    </>
  );
}
