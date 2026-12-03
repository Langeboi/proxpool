import { ReactNode, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

export function Page({ title, crumb, actions, children }: { title: string; crumb?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="page-title">{crumb && <><span className="crumb">{crumb}</span><span className="crumb">/</span></>}<h1>{title}</h1><span className="grow" />{actions}</div>
      <div className="page-body">{children}</div>
    </>
  );
}

export function Modal({ title, onClose, children, footer, size, flush }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md'; flush?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size ?? ''}`}>
        <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><Icon.x size={30} /></button></div>
        <div className={`modal-body ${flush ? 'flush' : ''}`}>{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Floating-label input in the style of the panel. */
export function Field({ label, required, hint, ...rest }: { label: string; required?: boolean; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <div className="field"><label>{label}</label><input {...rest} />{required && <span className="req">*</span>}</div>
      {hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}

export function SelectField({ label, children, ...rest }: { label: string; children: ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <div className="field"><label>{label}</label><select {...rest}>{children}</select></div>;
}

export function TextField({ label, ...rest }: { label: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <div className="field"><label>{label}</label><textarea {...rest} /></div>;
}

export function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return <span className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} role="switch" aria-checked={on}><span className="track" />{children}</span>;
}

export function Info({ text }: { text: string }) {
  return <span className="info-dot" title={text}>i</span>;
}

const stateMap: Record<string, { label: string; cls: string; icon?: ReactNode }> = {
  running: { label: 'Active', cls: 'st-ok', icon: <Icon.play size={10} /> },
  online: { label: 'Online', cls: 'st-ok', icon: <Icon.check size={12} /> },
  done: { label: 'Done', cls: 'st-ok', icon: <Icon.check size={12} /> },
  active: { label: 'Active', cls: 'st-ok', icon: <Icon.check size={12} /> },
  'in-use': { label: 'In use', cls: 'st-info', icon: <Icon.play size={10} /> },
  stopped: { label: 'Stopped', cls: 'st-off', icon: <Icon.stop size={18} /> },
  maintenance: { label: 'Maintenance', cls: 'st-busy', icon: <Icon.sliders size={16} /> },
  pending: { label: 'Pending', cls: 'st-busy' },
  queued: { label: 'Queued', cls: 'st-busy' },
  provisioning: { label: 'Building', cls: 'st-busy' },
  migrating: { label: 'Migrating', cls: 'st-busy' },
  'running-job': { label: 'Running', cls: 'st-busy' },
  error: { label: 'Error', cls: 'st-bad', icon: <Icon.x size={11} /> },
  failed: { label: 'Failed', cls: 'st-bad', icon: <Icon.x size={11} /> },
  offline: { label: 'Offline', cls: 'st-bad', icon: <Icon.x size={11} /> },
};

export function Status({ state }: { state: string }) {
  const s = stateMap[state] ?? { label: state, cls: 'st-busy' };
  const spinner = s.cls === 'st-busy' && !s.icon;
  return (
    <span className="status">
      <span className={`st-icon ${s.cls}`}>{spinner ? <Spinner /> : s.icon}</span>{s.label}
    </span>
  );
}

export function Spinner() {
  return <svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="42 100" strokeLinecap="round"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.9s" repeatCount="indefinite" /></circle></svg>;
}

export function Meter({ used, total, label }: { used: number; total: number; label?: ReactNode }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  return (
    <div className="meter-cell">
      {label && <span>{label}</span>}
      <div className={`meter ${pct > 90 ? 'bad' : pct > 75 ? 'warn' : ''}`}><span style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

/** A button that opens a small menu next to it. */
export function Menu({ trigger, children, align = 'right' }: { trigger: ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <span ref={ref} style={{ position: 'relative', display: 'inline-flex' }} onClick={e => e.stopPropagation()}>
      <span onClick={() => setOpen(!open)} style={{ display: 'inline-flex' }}>{trigger}</span>
      {open && <div className="pop" style={{ top: '100%', marginTop: 4, [align]: 0 }}>{children(() => setOpen(false))}</div>}
    </span>
  );
}

export function ErrorBox({ error }: { error?: string }) {
  return error ? <div className="error-box">{error}</div> : null;
}

export function EmptyState({ icon, text, children }: { icon: ReactNode; text: string; children?: ReactNode }) {
  return <div className="empty-state">{icon}<div>{text}</div><div style={{ display: 'flex', gap: 12 }}>{children}</div></div>;
}

export function useToast() {
  const [msg, setMsg] = useState<string>();
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(undefined), 3000); return () => clearTimeout(t); }, [msg]);
  const node = msg ? <div className="toast"><Icon.check size={18} />{msg}</div> : null;
  return { toast: setMsg, toastNode: node };
}
