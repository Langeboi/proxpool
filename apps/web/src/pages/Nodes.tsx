import { useState } from 'react';
import { api, ago, fmtMiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { ErrorBox, Field, Meter, Modal, Page, Status, useToast } from '../components/ui';

function AddCluster({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', apiUrl: 'https://', tokenId: 'proxmaxx@pve!control', tokenSecret: '', tlsInsecure: true });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Add Proxmox node or cluster" size="sm" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button>
      <button className="primary" disabled={busy || !f.name || !f.tokenSecret} onClick={async () => {
        setBusy(true);
        try { await api('/clusters', { body: f }); onDone(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
      }}>{busy ? 'Connecting...' : 'Test and add'}</button></>}>
      <div className="form">
        <div className="info-box">In Proxmox, create an API token (Datacenter, Permissions, API Tokens) for a user with the PVEAdmin role on /, with privilege separation off. Any node's address works; every node of the cluster joins the pool.</div>
        <div className="row2">
          <Field label="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="dc1" autoFocus />
          <Field label="API address" value={f.apiUrl} onChange={e => setF({ ...f, apiUrl: e.target.value })} placeholder="https://10.0.0.11:8006" />
          <Field label="Token ID" value={f.tokenId} onChange={e => setF({ ...f, tokenId: e.target.value })} />
          <Field label="Token secret" type="password" value={f.tokenSecret} onChange={e => setF({ ...f, tokenSecret: e.target.value })} />
        </div>
        <label className="check"><input type="checkbox" checked={f.tlsInsecure} onChange={e => setF({ ...f, tlsInsecure: e.target.checked })} />Accept the self-signed certificate</label>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function Rebalance({ cluster, onApplied }: { cluster: any; onApplied: () => void }) {
  const { data, reload } = useApi<any>(`/clusters/${cluster.id}/rebalance`, 10000);
  if (!data || (!data.moves.length && !data.stuck.length)) return null;
  return (
    <div style={{ padding: '0 30px 20px' }}>
      <div className="panel">
        <div className="panel-row">Suggested moves in {cluster.name}
          <button className="primary" disabled={!data.moves.length} onClick={async () => { await api(`/clusters/${cluster.id}/rebalance`, { body: {} }); reload(); onApplied(); }}>Apply {data.moves.length} move{data.moves.length === 1 ? '' : 's'}</button>
        </div>
        {data.moves.map((m: any) => <div key={m.vmId} className="panel-row" style={{ fontWeight: 400, minHeight: 56 }}>
          <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Icon.move size={20} /><b>{m.vmName}</b> from {m.from} to <b>{m.to}</b></span>
          <span className="muted">{m.reason === 'drain' ? 'node in maintenance' : 'memory pressure'}</span></div>)}
        {!!data.stuck.length && <div className="panel-row" style={{ fontWeight: 400, color: 'var(--bad)' }}>No room elsewhere for {data.stuck.join(', ')}</div>}
      </div>
    </div>
  );
}

export function Nodes() {
  const { data: clusters, reload: reloadClusters } = useApi<any[]>('/clusters');
  const { data: nodes, reload } = useApi<any[]>('/nodes', 8000);
  const { data: policy } = useApi<any>('/policy');
  const [open, setOpen] = useState(false);
  const { toast, toastNode } = useToast();
  const oc = policy?.cpuOvercommit ?? 1;
  const usage = policy?.capacityMode === 'usage';
  const memCap = (n: any) => Math.round((Number(n.mem_total_mib) - (policy?.memReservedMiB ?? 0)) * (policy?.memOvercommit ?? 1));
  const ratio = (a: number, b: number) => `${b ? (a / b).toFixed(1) : '0'}×`;
  const state = (n: any) => (n.maintenance ? 'maintenance' : n.online ? 'online' : 'offline');
  return (
    <Page title="Nodes">
      {clusters?.map(c => <Rebalance key={c.id} cluster={c} onApplied={() => { reload(); toast('Moves queued'); }} />)}
      <DataTable
        rows={nodes}
        rowKey={n => n.id}
        icon={<Icon.server size={22} />}
        createLabel="Add node or cluster"
        onCreate={() => setOpen(true)}
        extraTools={<button onClick={async () => { for (const c of clusters ?? []) await api(`/clusters/${c.id}/sync`, { body: {} }); reload(); toast('Synced with Proxmox'); }}>Sync now</button>}
        filters={[{ key: 'state', label: 'State', options: ['online', 'maintenance', 'offline'].map(s => ({ value: s, label: s })), match: (n, v) => state(n) === v }]}
        columns={[
          { key: 'name', label: 'Name', render: n => n.name, value: n => n.name },
          { key: 'state', label: 'Status', render: n => <Status state={state(n)} />, value: state },
          { key: 'cluster', label: 'Cluster', render: n => n.cluster, value: n => n.cluster, hidden: true },
          { key: 'ip', label: 'IP address', render: n => n.ip ?? '—', value: n => n.ip ?? '' },
          { key: 'vms', label: 'VMs', value: n => n.vm_count,
            render: n => <>{n.vm_count}{n.foreign_guests > 0 && <span className="muted" title="Guests that ProxMAXX did not create. They are never changed, but their running load counts as used capacity."> + {n.foreign_guests} unmanaged</span>}</> },
          ...(usage ? [
            { key: 'load', label: 'CPU load', width: 180, value: (n: any) => n.cpu_load,
              render: (n: any) => <Meter used={n.cpu_load * 100} total={100} label={<><b>{Math.round(n.cpu_load * 100)}%</b> <span className="muted">of {n.cpu_threads} threads</span></>} /> },
            { key: 'mem', label: 'RAM in use', width: 220, value: (n: any) => Number(n.mem_used_mib) / Number(n.mem_total_mib || 1),
              render: (n: any) => <Meter used={Number(n.mem_used_mib)} total={Number(n.mem_total_mib)} label={<><b>{fmtMiB(n.mem_used_mib)}</b> <span className="muted">of {fmtMiB(n.mem_total_mib)}</span></>} /> },
            { key: 'cpu', label: 'vCPU assigned', value: (n: any) => n.vcpu_alloc,
              render: (n: any) => <span title="Configured vCPUs of all guests on the node. Overcommit is fine while they are idle.">{n.vcpu_alloc} <span className="muted">({ratio(n.vcpu_alloc, n.cpu_threads)} threads)</span></span> },
            { key: 'memc', label: 'RAM assigned', value: (n: any) => Number(n.mem_alloc_mib),
              render: (n: any) => <span title="Configured RAM of all guests on the node.">{fmtMiB(n.mem_alloc_mib)} <span className="muted">({ratio(Number(n.mem_alloc_mib), Number(n.mem_total_mib))} RAM)</span></span> },
          ] : [
            { key: 'cpu', label: 'vCPU committed', width: 200, value: (n: any) => n.vcpu_alloc / (n.cpu_threads * oc || 1),
              render: (n: any) => <Meter used={n.vcpu_alloc} total={n.cpu_threads * oc} label={<><b>{n.vcpu_alloc}</b> <span className="muted">of {n.cpu_threads * oc} ({n.cpu_threads} threads × {oc})</span></>} /> },
            { key: 'mem', label: 'RAM committed', width: 220, value: (n: any) => Number(n.mem_alloc_mib) / Number(n.mem_total_mib || 1),
              render: (n: any) => <Meter used={Number(n.mem_alloc_mib)} total={memCap(n)} label={<><b>{fmtMiB(n.mem_alloc_mib)}</b> <span className="muted">of {fmtMiB(memCap(n))}</span></>} /> },
            { key: 'load', label: 'CPU load', render: (n: any) => `${Math.round(n.cpu_load * 100)}%`, value: (n: any) => n.cpu_load },
          ]),
          { key: 'seen', label: 'Last seen', render: n => <span className="muted">{ago(n.last_seen_at)}</span>, hidden: true },
        ]}
        actions={[
          { label: 'Start maintenance (drain VMs)', onClick: async n => { await api(`/nodes/${n.id}`, { method: 'PATCH', body: { maintenance: true } }); reload(); toast(`${n.name} in maintenance; see suggested moves`); }, hidden: n => n.maintenance },
          { label: 'End maintenance', onClick: async n => { await api(`/nodes/${n.id}`, { method: 'PATCH', body: { maintenance: false } }); reload(); toast(`${n.name} back in the pool`); }, hidden: n => !n.maintenance },
        ]}
        emptyText="No nodes yet. Add a Proxmox node or cluster to build the pool."
      />
      {open && <AddCluster onClose={() => setOpen(false)} onDone={() => { setOpen(false); reload(); reloadClusters(); toast('Cluster added'); }} />}
      {toastNode}
    </Page>
  );
}
