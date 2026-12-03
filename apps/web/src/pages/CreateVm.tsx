import { ReactNode, useMemo, useState } from 'react';
import { api, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useScope } from '../lib/scope';
import { Icon } from '../components/icons';
import { EmptyState, ErrorBox, Field, Info, Modal, SelectField } from '../components/ui';

const osOf = (name: string) => /win/i.test(name) ? 'Windows' : /ubuntu|debian|rocky|alma|centos|fedora|suse|linux|alpine|arch/i.test(name) ? 'Linux' : 'Other';
const fileName = (volid: string) => volid.split('/').pop() ?? volid;

/** Flavors: common vCPU / RAM pairs. Placement says how many nodes can take one right now. */
const flavorList = (() => {
  const out: { name: string; vcpu: number; memMiB: number }[] = [];
  for (const c of [1, 2, 4, 6, 8, 12, 16, 24, 32]) for (const m of [1, 2, 4, 8]) {
    const gib = c * m;
    if (gib < 1 || gib > 256) continue;
    out.push({ name: `s1.c${c}m${gib}`, vcpu: c, memMiB: gib * 1024 });
  }
  return out;
})();

function PickTable<T>({ rows, cols, selected, onSelect, keyOf, icon }: { rows: T[]; cols: { label: string; render: (r: T) => ReactNode; num?: boolean }[]; selected?: string; onSelect: (r: T) => void; keyOf: (r: T) => string; icon: ReactNode }) {
  return (
    <table className="dt">
      <thead><tr>{cols.map(c => <th key={c.label} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
      <tbody>
        {rows.map(r => (
          <tr key={keyOf(r)} className={`clickable picker-row ${selected === keyOf(r) ? 'sel' : ''}`} onClick={() => onSelect(r)}>
            {cols.map((c, i) => <td key={c.label} className={c.num ? 'num' : ''}>{i === 0 ? <span className="name-cell">{icon}{c.render(r)}</span> : c.render(r)}</td>)}
          </tr>
        ))}
        {!rows.length && <tr className="empty"><td colSpan={cols.length}>Nothing found</td></tr>}
      </tbody>
    </table>
  );
}

type Nic = { networkId: string; ipMode: 'auto' | 'dhcp' };

export function CreateVm({ onClose, onCreated }: { onClose: () => void; onCreated: (vm: any) => void }) {
  const { tenantId: scopeTenant } = useScope();
  const { data: tenants } = useApi<any[]>('/tenants');
  const { data: clusters } = useApi<any[]>('/clusters');
  const { data: classes } = useApi<any[]>('/storage-classes');
  const { data: isos } = useApi<any[]>('/isos');
  const { data: templates } = useApi<any[]>('/templates');
  const { data: nodes } = useApi<any[]>('/nodes');
  const { data: policy } = useApi<any>('/policy');

  const [name, setName] = useState('');
  const [tenantId, setTenantId] = useState(scopeTenant);
  const [from, setFrom] = useState<'image' | 'template' | 'blank'>('template');
  const [iso, setIso] = useState<any>();
  const [tpl, setTpl] = useState<any>();
  const [disk, setDisk] = useState<{ gib: number; classId: string } | null>(null);
  const [flavor, setFlavor] = useState<{ name: string; vcpu: number; memMiB: number } | null>(null);
  const [nics, setNics] = useState<Nic[]>([]);
  const [keyIds, setKeyIds] = useState<string[]>([]);
  const [adv, setAdv] = useState(false);
  const [cpuModel, setCpuModel] = useState('x86-64-v2-AES');
  const [anti, setAnti] = useState('');
  const [ciUser, setCiUser] = useState('admin');
  const [ciPassword, setCiPassword] = useState('');
  const [start, setStart] = useState(true);
  const [picker, setPicker] = useState<null | 'image' | 'volumes' | 'flavor' | 'nics' | 'keys' | 'tenant'>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const { data: nets } = useApi<any[]>(tenantId ? `/networks?tenantId=${tenantId}` : null);
  const { data: keys } = useApi<any[]>(tenantId ? `/ssh-keys?tenantId=${tenantId}` : '/ssh-keys');
  const clusterId = (from === 'template' ? tpl?.clusterId : from === 'image' ? iso?.clusterId : undefined) ?? clusters?.[0]?.id;
  const tenant = tenants?.find(t => t.id === tenantId);

  const fits = (f: { vcpu: number; memMiB: number }) => (nodes ?? []).filter(n => n.cluster_id === clusterId && n.online && !n.maintenance
    && f.vcpu <= n.cpu_threads
    && n.vcpu_alloc + f.vcpu <= n.cpu_threads * (policy?.cpuOvercommit ?? 1)
    && Number(n.mem_alloc_mib) + f.memMiB <= (Number(n.mem_total_mib) - (policy?.memReservedMiB ?? 0)) * (policy?.memOvercommit ?? 1)).length;
  const poolNodes = (nodes ?? []).filter(n => n.cluster_id === clusterId).length;

  const sourceOk = from === 'blank' || (from === 'image' ? !!iso : !!tpl);
  const ready = name && tenantId && sourceOk && disk && flavor && nics.length && clusterId;

  const deploy = async () => {
    setBusy(true); setError(undefined);
    try {
      const r = await api('/vms', { body: {
        tenantId, clusterId, name, vcpu: flavor!.vcpu, memMiB: flavor!.memMiB, diskGiB: disk!.gib, storageClassId: disk!.classId || null,
        cpuModel, antiAffinity: anti || undefined,
        source: from === 'image' ? { type: 'iso', iso: iso.volid } : from === 'template' ? { type: 'template', node: tpl.node, vmid: tpl.vmid } : { type: 'blank' },
        cloudInit: from === 'template' ? { user: ciUser || undefined, password: ciPassword || undefined } : undefined,
        sshKeyIds: from === 'template' ? keyIds : [],
        nics, start,
      } });
      onCreated(r.vm);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  const row = (label: string, value: ReactNode, open: typeof picker) => (
    <div className="summary-row"><span>{label}</span><span className="v">{value ?? 'Specify'}</span><button onClick={() => setPicker(open)} aria-label={`Edit ${label}`}><Icon.pencil size={20} /></button></div>
  );

  return (
    <Modal title="Create virtual machine" onClose={onClose} footer={<>
      <ErrorBox error={error} /><span className="grow" />
      <button onClick={onClose}>Cancel</button>
      <button className="primary" disabled={!ready || busy} onClick={deploy}>{busy ? 'Deploying...' : 'Deploy'}</button>
    </>}>
      <div className="modal-intro">Review the virtual machine details and go back to change them if necessary. You don't choose a node: the scheduler places the VM where it fits.</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 60, marginBottom: 30 }}>
        <div style={{ width: 340 }}><Field label="Name" required value={name} onChange={e => setName(e.target.value.replace(/[^a-zA-Z0-9.-]/g, '-'))} autoFocus /></div>
        <div className="radio-row"><span>Deploy from:</span>
          <label><input type="radio" checked={from === 'template'} onChange={() => setFrom('template')} />Cloud image</label>
          <label><input type="radio" checked={from === 'image'} onChange={() => setFrom('image')} />ISO image</label>
          <label><input type="radio" checked={from === 'blank'} onChange={() => setFrom('blank')} />Empty disk</label>
        </div>
      </div>
      <div className="summary">
        {!scopeTenant && row('Tenant', tenant?.name, 'tenant')}
        {from === 'template' && row('Image', tpl && <>{tpl.name}<small>cloud-init template {tpl.vmid}</small></>, 'image')}
        {from === 'image' && row('Image', iso && <>{fileName(iso.volid)}<small>ISO on {iso.storage}</small></>, 'image')}
        {row('Volumes', disk && <>Boot volume, {disk.gib} GiB<small>{classes?.find(c => c.id === disk.classId)?.name ?? 'Default storage'}</small></>, 'volumes')}
        {row('Flavor', flavor && <>{flavor.name}<small>{flavor.vcpu} vCPU, {fmtMiB(flavor.memMiB)} RAM · fits on {fits(flavor)} of {poolNodes} nodes</small></>, 'flavor')}
        {row('Network interfaces', nics.length ? <>{nics.map(n => nets?.find(x => x.id === n.networkId)?.name).join(', ')}<small>{nics.length} interface{nics.length > 1 ? 's' : ''}</small></> : null, 'nics')}
        {from === 'template' && row('SSH keys', keyIds.length ? keys?.filter(k => keyIds.includes(k.id)).map(k => k.name).join(', ') : null, 'keys')}
      </div>

      <div><button className="adv" onClick={() => setAdv(!adv)}>Advanced options <span style={{ transform: adv ? 'rotate(180deg)' : '', display: 'inline-flex' }}><Icon.chevron size={16} /></span></button></div>
      {adv && <div className="form" style={{ maxWidth: 760, marginBottom: 18 }}>
        <div className="row2">
          <SelectField label="CPU model" value={cpuModel} onChange={e => setCpuModel(e.target.value)}>
            {['x86-64-v2-AES', 'x86-64-v3', 'x86-64-v4', 'host'].map(m => <option key={m}>{m}</option>)}
          </SelectField>
          <Field label="Anti-affinity group" value={anti} onChange={e => setAnti(e.target.value)} hint="VMs in the same group are kept on different nodes" />
        </div>
        {cpuModel === 'host' && <div className="error-box">CPU model "host" blocks live moves between nodes with different CPUs.</div>}
        {from === 'template' && <div className="row2">
          <Field label="Cloud-init user" value={ciUser} onChange={e => setCiUser(e.target.value)} />
          <Field label="Password (optional)" type="password" value={ciPassword} onChange={e => setCiPassword(e.target.value)} />
        </div>}
      </div>}
      <div><label className="check"><input type="checkbox" checked={start} onChange={e => setStart(e.target.checked)} />Start the virtual machine after deployment <Info text="The VM boots as soon as it is created and placed." /></label></div>

      {picker === 'tenant' && <Picker title="Tenant" onClose={() => setPicker(null)}>
        <PickTable rows={tenants ?? []} keyOf={t => t.id} selected={tenantId} icon={<Icon.users size={20} />}
          onSelect={t => { setTenantId(t.id); setNics([]); setPicker(null); }}
          cols={[{ label: 'Name', render: t => t.name }, { label: 'VMs', render: t => t.vm_count, num: true }, { label: 'vCPU used', render: t => `${t.vcpu_used}${t.quota_vcpu ? ` / ${t.quota_vcpu}` : ''}`, num: true }]} />
      </Picker>}

      {picker === 'image' && <SearchPicker title="Images" onClose={() => setPicker(null)}>{q => from === 'template'
        ? <PickTable rows={(templates ?? []).filter(t => t.name.toLowerCase().includes(q))} keyOf={t => `${t.clusterId}:${t.vmid}`} selected={tpl && `${tpl.clusterId}:${tpl.vmid}`} icon={<Icon.disc size={22} />}
            onSelect={t => { setTpl(t); setPicker(null); }}
            cols={[{ label: 'Name', render: t => t.name }, { label: 'Type', render: () => 'Cloud image' }, { label: 'OS type', render: t => osOf(t.name) }, { label: 'Node', render: t => t.node }]} />
        : <PickTable rows={(isos ?? []).filter(i => i.volid.toLowerCase().includes(q))} keyOf={i => `${i.clusterId}:${i.volid}`} selected={iso && `${iso.clusterId}:${iso.volid}`} icon={<Icon.disc size={22} />}
            onSelect={i => { setIso(i); setPicker(null); }}
            cols={[{ label: 'Name', render: i => fileName(i.volid) }, { label: 'Type', render: () => 'ISO' }, { label: 'OS type', render: i => osOf(i.volid) }, { label: 'Size', render: i => fmtMiB(Math.round(i.size / 1048576)), num: true }]} />
      }</SearchPicker>}

      {picker === 'volumes' && <VolumesPicker classes={classes ?? []} value={disk} onClose={() => setPicker(null)} onDone={v => { setDisk(v); setPicker(null); }} />}

      {picker === 'flavor' && <SearchPicker title="Flavor" onClose={() => setPicker(null)} right={<CustomFlavor onPick={f => { setFlavor(f); setPicker(null); }} />}>{q => (
        <PickTable rows={flavorList.filter(f => f.name.includes(q))} keyOf={f => f.name} selected={flavor?.name} icon={<Icon.flavor size={22} />}
          onSelect={f => { setFlavor(f); setPicker(null); }}
          cols={[{ label: 'Name', render: f => f.name }, { label: 'vCPU', render: f => f.vcpu, num: true }, { label: 'RAM', render: f => fmtMiB(f.memMiB), num: true },
            { label: 'Placement', render: f => { const n = fits(f); return n ? `Fits on ${n} of ${poolNodes} nodes` : <span style={{ color: 'var(--bad)' }}>No node has room</span>; } }]} />
      )}</SearchPicker>}

      {picker === 'nics' && <NicsPicker nets={(nets ?? []).filter(n => !clusterId || n.cluster_id === clusterId)} value={nics} onClose={() => setPicker(null)} onDone={v => { setNics(v); setPicker(null); }} needTenant={!tenantId} />}

      {picker === 'keys' && <Picker title="SSH keys" onClose={() => setPicker(null)} footer={<button className="primary" onClick={() => setPicker(null)}>Done</button>}>
        {keys?.length ? <table className="dt"><thead><tr><th className="cb" /><th>Name</th><th>Fingerprint</th><th>Scope</th></tr></thead><tbody>
          {keys.map(k => <tr key={k.id} className="clickable" onClick={() => setKeyIds(keyIds.includes(k.id) ? keyIds.filter(x => x !== k.id) : [...keyIds, k.id])}>
            <td className="cb"><input type="checkbox" readOnly checked={keyIds.includes(k.id)} /></td>
            <td><span className="name-cell"><Icon.key size={20} />{k.name}</span></td><td className="mono muted">{k.public_key.slice(0, 40)}...</td><td>{k.tenant_name ?? 'All tenants'}</td></tr>)}
        </tbody></table> : <EmptyState icon={<Icon.key size={64} />} text="No SSH keys yet. Add them under Compute, SSH keys." />}
      </Picker>}
    </Modal>
  );
}

function Picker({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return <Modal title={title} onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button>{footer}</>}>{children}</Modal>;
}

function SearchPicker({ title, onClose, children, right }: { title: string; onClose: () => void; children: (q: string) => ReactNode; right?: ReactNode }) {
  const [q, setQ] = useState('');
  return (
    <Picker title={title} onClose={onClose}>
      <div className="toolbar"><span className="search"><input placeholder="Search" value={q} onChange={e => setQ(e.target.value)} autoFocus style={{ width: 250 }} /><Icon.search size={18} /></span><span className="grow" />{right}</div>
      {children(q.toLowerCase())}
    </Picker>
  );
}

function CustomFlavor({ onPick }: { onPick: (f: { name: string; vcpu: number; memMiB: number }) => void }) {
  const [c, setC] = useState(6), [m, setM] = useState(12);
  return <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
    <span className="muted">Custom:</span>
    <input type="number" min={1} value={c} onChange={e => setC(Number(e.target.value))} style={{ width: 80 }} aria-label="vCPU" /> vCPU
    <input type="number" min={1} value={m} onChange={e => setM(Number(e.target.value))} style={{ width: 80 }} aria-label="RAM GiB" /> GiB
    <button onClick={() => onPick({ name: `custom.c${c}m${m}`, vcpu: c, memMiB: m * 1024 })}>Use</button>
  </span>;
}

function VolumesPicker({ classes, value, onClose, onDone }: { classes: any[]; value: { gib: number; classId: string } | null; onClose: () => void; onDone: (v: { gib: number; classId: string } | null) => void }) {
  const [v, setV] = useState(value);
  return (
    <Modal title="Volumes" onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!v} onClick={() => onDone(v)}>Done</button></>}>
      {!v ? <EmptyState icon={<Icon.drive size={84} />} text="No volumes attached">
        <button className="ghost" onClick={() => setV({ gib: 40, classId: classes[0]?.id ?? '' })}><Icon.plus size={18} />Add</button>
      </EmptyState> : <div style={{ padding: 30 }} className="form">
        <div className="panel">
          <div className="panel-row" style={{ gap: 18 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Icon.drive size={22} />Boot volume</span>
            <span style={{ display: 'flex', gap: 18, alignItems: 'center', fontWeight: 400 }}>
              <div style={{ width: 160 }}><Field label="Size (GiB)" type="number" min={1} value={v.gib} onChange={e => setV({ ...v, gib: Number(e.target.value) })} /></div>
              <div style={{ width: 280 }}><SelectField label="Storage policy" value={v.classId} onChange={e => setV({ ...v, classId: e.target.value })}>
                <option value="">Default storage</option>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField></div>
              <button className="ghost" onClick={() => setV(null)} aria-label="Remove"><Icon.x size={20} /></button>
            </span>
          </div>
        </div>
        <div className="muted">The storage policy decides which nodes the VM can run on: only nodes that reach that storage.</div>
      </div>}
    </Modal>
  );
}

function NicsPicker({ nets, value, onClose, onDone, needTenant }: { nets: any[]; value: Nic[]; onClose: () => void; onDone: (v: Nic[]) => void; needTenant: boolean }) {
  const [v, setV] = useState<Nic[]>(value);
  const free = useMemo(() => nets.filter(n => !v.some(x => x.networkId === n.id)).sort((a, b) => Number(!a.tenant_id) - Number(!b.tenant_id)), [nets, v]);
  return (
    <Modal title="Network interfaces" onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!v.length} onClick={() => onDone(v)}>Done</button></>}>
      {needTenant ? <EmptyState icon={<Icon.users size={72} />} text="Choose a tenant first" /> : !v.length ? (
        <EmptyState icon={<Icon.network size={84} />} text="No network interfaces attached">
          <button className="primary" disabled={!free.length} onClick={() => setV([{ networkId: free[0].id, ipMode: 'auto' }])}><Icon.plus size={18} />Add</button>
        </EmptyState>
      ) : <div style={{ padding: 30 }} className="form">
        <div className="panel">
          {v.map((nic, i) => {
            const net = nets.find(n => n.id === nic.networkId);
            return (
              <div key={i} className="panel-row" style={{ gap: 18 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Icon.network size={22} />net{i}{i === 0 && <span className="chip">default route</span>}</span>
                <span style={{ display: 'flex', gap: 18, alignItems: 'center', fontWeight: 400 }}>
                  <div style={{ width: 300 }}><SelectField label="Network" value={nic.networkId} onChange={e => setV(v.map((x, j) => j === i ? { ...x, networkId: e.target.value } : x))}>
                    {[net, ...free].filter(Boolean).map((n: any) => <option key={n.id} value={n.id}>{n.name}{n.tenant_id ? '' : ' (global)'}</option>)}</SelectField></div>
                  <div style={{ width: 300 }}><SelectField label="IP address" value={nic.ipMode} onChange={e => setV(v.map((x, j) => j === i ? { ...x, ipMode: e.target.value as Nic['ipMode'] } : x))} disabled={!net?.cidr}>
                    <option value="auto">{net?.cidr ? `Next free in ${net.cidr}` : 'Assigned by network'}</option><option value="dhcp">DHCP</option></SelectField></div>
                  <button className="ghost" onClick={() => setV(v.filter((_, j) => j !== i))} aria-label="Remove"><Icon.x size={20} /></button>
                </span>
              </div>
            );
          })}
        </div>
        <div><button className="ghost" disabled={!free.length} onClick={() => setV([...v, { networkId: free[0].id, ipMode: 'auto' }])}><Icon.plus size={18} />Add interface</button></div>
      </div>}
    </Modal>
  );
}
