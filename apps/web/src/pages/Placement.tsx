import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { ErrorBox, Field, Info, Page, SelectField, useToast } from '../components/ui';

export function Placement() {
  const { data } = useApi<any>('/policy');
  const [f, setF] = useState<any>();
  const [error, setError] = useState<string>();
  const { toast, toastNode } = useToast();
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return null;
  const n = (k: string) => (e: any) => setF({ ...f, [k]: Number(e.target.value) });
  return (
    <Page title="Placement" actions={<button className="primary" onClick={async () => {
      try { await api('/policy', { method: 'PUT', body: f }); setError(undefined); toast('Placement policy saved'); } catch (e: any) { setError(e.message); }
    }}>Save</button>}>
      <div className="page-pad" style={{ maxWidth: 980 }}>
        <ErrorBox error={error} />
        <div className="props"><h3>Capacity</h3><div className="form" style={{ padding: 24 }}>
          <SelectField label="Count a node as full by" value={f.capacityMode} onChange={e => setF({ ...f, capacityMode: e.target.value })}>
            <option value="usage">What it actually uses (lab: idle guests leave room, overcommit is fine)</option>
            <option value="committed">The configured size of its guests (production: no surprises)</option>
          </SelectField>
          {f.capacityMode === 'usage' ? <div className="row2">
            <SelectField label="Stop placing on a node when CPU load passes" value={f.maxCpuLoad} onChange={n('maxCpuLoad')}>
              {[0.6, 0.7, 0.8, 0.9, 0.95, 1].map(x => <option key={x} value={x}>{Math.round(x * 100)}%</option>)}
            </SelectField>
            <Field label="RAM kept free per node (MiB)" type="number" step={512} value={f.memReservedMiB} onChange={n('memReservedMiB')} />
          </div> : <div className="row3">
            <Field label="CPU overcommit (vCPU per thread)" type="number" step={0.5} min={1} max={32} value={f.cpuOvercommit} onChange={n('cpuOvercommit')} />
            <Field label="RAM overcommit" type="number" step={0.25} min={1} max={4} value={f.memOvercommit} onChange={n('memOvercommit')} />
            <Field label="RAM kept free per node (MiB)" type="number" step={512} value={f.memReservedMiB} onChange={n('memReservedMiB')} />
          </div>}
          <div className="muted">{f.capacityMode === 'usage'
            ? 'A new guest fits when the node has its full RAM free right now (plus the reserve) and the CPU is below the limit. Guests you made outside ProxMAXX count too.'
            : 'A new guest fits when the configured vCPU and RAM of all guests stay within the overcommit limits.'}</div>
        </div></div>
        <div className="props"><h3>New virtual machines</h3><div className="form" style={{ padding: 24 }}>
          <SelectField label="Strategy" value={f.strategy} onChange={e => setF({ ...f, strategy: e.target.value })}>
            <option value="spread">Spread: place each VM on the emptiest node (best performance)</option>
            <option value="pack">Pack: fill nodes one by one (keeps whole nodes free)</option>
          </SelectField>
          <div className="muted" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Info text="Overcommit never changes this rule." />A VM is never placed on a node with fewer CPU threads than it has vCPUs.</div>
        </div></div>
        <div className="props"><h3>Rebalancing</h3><div className="form" style={{ padding: 24 }}>
          <div className="row2">
            <SelectField label="Mode" value={f.rebalanceMode} onChange={e => setF({ ...f, rebalanceMode: e.target.value })}>
              <option value="off">Off</option><option value="approve">Suggest moves, I approve them</option><option value="auto">Move automatically</option>
            </SelectField>
            <SelectField label="Move VMs off a node when its RAM passes" value={f.rebalanceMemPct} onChange={n('rebalanceMemPct')}>
              {[0.7, 0.75, 0.8, 0.85, 0.9, 0.95].map(x => <option key={x} value={x}>{Math.round(x * 100)}%</option>)}
            </SelectField>
          </div>
          <div className="muted">Nodes in maintenance are always drained. Suggested moves show on the Nodes page; in automatic mode they run once a minute, a few at a time.</div>
        </div></div>
      </div>
      {toastNode}
    </Page>
  );
}
