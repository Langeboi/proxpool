import { Fragment, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import RFB from '@novnc/novnc';
import { api, ago, auth, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { ErrorBox, Field, Modal, PageHead, Pill } from '../components/ui';

function Console({ vmId }: { vmId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const rfb = useRef<RFB | null>(null);
  const [status, setStatus] = useState('connecting');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await api<{ wsPath: string; password: string }>(`/vms/${vmId}/console`, { body: {} });
        if (cancelled || !ref.current) return;
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        const r = new RFB(ref.current, `${proto}://${location.host}${s.wsPath}?token=${encodeURIComponent(auth.token ?? '')}`, { credentials: { password: s.password } });
        r.scaleViewport = true;
        r.addEventListener('connect', () => setStatus('connected'));
        r.addEventListener('disconnect', () => setStatus('disconnected'));
        rfb.current = r;
      } catch (e: any) {
        setStatus(e.message);
      }
    })();
    return () => { cancelled = true; rfb.current?.disconnect(); };
  }, [vmId]);
  return (
    <div className="form">
      <div className="btn-row" style={{ alignItems: 'center' }}>
        <span className="muted">Console: {status}</span>
        <button onClick={() => rfb.current?.sendCtrlAltDel()} disabled={status !== 'connected'}>Send Ctrl+Alt+Del</button>
      </div>
      <div className="console" ref={ref} />
    </div>
  );
}

export function VmDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: vm, reload } = useApi<any>(`/vms/${id}`, 4000);
  const { data: jobs } = useApi<any[]>(`/jobs?vmId=${id}&limit=20`, 4000);
  const { data: nodes } = useApi<any[]>('/nodes');
  const { data: nets } = useApi<any[]>(vm ? `/networks?tenantId=${vm.tenant_id}` : null);
  const [tab, setTab] = useState<'overview' | 'console' | 'activity'>('overview');
  const [modal, setModal] = useState<'move' | 'resize' | null>(null);
  const [target, setTarget] = useState('');
  const [size, setSize] = useState<any>({});
  const [error, setError] = useState<string>();
  if (!vm) return null;

  const act = async (path: string, body: any = {}, method = 'POST') => {
    setError(undefined);
    try { await api(`/vms/${vm.id}${path}`, { method, body }); reload(); } catch (e: any) { setError(e.message); }
  };
  const power = (action: string) => act('/power', { action });
  const remove = async () => { if (confirm(`Delete ${vm.name} and its disks? This cannot be undone.`)) { await act('', {}, 'DELETE'); nav('/vms'); } };
  const busy = ['provisioning', 'migrating', 'pending'].includes(vm.state);

  return (
    <>
      <PageHead title={vm.name} sub={`${vm.tenant_name} · ${vm.node_name ?? 'unplaced'}${vm.vmid ? ` · VM ${vm.vmid}` : ''}`}>
        <Pill state={vm.state} />
        {vm.state === 'stopped' && <button className="primary" onClick={() => power('start')} disabled={busy}>Start</button>}
        {vm.state === 'running' && <>
          <button onClick={() => power('shutdown')}>Shut down</button>
          <button onClick={() => power('reboot')}>Reboot</button>
          <button onClick={() => power('stop')}>Power off</button>
        </>}
        <button onClick={() => setModal('move')} disabled={busy || !vm.vmid}>Move</button>
        <button onClick={() => { setSize({ vcpu: vm.vcpu, memMiB: vm.mem_mib, diskGiB: vm.disk_gib }); setModal('resize'); }} disabled={busy || !vm.vmid}>Resize</button>
        <button className="danger" onClick={remove}>Delete</button>
      </PageHead>
      <ErrorBox error={error} />
      <div className="tabs">
        {(['overview', 'console', 'activity'] as const).map(t => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>
      {tab === 'overview' && <div className="grid cols-2">
        <div className="card"><h2>Configuration</h2><dl className="kv">
          <dt>vCPU</dt><dd>{vm.vcpu} ({vm.cpu_model})</dd>
          <dt>Memory</dt><dd>{fmtMiB(vm.mem_mib)}</dd>
          <dt>Disk</dt><dd>{vm.disk_gib} GiB</dd>
          <dt>Source</dt><dd className="mono">{vm.spec?.source?.type === 'iso' ? vm.spec.source.iso : vm.spec?.source?.type === 'template' ? `template ${vm.spec.source.vmid}` : 'empty disk'}</dd>
          <dt>Placement</dt><dd>{vm.node_name ?? 'unplaced'} {vm.pinned ? <span className="tag">pinned</span> : <span className="muted">(automatic)</span>}</dd>
          {vm.anti_affinity && <><dt>Anti-affinity</dt><dd>{vm.anti_affinity}</dd></>}
        </dl>
          <div className="btn-row" style={{ marginTop: 12 }}><button onClick={() => act('', { pinned: !vm.pinned }, 'PATCH')}>{vm.pinned ? 'Unpin (let it move)' : 'Pin to this node'}</button></div>
        </div>
        <div className="card"><h2>Network</h2><dl className="kv">
          {vm.spec?.nics?.map((n: any, i: number) => {
            const net = nets?.find(x => x.id === n.networkId);
            return <Fragment key={i}><dt>net{i}</dt><dd><b>{net?.name ?? n.networkId}</b> <span className="mono muted">{n.ip ?? 'dhcp'}</span></dd></Fragment>;
          })}
        </dl></div>
      </div>}
      {tab === 'console' && (vm.state === 'running' ? <Console vmId={vm.id} /> : <div className="card empty">Start the VM to open its console.</div>)}
      {tab === 'activity' && <div className="card table-card"><table>
        <thead><tr><th>Action</th><th>Status</th><th>When</th><th>Log</th></tr></thead>
        <tbody>{jobs?.map(j => <tr key={j.id}><td className="mono">{j.kind}</td><td><Pill state={j.status === 'running' ? 'running-job' : j.status} /></td><td className="muted">{ago(j.created_at)}</td>
          <td><div className="log">{j.log.join('\n') || j.error}</div></td></tr>)}</tbody>
      </table></div>}

      {modal === 'move' && <Modal title={`Move ${vm.name}`} onClose={() => setModal(null)}>
        <div className="info-box">A running VM moves live: memory is copied while it keeps running, then it pauses for a moment on the new node. Local disks are copied too, which takes longer.</div>
        <Field label="Target node"><select value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">Let the scheduler choose</option>
          {nodes?.filter(n => n.cluster_id === vm.cluster_id && n.id !== vm.node_id && n.online && !n.maintenance).map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select></Field>
        <button className="primary" onClick={async () => { await act('/migrate', target ? { targetNodeId: target } : {}); setModal(null); }}>Move VM</button>
      </Modal>}
      {modal === 'resize' && <Modal title={`Resize ${vm.name}`} onClose={() => setModal(null)}>
        <div className="form-row">
          <Field label="vCPU"><input type="number" value={size.vcpu} onChange={e => setSize({ ...size, vcpu: Number(e.target.value) })} /></Field>
          <Field label="Memory (MiB)"><input type="number" step={256} value={size.memMiB} onChange={e => setSize({ ...size, memMiB: Number(e.target.value) })} /></Field>
          <Field label="Disk (GiB, grow only)"><input type="number" min={vm.disk_gib} value={size.diskGiB} onChange={e => setSize({ ...size, diskGiB: Number(e.target.value) })} /></Field>
        </div>
        <div className="muted">CPU and memory changes apply at the next reboot unless hot-plug is enabled in the guest.</div>
        <button className="primary" onClick={async () => {
          const body: any = {};
          if (size.vcpu !== vm.vcpu) body.vcpu = size.vcpu;
          if (size.memMiB !== vm.mem_mib) body.memMiB = size.memMiB;
          if (size.diskGiB > vm.disk_gib) body.diskGiB = size.diskGiB;
          await act('', body, 'PATCH');
          setModal(null);
        }}>Apply</button>
      </Modal>}
    </>
  );
}
