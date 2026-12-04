import { ReactNode, useMemo, useState } from 'react';
import { api, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { useScope } from '../lib/scope';
import { Icon } from '../components/icons';
import { EmptyState, ErrorBox, Field, Info, Modal, SelectField } from '../components/ui';

const osOf = (name: string) => /win/i.test(name) ? 'Windows' : /ubuntu|debian|rocky|alma|centos|fedora|suse|linux|alpine|arch|nixos/i.test(name) ? 'Linux' : 'Other';
const typeLabel: Record<string, string> = { template: 'Cloud image', iso: 'ISO installer', container: 'Container template', blank: 'Empty disk' };

/**
 * Flavors: named sizes in a few families, so "Large" means the same thing everywhere.
 * Sizes double each step: Small 1 vCPU, Medium 2, Large 4, XLarge 8, 2XLarge 16, 4XLarge 32.
 */
type Flavor = { key: string; name: string; family: string; vcpu: number; memMiB: number };
const flavorList: Flavor[] = (() => {
  const sizes: [string, number][] = [['Small', 1], ['Medium', 2], ['Large', 4], ['XLarge', 8], ['2XLarge', 16], ['4XLarge', 32]];
  const fam = (family: string, gibPerCpu: number, from = 0, to = sizes.length) =>
    sizes.slice(from, to).map(([name, c]) => ({ key: `${family}:${name}`, name, family, vcpu: c, memMiB: c * gibPerCpu * 1024 }));
  return [
    { key: 'Light:Nano', name: 'Nano', family: 'Light', vcpu: 1, memMiB: 512 },
    { key: 'Light:Micro', name: 'Micro', family: 'Light', vcpu: 1, memMiB: 1024 },
    ...fam('General purpose', 2),
    ...fam('Memory optimized', 8, 1, 5),
    ...fam('Compute optimized', 1, 1, 5),
  ];
})();
const flavorText = (f: { vcpu: number; memMiB: number }) => `${f.vcpu} vCPU, ${fmtMiB(f.memMiB)} RAM`;

type Disk = {
  gib: number; storageClassId: string; storage: string; bus: 'scsi' | 'virtio' | 'sata'; cache: string;
  discard: boolean; ssd: boolean; iothread: boolean; backup: boolean; mountPath: string;
};
const newDisk = (gib: number, classId: string, i = 0): Disk => ({
  gib, storageClassId: classId, storage: '', bus: 'scsi', cache: 'none', discard: true, ssd: true, iothread: true, backup: true, mountPath: i ? `/mnt/data${i}` : '',
});
type Nic = { networkId: string; ipMode: 'auto' | 'dhcp'; model: string; mac: string; firewall: boolean; rateMBps: string; mtu: string };
const newNic = (networkId: string): Nic => ({ networkId, ipMode: 'auto', model: 'virtio', mac: '', firewall: true, rateMBps: '', mtu: '' });

/** A collapsible "Advanced" block, used in every picker. */
function Advanced({ children, label = 'Advanced', open: initial = false }: { children: ReactNode; label?: string; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return <div className="adv-block">
    <button className="adv" onClick={() => setOpen(!open)}>{label} <span style={{ transform: open ? 'rotate(180deg)' : '', display: 'inline-flex' }}><Icon.chevron size={16} /></span></button>
    {open && <div className="form adv-body">{children}</div>}
  </div>;
}

const Check = ({ on, set, children, hint }: { on: boolean; set: (v: boolean) => void; children: ReactNode; hint?: string }) =>
  <label className="check"><input type="checkbox" checked={on} onChange={e => set(e.target.checked)} />{children}{hint && <Info text={hint} />}</label>;

function PickTable<T>({ rows, cols, selected, onSelect, onPick, keyOf, icon }: { rows: T[]; cols: { label: string; render: (r: T) => ReactNode; num?: boolean }[]; selected?: string; onSelect: (r: T) => void; onPick?: (r: T) => void; keyOf: (r: T) => string; icon: (r: T) => ReactNode }) {
  return (
    <table className="dt">
      <thead><tr>{cols.map(c => <th key={c.label} className={c.num ? 'num' : ''}>{c.label}</th>)}</tr></thead>
      <tbody>
        {rows.map(r => (
          <tr key={keyOf(r)} className={`clickable picker-row ${selected === keyOf(r) ? 'sel' : ''}`} onClick={() => onSelect(r)} onDoubleClick={() => onPick?.(r)}>
            {cols.map((c, i) => <td key={c.label} className={c.num ? 'num' : ''}>{i === 0 ? <span className="name-cell">{icon(r)}{c.render(r)}</span> : c.render(r)}</td>)}
          </tr>
        ))}
        {!rows.length && <tr className="empty"><td colSpan={cols.length}>Nothing found</td></tr>}
      </tbody>
    </table>
  );
}

export function CreateVm({ onClose, onCreated, containers }: { onClose: () => void; onCreated: (vm: any) => void; containers?: boolean }) {
  const { tenantId: scopeTenant } = useScope();
  const { data: tenants } = useApi<any[]>('/tenants');
  const { data: clusters } = useApi<any[]>('/clusters');
  const { data: classes } = useApi<any[]>('/storage-classes');
  const { data: storages } = useApi<any[]>('/storages');
  const { data: images } = useApi<any[]>('/images');
  const { data: nodes } = useApi<any[]>('/nodes');
  const { data: policy } = useApi<any>('/policy');

  const [name, setName] = useState('');
  const [tenantId, setTenantId] = useState(scopeTenant);
  const [image, setImage] = useState<any>();
  const [hw, setHw] = useState({ bios: 'seabios', machine: 'i440fx', ostype: '', agent: true, unprivileged: true, nesting: true });
  const [disks, setDisks] = useState<Disk[]>([]);
  const [flavor, setFlavor] = useState<Flavor | null>(null);
  const [cpu, setCpu] = useState({ cpuModel: 'x86-64-v2-AES', sockets: 1, cpuLimit: '', balloonMiB: '', swapMiB: 512 });
  const [nics, setNics] = useState<Nic[]>([]);
  const [family, setFamily] = useState('General purpose');
  const [keyIds, setKeyIds] = useState<string[]>([]);
  const [access, setAccess] = useState({ user: 'admin', password: '', nameserver: '', searchdomain: '' });
  const [general, setGeneral] = useState({ anti: '', onboot: false, protection: false, tags: '' });
  const [adv, setAdv] = useState(false);
  const [start, setStart] = useState(true);
  const [picker, setPicker] = useState<null | 'image' | 'disks' | 'flavor' | 'nics' | 'access' | 'tenant'>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const { data: nets } = useApi<any[]>(tenantId ? `/networks?tenantId=${tenantId}` : null);
  const { data: keys } = useApi<any[]>(tenantId ? `/ssh-keys?tenantId=${tenantId}` : '/ssh-keys');
  const kind: 'qemu' | 'lxc' = image?.guest ?? 'qemu';
  const ct = kind === 'lxc';
  const cloudInit = image?.type === 'template' || ct;
  const clusterId = image?.clusterId ?? clusters?.[0]?.id;
  const tenant = tenants?.find(t => t.id === tenantId);
  const noun = ct ? 'container' : 'virtual machine';

  /** How many nodes can take a guest of this size right now, by the same rules the scheduler uses. */
  const fits = (f: { vcpu: number; memMiB: number }) => (nodes ?? []).filter(n => {
    if (n.cluster_id !== clusterId || !n.online || n.maintenance || f.vcpu > n.cpu_threads) return false;
    const reserve = policy?.memReservedMiB ?? 0;
    if (policy?.capacityMode === 'usage') return n.cpu_load < (policy.maxCpuLoad ?? 0.9) && Number(n.mem_used_mib) + f.memMiB <= Number(n.mem_total_mib) - reserve;
    return n.vcpu_alloc + f.vcpu <= n.cpu_threads * (policy?.cpuOvercommit ?? 1)
      && Number(n.mem_alloc_mib) + f.memMiB <= (Number(n.mem_total_mib) - reserve) * (policy?.memOvercommit ?? 1);
  }).length;
  const poolNodes = (nodes ?? []).filter(n => n.cluster_id === clusterId).length;
  const ready = name && tenantId && image && disks.length && flavor && nics.length && clusterId;

  const deploy = async () => {
    setBusy(true); setError(undefined);
    try {
      const num = (v: string | number) => (v === '' ? undefined : Number(v));
      const r = await api('/vms', { body: {
        tenantId, clusterId, name, kind, vcpu: flavor!.vcpu, memMiB: flavor!.memMiB,
        disks: disks.map(d => ({
          gib: d.gib, storageClassId: d.storageClassId || null, storage: d.storage || undefined, bus: d.bus, cache: d.cache,
          discard: d.discard, ssd: d.ssd, iothread: d.iothread, backup: d.backup, mountPath: ct && d.mountPath ? d.mountPath : undefined,
        })),
        cpuModel: cpu.cpuModel, antiAffinity: general.anti || undefined,
        source: image.type === 'iso' ? { type: 'iso', iso: image.volid } : image.type === 'template' ? { type: 'template', node: image.node, vmid: image.vmid }
          : image.type === 'container' ? { type: 'vztmpl', volid: image.volid } : { type: 'blank' },
        options: {
          ...(ct ? { unprivileged: hw.unprivileged, nesting: hw.nesting, swapMiB: cpu.swapMiB }
            : { bios: hw.bios, machine: hw.machine, ostype: hw.ostype || undefined, agent: hw.agent, sockets: cpu.sockets, balloonMiB: num(cpu.balloonMiB) }),
          cpuLimit: num(cpu.cpuLimit), onboot: general.onboot, protection: general.protection, tags: general.tags || undefined,
        },
        cloudInit: cloudInit ? {
          user: ct ? undefined : access.user || undefined, password: access.password || undefined,
          nameserver: access.nameserver || undefined, searchdomain: access.searchdomain || undefined,
        } : undefined,
        sshKeyIds: cloudInit ? keyIds : [],
        nics: nics.map(n => ({ networkId: n.networkId, ipMode: n.ipMode, model: n.model, mac: n.mac || undefined, firewall: n.firewall, rateMBps: num(n.rateMBps), mtu: num(n.mtu) })),
        start,
      } });
      onCreated(r.vm);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  const row = (label: string, value: ReactNode, open: typeof picker) => (
    <div className="summary-row"><span>{label}</span><span className="v">{value ?? 'Specify'}</span><button onClick={() => setPicker(open)} aria-label={`Edit ${label}`}><Icon.pencil size={20} /></button></div>
  );
  const diskSummary = disks.length ? <>{disks.map(d => `${d.gib} GiB`).join(' + ')}<small>{disks.length} disk{disks.length > 1 ? 's' : ''} · {[...new Set(disks.map(d => d.storage || classes?.find(c => c.id === d.storageClassId)?.name || 'Default storage'))].join(', ')}</small></> : null;

  const pickImage = (img: any) => {
    setImage(img);
    if (!disks.length) setDisks([newDisk(img.type === 'container' ? 8 : 32, classes?.[0]?.id ?? '')]);
    if (img.type !== 'template' && img.type !== 'container') setKeyIds([]);
  };

  return (
    <Modal title={`Create ${containers && !image ? 'container' : noun}`} onClose={onClose} footer={<>
      <ErrorBox error={error} /><span className="grow" />
      <button onClick={onClose}>Cancel</button>
      <button className="primary" disabled={!ready || busy} onClick={deploy}>{busy ? 'Deploying...' : 'Deploy'}</button>
    </>}>
      <div className="modal-intro">Pick an image and a size. Choosing a container template makes a container instead of a VM. You don't choose a node: the scheduler places it where it fits.</div>
      <div style={{ width: 340, marginBottom: 30 }}><Field label="Name" required value={name} onChange={e => setName(e.target.value.replace(/[^a-zA-Z0-9.-]/g, '-'))} autoFocus /></div>
      <div className="summary">
        {!scopeTenant && row('Tenant', tenant?.name, 'tenant')}
        {row('Image', image && <>{image.name}<small>{typeLabel[image.type]}{image.node ? ` on ${image.node}` : image.storage ? ` on ${image.storage}` : ''}{ct ? ' · creates a container' : ''}</small></>, 'image')}
        {row(ct ? 'Disks and mount points' : 'Disks', diskSummary, 'disks')}
        {row('Flavor', flavor && <>{flavor.name} <span className="muted" style={{ fontWeight: 400 }}>· {flavor.family}</span><small>{flavorText(flavor)} · fits on {fits(flavor)} of {poolNodes} node{poolNodes === 1 ? '' : 's'}</small></>, 'flavor')}
        {row('Network interfaces', nics.length ? <>{nics.map(n => nets?.find(x => x.id === n.networkId)?.name).join(', ')}<small>{nics.length} interface{nics.length > 1 ? 's' : ''}</small></> : null, 'nics')}
        {cloudInit && row('Access', <>{keyIds.length ? keys?.filter(k => keyIds.includes(k.id)).map(k => k.name).join(', ') : access.password ? 'Password' : 'No SSH keys'}
          <small>{ct ? 'root' : access.user || 'default user'}{access.password ? ' · password set' : ''}</small></>, 'access')}
      </div>

      <div><button className="adv" onClick={() => setAdv(!adv)}>Advanced options <span style={{ transform: adv ? 'rotate(180deg)' : '', display: 'inline-flex' }}><Icon.chevron size={16} /></span></button></div>
      {adv && <div className="form" style={{ maxWidth: 760, marginBottom: 18 }}>
        <div className="row2">
          <Field label="Anti-affinity group" value={general.anti} onChange={e => setGeneral({ ...general, anti: e.target.value })} hint="Guests in the same group are kept on different nodes" />
          <Field label="Tags" value={general.tags} onChange={e => setGeneral({ ...general, tags: e.target.value })} hint="Shown in Proxmox, separated by ;" />
        </div>
        <div style={{ display: 'flex', gap: 30 }}>
          <Check on={general.onboot} set={v => setGeneral({ ...general, onboot: v })} hint="Starts when the node boots">Start at node boot</Check>
          <Check on={general.protection} set={v => setGeneral({ ...general, protection: v })} hint="Proxmox refuses to delete it until this is turned off">Protect from deletion</Check>
        </div>
      </div>}
      <div><Check on={start} set={setStart} hint="It boots as soon as it is created and placed.">Start the {noun} after deployment</Check></div>

      {picker === 'tenant' && <Picker title="Tenant" onClose={() => setPicker(null)}>
        <PickTable rows={tenants ?? []} keyOf={t => t.id} selected={tenantId} icon={() => <Icon.users size={20} />}
          onSelect={t => { setTenantId(t.id); setNics([]); setPicker(null); }}
          cols={[{ label: 'Name', render: t => t.name }, { label: 'VMs', render: t => t.vm_count, num: true }, { label: 'vCPU used', render: t => `${t.vcpu_used}${t.quota_vcpu ? ` / ${t.quota_vcpu}` : ''}`, num: true }]} />
      </Picker>}

      {picker === 'image' && <SearchPicker title="Image" onClose={() => setPicker(null)} footer={<button className="primary" disabled={!image} onClick={() => setPicker(null)}>Done</button>}
        after={image && <div style={{ padding: '0 30px 24px' }}><Advanced>{ct ? <>
          <div style={{ display: 'flex', gap: 30 }}>
            <Check on={hw.unprivileged} set={v => setHw({ ...hw, unprivileged: v })} hint="Root in the container is not root on the host. Keep on unless something needs it off.">Unprivileged container</Check>
            <Check on={hw.nesting} set={v => setHw({ ...hw, nesting: v })} hint="Needed for systemd in newer distributions and for Docker inside the container">Nesting</Check>
          </div>
        </> : <div className="row3">
          <SelectField label="Firmware" value={hw.bios} onChange={e => setHw({ ...hw, bios: e.target.value })}><option value="seabios">BIOS (SeaBIOS)</option><option value="ovmf">UEFI (OVMF)</option></SelectField>
          <SelectField label="Machine" value={hw.machine} onChange={e => setHw({ ...hw, machine: e.target.value })}><option value="i440fx">i440fx (default)</option><option value="q35">q35 (PCIe)</option></SelectField>
          <SelectField label="Guest OS" value={hw.ostype} onChange={e => setHw({ ...hw, ostype: e.target.value })}>
            <option value="">Detect from image</option><option value="l26">Linux</option><option value="win11">Windows 11 / Server 2022+</option><option value="win10">Windows 10 / Server 2016-2019</option><option value="other">Other</option>
          </SelectField>
          <Check on={hw.agent} set={v => setHw({ ...hw, agent: v })} hint="Lets Proxmox read IPs and shut down cleanly. Install qemu-guest-agent in the VM.">QEMU guest agent</Check>
        </div>}</Advanced></div>}>
        {q => {
          const all = [...(images ?? []), { id: 'blank', type: 'blank', guest: 'qemu', name: 'Empty disk', clusterId: clusters?.[0]?.id }]
            .filter(i => !containers || i.guest === 'lxc');
          return <PickTable rows={all.filter(i => i.name.toLowerCase().includes(q) || typeLabel[i.type].toLowerCase().includes(q))}
            keyOf={i => i.id} selected={image?.id} icon={i => i.type === 'container' ? <Icon.box size={22} /> : i.type === 'blank' ? <Icon.drive size={22} /> : <Icon.disc size={22} />}
            onSelect={pickImage} onPick={i => { pickImage(i); setPicker(null); }}
            cols={[{ label: 'Name', render: i => i.name }, { label: 'Type', render: i => typeLabel[i.type] }, { label: 'Makes', render: i => i.guest === 'lxc' ? 'Container' : 'VM' },
              { label: 'OS', render: i => i.type === 'blank' ? '—' : osOf(i.name) }, { label: 'Size', render: i => i.size ? fmtMiB(Math.round(i.size / 1048576)) : '—', num: true }]} />;
        }}
      </SearchPicker>}

      {picker === 'disks' && <DisksPicker ct={ct} classes={classes ?? []} storages={(storages ?? []).filter(s => s.cluster_id === clusterId && s.content.includes(ct ? 'rootdir' : 'images'))}
        value={disks} onClose={() => setPicker(null)} onDone={v => { setDisks(v); setPicker(null); }} />}

      {picker === 'flavor' && <SearchPicker title="Flavor" onClose={() => setPicker(null)} footer={<button className="primary" disabled={!flavor} onClick={() => setPicker(null)}>Done</button>}
        right={<span style={{ display: 'flex', gap: 24, alignItems: 'center' }}>
          <select value={family} onChange={e => setFamily(e.target.value)} aria-label="Family" style={{ width: 220 }}>
            {['General purpose', 'Memory optimized', 'Compute optimized', 'Light', 'All families'].map(f => <option key={f}>{f}</option>)}
          </select>
          <CustomFlavor onPick={f => setFlavor(f)} /></span>}
        after={<div style={{ padding: '0 30px 24px' }}><Advanced>{ct ? <div className="row3">
          <Field label="Swap (MiB)" type="number" min={0} step={256} value={cpu.swapMiB} onChange={e => setCpu({ ...cpu, swapMiB: Number(e.target.value) })} />
          <Field label="CPU limit (cores, empty = none)" type="number" min={0} step={0.5} value={cpu.cpuLimit} onChange={e => setCpu({ ...cpu, cpuLimit: e.target.value })} />
        </div> : <>
          <div className="row2">
            <SelectField label="CPU type" value={cpu.cpuModel} onChange={e => setCpu({ ...cpu, cpuModel: e.target.value })}>
              {['x86-64-v2-AES', 'x86-64-v3', 'x86-64-v4', 'host'].map(m => <option key={m}>{m}</option>)}
            </SelectField>
            <SelectField label="Sockets" value={cpu.sockets} onChange={e => setCpu({ ...cpu, sockets: Number(e.target.value) })}>
              {[1, 2, 4].map(n => <option key={n} value={n} disabled={!!flavor && flavor.vcpu % n !== 0}>{n}</option>)}
            </SelectField>
          </div>
          <div className="row2">
            <Field label="CPU limit (cores, empty = none)" type="number" min={0} step={0.5} value={cpu.cpuLimit} onChange={e => setCpu({ ...cpu, cpuLimit: e.target.value })} />
            <Field label="Minimum RAM for ballooning (MiB)" type="number" min={0} step={256} value={cpu.balloonMiB} onChange={e => setCpu({ ...cpu, balloonMiB: e.target.value })}
              hint="Empty: Proxmox default. 0 turns ballooning off." />
          </div>
          {cpu.cpuModel === 'host' && <div className="error-box">CPU type "host" blocks live moves between nodes with different CPUs.</div>}
        </>}</Advanced></div>}>
        {q => (
          <PickTable rows={flavorList.filter(f => (family === 'All families' || f.family === family) && `${f.name} ${f.family}`.toLowerCase().includes(q))} keyOf={f => f.key} selected={flavor?.key} icon={() => <Icon.flavor size={22} />}
            onSelect={setFlavor} onPick={f => { setFlavor(f); setPicker(null); }}
            cols={[{ label: 'Name', render: f => f.name }, { label: 'Family', render: f => <span className="muted">{f.family}</span> }, { label: 'vCPU', render: f => f.vcpu, num: true }, { label: 'RAM', render: f => fmtMiB(f.memMiB), num: true },
              { label: 'Placement', render: f => { const n = fits(f); return n ? `Fits on ${n} of ${poolNodes} node${poolNodes === 1 ? '' : 's'}` : <span style={{ color: 'var(--bad)' }}>No node has room</span>; } }]} />
        )}
      </SearchPicker>}

      {picker === 'nics' && <NicsPicker ct={ct} nets={(nets ?? []).filter(n => !clusterId || n.cluster_id === clusterId)} value={nics} onClose={() => setPicker(null)} onDone={v => { setNics(v); setPicker(null); }} needTenant={!tenantId} />}

      {picker === 'access' && <Picker title="Access" onClose={() => setPicker(null)} footer={<button className="primary" onClick={() => setPicker(null)}>Done</button>}>
        <div style={{ padding: '24px 30px 8px' }} className="form">
          <div className="row2">
            {ct ? <Field label="User" value="root" disabled /> : <Field label="User" value={access.user} onChange={e => setAccess({ ...access, user: e.target.value })} />}
            <Field label={ct ? 'Root password (optional with SSH keys)' : 'Password (optional)'} type="password" value={access.password} onChange={e => setAccess({ ...access, password: e.target.value })} />
          </div>
          <div className="muted">SSH keys to install:</div>
        </div>
        {keys?.length ? <table className="dt"><thead><tr><th className="cb" /><th>Name</th><th>Fingerprint</th><th>Scope</th></tr></thead><tbody>
          {keys.map(k => <tr key={k.id} className="clickable" onClick={() => setKeyIds(keyIds.includes(k.id) ? keyIds.filter(x => x !== k.id) : [...keyIds, k.id])}>
            <td className="cb"><input type="checkbox" readOnly checked={keyIds.includes(k.id)} /></td>
            <td><span className="name-cell"><Icon.key size={20} />{k.name}</span></td><td className="mono muted">{k.public_key.slice(0, 40)}...</td><td>{k.tenant_name ?? 'All tenants'}</td></tr>)}
        </tbody></table> : <EmptyState icon={<Icon.key size={64} />} text="No SSH keys yet. Add them under Compute, SSH keys." />}
        <div style={{ padding: '0 30px 24px' }}><Advanced><div className="row2">
          <Field label="DNS servers" value={access.nameserver} onChange={e => setAccess({ ...access, nameserver: e.target.value })} placeholder="From the network" hint="Separate with spaces" />
          <Field label="Search domain" value={access.searchdomain} onChange={e => setAccess({ ...access, searchdomain: e.target.value })} placeholder="lab.local" />
        </div></Advanced></div>
      </Picker>}
    </Modal>
  );
}

function Picker({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return <Modal title={title} onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button>{footer}</>}>{children}</Modal>;
}

function SearchPicker({ title, onClose, children, right, after, footer }: { title: string; onClose: () => void; children: (q: string) => ReactNode; right?: ReactNode; after?: ReactNode; footer?: ReactNode }) {
  const [q, setQ] = useState('');
  return (
    <Picker title={title} onClose={onClose} footer={footer}>
      <div className="toolbar"><span className="search"><input placeholder="Search" value={q} onChange={e => setQ(e.target.value)} autoFocus style={{ width: 250 }} /><Icon.search size={18} /></span><span className="grow" />{right}</div>
      {children(q.toLowerCase())}
      {after}
    </Picker>
  );
}

function CustomFlavor({ onPick }: { onPick: (f: Flavor) => void }) {
  const [c, setC] = useState(6), [m, setM] = useState(12);
  return <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
    <span className="muted">Custom:</span>
    <input type="number" min={1} value={c} onChange={e => setC(Number(e.target.value))} style={{ width: 80 }} aria-label="vCPU" /> vCPU
    <input type="number" min={0.5} step={0.5} value={m} onChange={e => setM(Number(e.target.value))} style={{ width: 80 }} aria-label="RAM GiB" /> GiB
    <button onClick={() => onPick({ key: `custom:${c}:${m}`, name: 'Custom', family: `${c} vCPU, ${m} GiB`, vcpu: c, memMiB: Math.round(m * 1024) })}>Use</button>
  </span>;
}

function DisksPicker({ ct, classes, storages, value, onClose, onDone }: { ct: boolean; classes: any[]; storages: any[]; value: Disk[]; onClose: () => void; onDone: (v: Disk[]) => void }) {
  const [v, setV] = useState<Disk[]>(value);
  const [openAdv, setOpenAdv] = useState<number | null>(null);
  const set = (i: number, patch: Partial<Disk>) => setV(v.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const add = () => setV([...v, newDisk(v.length ? 50 : ct ? 8 : 32, v[0]?.storageClassId ?? classes[0]?.id ?? '', v.length)]);
  return (
    <Modal title={ct ? 'Disks and mount points' : 'Disks'} onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!v.length} onClick={() => onDone(v)}>Done</button></>}>
      {!v.length ? <EmptyState icon={<Icon.drive size={84} />} text="No disks attached">
        <button className="ghost" onClick={add}><Icon.plus size={18} />Add</button>
      </EmptyState> : <div style={{ padding: 30 }} className="form">
        <div className="panel">
          {v.map((d, i) => {
            const inPolicy = (s: any) => !d.storageClassId || classes.find(c => c.id === d.storageClassId)?.storage_ids?.includes(s.id);
            return <div key={i} className="disk-row">
              <div className="panel-row" style={{ gap: 18 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 170 }}><Icon.drive size={22} />{i === 0 ? (ct ? 'Root disk' : 'Boot disk') : ct ? `Mount point ${i}` : `Disk ${i + 1}`}</span>
                <span style={{ display: 'flex', gap: 18, alignItems: 'center', fontWeight: 400 }}>
                  <div style={{ width: 140 }}><Field label="Size (GiB)" type="number" min={1} value={d.gib} onChange={e => set(i, { gib: Number(e.target.value) })} /></div>
                  <div style={{ width: 260 }}><SelectField label="Storage policy" value={d.storageClassId} onChange={e => set(i, { storageClassId: e.target.value, storage: '' })}>
                    <option value="">Any storage</option>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField></div>
                  <button className={`ghost ${openAdv === i ? 'on' : ''}`} onClick={() => setOpenAdv(openAdv === i ? null : i)}>Advanced <Icon.chevron size={14} /></button>
                  <button className="ghost" onClick={() => setV(v.filter((_, j) => j !== i))} aria-label="Remove" disabled={i === 0 && v.length > 1}><Icon.x size={20} /></button>
                </span>
              </div>
              {openAdv === i && <div className="form adv-body disk-adv">
                <div className="row3">
                  <SelectField label="Storage" value={d.storage} onChange={e => set(i, { storage: e.target.value })}>
                    <option value="">Pick automatically from the policy</option>
                    {storages.filter(inPolicy).map(s => <option key={s.id} value={s.name}>{s.name} ({s.type}{s.shared ? ', shared' : ''}, {s.total_gib - s.used_gib} GiB free)</option>)}
                  </SelectField>
                  {ct ? (i > 0 ? <Field label="Mount path" value={d.mountPath} onChange={e => set(i, { mountPath: e.target.value })} /> : <span />) : <>
                    <SelectField label="Bus" value={d.bus} onChange={e => set(i, { bus: e.target.value as Disk['bus'] })}>
                      <option value="scsi">SCSI (VirtIO SCSI, recommended)</option><option value="virtio">VirtIO Block</option><option value="sata">SATA (for old guests)</option>
                    </SelectField>
                    <SelectField label="Cache" value={d.cache} onChange={e => set(i, { cache: e.target.value })}>
                      <option value="none">No cache (default, safest)</option><option value="writeback">Write back (fastest)</option><option value="writethrough">Write through</option>
                      <option value="directsync">Direct sync</option><option value="unsafe">Unsafe (testing only)</option>
                    </SelectField>
                  </>}
                </div>
                <div style={{ display: 'flex', gap: 30, flexWrap: 'wrap' }}>
                  <Check on={d.discard} set={x => set(i, { discard: x })} hint="Frees space on thin storage when the guest deletes files">Discard</Check>
                  {!ct && d.bus !== 'virtio' && <Check on={d.ssd} set={x => set(i, { ssd: x })} hint="Tells the guest it's on an SSD">SSD emulation</Check>}
                  {!ct && d.bus !== 'sata' && <Check on={d.iothread} set={x => set(i, { iothread: x })} hint="A separate thread for this disk's IO">IO thread</Check>}
                  <Check on={d.backup} set={x => set(i, { backup: x })}>Include in backups</Check>
                </div>
              </div>}
            </div>;
          })}
        </div>
        <div><button className="ghost" onClick={add}><Icon.plus size={18} />Add {ct ? 'mount point' : 'disk'}</button></div>
        <div className="muted">The storage policy decides which nodes it can run on: only nodes that reach that storage.</div>
      </div>}
    </Modal>
  );
}

function NicsPicker({ ct, nets, value, onClose, onDone, needTenant }: { ct: boolean; nets: any[]; value: Nic[]; onClose: () => void; onDone: (v: Nic[]) => void; needTenant: boolean }) {
  const [v, setV] = useState<Nic[]>(value);
  const [openAdv, setOpenAdv] = useState<number | null>(null);
  const free = useMemo(() => nets.filter(n => !v.some(x => x.networkId === n.id)).sort((a, b) => Number(!a.tenant_id) - Number(!b.tenant_id)), [nets, v]);
  const set = (i: number, patch: Partial<Nic>) => setV(v.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Modal title="Network interfaces" onClose={onClose} flush footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!v.length} onClick={() => onDone(v)}>Done</button></>}>
      {needTenant ? <EmptyState icon={<Icon.users size={72} />} text="Choose a tenant first" /> : !v.length ? (
        <EmptyState icon={<Icon.network size={84} />} text="No network interfaces attached">
          <button className="primary" disabled={!free.length} onClick={() => setV([newNic(free[0].id)])}><Icon.plus size={18} />Add</button>
        </EmptyState>
      ) : <div style={{ padding: 30 }} className="form">
        <div className="panel">
          {v.map((nic, i) => {
            const net = nets.find(n => n.id === nic.networkId);
            return (
              <div key={i} className="disk-row">
                <div className="panel-row" style={{ gap: 18 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Icon.network size={22} />{ct ? `eth${i}` : `net${i}`}{i === 0 && <span className="chip">default route</span>}</span>
                  <span style={{ display: 'flex', gap: 18, alignItems: 'center', fontWeight: 400 }}>
                    <div style={{ width: 260 }}><SelectField label="Network" value={nic.networkId} onChange={e => set(i, { networkId: e.target.value })}>
                      {[net, ...free].filter(Boolean).map((n: any) => <option key={n.id} value={n.id}>{n.name}{n.tenant_id ? '' : ' (global)'}</option>)}</SelectField></div>
                    <div style={{ width: 260 }}><SelectField label="IP address" value={nic.ipMode} onChange={e => set(i, { ipMode: e.target.value as Nic['ipMode'] })} disabled={!net?.cidr}>
                      <option value="auto">{net?.cidr ? `Next free in ${net.cidr}` : 'Assigned by network'}</option><option value="dhcp">DHCP</option></SelectField></div>
                    <button className={`ghost ${openAdv === i ? 'on' : ''}`} onClick={() => setOpenAdv(openAdv === i ? null : i)}>Advanced <Icon.chevron size={14} /></button>
                    <button className="ghost" onClick={() => setV(v.filter((_, j) => j !== i))} aria-label="Remove"><Icon.x size={20} /></button>
                  </span>
                </div>
                {openAdv === i && <div className="form adv-body disk-adv">
                  <div className={ct ? 'row3' : 'row4'}>
                    {!ct && <SelectField label="Model" value={nic.model} onChange={e => set(i, { model: e.target.value })}>
                      <option value="virtio">VirtIO (fastest)</option><option value="e1000">Intel E1000 (compatible)</option><option value="vmxnet3">VMware vmxnet3</option><option value="rtl8139">Realtek RTL8139</option>
                    </SelectField>}
                    <Field label="MAC address" value={nic.mac} onChange={e => set(i, { mac: e.target.value })} placeholder="Automatic" />
                    <Field label="Rate limit (MB/s)" type="number" min={0} value={nic.rateMBps} onChange={e => set(i, { rateMBps: e.target.value })} placeholder="No limit" />
                    <Field label="MTU" type="number" min={576} max={9000} value={nic.mtu} onChange={e => set(i, { mtu: e.target.value })} placeholder="From the bridge" />
                  </div>
                  <Check on={nic.firewall} set={x => set(i, { firewall: x })} hint="Uses the Proxmox firewall for this interface">Firewall</Check>
                </div>}
              </div>
            );
          })}
        </div>
        <div><button className="ghost" disabled={!free.length} onClick={() => setV([...v, newNic(free[0].id)])}><Icon.plus size={18} />Add interface</button></div>
      </div>}
    </Modal>
  );
}
