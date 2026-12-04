import { ReactNode, useMemo, useState } from 'react';
import { Icon } from './icons';
import { Menu } from './ui';

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  /** Value used for sorting and search. Leave out to make the column unsortable. */
  value?: (row: T) => string | number;
  num?: boolean;
  hidden?: boolean;
  width?: number | string;
}

export interface Filter<T> {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  match: (row: T, value: string) => boolean;
}

export interface RowAction<T> {
  label: string;
  onClick: (row: T) => void;
  danger?: boolean;
  hidden?: (row: T) => boolean;
}

/**
 * The list view used on every page: filters, search, sort, column settings,
 * selection checkboxes and a "..." menu per row.
 */
export function DataTable<T>({
  rows, columns, rowKey, icon, onRowClick, actions, filters, createLabel, onCreate, extraTools, emptyText = 'Nothing here yet',
}: {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (r: T) => string;
  icon?: ReactNode | ((row: T) => ReactNode);
  onRowClick?: (r: T) => void;
  actions?: RowAction<T>[];
  filters?: Filter<T>[];
  createLabel?: string;
  onCreate?: () => void;
  extraTools?: ReactNode;
  emptyText?: string;
}) {
  const [q, setQ] = useState('');
  const [sortKey, setSortKey] = useState(columns[0].key);
  const [dir, setDir] = useState<1 | -1>(1);
  const [hidden, setHidden] = useState<Set<string>>(new Set(columns.filter(c => c.hidden).map(c => c.key)));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [fv, setFv] = useState<Record<string, string>>({});
  const sortable = columns.filter(c => c.value);
  const visible = columns.filter(c => !hidden.has(c.key));

  const view = useMemo(() => {
    let r = rows ?? [];
    if (q) {
      const s = q.toLowerCase();
      r = r.filter(row => columns.some(c => c.value && String(c.value(row)).toLowerCase().includes(s)));
    }
    for (const f of filters ?? []) if (fv[f.key]) r = r.filter(row => f.match(row, fv[f.key]));
    const col = columns.find(c => c.key === sortKey);
    if (col?.value) {
      r = [...r].sort((a, b) => {
        const x = col.value!(a), y = col.value!(b);
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir;
      });
    }
    return r;
  }, [rows, q, sortKey, dir, fv, columns, filters]);

  const sortBy = (k: string) => { if (k === sortKey) setDir(d => (d === 1 ? -1 : 1)); else { setSortKey(k); setDir(1); } };
  const allOn = view.length > 0 && view.every(r => selected.has(rowKey(r)));
  const activeFilters = Object.values(fv).filter(Boolean).length;

  return (
    <>
      <div className="toolbar">
        {filters && <button onClick={() => setShowFilters(!showFilters)}><Icon.filters size={18} />Filters{activeFilters ? ` (${activeFilters})` : ''}</button>}
        <span className="search"><input placeholder="Search" value={q} onChange={e => setQ(e.target.value)} /><Icon.search size={18} /></span>
        {sortable.length > 0 && <select value={sortKey} onChange={e => { setSortKey(e.target.value); setDir(1); }} style={{ width: 168 }}>
          {sortable.map(c => <option key={c.key} value={c.key}>by {c.label.toLowerCase()}</option>)}
        </select>}
        {selected.size > 0 && <span className="muted">{selected.size} selected</span>}
        <span className="grow" />
        {extraTools}
        {onCreate && <button onClick={onCreate}><Icon.plus size={18} />{createLabel}</button>}
      </div>
      {showFilters && filters && <div className="filter-row">
        {filters.map(f => (
          <select key={f.key} value={fv[f.key] ?? ''} onChange={e => setFv({ ...fv, [f.key]: e.target.value })}>
            <option value="">{f.label}: all</option>
            {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {activeFilters > 0 && <button className="ghost small" onClick={() => setFv({})}>Clear filters</button>}
      </div>}
      <table className="dt">
        <thead>
          <tr>
            <th className="cb"><input type="checkbox" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(view.map(rowKey)))} /></th>
            {visible.map(c => (
              <th key={c.key} style={{ width: c.width }} className={`${c.value ? 'sortable' : ''} ${sortKey === c.key ? 'sorted' : ''} ${c.num ? 'num' : ''}`} onClick={() => c.value && sortBy(c.key)}>
                {c.label}{c.value && <span className="arrow">{sortKey === c.key && dir === 1 ? <Icon.up size={16} /> : <Icon.down size={16} />}</span>}
              </th>
            ))}
            <th className="tools">
              <Menu trigger={<button className="dots" aria-label="Columns"><Icon.gear size={20} /></button>}>
                {() => <>
                  <div className="pop-title">Columns</div>
                  {columns.map(c => <label key={c.key} className="check"><input type="checkbox" checked={!hidden.has(c.key)}
                    onChange={() => { const n = new Set(hidden); n.has(c.key) ? n.delete(c.key) : n.add(c.key); setHidden(n); }} />{c.label}</label>)}
                </>}
              </Menu>
            </th>
          </tr>
        </thead>
        <tbody>
          {view.map(r => {
            const k = rowKey(r);
            const acts = actions?.filter(a => !a.hidden?.(r)) ?? [];
            return (
              <tr key={k} className={onRowClick ? 'clickable' : ''} onClick={() => onRowClick?.(r)}>
                <td className="cb" onClick={e => e.stopPropagation()}><input type="checkbox" checked={selected.has(k)} onChange={() => { const n = new Set(selected); n.has(k) ? n.delete(k) : n.add(k); setSelected(n); }} /></td>
                {visible.map((c, i) => (
                  <td key={c.key} className={c.num ? 'num' : ''}>{i === 0 && icon ? <span className="name-cell">{typeof icon === 'function' ? icon(r) : icon}<span className="trunc">{c.render(r)}</span></span> : c.render(r)}</td>
                ))}
                <td className="tools">
                  {acts.length > 0 && <Menu trigger={<button className="dots" aria-label="Actions"><svg width="20" height="20" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.7" fill="currentColor" /><circle cx="12" cy="12" r="1.7" fill="currentColor" /><circle cx="19" cy="12" r="1.7" fill="currentColor" /></svg></button>}>
                    {close => acts.map(a => <button key={a.label} className={a.danger ? 'danger' : ''} onClick={() => { close(); a.onClick(r); }}>{a.label}</button>)}
                  </Menu>}
                </td>
              </tr>
            );
          })}
          {rows && !view.length && <tr className="empty"><td colSpan={visible.length + 2}>{q || activeFilters ? 'No matches' : emptyText}</td></tr>}
        </tbody>
      </table>
    </>
  );
}
