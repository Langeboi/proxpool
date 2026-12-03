import { useState } from 'react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { scoped, useScope } from '../lib/scope';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { EmptyState, ErrorBox, Field, Info, Menu, Modal, Page, SelectField, Toggle, useToast } from '../components/ui';

type Subnet = { cidr: string; gateway: string; dhcp: boolean; poolStart: string; poolEnd: string; dns: string[] };

function SubnetDialog({ initial, onClose, onAdd }: { initial?: Subnet; onClose: () => void; onAdd: (s: Subnet) => void }) {
  const [s, setS] = useState<Subnet>(initial ?? { cidr: '', gateway: '', dhcp: true, poolStart: '', poolEnd: '', dns: [] });
  const [pool, setPool] = useState(!!initial?.poolStart);
  const ok = /^\d+\.\d+\.\d+\.\d+\/\d+$/.test(s.cidr);
  return (
    <Modal title="Add IPv4 subnet" size="sm" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!ok} onClick={() => onAdd(s)}>Add</button></>}>
      <div className="form">
        <div className="row2">
          <Field label="CIDR" placeholder="10.10.0.0/24" value={s.cidr} onChange={e => setS({ ...s, cidr: e.target.value.trim() })} autoFocus />
          <Field label="Gateway (optional)" placeholder="10.10.0.1" value={s.gateway} onChange={e => setS({ ...s, gateway: e.target.value.trim() })} />
        </div>
        <label className="check"><input type="checkbox" checked={s.dhcp} onChange={e => setS({ ...s, dhcp: e.target.checked })} />Automatic address assignment <Info text="Each VM gets the next free address, handed to the guest through cloud-init." /></label>
        <div className="panel">
          <div className="panel-row">Allocation pool
            {pool ? <span style={{ display: 'flex', gap: 12, fontWeight: 400 }}>
              <input placeholder="first address" value={s.poolStart} onChange={e => setS({ ...s, poolStart: e.target.value.trim() })} style={{ width: 160 }} />
              <input placeholder="last address" value={s.poolEnd} onChange={e => setS({ ...s, poolEnd: e.target.value.trim() })} style={{ width: 160 }} />
              <button className="ghost" onClick={() => { setPool(false); setS({ ...s, poolStart: '', poolEnd: '' }); }}><Icon.x size={18} /></button>
            </span> : <button className="ghost" onClick={() => setPool(true)}><Icon.plus size={18} />Add</button>}
          </div>
          <div className="panel-row" style={{ alignItems: 'flex-start', paddingTop: 22, paddingBottom: 22 }}>DNS servers
            <span style={{ display: 'flex', flexDirection: 'column', gap: 10, fontWeight: 400, alignItems: 'flex-end' }}>
              {s.dns.map((d, i) => <span key={i} style={{ display: 'flex', gap: 8 }}><input value={d} onChange={e => setS({ ...s, dns: s.dns.map((x, j) => j === i ? e.target.value.trim() : x) })} style={{ width: 200 }} />
                <button className="ghost" onClick={() => setS({ ...s, dns: s.dns.filter((_, j) => j !== i) })}><Icon.x size={18} /></button></span>)}
              <button className="ghost" onClick={() => setS({ ...s, dns: [...s.dns, ''] })}><Icon.plus size={18} />Add</button>
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}

const kinds = {
  vxlan: { label: 'Virtual (private overlay)', short: 'Virtual' },
  vlan: { label: 'VLAN (SDN VLAN zone)', short: 'VLAN' },
  bridge: { label: 'Physical (existing bridge, e.g. WAN)', short: 'Physical' },
};

export function CreateNetwork({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { tenantId: scopeTenant } = useScope();
  const { data: clusters } = useApi<any[]>('/clusters');
  const { data: tenants } = useApi<any[]>('/tenants');
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ name: '', tenantId: scopeTenant, kind: (scopeTenant ? 'vxlan' : 'bridge') as keyof typeof kinds, bridge: 'vmbr1', tag: '', zone: '', clusterId: '' });
  const [ipam, setIpam] = useState(true);
  const [subnet, setSubnet] = useState<Subnet | null>(null);
  const [dialog, setDialog] = useState(false);
  const [error, setError] = useState<string>();
  const clusterId = f.clusterId || clusters?.[0]?.id;
  const steps = ['Network configuration', 'IP address management', 'Summary'];
  const canNext = [f.name && (f.kind !== 'bridge' || f.bridge) && (f.kind !== 'vlan' || (f.zone && f.tag)), !ipam || !!subnet, true][step];
  const create = async () => {
    try {
      await api('/networks', { body: {
        clusterId, tenantId: f.tenantId || null, name: f.name, kind: f.kind,
        bridge: f.kind === 'bridge' ? f.bridge : undefined, tag: f.tag ? Number(f.tag) : undefined, zone: f.zone || undefined,
        ...(ipam && subnet ? { cidr: subnet.cidr, gateway: subnet.gateway || undefined, dhcp: subnet.dhcp, dns: subnet.dns.filter(Boolean), poolStart: subnet.poolStart || undefined, poolEnd: subnet.poolEnd || undefined } : {}),
      } });
      onCreated();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Create virtual network" onClose={onClose} flush footer={<>
      <ErrorBox error={error} /><span className="grow" />
      {step > 0 ? <button onClick={() => setStep(step - 1)}>Back</button> : <button onClick={onClose}>Cancel</button>}
      {step < 2 ? <button className="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>Next</button> : <button className="primary" onClick={create}>Create</button>}
    </>}>
      <div className="stepper">
        <div className="steps">{steps.map((s, i) => <div key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{i + 1}. {s}</div>)}</div>
        <div className="step-body">
          {step === 0 && <>
            <div className="step-bar"><Toggle on={ipam} onChange={setIpam}>IP address management <Info text="Proxpool keeps track of addresses in this network and hands them to VMs." /></Toggle></div>
            <div className="step-content form" style={{ maxWidth: 560 }}>
              <Field label="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoFocus />
              <SelectField label="Owner" value={f.tenantId} onChange={e => setF({ ...f, tenantId: e.target.value })}>
                <option value="">Global network (can be shared with tenants)</option>
                {tenants?.map(t => <option key={t.id} value={t.id}>Tenant: {t.name}</option>)}
              </SelectField>
              <SelectField label="Type" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as keyof typeof kinds })}>
                {Object.entries(kinds).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </SelectField>
              {f.kind === 'bridge' && <div className="row2"><Field label="Bridge on every node" value={f.bridge} onChange={e => setF({ ...f, bridge: e.target.value })} /><Field label="VLAN tag (optional)" type="number" value={f.tag} onChange={e => setF({ ...f, tag: e.target.value })} /></div>}
              {f.kind === 'vlan' && <div className="row2"><Field label="SDN VLAN zone" value={f.zone} onChange={e => setF({ ...f, zone: e.target.value })} /><Field label="VLAN tag" type="number" value={f.tag} onChange={e => setF({ ...f, tag: e.target.value })} /></div>}
              {clusters && clusters.length > 1 && <SelectField label="Region" value={clusterId} onChange={e => setF({ ...f, clusterId: e.target.value })}>{clusters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>}
              {f.kind === 'vxlan' && <div className="info-box">A virtual network exists on every node at once, so VMs keep their network when they move.</div>}
            </div>
          </>}
          {step === 1 && <div className="step-content">
            {!ipam ? <div className="info-box">IP address management is off. VMs on this network get addresses from your own DHCP server.</div> : (
              <div className="panel">
                <div className="panel-row">{subnet ? <span className="mono" style={{ fontSize: 15 }}>{subnet.cidr}{subnet.gateway && ` · gateway ${subnet.gateway}`}</span> : 'Subnets'}
                  {subnet ? <span style={{ display: 'flex', gap: 8 }}><button className="ghost" onClick={() => setDialog(true)}><Icon.pencil size={18} />Edit</button><button className="ghost" onClick={() => setSubnet(null)}><Icon.x size={18} /></button></span>
                    : <Menu trigger={<button className="ghost">Add <Icon.chevron size={16} /></button>}>{close => <button onClick={() => { close(); setDialog(true); }}>IPv4 subnet</button>}</Menu>}
                </div>
              </div>
            )}
          </div>}
          {step === 2 && <div className="step-content">
            <div className="props"><dl>
              <dt>Name</dt><dd>{f.name}</dd>
              <dt>Owner</dt><dd>{tenants?.find(t => t.id === f.tenantId)?.name ?? 'Global'}</dd>
              <dt>Type</dt><dd>{kinds[f.kind].label}{f.kind === 'bridge' ? ` on ${f.bridge}` : ''}{f.tag ? `, tag ${f.tag}` : ''}</dd>
              <dt>IP address management</dt><dd>{ipam && subnet ? `${subnet.cidr}${subnet.gateway ? `, gateway ${subnet.gateway}` : ''}` : 'Disabled'}</dd>
              {ipam && subnet && <><dt>Allocation pool</dt><dd>{subnet.poolStart ? `${subnet.poolStart} to ${subnet.poolEnd}` : 'Whole subnet'}</dd><dt>DNS servers</dt><dd>{subnet.dns.filter(Boolean).join(', ') || 'None'}</dd></>}
            </dl></div>
          </div>}
        </div>
      </div>
      {dialog && <SubnetDialog initial={subnet ?? undefined} onClose={() => setDialog(false)} onAdd={s => { setSubnet(s); setDialog(false); }} />}
    </Modal>
  );
}

function Share({ net, onClose }: { net: any; onClose: () => void }) {
  const { data: tenants } = useApi<any[]>('/tenants');
  const [sel, setSel] = useState<string[]>(net.shared_with ?? []);
  return (
    <Modal title={`Share ${net.name}`} size="sm" onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button>
      <button className="primary" onClick={async () => { await api(`/networks/${net.id}/shares`, { body: { tenantIds: sel } }); onClose(); }}>Done</button></>}>
      {tenants?.length ? <table className="dt"><thead><tr><th className="cb" /><th>Tenant</th></tr></thead><tbody>
        {tenants.map(t => <tr key={t.id} className="clickable" onClick={() => setSel(sel.includes(t.id) ? sel.filter(x => x !== t.id) : [...sel, t.id])}>
          <td className="cb"><input type="checkbox" readOnly checked={sel.includes(t.id)} /></td><td><span className="name-cell"><Icon.users size={20} />{t.name}</span></td></tr>)}
      </tbody></table> : <EmptyState icon={<Icon.users size={64} />} text="No tenants yet" />}
    </Modal>
  );
}

export function Networks() {
  const { tenantId } = useScope();
  const { data, reload } = useApi<any[]>(scoped('/networks', tenantId), 8000);
  const [modal, setModal] = useState<any>(null);
  const { toast, toastNode } = useToast();
  const remove = async (n: any) => {
    if (!confirm(`Delete network ${n.name}?`)) return;
    try { await api(`/networks/${n.id}`, { method: 'DELETE' }); reload(); toast(`Deleting ${n.name}`); } catch (e: any) { toast(e.message); }
  };
  const kind = (n: any) => kinds[n.kind as keyof typeof kinds]?.short ?? n.kind;
  return (
    <Page title="Networks">
      <DataTable
        rows={data}
        rowKey={n => n.id}
        icon={<Icon.network size={22} />}
        createLabel="Create network"
        onCreate={() => setModal({ create: true })}
        filters={[
          { key: 'type', label: 'Type', options: Object.entries(kinds).map(([k, v]) => ({ value: k, label: v.short })), match: (n, v) => n.kind === v },
          { key: 'scope', label: 'Scope', options: [{ value: 'global', label: 'Global' }, { value: 'tenant', label: 'Tenant' }], match: (n, v) => (v === 'global' ? !n.tenant_id : !!n.tenant_id) },
        ]}
        columns={[
          { key: 'name', label: 'Name', render: n => n.name, value: n => n.name },
          { key: 'ipam', label: 'IP address management', render: n => (n.cidr ? 'Enabled' : 'Disabled'), value: n => (n.cidr ? 1 : 0) },
          { key: 'type', label: 'Type', render: kind, value: kind },
          { key: 'cidr', label: 'CIDR', render: n => n.cidr ?? '—', value: n => n.cidr ?? '' },
          { key: 'gw', label: 'Gateway', render: n => n.gateway ?? '—' },
          { key: 'dhcp', label: 'Auto IP', render: n => (n.dhcp ? 'Enabled' : 'Disabled') },
          { key: 'owner', label: 'Owner', render: n => n.tenant_name ?? <span>Global{n.shared_with.length ? ` · shared with ${n.shared_with.length}` : ''}</span>, value: n => n.tenant_name ?? '' },
          { key: 'ips', label: 'IPs used', render: n => n.ips_used, value: n => n.ips_used, hidden: true },
          { key: 'vnet', label: 'Proxmox vnet', render: n => <span className="mono">{n.vnet ?? n.bridge}</span>, hidden: true },
        ]}
        actions={[
          { label: 'Share with tenants', onClick: n => setModal({ share: n }), hidden: n => !!n.tenant_id },
          { label: 'Delete', danger: true, onClick: remove },
        ]}
        emptyText="No networks yet"
      />
      {modal?.create && <CreateNetwork onClose={() => setModal(null)} onCreated={() => { setModal(null); reload(); toast('Network is being created'); }} />}
      {modal?.share && <Share net={modal.share} onClose={() => { setModal(null); reload(); }} />}
      {toastNode}
    </Page>
  );
}
