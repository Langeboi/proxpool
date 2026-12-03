import { useNavigate } from 'react-router-dom';
import { fmtGiB } from '../lib/api';
import { useApi } from '../lib/hooks';
import { scoped, useScope } from '../lib/scope';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/icons';
import { Page, Status } from '../components/ui';

/** Volumes are the VM disks. Each VM has a boot volume on the storage policy it was created with. */
export function Volumes() {
  const nav = useNavigate();
  const { tenantId } = useScope();
  const { data: vms } = useApi<any[]>(scoped('/vms', tenantId), 8000);
  const { data: classes } = useApi<any[]>('/storage-classes');
  const policy = (v: any) => classes?.find(c => c.id === v.storage_class)?.name ?? 'Default storage';
  return (
    <Page title="Volumes">
      <DataTable
        rows={vms}
        rowKey={v => v.id}
        icon={<Icon.drive size={22} />}
        onRowClick={v => nav(`/compute/vms/${v.id}`)}
        filters={[{ key: 'policy', label: 'Policy', options: (classes ?? []).map(c => ({ value: c.id, label: c.name })), match: (v, id) => v.storage_class === id }]}
        columns={[
          { key: 'name', label: 'Name', render: v => `${v.name}_boot`, value: v => v.name },
          { key: 'status', label: 'Status', render: v => <Status state={v.vmid ? 'in-use' : 'pending'} /> },
          { key: 'policy', label: 'Policy', render: policy, value: policy },
          { key: 'size', label: 'Size', render: v => fmtGiB(v.disk_gib), value: v => v.disk_gib },
          { key: 'type', label: 'Type', render: () => 'Disk' },
          { key: 'tenant', label: 'Tenant', render: v => v.tenant_name, value: v => v.tenant_name, hidden: !!tenantId },
          { key: 'vm', label: 'Attached to', render: v => <a href="#" onClick={e => { e.preventDefault(); e.stopPropagation(); nav(`/compute/vms/${v.id}`); }}>{v.name}</a>, value: v => v.name },
        ]}
        emptyText="No volumes yet. Volumes are created with virtual machines."
      />
    </Page>
  );
}
