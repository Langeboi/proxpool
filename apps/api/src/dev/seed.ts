/**
 * Fills a fresh install with demo data through the API (run the mock Proxmox first):
 *   npm run mock-pve -w @proxpool/api   # terminal 1
 *   npm run dev:api                      # terminal 2
 *   npm run seed -w @proxpool/api        # terminal 3
 */
const base = process.env.API ?? 'http://localhost:8080/api';
let token = '';
async function call(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
}

token = (await call('/auth/login', { user: process.env.ADMIN_USER ?? 'admin', password: process.env.ADMIN_PASSWORD ?? 'test' })).token;
const cluster = await call('/clusters', { name: 'dc1', apiUrl: 'http://localhost:8006', tokenId: 'proxpool@pve!control', tokenSecret: 'demo' });
const storages: any[] = await call('/storages');
const id = (n: string) => storages.find(s => s.name === n).id;
const fast = await call('/storage-classes', { name: 'NVMe replica', description: 'Ceph RBD, 3 copies', storageIds: [id('ceph-ssd')] });
await call('/storage-classes', { name: 'Local NVMe', description: 'ZFS on each node', storageIds: [id('local-zfs')] });

const wan = await call('/networks', { clusterId: cluster.id, tenantId: null, name: 'Internet_WAN', kind: 'bridge', bridge: 'vmbr1', cidr: '185.40.12.0/26', gateway: '185.40.12.1', dns: ['1.1.1.1'] });
const tenants = [
  { name: 'Nordic Retail', quotaVcpu: 64, quotaMemMiB: 196608, quotaDiskGiB: 4000, cidr: '10.220.21.0/24' },
  { name: 'Acme Hosting', quotaVcpu: 32, quotaMemMiB: 65536, quotaDiskGiB: 2000, cidr: '10.16.64.0/24' },
  { name: 'Bluefjord Labs', quotaVcpu: 16, quotaMemMiB: 32768, quotaDiskGiB: 500, cidr: '172.25.0.0/24' },
];
const made: any[] = [];
for (const t of tenants) {
  const tn = await call('/tenants', { name: t.name, quotaVcpu: t.quotaVcpu, quotaMemMiB: t.quotaMemMiB, quotaDiskGiB: t.quotaDiskGiB });
  const gw = t.cidr.replace(/0\/24$/, '1');
  const lan = await call('/networks', { clusterId: cluster.id, tenantId: tn.id, name: `${t.name.split(' ')[0]}_LAN`, cidr: t.cidr, gateway: gw, dns: [gw], poolStart: t.cidr.replace(/0\/24$/, '100'), poolEnd: t.cidr.replace(/0\/24$/, '199') });
  made.push({ ...tn, lan });
}
await call(`/networks/${wan.id}/shares`, { tenantIds: made.map(t => t.id) });
const key = await call('/ssh-keys', { name: 'ops-laptop', publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDemoKeyOnlyForTheMockData ops@laptop', tenantId: null });

const tpl = { type: 'template', node: 'pve-c', vmid: 9000 };
const vms: [number, string, number, number, number, boolean?][] = [
  [0, 'DCSRV01', 4, 8, 60], [0, 'FILSRV01', 4, 8, 900], [0, 'SQLSRV01', 8, 32, 160], [0, 'RDSH01', 8, 48, 110], [0, 'RDSH02', 8, 48, 110], [0, 'RDGW01', 4, 8, 70, true],
  [1, 'web-01', 2, 4, 40, true], [1, 'web-02', 2, 4, 40, true], [1, 'db-01', 6, 16, 200],
  [2, 'gitlab', 4, 16, 250], [2, 'runner-01', 2, 4, 60],
];
for (const [t, name, vcpu, gib, disk, wanNic] of vms) {
  const tn = made[t];
  await call('/vms', {
    tenantId: tn.id, clusterId: cluster.id, name, vcpu, memMiB: gib * 1024, diskGiB: disk, storageClassId: fast.id, source: tpl,
    cloudInit: { user: 'admin' }, sshKeyIds: [key.id], nics: [{ networkId: tn.lan.id }, ...(wanNic ? [{ networkId: wan.id }] : [])],
  });
}
console.log(`seeded: 3 tenants, ${vms.length} VMs`);
