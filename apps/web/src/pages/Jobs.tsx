import { Link } from 'react-router-dom';
import { ago } from '../lib/api';
import { useApi } from '../lib/hooks';
import { PageHead, Pill } from '../components/ui';

export function Jobs() {
  const { data } = useApi<any[]>('/jobs?limit=100', 4000);
  return (
    <>
      <PageHead title="Activity" sub="Every change goes through this queue, so it is logged and retried on transient errors." />
      <div className="card table-card"><table>
        <thead><tr><th>#</th><th>Action</th><th>VM</th><th>Status</th><th>Started</th><th>Last log line</th></tr></thead>
        <tbody>{data?.map(j => (
          <tr key={j.id}>
            <td className="mono muted">{j.id}</td><td className="mono">{j.kind}</td>
            <td>{j.vm_id ? <Link to={`/vms/${j.vm_id}`}>{j.vm_name}</Link> : ''}</td>
            <td><Pill state={j.status === 'running' ? 'running-job' : j.status} /></td>
            <td className="muted">{ago(j.created_at)}</td>
            <td className="muted">{(j.log.at(-1) ?? '').replace(/^\S+ /, '')}</td>
          </tr>))}
          {data && !data.length && <tr><td colSpan={6} className="empty">Nothing has happened yet.</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}
