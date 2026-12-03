import { config as appConfig } from '../config.js';
import { query } from '../db.js';
import { clientFor } from '../proxmox/registry.js';
import { Handler, JobKind, permanent } from './queue.js';
import { parseCidr } from '../lib/ipam.js';

/** Builds a Proxmox netX value for one of our networks. SDN vnets appear as bridges named after the vnet. */
function nicValue(net: any, model = 'virtio') {
  const bridge = net.kind === 'bridge' ? net.bridge : net.vnet;
  return `${model},bridge=${bridge}${net.kind === 'bridge' && net.tag ? `,tag=${net.tag}` : ''},firewall=1`;
}

async function vmRow(id: string) {
  const { rows: [vm] } = await query(
    `SELECT v.*, n.name AS node, t.pve_pool FROM vms v
       LEFT JOIN nodes n ON n.id = v.node_id JOIN tenants t ON t.id = v.tenant_id WHERE v.id = $1`, [id]);
  if (!vm) throw permanent(`vm ${id} not found`);
  return vm;
}

/** Picks the Proxmox storage for a VM disk on a node: from its class, shared storage first. */
async function pickStorage(vm: any): Promise<string> {
  const { rows } = await query(
    `SELECT s.name FROM storages s
      WHERE s.cluster_id = $1 AND $2 = ANY(s.nodes) AND 'images' = ANY(s.content)
        AND ($3::uuid IS NULL OR s.id = ANY(COALESCE((SELECT storage_ids FROM storage_classes WHERE id = $3), '{}'::uuid[])))
      ORDER BY s.shared DESC, (s.total_gib - s.used_gib) DESC LIMIT 1`,
    [vm.cluster_id, vm.node, vm.storage_class]);
  if (!rows[0]) throw permanent(`no storage for class on ${vm.node}`);
  return rows[0].name;
}

const createVm: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  const pve = await clientFor(vm.cluster_id);
  const spec = vm.spec as {
    source: { type: 'iso'; iso: string } | { type: 'template'; node: string; vmid: number } | { type: 'blank' };
    cloudInit?: { user?: string; password?: string; sshKeys?: string; nameserver?: string };
    nics: { networkId: string; ip?: string }[];
    start?: boolean;
  };
  await query(`UPDATE vms SET state = 'provisioning' WHERE id = $1`, [vm.id]);
  const storage = await pickStorage(vm);
  const vmid = vm.vmid ?? (await pve.nextVmid(appConfig.vmidStart));
  await query('UPDATE vms SET vmid = $2 WHERE id = $1', [vm.id, vmid]);
  await log(`placing ${vm.name} as ${vmid} on ${vm.node}, disk on ${storage}`);

  const nets = await Promise.all(spec.nics.map(async (n, i) => {
    const { rows: [net] } = await query('SELECT * FROM networks WHERE id = $1', [n.networkId]);
    if (!net) throw permanent(`network ${n.networkId} not found`);
    return { i, net, ip: n.ip };
  }));
  const config: Record<string, unknown> = {
    name: vm.name, cores: vm.vcpu, sockets: 1, memory: vm.mem_mib, cpu: vm.cpu_model,
    agent: 1, scsihw: 'virtio-scsi-single', ostype: 'l26',
  };
  for (const { i, net, ip } of nets) {
    config[`net${i}`] = nicValue(net);
    if (net.cidr) {
      config[`ipconfig${i}`] = ip ? `ip=${ip}/${parseCidr(net.cidr).prefix}${net.gateway && i === 0 ? `,gw=${net.gateway}` : ''}` : 'ip=dhcp';
    }
  }
  if (spec.cloudInit?.user) config.ciuser = spec.cloudInit.user;
  if (spec.cloudInit?.password) config.cipassword = spec.cloudInit.password;
  // Proxmox expects sshkeys URL-encoded inside the form value.
  if (spec.cloudInit?.sshKeys) config.sshkeys = encodeURIComponent(spec.cloudInit.sshKeys).replace(/'/g, '%27');
  if (spec.cloudInit?.nameserver) config.nameserver = spec.cloudInit.nameserver;

  if (spec.source.type === 'template') {
    const upid = await pve.post(`/nodes/${spec.source.node}/qemu/${spec.source.vmid}/clone`, {
      newid: vmid, name: vm.name, target: vm.node, full: 1, storage, pool: vm.pve_pool,
    });
    await log('cloning template');
    await pve.waitTask(spec.source.node, upid);
    await pve.post(`/nodes/${vm.node}/qemu/${vmid}/config`, config);
    await pve.put(`/nodes/${vm.node}/qemu/${vmid}/resize`, { disk: 'scsi0', size: `${vm.disk_gib}G` }).catch(e => log(`resize skipped: ${e.message}`));
  } else {
    const upid = await pve.post(`/nodes/${vm.node}/qemu`, {
      vmid, pool: vm.pve_pool, ...config,
      scsi0: `${storage}:${vm.disk_gib},iothread=1,discard=on`,
      ide0: spec.cloudInit ? `${storage}:cloudinit` : undefined,
      ide2: spec.source.type === 'iso' ? `${spec.source.iso},media=cdrom` : undefined,
      boot: spec.source.type === 'iso' ? 'order=scsi0;ide2' : 'order=scsi0',
    });
    await log('creating VM');
    await pve.waitTask(vm.node, upid);
  }
  if (spec.start !== false) {
    await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/qemu/${vmid}/status/start`));
    await log('started');
  }
  await query(`UPDATE vms SET state = $2 WHERE id = $1`, [vm.id, spec.start === false ? 'stopped' : 'running']);
};

const power: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  const pve = await clientFor(vm.cluster_id);
  const action = job.payload.action as 'start' | 'stop' | 'shutdown' | 'reboot' | 'reset' | 'suspend' | 'resume';
  await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/qemu/${vm.vmid}/status/${action}`));
  await log(`${action} done`);
  const state = { start: 'running', resume: 'running', reboot: 'running', reset: 'running', stop: 'stopped', shutdown: 'stopped', suspend: 'stopped' }[action];
  await query('UPDATE vms SET state = $2 WHERE id = $1', [vm.id, state]);
};

/** Live migration. Running VMs move online; local disks are mirrored to the target when needed. */
const migrate: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  const pve = await clientFor(vm.cluster_id);
  const { rows: [target] } = await query('SELECT id, name FROM nodes WHERE id = $1', [job.payload.targetNodeId]);
  if (!target) throw permanent('target node not found');
  if (target.name === vm.node) return log('already on target');
  const status = await pve.get(`/nodes/${vm.node}/qemu/${vm.vmid}/status/current`);
  const online = status.status === 'running';
  await query(`UPDATE vms SET state = 'migrating' WHERE id = $1`, [vm.id]);
  await log(`moving ${vm.name} ${vm.node} -> ${target.name} (${online ? 'live' : 'offline'})`);
  const upid = await pve.post(`/nodes/${vm.node}/qemu/${vm.vmid}/migrate`, {
    target: target.name, online: online ? 1 : 0, 'with-local-disks': 1,
  });
  await pve.waitTask(vm.node, upid, 6 * 3600_000);
  await query(`UPDATE vms SET node_id = $2, state = $3 WHERE id = $1`, [vm.id, target.id, online ? 'running' : 'stopped']);
  await log('migration done');
};

const update: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  const pve = await clientFor(vm.cluster_id);
  const { vcpu, memMiB, diskGiB } = job.payload as { vcpu?: number; memMiB?: number; diskGiB?: number };
  const cfg: Record<string, unknown> = {};
  if (vcpu) cfg.cores = vcpu;
  if (memMiB) cfg.memory = memMiB;
  if (Object.keys(cfg).length) await pve.post(`/nodes/${vm.node}/qemu/${vm.vmid}/config`, cfg);
  if (diskGiB) await pve.put(`/nodes/${vm.node}/qemu/${vm.vmid}/resize`, { disk: 'scsi0', size: `${diskGiB}G` });
  await query('UPDATE vms SET vcpu = COALESCE($2, vcpu), mem_mib = COALESCE($3, mem_mib), disk_gib = COALESCE($4, disk_gib) WHERE id = $1',
    [vm.id, vcpu ?? null, memMiB ?? null, diskGiB ?? null]);
  await log('config updated (CPU/RAM changes apply at next reboot unless hot-plug is enabled)');
};

const remove: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  if (vm.vmid && vm.node) {
    const pve = await clientFor(vm.cluster_id);
    const st = await pve.get(`/nodes/${vm.node}/qemu/${vm.vmid}/status/current`).catch(() => null);
    if (st?.status === 'running') await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/qemu/${vm.vmid}/status/stop`));
    if (st) await pve.waitTask(vm.node, await pve.del(`/nodes/${vm.node}/qemu/${vm.vmid}`, { purge: 1, 'destroy-unreferenced-disks': 1 }));
  }
  await query(`UPDATE vms SET state = 'deleted', node_id = NULL WHERE id = $1`, [vm.id]);
  await query('DELETE FROM ip_allocations WHERE vm_id = $1', [vm.id]);
  await log('deleted');
};

const ZONE = 'ppool';

/** Makes sure the cluster has our VXLAN zone, with every node as a peer. */
async function ensureZone(clusterId: string, log: (l: string) => Promise<void>) {
  const pve = await clientFor(clusterId);
  const { rows } = await query<{ ip: string }>('SELECT ip FROM nodes WHERE cluster_id = $1 AND ip IS NOT NULL ORDER BY name', [clusterId]);
  let peers = rows.map(r => r.ip).join(',');
  if (!peers) {
    // A standalone node may not report its IP in /cluster/status: fall back to the API address.
    const { rows: [c] } = await query<{ api_url: string }>('SELECT api_url FROM clusters WHERE id = $1', [clusterId]);
    peers = new URL(c.api_url).hostname;
  }
  const zones = await pve.get<any[]>('/cluster/sdn/zones');
  const { rows: [c] } = await query<{ vxlan_zone: string | null }>('SELECT vxlan_zone FROM clusters WHERE id = $1', [clusterId]);
  if (zones.some(z => z.zone === ZONE) && c.vxlan_zone !== ZONE) {
    throw permanent(`an SDN zone named "${ZONE}" already exists and was not made by ProxMAXX; rename it in Proxmox (Datacenter > SDN > Zones) and retry`);
  }
  if (zones.some(z => z.zone === ZONE)) {
    await pve.put(`/cluster/sdn/zones/${ZONE}`, { peers });
  } else {
    await pve.post('/cluster/sdn/zones', { zone: ZONE, type: 'vxlan', peers, mtu: 1450 });
    await log(`created SDN zone ${ZONE}`);
  }
  await query('UPDATE clusters SET vxlan_zone = $2 WHERE id = $1', [clusterId, ZONE]);
}

/**
 * Applying SDN (PUT /cluster/sdn) applies every pending SDN edit in the cluster, not only ours.
 * If someone has unapplied SDN changes of their own in Proxmox, stop instead of applying them for them.
 */
async function refuseForeignPendingSdn(pve: Awaited<ReturnType<typeof clientFor>>, ours?: string) {
  const [zones, vnets] = await Promise.all([
    pve.get<any[]>('/cluster/sdn/zones', { pending: 1 }), pve.get<any[]>('/cluster/sdn/vnets', { pending: 1 }),
  ]);
  const pending = [...zones.filter(z => z.state && z.zone !== ZONE).map(z => `zone ${z.zone}`),
    ...vnets.filter(v => v.state && v.vnet !== ours).map(v => `vnet ${v.vnet}`)];
  if (pending.length) {
    throw new Error(`Proxmox has unapplied SDN changes that ProxMAXX did not make (${pending.join(', ')}). Apply or revert them in Datacenter > SDN, then retry`);
  }
}

const createNetwork: Handler = async (job, log) => {
  const { rows: [net] } = await query('SELECT * FROM networks WHERE id = $1', [job.payload.networkId]);
  if (!net) throw permanent('network not found');
  if (net.kind === 'bridge') return log(`uses existing bridge ${net.bridge}, nothing to create`);
  const pve = await clientFor(net.cluster_id);
  await refuseForeignPendingSdn(pve);
  if (net.kind === 'vxlan') await ensureZone(net.cluster_id, log);
  // VLAN networks use an operator-made SDN VLAN zone named in the payload.
  const zone = net.kind === 'vxlan' ? ZONE : job.payload.zone;
  await pve.post('/cluster/sdn/vnets', { vnet: net.vnet, zone, tag: net.tag, alias: net.name.slice(0, 256) });
  if (net.cidr) await pve.post(`/cluster/sdn/vnets/${net.vnet}/subnets`, { subnet: net.cidr, type: 'subnet', gateway: net.gateway ?? undefined });
  await pve.put('/cluster/sdn');
  await log(`created vnet ${net.vnet} in ${zone} and applied SDN`);
};

const deleteNetwork: Handler = async (job, log) => {
  const { clusterId, vnet } = job.payload;
  if (!vnet) return;
  const pve = await clientFor(clusterId);
  await refuseForeignPendingSdn(pve, vnet);
  await pve.del(`/cluster/sdn/vnets/${vnet}`);
  await pve.put('/cluster/sdn');
  await log(`removed vnet ${vnet}`);
};

const createTenant: Handler = async (job, log) => {
  const { rows: [t] } = await query('SELECT * FROM tenants WHERE id = $1', [job.tenant_id]);
  const { rows: clusters } = await query('SELECT id FROM clusters');
  for (const c of clusters) {
    const pve = await clientFor(c.id);
    await pve.post('/pools', { poolid: t.pve_pool, comment: `proxpool tenant ${t.name}` }).catch(e => {
      if (!String(e.message).includes('already exists')) throw e;
    });
  }
  await log(`resource pool ${t.pve_pool} ready on ${clusters.length} cluster(s)`);
};

export const handlers: Record<JobKind, Handler> = {
  'vm.create': async (j, l) => createVm(j, l).catch(e => { throw permanent(e.message); }),
  'vm.power': power,
  'vm.migrate': migrate,
  'vm.update': update,
  'vm.delete': remove,
  'network.create': createNetwork,
  'network.delete': deleteNetwork,
  'tenant.create': createTenant,
};
