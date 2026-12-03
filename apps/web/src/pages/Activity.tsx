import { Link } from 'react-router-dom';
import { ago } from '../lib/api';
import { useApi } from '../lib/hooks';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { Page, Status } from '../components/ui';

const labels: Record<string, string> = {
  'vm.create': 'Create VM', 'vm.power': 'Power action', 'vm.migrate': 'Move VM', 'vm.update': 'Resize VM', 'vm.delete': 'Delete VM',
  'network.create': 'Create network', 'network.delete': 'Delete network', 'tenant.create': 'Create tenant',
};

export function Activity() {
  const { data } = useApi<any[]>('/jobs?limit=200', 4000);
  const st = (j: any) => (j.status === 'running' ? 'running-job' : j.status);
  return (
    <Page title="Activity log">
      <DataTable
        rows={data}
        rowKey={j => String(j.id)}
        icon={<Icon.list size={20} />}
        filters={[{ key: 'status', label: 'Status', options: ['queued', 'running', 'done', 'failed'].map(s => ({ value: s, label: s })), match: (j, v) => j.status === v }]}
        columns={[
          { key: 'kind', label: 'Action', render: j => labels[j.kind] ?? j.kind, value: j => j.kind },
          { key: 'target', label: 'Target', render: j => (j.vm_id ? <Link to={`/compute/vms/${j.vm_id}`} onClick={e => e.stopPropagation()}>{j.vm_name}</Link> : '—'), value: j => j.vm_name ?? '' },
          { key: 'status', label: 'Status', render: j => <Status state={st(j)} />, value: j => j.status },
          { key: 'when', label: 'Started', render: j => ago(j.created_at), value: j => -Date.parse(j.created_at) },
          { key: 'log', label: 'Last message', render: j => <span className="muted">{(j.error ?? j.log.at(-1) ?? '').replace(/^\S+ /, '')}</span> },
        ]}
        emptyText="Nothing has happened yet"
      />
    </Page>
  );
}
