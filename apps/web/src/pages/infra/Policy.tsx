import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { ErrorBox, Field, PageHead } from '../../components/ui';

export function Policy() {
  const { data } = useApi<any>('/policy');
  const [f, setF] = useState<any>();
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return null;
  const n = (k: string) => (e: any) => setF({ ...f, [k]: Number(e.target.value) });
  return (
    <>
      <PageHead title="Placement policy" sub="How the scheduler chooses nodes and when it moves VMs." />
      <div className="card form" style={{ maxWidth: 720 }}>
        <Field label="Strategy"><select value={f.strategy} onChange={e => setF({ ...f, strategy: e.target.value })}>
          <option value="spread">Spread: put new VMs on the emptiest node (best performance)</option>
          <option value="pack">Pack: fill nodes one by one (frees whole nodes)</option>
        </select></Field>
        <div className="form-row">
          <Field label="CPU overcommit (vCPU per thread)"><input type="number" step={0.5} min={1} value={f.cpuOvercommit} onChange={n('cpuOvercommit')} /></Field>
          <Field label="Memory overcommit"><input type="number" step={0.05} min={1} max={2} value={f.memOvercommit} onChange={n('memOvercommit')} /></Field>
          <Field label="Memory kept free per node (MiB)"><input type="number" step={512} value={f.memReservedMiB} onChange={n('memReservedMiB')} /></Field>
        </div>
        <div className="form-row">
          <Field label="Rebalancing"><select value={f.rebalanceMode} onChange={e => setF({ ...f, rebalanceMode: e.target.value })}>
            <option value="off">Off</option><option value="approve">Propose moves, I approve</option><option value="auto">Move automatically</option>
          </select></Field>
          <Field label="Rebalance when a node's memory passes"><select value={f.rebalanceMemPct} onChange={n('rebalanceMemPct')}>
            {[0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map(x => <option key={x} value={x}>{Math.round(x * 100)}%</option>)}
          </select></Field>
        </div>
        <div className="muted">A VM never lands on a node with fewer CPU threads than it has vCPUs, whatever the overcommit.</div>
        <ErrorBox error={error} />
        {msg && <div className="info-box">{msg}</div>}
        <div><button className="primary" onClick={async () => {
          try { await api('/policy', { method: 'PUT', body: f }); setMsg('Saved'); setError(undefined); } catch (e: any) { setError(e.message); }
        }}>Save policy</button></div>
      </div>
    </>
  );
}
