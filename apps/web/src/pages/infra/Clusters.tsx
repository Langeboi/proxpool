import { useState } from 'react';
import { api, fmtMiB, ago } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { ErrorBox, Field, Meter, Modal, PageHead, Pill } from '../../components/ui';

function AddCluster({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', apiUrl: 'https://', tokenId: 'proxpool@pve!control', tokenSecret: '', tlsInsecure: false });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api('/clusters', { body: f }); onDone(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add Proxmox cluster" onClose={onClose}>
      <div className="form">
        <div className="info-box">
          Create an API token in Proxmox (Datacenter, Permissions, API Tokens) for a user with the PVEAdmin role on /, and untick
          "Privilege Separation". Any node of the cluster works as the address; all its nodes join the pool.
        </div>
        <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="dc1" /></Field>
        <Field label="API address"><input value={f.apiUrl} onChange={e => setF({ ...f, apiUrl: e.target.value })} placeholder="https://10.0.0.11:8006" /></Field>
        <div className="form-row">
          <Field label="Token ID"><input value={f.tokenId} onChange={e => setF({ ...f, tokenId: e.target.value })} /></Field>
          <Field label="Token secret"><input type="password" value={f.tokenSecret} onChange={e => setF({ ...f, tokenSecret: e.target.value })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.tlsInsecure} onChange={e => setF({ ...f, tlsInsecure: e.target.checked })} />Accept the self-signed certificate</label>
        <ErrorBox error={error} />
        <button className="primary" onClick={save} disabled={busy || !f.name || !f.tokenSecret}>{busy ? 'Connecting...' : 'Test and add'}</button>
      </div>
    </Modal>
  );
}

function Rebalance({ cluster }: { cluster: any }) {
  const { data, reload } = useApi<any>(`/clusters/${cluster.id}/rebalance`, 10000);
  const [msg, setMsg] = useState<string>();
  if (!data) return null;
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>Rebalancing for {cluster.name}</h2>
        <button className="primary" disabled={!data.moves.length} onClick={async () => { const r = await api(`/clusters/${cluster.id}/rebalance`, { body: {} }); setMsg(`${r.jobs.length} moves queued`); reload(); }}>Apply {data.moves.length} moves</button>
      </div>
      {msg && <div className="info-box">{msg}</div>}
      {!data.moves.length && !data.stuck.length && <div className="muted">The pool is balanced. Nothing to move.</div>}
      {data.moves.map((m: any) => <div key={m.vmId}>Move <b>{m.vmName}</b> from {m.from} to <b>{m.to}</b> <span className="muted">({m.reason === 'drain' ? 'node in maintenance' : 'memory pressure'})</span></div>)}
      {!!data.stuck.length && <div className="error-box" style={{ marginTop: 8 }}>No room elsewhere for: {data.stuck.join(', ')}</div>}
    </div>
  );
}

export function Clusters() {
  const { data: clusters, reload } = useApi<any[]>('/clusters');
  const { data: nodes, reload: reloadNodes } = useApi<any[]>('/nodes', 8000);
  const { data: policy } = useApi<any>('/policy');
  const [open, setOpen] = useState(false);
  const toggle = async (n: any) => { await api(`/nodes/${n.id}`, { method: 'PATCH', body: { maintenance: !n.maintenance } }); reloadNodes(); };
  const oc = policy?.cpuOvercommit ?? 1;
  return (
    <>
      <PageHead title="Clusters and nodes" sub="Each Proxmox cluster is one pool. New nodes added to the cluster in Proxmox appear here on the next sync.">
        <button className="primary" onClick={() => setOpen(true)}>Add cluster</button>
      </PageHead>
      {clusters?.map(c => (
        <div key={c.id} className="grid" style={{ gap: 12 }}>
          <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div><h2 style={{ margin: 0 }}>{c.name}</h2><div className="muted mono">{c.api_url} · {c.token_id} · {c.node_count} nodes{c.vxlan_zone ? ` · SDN zone ${c.vxlan_zone}` : ''}</div></div>
            <div className="btn-row"><button onClick={async () => { await api(`/clusters/${c.id}/sync`, { body: {} }); reloadNodes(); }}>Sync now</button></div>
          </div>
          <div className="grid cols-3">
            {nodes?.filter(n => n.cluster_id === c.id).map(n => (
              <div key={n.id} className="card form" style={{ gap: 10 }}>
                <div className="page-head"><div><b>{n.name}</b><div className="muted mono">{n.ip}</div></div><Pill state={n.maintenance ? 'maintenance' : n.online ? 'online' : 'offline'} /></div>
                <Meter label={`vCPU (${n.cpu_threads} threads x ${oc})`} used={n.vcpu_alloc} total={n.cpu_threads * oc} />
                <Meter label="Memory committed" used={Number(n.mem_alloc_mib)} total={Number(n.mem_total_mib)} fmt={fmtMiB} />
                <Meter label="Live CPU load" used={Math.round(n.cpu_load * 100)} total={100} fmt={x => `${x}%`} />
                <div className="page-head"><span className="muted">{n.vm_count} VMs · seen {ago(n.last_seen_at)}</span>
                  <button onClick={() => toggle(n)}>{n.maintenance ? 'End maintenance' : 'Maintenance'}</button></div>
              </div>
            ))}
          </div>
          <Rebalance cluster={c} />
        </div>
      ))}
      {clusters && !clusters.length && <div className="card empty">No clusters yet. Add your first Proxmox cluster to build the pool.</div>}
      {open && <AddCluster onClose={() => setOpen(false)} onDone={() => { setOpen(false); reload(); reloadNodes(); }} />}
    </>
  );
}
