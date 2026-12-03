import { useState } from 'react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { ErrorBox, Field, Modal, PageHead } from '../components/ui';

/** Create a tenant network (tenantId given) or a global network (tenantId null). */
export function CreateNetwork({ tenantId, onClose, onCreated }: { tenantId: string | null; onClose: () => void; onCreated: () => void }) {
  const { data: clusters } = useApi<any[]>('/clusters');
  const [f, setF] = useState<any>({ name: '', kind: tenantId ? 'vxlan' : 'bridge', clusterId: '', cidr: '', gateway: '', bridge: 'vmbr1', tag: '', zone: '' });
  const [error, setError] = useState<string>();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const clusterId = f.clusterId || clusters?.[0]?.id;
  const save = async () => {
    try {
      await api('/networks', { body: {
        clusterId, tenantId, name: f.name, kind: f.kind,
        cidr: f.cidr || undefined, gateway: f.gateway || undefined,
        bridge: f.kind === 'bridge' ? f.bridge : undefined, tag: f.tag ? Number(f.tag) : undefined, zone: f.zone || undefined,
      } });
      onCreated();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title={tenantId ? 'New tenant network' : 'New global network'} onClose={onClose}>
      <div className="form">
        <Field label="Name"><input value={f.name} onChange={set('name')} placeholder={tenantId ? 'lan' : 'WAN'} /></Field>
        {clusters && clusters.length > 1 && <Field label="Cluster"><select value={clusterId} onChange={set('clusterId')}>{clusters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Type"><select value={f.kind} onChange={set('kind')}>
          <option value="vxlan">Private overlay (VXLAN, spans all nodes)</option>
          <option value="vlan">VLAN (SDN VLAN zone)</option>
          <option value="bridge">Existing bridge (e.g. a WAN uplink)</option>
        </select></Field>
        {f.kind === 'bridge' && <div className="form-row">
          <Field label="Bridge on every node"><input value={f.bridge} onChange={set('bridge')} /></Field>
          <Field label="VLAN tag (optional)"><input type="number" value={f.tag} onChange={set('tag')} /></Field>
        </div>}
        {f.kind === 'vlan' && <div className="form-row">
          <Field label="SDN VLAN zone"><input value={f.zone} onChange={set('zone')} placeholder="made in Proxmox SDN" /></Field>
          <Field label="VLAN tag"><input type="number" value={f.tag} onChange={set('tag')} /></Field>
        </div>}
        <div className="form-row">
          <Field label="Subnet (optional)"><input value={f.cidr} onChange={set('cidr')} placeholder="10.10.0.0/24" /></Field>
          <Field label="Gateway"><input value={f.gateway} onChange={set('gateway')} placeholder="10.10.0.1" /></Field>
        </div>
        <div className="muted">With a subnet, VMs get static addresses from it through cloud-init. Without one, use DHCP from your own router.</div>
        <ErrorBox error={error} />
        <button className="primary" onClick={save} disabled={!f.name || !clusterId}>Create network</button>
      </div>
    </Modal>
  );
}

function Share({ net, onClose }: { net: any; onClose: () => void }) {
  const { data: tenants } = useApi<any[]>('/tenants');
  const [sel, setSel] = useState<string[]>(net.shared_with ?? []);
  return (
    <Modal title={`Share ${net.name} with tenants`} onClose={onClose}>
      <div className="form">
        {tenants?.map(t => <label key={t.id} className="check"><input type="checkbox" checked={sel.includes(t.id)} onChange={() => setSel(sel.includes(t.id) ? sel.filter(x => x !== t.id) : [...sel, t.id])} />{t.name}</label>)}
        <button className="primary" onClick={async () => { await api(`/networks/${net.id}/shares`, { body: { tenantIds: sel } }); onClose(); }}>Save</button>
      </div>
    </Modal>
  );
}

export function Networks() {
  const { data, reload } = useApi<any[]>('/networks', 8000);
  const [modal, setModal] = useState<any>(null);
  const [error, setError] = useState<string>();
  const remove = async (n: any) => {
    if (!confirm(`Delete network ${n.name}?`)) return;
    try { await api(`/networks/${n.id}`, { method: 'DELETE' }); reload(); } catch (e: any) { setError(e.message); }
  };
  const global = data?.filter(n => !n.tenant_id) ?? [];
  const tenant = data?.filter(n => n.tenant_id) ?? [];
  const row = (n: any) => (
    <tr key={n.id}>
      <td><b>{n.name}</b></td>
      <td>{n.tenant_name ?? <span className="tag">global</span>}</td>
      <td className="mono">{n.kind}{n.vnet ? ` · ${n.vnet}` : ''}{n.bridge ? ` · ${n.bridge}` : ''}{n.tag ? ` · ${n.kind === 'vxlan' ? 'VNI' : 'tag'} ${n.tag}` : ''}</td>
      <td className="mono">{n.cidr ?? ''}</td><td>{n.ips_used}</td>
      <td style={{ textAlign: 'right' }}>
        {!n.tenant_id && <button onClick={() => setModal({ share: n })}>Share ({n.shared_with.length})</button>} <button className="danger" onClick={() => remove(n)}>Delete</button>
      </td>
    </tr>
  );
  return (
    <>
      <PageHead title="Networks" sub="Tenant networks are isolated overlays. Global networks (like a WAN) can be shared with chosen tenants.">
        <button className="primary" onClick={() => setModal({ create: true })}>New global network</button>
      </PageHead>
      <ErrorBox error={error} />
      <div className="card table-card">
        <div className="table-head"><h2>Global networks</h2></div>
        <table><thead><tr><th>Name</th><th>Scope</th><th>Type</th><th>Subnet</th><th>IPs used</th><th /></tr></thead>
          <tbody>{global.map(row)}{!global.length && <tr><td colSpan={6} className="empty">No global networks. Add one for your WAN or public uplink.</td></tr>}</tbody></table>
      </div>
      <div className="card table-card">
        <div className="table-head"><h2>Tenant networks</h2><span className="muted">Create these from a tenant's page</span></div>
        <table><thead><tr><th>Name</th><th>Tenant</th><th>Type</th><th>Subnet</th><th>IPs used</th><th /></tr></thead>
          <tbody>{tenant.map(row)}{!tenant.length && <tr><td colSpan={6} className="empty">No tenant networks yet.</td></tr>}</tbody></table>
      </div>
      {modal?.create && <CreateNetwork tenantId={null} onClose={() => setModal(null)} onCreated={() => { setModal(null); reload(); }} />}
      {modal?.share && <Share net={modal.share} onClose={() => { setModal(null); reload(); }} />}
    </>
  );
}
