/**
 * A tiny in-memory imitation of the Proxmox VE API, enough to click through the
 * panel without hardware: `npm run mock-pve -w @proxpool/api`, then add a cluster
 * with API URL http://localhost:8006, any token id containing "!" and any secret.
 * Not a real hypervisor: VMs are records, and the console is not available.
 * MOCK_SINGLE=1 imitates one standalone node (no cluster, local storage only); MOCK_PORT sets the port.
 */
import { createServer } from 'node:http';

const GiB = 1024 ** 3;
const single = process.env.MOCK_SINGLE === '1';
const port = Number(process.env.MOCK_PORT ?? 8006);
const nodes: { node: string; maxcpu: number; maxmem: number; ip?: string }[] = single ? [
  { node: 'pve', maxcpu: 12, maxmem: 64 * GiB },
] : [
  { node: 'pve-a', maxcpu: 4, maxmem: 32 * GiB, ip: '10.0.0.11' },
  { node: 'pve-b', maxcpu: 16, maxmem: 128 * GiB, ip: '10.0.0.12' },
  { node: 'pve-c', maxcpu: 32, maxmem: 256 * GiB, ip: '10.0.0.13' },
];
const storages = single ? [
  { storage: 'local-lvm', plugintype: 'lvmthin', shared: 0, content: 'images,rootdir', maxdisk: 800 * GiB },
  { storage: 'tank', plugintype: 'zfspool', shared: 0, content: 'images,rootdir', maxdisk: 3600 * GiB },
  { storage: 'local', plugintype: 'dir', shared: 0, content: 'iso,vztmpl,backup', maxdisk: 100 * GiB },
] : [
  { storage: 'ceph-ssd', plugintype: 'rbd', shared: 1, content: 'images,rootdir', maxdisk: 8000 * GiB },
  { storage: 'cephfs', plugintype: 'cephfs', shared: 1, content: 'iso,vztmpl,backup', maxdisk: 2000 * GiB },
  { storage: 'local-zfs', plugintype: 'zfspool', shared: 0, content: 'images,rootdir', maxdisk: 900 * GiB },
];
const vms = new Map<number, { vmid: number; node: string; name: string; status: string; maxcpu: number; maxmem: number; template?: number; type?: 'qemu' | 'lxc' }>();
vms.set(9000, { vmid: 9000, node: single ? 'pve' : 'pve-c', name: 'ubuntu-24.04-cloud', status: 'stopped', maxcpu: 1, maxmem: GiB, template: 1 });
const zones: any[] = [], vnets: any[] = [];
if (single) {
  // A homelab node that already has guests and a hand-made SDN vnet, to show they are left alone.
  vms.set(100, { vmid: 100, node: 'pve', name: 'home-assistant', status: 'running', maxcpu: 2, maxmem: 4 * GiB });
  vms.set(101, { vmid: 101, node: 'pve', name: 'pihole', status: 'running', maxcpu: 1, maxmem: GiB });
  vms.set(102, { vmid: 102, node: 'pve', name: 'old-test', status: 'stopped', maxcpu: 4, maxmem: 8 * GiB });
  zones.push({ zone: 'home', type: 'vxlan', peers: '192.168.1.10' });
  vnets.push({ vnet: 'p7ps', zone: 'home', tag: 10000 });
}
let upidSeq = 0;
const upid = (node: string) => `UPID:${node}:${(++upidSeq).toString(16).padStart(8, '0')}:mock:`;

createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    const url = new URL(req.url!, 'http://x');
    const p = url.pathname.replace('/api2/json', '');
    const form = Object.fromEntries(new URLSearchParams(body));
    if (process.env.MOCK_LOG && req.method !== 'GET') console.log(req.method, p, JSON.stringify(form));
    const send = (data: unknown, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data })); };
    if (!req.headers.authorization?.startsWith('PVEAPIToken=')) return send(null, 401);
    const m = (re: RegExp) => p.match(re);
    let x: RegExpMatchArray | null;
    if (p === '/version') return send({ version: '9.1.0-mock', release: '9.1' });
    // A standalone node answers with only itself; the mock leaves out its ip to test the fallback.
    if (p === '/cluster/status') return send(nodes.map(n => ({ type: 'node', name: n.node, ip: n.ip, online: 1, local: single ? 1 : undefined })));
    if (p === '/cluster/nextid') {
      const want = url.searchParams.get('vmid');
      if (want) return vms.has(Number(want)) ? send(null, 400) : send(want);
      let id = 100; while (vms.has(id)) id++; return send(String(id));
    }
    if (p === '/cluster/resources') {
      const t = url.searchParams.get('type');
      const out: any[] = [];
      if (!t || t === 'node') out.push(...nodes.map(n => {
        const used = [...vms.values()].filter(v => v.node === n.node && v.status === 'running');
        return { type: 'node', node: n.node, status: 'online', maxcpu: n.maxcpu, maxmem: n.maxmem, cpu: Math.min(0.9, used.length * 0.03), mem: 2 * GiB + used.reduce((a, v) => a + 0.4 * v.maxmem, 0) };
      }));
      if (!t || t === 'storage') for (const n of nodes) for (const s of storages) {
        if (!s.shared && s.storage === 'local-zfs' && n.node === 'pve-a') continue;
        out.push({ type: 'storage', node: n.node, status: 'available', ...s, disk: 0.2 * s.maxdisk });
      }
      if (!t || t === 'vm') out.push(...[...vms.values()].map(v => ({ ...v, type: v.type ?? 'qemu', maxdisk: 32 * GiB })));
      return send(out);
    }
    if ((x = m(/^\/nodes\/([^/]+)\/tasks\/[^/]+\/status$/))) return send({ status: 'stopped', exitstatus: 'OK' });
    if ((x = m(/^\/nodes\/([^/]+)\/qemu$/)) && req.method === 'POST') {
      vms.set(Number(form.vmid), { vmid: Number(form.vmid), node: x[1], name: form.name, status: 'stopped', maxcpu: Number(form.cores), maxmem: Number(form.memory) * 1024 ** 2 });
      return send(upid(x[1]));
    }
    if ((x = m(/^\/nodes\/([^/]+)\/lxc$/)) && req.method === 'POST') {
      vms.set(Number(form.vmid), { vmid: Number(form.vmid), node: x[1], name: form.hostname, status: 'stopped', maxcpu: Number(form.cores), maxmem: Number(form.memory) * 1024 ** 2, type: 'lxc' });
      return send(upid(x[1]));
    }
    if ((x = m(/^\/nodes\/([^/]+)\/aplinfo$/))) return send(req.method === 'POST' ? upid(x[1]) : [
      { type: 'lxc', template: 'debian-13-standard_13.1-1_amd64.tar.zst', os: 'debian-13', section: 'system', headline: 'Debian 13 (standard)', version: '13.1-1' },
      { type: 'lxc', template: 'ubuntu-24.04-standard_24.04-2_amd64.tar.zst', os: 'ubuntu-24.04', section: 'system', headline: 'Ubuntu 24.04 (standard)', version: '24.04-2' },
      { type: 'lxc', template: 'alpine-3.22-default_20250617_amd64.tar.xz', os: 'alpine-3.22', section: 'system', headline: 'Alpine Linux 3.22', version: '3.22' },
      { type: 'lxc', template: 'rockylinux-9-default_20240912_amd64.tar.xz', os: 'rockylinux-9', section: 'system', headline: 'Rocky Linux 9', version: '9' },
    ]);
    if ((x = m(/^\/nodes\/([^/]+)\/qemu\/(\d+)\/clone$/))) {
      vms.set(Number(form.newid), { vmid: Number(form.newid), node: form.target ?? x[1], name: form.name, status: 'stopped', maxcpu: 1, maxmem: GiB });
      return send(upid(x[1]));
    }
    if ((x = m(/^\/nodes\/([^/]+)\/(qemu|lxc)\/(\d+)\/config$/))) {
      x.splice(2, 1);
      const v = vms.get(Number(x[2]));
      if (req.method === 'GET') return send({ boot: 'order=scsi0', scsi0: `local-lvm:vm-${x[2]}-disk-0,size=3584M`, ide2: 'local-lvm:cloudinit,media=cdrom' });
      if (v && form.cores) v.maxcpu = Number(form.cores);
      if (v && form.memory) v.maxmem = Number(form.memory) * 1024 ** 2;
      return send(null);
    }
    if ((x = m(/^\/nodes\/([^/]+)\/(?:qemu|lxc)\/(\d+)\/resize$/))) return send(null);
    if ((x = m(/^\/nodes\/([^/]+)\/(?:qemu|lxc)\/(\d+)\/status\/current$/))) return send({ status: vms.get(Number(x[2]))?.status ?? 'stopped' });
    if ((x = m(/^\/nodes\/([^/]+)\/(?:qemu|lxc)\/(\d+)\/status\/(\w+)$/))) {
      const v = vms.get(Number(x[2]));
      if (v) v.status = ['start', 'resume', 'reboot', 'reset'].includes(x[3]) ? 'running' : 'stopped';
      return send(upid(x[1]));
    }
    if ((x = m(/^\/nodes\/([^/]+)\/(?:qemu|lxc)\/(\d+)\/migrate$/))) {
      const v = vms.get(Number(x[2]));
      if (v) v.node = form.target;
      return send(upid(x[1]));
    }
    if ((x = m(/^\/nodes\/([^/]+)\/(?:qemu|lxc)\/(\d+)$/)) && req.method === 'DELETE') { vms.delete(Number(x[2])); return send(upid(x[1])); }
    if ((x = m(/^\/nodes\/([^/]+)\/storage\/([^/]+)\/content$/)) && url.searchParams.get('content') === 'vztmpl') return send([
      { volid: `${x[2]}:vztmpl/debian-13-standard_13.1-1_amd64.tar.zst`, size: 130 * 1024 ** 2 },
      { volid: `${x[2]}:vztmpl/alpine-3.22-default_20250617_amd64.tar.xz`, size: 3 * 1024 ** 2 },
    ]);
    if ((x = m(/^\/nodes\/([^/]+)\/storage\/([^/]+)\/content$/))) return send([
      { volid: `${x[2]}:iso/debian-13.1-amd64-netinst.iso`, size: 700 * 1024 ** 2 },
      { volid: `${x[2]}:iso/ubuntu-24.04.3-live-server-amd64.iso`, size: 3 * GiB },
    ]);
    if (p === '/cluster/sdn/zones') { if (req.method === 'POST') zones.push(form); return send(zones); }
    if (p.startsWith('/cluster/sdn/zones/')) return send(null);
    if (p === '/cluster/sdn/vnets') { if (req.method === 'POST') vnets.push(form); return send(vnets); }
    if (p.startsWith('/cluster/sdn')) return send(null);
    if (p === '/pools') return send(null);
    send(null, 501);
  });
}).listen(port, () => console.log(`mock Proxmox API on http://localhost:${port}${single ? ' (single standalone node)' : ''}`));
