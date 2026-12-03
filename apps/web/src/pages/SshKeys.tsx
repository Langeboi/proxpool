import { useState } from 'react';
import { api, ago } from '../lib/api';
import { useApi } from '../lib/hooks';
import { scoped, useScope } from '../lib/scope';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Modal, Page, SelectField, TextField, useToast } from '../components/ui';

export function SshKeys() {
  const { tenantId } = useScope();
  const { data, reload } = useApi<any[]>(scoped('/ssh-keys', tenantId));
  const { data: tenants } = useApi<any[]>('/tenants');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', publicKey: '', tenantId });
  const [error, setError] = useState<string>();
  const { toast, toastNode } = useToast();
  return (
    <Page title="SSH keys">
      <DataTable
        rows={data}
        rowKey={k => k.id}
        icon={<Icon.key size={22} />}
        createLabel="Add SSH key"
        onCreate={() => { setF({ name: '', publicKey: '', tenantId }); setOpen(true); }}
        columns={[
          { key: 'name', label: 'Name', render: k => k.name, value: k => k.name },
          { key: 'key', label: 'Public key', render: k => <span className="mono muted">{k.public_key.slice(0, 48)}...</span> },
          { key: 'scope', label: 'Available to', render: k => k.tenant_name ?? 'All tenants', value: k => k.tenant_name ?? '' },
          { key: 'created', label: 'Added', render: k => ago(k.created_at), value: k => k.created_at },
        ]}
        actions={[{ label: 'Delete', danger: true, onClick: async k => { if (confirm(`Delete key ${k.name}?`)) { await api(`/ssh-keys/${k.id}`, { method: 'DELETE' }); reload(); toast('Key deleted'); } } }]}
        emptyText="No SSH keys yet. Keys added here can be put on new VMs through cloud-init."
      />
      {open && <Modal title="Add SSH key" size="sm" onClose={() => setOpen(false)} footer={<><button onClick={() => setOpen(false)}>Cancel</button>
        <button className="primary" disabled={!f.name || !f.publicKey} onClick={async () => {
          try { await api('/ssh-keys', { body: { ...f, tenantId: f.tenantId || null } }); setOpen(false); reload(); toast('Key added'); } catch (e: any) { setError(e.message); }
        }}>Add</button></>}>
        <div className="form">
          <div className="row2">
            <Field label="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus />
            <SelectField label="Available to" value={f.tenantId} onChange={e => setF({ ...f, tenantId: e.target.value })}>
              <option value="">All tenants</option>{tenants?.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </SelectField>
          </div>
          <TextField label="Public key" placeholder="ssh-ed25519 AAAA... user@host" value={f.publicKey} onChange={e => setF({ ...f, publicKey: e.target.value })} />
          <ErrorBox error={error} />
        </div>
      </Modal>}
      {toastNode}
    </Page>
  );
}
