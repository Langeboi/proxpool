import { useState } from 'react';
import { api, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Modal, Page, SelectField, Status, useToast } from '../components/ui';

const osOf = (name: string) => /win/i.test(name) ? 'Windows' : /ubuntu|debian|rocky|alma|centos|fedora|suse|linux|alpine|arch/i.test(name) ? 'Generic Linux' : 'Other';

export function Images() {
  const { data: images, reload } = useApi<any[]>('/images');
  const { data: storages } = useApi<any[]>('/storages');
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState<'iso' | 'container'>('iso');
  const { data: catalog } = useApi<any[]>(open && what === 'container' ? '/images/catalog' : null);
  const [f, setF] = useState({ storageId: '', url: '', filename: '', template: '' });
  const [error, setError] = useState<string>();
  const { toast, toastNode } = useToast();
  const typeLabel: Record<string, string> = { template: 'Cloud image', iso: 'ISO installer', container: 'Container template' };
  const rows = (images ?? []).map(i => ({
    id: i.id, name: i.name, type: typeLabel[i.type], makes: i.guest === 'lxc' ? 'Container' : 'VM', os: osOf(i.name), size: (i.size ?? null) as number | null,
    where: i.type === 'template' ? `${i.node} · template ${i.vmid}` : i.storage,
  }));
  const add = async () => {
    try {
      if (what === 'iso') await api('/isos/download', { body: { storageId: f.storageId, url: f.url, filename: f.filename } });
      else await api('/images/catalog', { body: { storageId: f.storageId, template: f.template } });
      setOpen(false); toast('Download started on the node'); setTimeout(reload, 5000);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Page title="Images">
      <DataTable
        rows={images ? rows : undefined}
        rowKey={r => r.id}
        icon={<Icon.disc size={22} />}
        createLabel="Add image"
        onCreate={() => setOpen(true)}
        filters={[{ key: 'type', label: 'Type', options: Object.values(typeLabel).map(t => ({ value: t, label: t })), match: (r, v) => r.type === v }]}
        columns={[
          { key: 'name', label: 'Name', render: r => r.name, value: r => r.name },
          { key: 'status', label: 'Status', render: () => <Status state="active" /> },
          { key: 'type', label: 'Type', render: r => r.type, value: r => r.type },
          { key: 'makes', label: 'Makes', render: r => r.makes, value: r => r.makes },
          { key: 'os', label: 'OS type', render: r => r.os, value: r => r.os },
          { key: 'where', label: 'Location', render: r => <span className="muted">{r.where}</span> },
          { key: 'size', label: 'Size', render: r => (r.size ? fmtMiB(Math.round(r.size / 1048576)) : '—'), value: r => r.size ?? 0, num: true },
        ]}
        emptyText="No images. Add an ISO or a container template, or make a cloud-init template in Proxmox."
      />
      {open && <Modal title="Add image" size="sm" onClose={() => setOpen(false)} footer={<><button onClick={() => setOpen(false)}>Cancel</button>
        <button className="primary" disabled={!f.storageId || (what === 'iso' ? !f.url || !f.filename : !f.template)} onClick={add}>Add</button></>}>
        <div className="form">
          <div className="radio-row">
            <label><input type="radio" checked={what === 'iso'} onChange={() => setWhat('iso')} />ISO from a URL</label>
            <label><input type="radio" checked={what === 'container'} onChange={() => setWhat('container')} />Container template</label>
          </div>
          {what === 'iso' ? <>
            <div className="info-box">The node downloads the ISO straight from the URL. Put it on shared storage so every node can boot from it.</div>
            <Field label="URL" placeholder="https://cdimage.debian.org/.../debian-13-amd64-netinst.iso" value={f.url} onChange={e => setF({ ...f, url: e.target.value, filename: f.filename || e.target.value.split('/').pop() || '' })} />
            <Field label="File name" value={f.filename} onChange={e => setF({ ...f, filename: e.target.value })} />
          </> : <>
            <div className="info-box">Templates from the official Proxmox catalog, the same list as Templates in the Proxmox UI.</div>
            <SelectField label="Template" value={f.template} onChange={e => setF({ ...f, template: e.target.value })}>
              <option value="">{catalog ? 'Choose' : 'Loading...'}</option>
              {catalog?.map(c => <option key={c.template} value={c.template}>{c.description} ({c.template})</option>)}
            </SelectField>
          </>}
          <SelectField label="Storage" value={f.storageId} onChange={e => setF({ ...f, storageId: e.target.value })}>
            <option value="">Choose</option>{storages?.filter(s => s.content.includes(what === 'iso' ? 'iso' : 'vztmpl')).map(s => <option key={s.id} value={s.id}>{s.name}{s.shared ? ' (shared)' : ''}</option>)}
          </SelectField>
          <ErrorBox error={error} />
        </div>
      </Modal>}
      {toastNode}
    </Page>
  );
}
