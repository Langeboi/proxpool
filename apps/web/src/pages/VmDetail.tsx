import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import RFB from '@novnc/novnc';
import { api, ago, auth, fmtMiB, fmtGiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Menu, Modal, Page, SelectField, Status, useToast } from '../components/ui';

function Console({ vmId }: { vmId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const rfb = useRef<RFB | null>(null);
  const [status, setStatus] = useState('Connecting');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await api<{ wsPath: string; password: string }>(`/vms/${vmId}/console`, { body: {} });
        if (cancelled || !ref.current) return;
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        const r = new RFB(ref.current, `${proto}://${location.host}${s.wsPath}?token=${encodeURIComponent(auth.token ?? '')}`, { credentials: { password: s.password } });
        r.scaleViewport = true;
        r.addEventListener('connect', () => setStatus('Connected'));
        r.addEventListener('disconnect', () => setStatus('Disconnected'));
        rfb.current = r;
      } catch (e: any) { setStatus(e.message); }
    })();
    return () => { cancelled = true; rfb.current?.disconnect(); };
  }, [vmId]);
  return (
    <div className="form">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <span className="muted">Console: {status}</span><span style={{ flex: 1 }} />
        <button className="small" onClick={() => rfb.current?.sendCtrlAltDel()} disabled={status !== 'Connected'}>Send Ctrl+Alt+Del</button>
        <button className="small" onClick={() => ref.current?.requestFullscreen()}>Full screen</button>
      </div>
      <div className="console" ref={ref} />
    </div>
  );
}

export function VmDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'overview';
  const { data: vm, reload } = useApi<any>(`/vms/${id}`, 4000);
  const { data: jobs } = useApi<any[]>(`/jobs?vmId=${id}&limit=20`, 4000);
  const { data: nodes } = useApi<any[]>('/nodes');
  const { data: classes } = useApi<any[]>('/storage-classes');
  const { data: nets } = useApi<any[]>(vm ? `/networks?tenantId=${vm.tenant_id}` : null);
  const [modal, setModal] = useState<'move' | 'resize' | null>(null);
  const [target, setTarget] = useState('');
  const [size, setSize] = useState<any>({});
  const [error, setError] = useState<string>();
  const { toast, toastNode } = useToast();
  if (!vm) return null;

  const act = async (path: string, body: any = {}, method = 'POST', msg = 'Request sent') => {
    setError(undefined);
    try { await api(`/vms/${vm.id}${path}`, { method, body }); reload(); toast(msg); } catch (e: any) { setError(e.message); }
  };
  const busy = ['provisioning', 'migrating', 'pending'].includes(vm.state);
  const node = nodes?.find(n => n.id === vm.node_id);

  return (
    <Page title={vm.name} crumb={<Link to="/compute/vms" style={{ color: 'inherit' }}>Virtual machines</Link>} actions={<>
      <Status state={vm.state} />
      {vm.state === 'stopped' && <button className="primary" onClick={() => act('/power', { action: 'start' }, 'POST', 'Starting')} disabled={busy}>Start</button>}
      {vm.state === 'running' && <button onClick={() => act('/power', { action: 'shutdown' }, 'POST', 'Shutting down')}>Shut down</button>}
      {vm.state === 'running' && <button onClick={() => setParams({ tab: 'console' })}><Icon.terminal size={18} />Console</button>}
      <Menu trigger={<button>More <Icon.chevron size={16} /></button>}>{close => <>
        {vm.state === 'running' && <button onClick={() => { close(); act('/power', { action: 'reboot' }, 'POST', 'Rebooting'); }}>Reboot</button>}
        {vm.state === 'running' && <button onClick={() => { close(); act('/power', { action: 'stop' }, 'POST', 'Powering off'); }}>Power off</button>}
        <button disabled={busy || !vm.vmid} onClick={() => { close(); setModal('move'); }}>Move to another node</button>
        <button disabled={busy || !vm.vmid} onClick={() => { close(); setSize({ vcpu: vm.vcpu, memMiB: vm.mem_mib, diskGiB: vm.disk_gib }); setModal('resize'); }}>Resize</button>
        <button onClick={() => { close(); act('', { pinned: !vm.pinned }, 'PATCH', vm.pinned ? 'Unpinned' : 'Pinned'); }}>{vm.pinned ? 'Unpin from node' : 'Pin to this node'}</button>
        <div className="sep" />
        <button className="danger" onClick={async () => { close(); if (confirm(`Delete ${vm.name} and its disks? This cannot be undone.`)) { await act('', {}, 'DELETE'); nav('/compute/vms'); } }}>Delete</button>
      </>}</Menu>
    </>}>
      <div className="detail-tabs">
        {['overview', 'console', 'activity'].map(t => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setParams({ tab: t })}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>
      <div className="page-pad">
        <ErrorBox error={error} />
        {tab === 'overview' && <div className="grid2">
          <div className="props"><h3>Configuration</h3><dl>
            <dt>Tenant</dt><dd>{vm.tenant_name}</dd>
            <dt>vCPU</dt><dd>{vm.vcpu} <span className="muted">({vm.cpu_model})</span></dd>
            <dt>RAM</dt><dd>{fmtMiB(vm.mem_mib)}</dd>
            <dt>Boot volume</dt><dd>{fmtGiB(vm.disk_gib)} <span className="muted">on {classes?.find(c => c.id === vm.storage_class)?.name ?? 'default storage'}</span></dd>
            <dt>Image</dt><dd>{vm.spec?.source?.type === 'iso' ? vm.spec.source.iso.split('/').pop() : vm.spec?.source?.type === 'template' ? `Cloud image ${vm.spec.source.vmid}` : 'Empty disk'}</dd>
            <dt>Proxmox ID</dt><dd className="mono">{vm.vmid ?? '—'}</dd>
          </dl></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div className="props"><h3>Placement</h3><dl>
              <dt>Node</dt><dd>{vm.node_name ?? '—'} {vm.pinned ? <span className="chip">pinned</span> : <span className="muted">(automatic)</span>}</dd>
              {node && <><dt>Node load</dt><dd>{node.vcpu_alloc} vCPU and {fmtMiB(node.mem_alloc_mib)} committed on {node.cpu_threads} threads</dd></>}
              {vm.anti_affinity && <><dt>Anti-affinity</dt><dd>{vm.anti_affinity}</dd></>}
            </dl></div>
            <div className="props"><h3>Network interfaces</h3><dl>
              {(vm.spec?.nics ?? []).map((n: any, i: number) => [
                <dt key={`k${i}`}>net{i}</dt>,
                <dd key={`v${i}`}>{nets?.find(x => x.id === n.networkId)?.name ?? '…'} <span className="mono muted">{n.ip ?? 'DHCP'}</span></dd>,
              ])}
            </dl></div>
          </div>
        </div>}
        {tab === 'console' && (vm.state === 'running' ? <Console vmId={vm.id} /> : <div className="props" style={{ padding: 40, textAlign: 'center' }}>Start the virtual machine to open its console.</div>)}
        {tab === 'activity' && <table className="dt" style={{ background: '#fff', border: '1px solid var(--line)' }}>
          <thead><tr><th>Action</th><th>Status</th><th>When</th><th>Log</th></tr></thead>
          <tbody>{jobs?.map(j => <tr key={j.id}><td className="mono">{j.kind}</td><td><Status state={j.status === 'running' ? 'running-job' : j.status} /></td><td className="muted">{ago(j.created_at)}</td>
            <td style={{ whiteSpace: 'normal', padding: 10 }}><div className="log">{j.log.map((l: string) => l.replace(/^\S+ /, '')).join('\n') || j.error}</div></td></tr>)}</tbody>
        </table>}
      </div>

      {modal === 'move' && <Modal title={`Move ${vm.name}`} size="sm" onClose={() => setModal(null)} footer={<><button onClick={() => setModal(null)}>Cancel</button>
        <button className="primary" onClick={async () => { await act('/migrate', target ? { targetNodeId: target } : {}, 'POST', 'Move started'); setModal(null); }}>Move</button></>}>
        <div className="form">
          <div className="info-box">A running VM moves live: memory is copied while it keeps running, then it pauses for a moment on the new node. Disks on local storage are copied too, which takes longer.</div>
          <SelectField label="Target node" value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">Let the scheduler choose</option>
            {nodes?.filter(n => n.cluster_id === vm.cluster_id && n.id !== vm.node_id && n.online && !n.maintenance).map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
          </SelectField>
        </div>
      </Modal>}
      {modal === 'resize' && <Modal title={`Resize ${vm.name}`} size="sm" onClose={() => setModal(null)} footer={<><button onClick={() => setModal(null)}>Cancel</button>
        <button className="primary" onClick={async () => {
          const body: any = {};
          if (size.vcpu !== vm.vcpu) body.vcpu = size.vcpu;
          if (size.memMiB !== vm.mem_mib) body.memMiB = size.memMiB;
          if (size.diskGiB > vm.disk_gib) body.diskGiB = size.diskGiB;
          await act('', body, 'PATCH', 'Resize requested'); setModal(null);
        }}>Apply</button></>}>
        <div className="form">
          <div className="row3">
            <Field label="vCPU" type="number" value={size.vcpu} onChange={e => setSize({ ...size, vcpu: Number(e.target.value) })} />
            <Field label="RAM (MiB)" type="number" step={1024} value={size.memMiB} onChange={e => setSize({ ...size, memMiB: Number(e.target.value) })} />
            <Field label="Disk (GiB, grow only)" type="number" min={vm.disk_gib} value={size.diskGiB} onChange={e => setSize({ ...size, diskGiB: Number(e.target.value) })} />
          </div>
          <div className="muted">CPU and RAM changes apply at the next reboot unless hot-plug is enabled in the guest.</div>
        </div>
      </Modal>}
      {toastNode}
    </Page>
  );
}
