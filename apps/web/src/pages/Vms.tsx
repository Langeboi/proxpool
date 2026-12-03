import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, fmtMiB, fmtGiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { scoped, useScope } from '../lib/scope';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { Page, Status, useToast } from '../components/ui';
import { CreateVm } from './CreateVm';

export function Vms() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const { tenantId } = useScope();
  const { data, reload } = useApi<any[]>(scoped('/vms', tenantId), 5000);
  const { toast, toastNode } = useToast();
  const act = async (vm: any, path: string, body: any = {}, method = 'POST', msg = 'Request sent') => {
    try { await api(`/vms/${vm.id}${path}`, { method, body }); toast(msg); reload(); } catch (e: any) { toast(e.message); }
  };
  const ips = (v: any) => (v.spec?.nics ?? []).map((n: any) => n.ip).filter(Boolean).join(', ') || '—';
  return (
    <Page title="Virtual machines">
      <DataTable
        rows={data}
        rowKey={v => v.id}
        icon={<Icon.cube size={22} />}
        onRowClick={v => nav(`/compute/vms/${v.id}`)}
        createLabel="Create virtual machine"
        onCreate={() => setParams({ new: '1' })}
        filters={[
          { key: 'state', label: 'Status', options: ['running', 'stopped', 'provisioning', 'migrating', 'error'].map(s => ({ value: s, label: s })), match: (v, s) => v.state === s },
          { key: 'node', label: 'Node', options: [...new Set((data ?? []).map(v => v.node_name).filter(Boolean))].map(n => ({ value: n, label: n })), match: (v, n) => v.node_name === n },
        ]}
        columns={[
          { key: 'name', label: 'Name', render: v => v.name, value: v => v.name },
          { key: 'status', label: 'Status', render: v => <Status state={v.state} />, value: v => v.state },
          { key: 'ip', label: 'IP address', render: ips, value: ips },
          { key: 'vcpu', label: 'vCPUs', render: v => v.vcpu, value: v => v.vcpu },
          { key: 'ram', label: 'RAM', render: v => fmtMiB(v.mem_mib), value: v => v.mem_mib },
          { key: 'storage', label: 'Storage', render: v => fmtGiB(v.disk_gib), value: v => v.disk_gib },
          { key: 'tenant', label: 'Tenant', render: v => v.tenant_name, value: v => v.tenant_name, hidden: !!tenantId },
          { key: 'node', label: 'Node', render: v => <span className="muted">{v.node_name ?? '—'}</span>, value: v => v.node_name ?? '' },
        ]}
        actions={[
          { label: 'Start', onClick: v => act(v, '/power', { action: 'start' }, 'POST', `Starting ${v.name}`), hidden: v => v.state !== 'stopped' },
          { label: 'Shut down', onClick: v => act(v, '/power', { action: 'shutdown' }, 'POST', `Shutting down ${v.name}`), hidden: v => v.state !== 'running' },
          { label: 'Reboot', onClick: v => act(v, '/power', { action: 'reboot' }, 'POST', `Rebooting ${v.name}`), hidden: v => v.state !== 'running' },
          { label: 'Open console', onClick: v => nav(`/compute/vms/${v.id}?tab=console`), hidden: v => v.state !== 'running' },
          { label: 'Move to another node', onClick: v => act(v, '/migrate', {}, 'POST', `Moving ${v.name}`), hidden: v => !v.vmid },
          { label: 'Delete', danger: true, onClick: v => confirm(`Delete ${v.name} and its disks?`) && act(v, '', {}, 'DELETE', `Deleting ${v.name}`) },
        ]}
        emptyText="No virtual machines yet"
      />
      {params.get('new') === '1' && <CreateVm onClose={() => setParams({})} onCreated={() => { setParams({}); reload(); toast('Virtual machine is being deployed'); }} />}
      {toastNode}
    </Page>
  );
}
