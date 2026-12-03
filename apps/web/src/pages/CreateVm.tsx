import { useEffect, useState } from 'react';
import { api, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { ErrorBox, Field, Modal } from '../components/ui';

const presets = [
  { name: 'Small', vcpu: 1, memMiB: 2048, diskGiB: 20 },
  { name: 'Medium', vcpu: 2, memMiB: 4096, diskGiB: 40 },
  { name: 'Large', vcpu: 4, memMiB: 8192, diskGiB: 80 },
  { name: 'XL', vcpu: 8, memMiB: 16384, diskGiB: 160 },
];
const cpuModels = ['x86-64-v2-AES', 'x86-64-v3', 'x86-64-v4', 'host'];
const steps = ['Basics', 'Size', 'Source', 'Network', 'Cloud-init', 'Review'];

export function CreateVm({ tenantId, onClose, onCreated }: { tenantId?: string; onClose: () => void; onCreated: (vm: any) => void }) {
  const { data: tenants } = useApi<any[]>('/tenants');
  const { data: clusters } = useApi<any[]>('/clusters');
  const { data: classes } = useApi<any[]>('/storage-classes');
  const { data: isos } = useApi<any[]>('/isos');
  const { data: templates } = useApi<any[]>('/templates');
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<any>({
    tenantId: tenantId ?? '', clusterId: '', name: '', vcpu: 2, memMiB: 4096, diskGiB: 40, storageClassId: '',
    cpuModel: 'x86-64-v2-AES', antiAffinity: '', sourceType: 'template', iso: '', template: '',
    nics: [] as { networkId: string; ipMode: string }[], ciUser: 'admin', ciPassword: '', ciKeys: '', start: true,
  });
  const set = (patch: any) => setF((x: any) => ({ ...x, ...patch }));
  const { data: nets } = useApi<any[]>(f.tenantId ? `/networks?tenantId=${f.tenantId}` : null);

  useEffect(() => { if (clusters?.length === 1 && !f.clusterId) set({ clusterId: clusters[0].id }); }, [clusters]);
  useEffect(() => { if (classes?.length && !f.storageClassId) set({ storageClassId: classes[0].id }); }, [classes]);

  const clusterNets = nets?.filter(n => n.cluster_id === f.clusterId) ?? [];
  const toggleNic = (id: string) => set({ nics: f.nics.some((n: any) => n.networkId === id) ? f.nics.filter((n: any) => n.networkId !== id) : [...f.nics, { networkId: id, ipMode: 'auto' }] });
  const ok = [
    f.tenantId && f.clusterId && /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(f.name),
    f.vcpu > 0 && f.memMiB >= 256 && f.diskGiB > 0,
    f.sourceType === 'blank' || (f.sourceType === 'iso' ? !!f.iso : !!f.template),
    f.nics.length > 0,
    true, true,
  ];

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    const tpl = templates?.find(t => `${t.node}:${t.vmid}` === f.template);
    const source = f.sourceType === 'iso' ? { type: 'iso', iso: f.iso } : f.sourceType === 'template' ? { type: 'template', node: tpl.node, vmid: tpl.vmid } : { type: 'blank' };
    const cloudInit = f.sourceType === 'template' ? { user: f.ciUser || undefined, password: f.ciPassword || undefined, sshKeys: f.ciKeys || undefined } : undefined;
    try {
      const r = await api('/vms', { body: {
        tenantId: f.tenantId, clusterId: f.clusterId, name: f.name, vcpu: Number(f.vcpu), memMiB: Number(f.memMiB), diskGiB: Number(f.diskGiB),
        storageClassId: f.storageClassId || null, cpuModel: f.cpuModel, antiAffinity: f.antiAffinity || undefined,
        source, cloudInit, nics: f.nics, start: f.start,
      } });
      onCreated(r.vm);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Create virtual machine" onClose={onClose}>
      <div className="steps">{steps.map((s, i) => <span key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{s}</span>)}</div>

      {step === 0 && <div className="form">
        <Field label="Tenant"><select value={f.tenantId} onChange={e => set({ tenantId: e.target.value, nics: [] })} disabled={!!tenantId}>
          <option value="">Choose a tenant</option>{tenants?.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Name"><input value={f.name} onChange={e => set({ name: e.target.value })} placeholder="web-01" /></Field>
        {clusters && clusters.length > 1 && <Field label="Region (cluster)"><select value={f.clusterId} onChange={e => set({ clusterId: e.target.value, nics: [] })}>
          <option value="">Choose</option>{clusters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <div className="info-box">You don't pick a node. The scheduler places the VM on a node with room for it.</div>
      </div>}

      {step === 1 && <div className="form">
        <div className="choice">{presets.map(p => (
          <button key={p.name} className={f.vcpu === p.vcpu && f.memMiB === p.memMiB ? 'on' : ''} onClick={() => set(p)}>
            <b>{p.name}</b><small>{p.vcpu} vCPU, {fmtMiB(p.memMiB)}, {p.diskGiB} GiB</small></button>))}</div>
        <div className="form-row">
          <Field label="vCPU"><input type="number" min={1} value={f.vcpu} onChange={e => set({ vcpu: Number(e.target.value) })} /></Field>
          <Field label="Memory (MiB)"><input type="number" min={256} step={256} value={f.memMiB} onChange={e => set({ memMiB: Number(e.target.value) })} /></Field>
          <Field label="Disk (GiB)"><input type="number" min={1} value={f.diskGiB} onChange={e => set({ diskGiB: Number(e.target.value) })} /></Field>
        </div>
        <div className="form-row">
          <Field label="Storage class"><select value={f.storageClassId} onChange={e => set({ storageClassId: e.target.value })}>
            <option value="">Any storage</option>{classes?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="CPU model"><select value={f.cpuModel} onChange={e => set({ cpuModel: e.target.value })}>{cpuModels.map(m => <option key={m}>{m}</option>)}</select></Field>
        </div>
        {f.cpuModel === 'host' && <div className="error-box">CPU model "host" blocks live moves between nodes with different CPUs.</div>}
        <Field label="Anti-affinity group (optional)"><input value={f.antiAffinity} onChange={e => set({ antiAffinity: e.target.value })} placeholder="e.g. db-cluster: keeps these VMs on different nodes" /></Field>
      </div>}

      {step === 2 && <div className="form">
        <div className="choice">
          {[['template', 'Cloud image', 'Clone a template, set up by cloud-init'], ['iso', 'ISO installer', 'Boot an installer from the ISO library'], ['blank', 'Empty disk', 'Boot from network or attach media later']].map(([k, t, d]) => (
            <button key={k} className={f.sourceType === k ? 'on' : ''} onClick={() => set({ sourceType: k })}><b>{t}</b><small>{d}</small></button>))}
        </div>
        {f.sourceType === 'template' && <Field label="Template"><select value={f.template} onChange={e => set({ template: e.target.value })}>
          <option value="">Choose a template</option>{templates?.filter(t => t.clusterId === f.clusterId).map(t => <option key={`${t.node}:${t.vmid}`} value={`${t.node}:${t.vmid}`}>{t.name} ({t.vmid})</option>)}</select></Field>}
        {f.sourceType === 'iso' && <Field label="ISO image"><select value={f.iso} onChange={e => set({ iso: e.target.value })}>
          <option value="">Choose an ISO</option>{isos?.filter(i => i.clusterId === f.clusterId).map(i => <option key={i.volid} value={i.volid}>{i.volid.split('/').pop()}</option>)}</select></Field>}
      </div>}

      {step === 3 && <div className="form">
        {!clusterNets.length && <div className="error-box">This tenant has no networks yet. Create one on the tenant page first.</div>}
        {clusterNets.map(n => {
          const nic = f.nics.find((x: any) => x.networkId === n.id);
          return (
            <div key={n.id} className="card" style={{ padding: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
              <label className="check" style={{ flex: 1 }}><input type="checkbox" checked={!!nic} onChange={() => toggleNic(n.id)} />
                <b>{n.name}</b> {!n.tenant_id && <span className="tag">global</span>} <span className="muted mono">{n.cidr ?? n.bridge ?? ''}</span></label>
              {nic && n.cidr && <select value={nic.ipMode} onChange={e => set({ nics: f.nics.map((x: any) => x.networkId === n.id ? { ...x, ipMode: e.target.value } : x) })}>
                <option value="auto">Static IP from pool</option><option value="dhcp">DHCP</option></select>}
            </div>);
        })}
        <div className="muted">The first network selected becomes the VM's default route.</div>
      </div>}

      {step === 4 && (f.sourceType === 'template' ? <div className="form">
        <div className="form-row">
          <Field label="User"><input value={f.ciUser} onChange={e => set({ ciUser: e.target.value })} /></Field>
          <Field label="Password (optional)"><input type="password" value={f.ciPassword} onChange={e => set({ ciPassword: e.target.value })} /></Field>
        </div>
        <Field label="SSH public keys"><textarea value={f.ciKeys} onChange={e => set({ ciKeys: e.target.value })} placeholder="ssh-ed25519 AAAA..." /></Field>
      </div> : <div className="info-box">Cloud-init applies to cloud images. For an ISO or empty disk you set up the OS in the console.</div>)}

      {step === 5 && <dl className="kv">
        <dt>Tenant</dt><dd>{tenants?.find(t => t.id === f.tenantId)?.name}</dd>
        <dt>Name</dt><dd>{f.name}</dd>
        <dt>Size</dt><dd>{f.vcpu} vCPU, {fmtMiB(f.memMiB)}, {f.diskGiB} GiB on {classes?.find(c => c.id === f.storageClassId)?.name ?? 'any storage'}</dd>
        <dt>Source</dt><dd>{f.sourceType === 'iso' ? f.iso : f.sourceType === 'template' ? `template ${f.template}` : 'empty disk'}</dd>
        <dt>Networks</dt><dd>{f.nics.map((n: any) => clusterNets.find(x => x.id === n.networkId)?.name).join(', ')}</dd>
        <dt>Start</dt><dd><label className="check"><input type="checkbox" checked={f.start} onChange={e => set({ start: e.target.checked })} />Start after creation</label></dd>
      </dl>}

      <ErrorBox error={error} />
      <div className="btn-row" style={{ justifyContent: 'space-between' }}>
        <button onClick={() => setStep(step - 1)} disabled={step === 0}>Back</button>
        {step < steps.length - 1
          ? <button className="primary" onClick={() => setStep(step + 1)} disabled={!ok[step]}>Next</button>
          : <button className="primary" onClick={submit} disabled={busy}>{busy ? 'Placing...' : 'Create VM'}</button>}
      </div>
    </Modal>
  );
}
