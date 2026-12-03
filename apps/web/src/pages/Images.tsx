import { useState } from 'react';
import { api, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Modal, Page, SelectField, Status, useToast } from '../components/ui';

const osOf = (name: string) => /win/i.test(name) ? 'Windows' : /ubuntu|debian|rocky|alma|centos|fedora|suse|linux|alpine|arch/i.test(name) ? 'Generic Linux' : 'Other';

export function Images() {
  const { data: isos, reload } = useApi<any[]>('/isos');
  const { data: templates } = useApi<any[]>('/templates');
  const { data: storages } = useApi<any[]>('/storages');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ storageId: '', url: '', filename: '' });
  const [error, setError] = useState<string>();
  const { toast, toastNode } = useToast();
  const rows = [
    ...(templates ?? []).map(t => ({ id: `t:${t.clusterId}:${t.vmid}`, name: t.name, type: 'Cloud image', os: osOf(t.name), size: null as number | null, where: `${t.node} · template ${t.vmid}` })),
    ...(isos ?? []).map(i => ({ id: `i:${i.clusterId}:${i.volid}`, name: i.volid.split('/').pop(), type: 'ISO', os: osOf(i.volid), size: i.size as number, where: `${i.storage}${i.shared ? ' (shared)' : ''}` })),
  ];
  return (
    <Page title="Images">
      <DataTable
        rows={isos && templates ? rows : undefined}
        rowKey={r => r.id}
        icon={<Icon.disc size={22} />}
        createLabel="Add image"
        onCreate={() => setOpen(true)}
        filters={[{ key: 'type', label: 'Type', options: [{ value: 'ISO', label: 'ISO' }, { value: 'Cloud image', label: 'Cloud image' }], match: (r, v) => r.type === v }]}
        columns={[
          { key: 'name', label: 'Name', render: r => r.name, value: r => r.name },
          { key: 'status', label: 'Status', render: () => <Status state="active" /> },
          { key: 'type', label: 'Type', render: r => r.type, value: r => r.type },
          { key: 'os', label: 'OS type', render: r => r.os, value: r => r.os },
          { key: 'where', label: 'Location', render: r => <span className="muted">{r.where}</span> },
          { key: 'size', label: 'Size', render: r => (r.size ? fmtMiB(Math.round(r.size / 1048576)) : '—'), value: r => r.size ?? 0, num: true },
        ]}
        emptyText="No images. Upload ISOs to a Proxmox storage, or import a cloud image and convert it to a template."
      />
      {open && <Modal title="Add image" size="sm" onClose={() => setOpen(false)} footer={<><button onClick={() => setOpen(false)}>Cancel</button>
        <button className="primary" disabled={!f.storageId || !f.url || !f.filename} onClick={async () => {
          try { await api('/isos/download', { body: f }); setOpen(false); toast('Download started on the node'); setTimeout(reload, 5000); } catch (e: any) { setError(e.message); }
        }}>Add</button></>}>
        <div className="form">
          <div className="info-box">The node downloads the ISO straight from the URL. Put it on shared storage so every node can boot from it.</div>
          <Field label="URL" placeholder="https://cdimage.debian.org/.../debian-13-amd64-netinst.iso" value={f.url} onChange={e => setF({ ...f, url: e.target.value, filename: f.filename || e.target.value.split('/').pop() || '' })} />
          <div className="row2">
            <Field label="File name" value={f.filename} onChange={e => setF({ ...f, filename: e.target.value })} />
            <SelectField label="Storage" value={f.storageId} onChange={e => setF({ ...f, storageId: e.target.value })}>
              <option value="">Choose</option>{storages?.filter(s => s.content.includes('iso')).map(s => <option key={s.id} value={s.id}>{s.name}{s.shared ? ' (shared)' : ''}</option>)}
            </SelectField>
          </div>
          <ErrorBox error={error} />
        </div>
      </Modal>}
      {toastNode}
    </Page>
  );
}
