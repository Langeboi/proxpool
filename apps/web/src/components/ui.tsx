import { ReactNode } from 'react';

export function Meter({ label, used, total, fmt = String }: { label: string; used: number; total: number; fmt?: (n: number) => string }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div className="meter">
      <div className="meter-top"><span>{label}</span><span><b>{fmt(used)}</b>{total > 0 ? ` of ${fmt(total)}` : ' (no limit)'}</span></div>
      <div className={`bar ${pct > 90 ? 'bad' : pct > 75 ? 'warn' : ''}`}><span style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function Pill({ state }: { state: string }) {
  return <span className={`pill ${state}`}>{state}</span>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head"><h2 style={{ margin: 0 }}>{title}</h2><button onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      <div className="btn-row">{children}</div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>;
}

export function ErrorBox({ error }: { error?: string }) {
  return error ? <div className="error-box">{error}</div> : null;
}
