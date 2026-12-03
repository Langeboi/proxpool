import { useState } from 'react';
import { api, fmtMiB } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { ErrorBox, Field, Modal, PageHead } from '../../components/ui';

export function Isos() {
  const { data: isos, reload } = useApi<any[]>('/isos');
  const { data: templates } = useApi<any[]>('/templates');
  const { data: storages } = useApi<any[]>('/storages');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ storageId: '', url: '', filename: '' });
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  const isoStores = storages?.filter(s => s.content.includes('iso')) ?? [];
  return (
    <>
      <PageHead title="ISO library" sub="Installer images and cloud-image templates available to every tenant.">
        <button className="primary" onClick={() => setOpen(true)}>Download ISO from URL</button>
      </PageHead>
      {msg && <div className="info-box">{msg}</div>}
      <div className="card table-card">
        <div className="table-head"><h2>ISO images</h2><button onClick={reload}>Refresh</button></div>
        <table><thead><tr><th>Image</th><th>Storage</th><th>Size</th></tr></thead>
          <tbody>{isos?.map(i => <tr key={i.volid}><td className="mono">{i.volid.split('/').pop()}</td><td>{i.storage} {i.shared && <span className="tag">shared</span>}</td><td>{fmtMiB(Math.round(i.size / 1048576))}</td></tr>)}
            {isos && !isos.length && <tr><td colSpan={3} className="empty">No ISO images found.</td></tr>}</tbody></table>
      </div>
      <div className="card table-card">
        <div className="table-head"><h2>Cloud-init templates</h2></div>
        <table><thead><tr><th>Template</th><th>VM ID</th><th>Node</th></tr></thead>
          <tbody>{templates?.map(t => <tr key={`${t.clusterId}:${t.vmid}`}><td><b>{t.name}</b></td><td className="mono">{t.vmid}</td><td className="muted">{t.node}</td></tr>)}
            {templates && !templates.length && <tr><td colSpan={3} className="empty">No templates. Import a cloud image in Proxmox and convert it to a template; it appears here.</td></tr>}</tbody></table>
      </div>
      {open && <Modal title="Download ISO from URL" onClose={() => setOpen(false)}>
        <div className="form">
          <Field label="Storage"><select value={f.storageId} onChange={e => setF({ ...f, storageId: e.target.value })}><option value="">Choose</option>{isoStores.map(s => <option key={s.id} value={s.id}>{s.name}{s.shared ? ' (shared)' : ''}</option>)}</select></Field>
          <Field label="URL"><input value={f.url} onChange={e => setF({ ...f, url: e.target.value, filename: f.filename || e.target.value.split('/').pop() || '' })} placeholder="https://.../installer.iso" /></Field>
          <Field label="File name"><input value={f.filename} onChange={e => setF({ ...f, filename: e.target.value })} /></Field>
          <ErrorBox error={error} />
          <button className="primary" disabled={!f.storageId || !f.url || !f.filename} onClick={async () => {
            try { await api('/isos/download', { body: f }); setOpen(false); setMsg('Download started on the node. It shows up here when finished.'); } catch (e: any) { setError(e.message); }
          }}>Start download</button>
        </div>
      </Modal>}
    </>
  );
}
