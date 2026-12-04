import { config as appConfig } from '../config.js';
import { query, tx } from '../db.js';
import { clientFor } from '../proxmox/registry.js';
import { Handler, JobKind, permanent } from './queue.js';
import { parseCidr } from '../lib/ipam.js';

type Disk = {
  gib: number; storageClassId: string | null; storage?: string; bus?: 'scsi' | 'virtio' | 'sata';
  cache?: string; discard?: boolean; ssd?: boolean; iothread?: boolean; backup?: boolean; mountPath?: string;
};
type Nic = { networkId: string; ip?: string; model?: string; mac?: string; firewall?: boolean; rateMBps?: number; mtu?: number };
type Options = {
  bios?: 'seabios' | 'ovmf'; machine?: 'i440fx' | 'q35'; ostype?: string; agent?: boolean; sockets?: number; balloonMiB?: number;
  cpuLimit?: number; onboot?: boolean; protection?: boolean; unprivileged?: boolean; nesting?: boolean; swapMiB?: number; tags?: string;
};

/** Builds a Proxmox VM netX value. SDN vnets appear as bridges named after the vnet. */
function nicValue(net: any, nic: Nic = { networkId: net.id }) {
  const bridge = net.kind === 'bridge' ? net.bridge : net.vnet;
  return [
    nic.mac ? `${nic.model ?? 'virtio'}=${nic.mac}` : (nic.model ?? 'virtio'), `bridge=${bridge}`,
    net.kind === 'bridge' && net.tag ? `tag=${net.tag}` : '', `firewall=${nic.firewall === false ? 0 : 1}`,
    nic.rateMBps ? `rate=${nic.rateMBps}` : '', nic.mtu ? `mtu=${nic.mtu}` : '',
  ].filter(Boolean).join(',');
}

/** Disk options shared by every VM disk line. */
function qemuDiskOpts(d: Disk) {
  const bus = d.bus ?? 'scsi';
  return [
    d.discard !== false ? 'discard=on' : '', d.ssd !== false && bus !== 'virtio' ? 'ssd=1' : '',
    d.iothread !== false && bus !== 'sata' ? 'iothread=1' : '', d.cache && d.cache !== 'none' ? `cache=${d.cache}` : '',
    d.backup === false ? 'backup=0' : '',
  ].filter(Boolean);
}

async function vmRow(id: string) {
  const { rows: [vm] } = await query(
    `SELECT v.*, n.name AS node, t.pve_pool FROM vms v
       LEFT JOIN nodes n ON n.id = v.node_id JOIN tenants t ON t.id = v.tenant_id WHERE v.id = $1`, [id]);
  if (!vm) throw permanent(`vm ${id} not found`);
  return vm;
}

/** Picks the Proxmox storage for one disk on the VM's node: the disk's own storage, or the best one of its policy. */
async function pickStorage(vm: any, d: Disk, content: 'images' | 'rootdir' = 'images'): Promise<string> {
  const { rows } = await query(
    `SELECT s.name FROM storages s
      WHERE s.cluster_id = $1 AND $2 = ANY(s.nodes) AND $5 = ANY(s.content)
        AND ($4::text IS NULL OR s.name = $4)
        AND ($4::text IS NOT NULL OR $3::uuid IS NULL OR s.id = ANY(COALESCE((SELECT storage_ids FROM storage_classes WHERE id = $3), '{}'::uuid[])))
      ORDER BY s.shared DESC, (s.total_gib - s.used_gib) DESC LIMIT 1`,
    [vm.cluster_id, vm.node, d.storageClassId, d.storage ?? null, content]);
  if (!rows[0]) throw permanent(`no ${content === 'rootdir' ? 'container' : 'disk'} storage ${d.storage ?? 'for the storage policy'} on ${vm.node}`);
  return rows[0].name;
}

/**
 * Gives the guest the lowest free id from VMID_START up. One claim at a time per cluster, so guests
 * created together never get the same id. Ids we gave out before count as taken even if Proxmox lost the guest.
 */
async function claimVmid(vm: any, pve: Awaited<ReturnType<typeof clientFor>>) {
  return tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`vmid:${vm.cluster_id}`]);
    const { rows } = await c.query<{ vmid: number }>('SELECT vmid FROM vms WHERE cluster_id = $1 AND vmid IS NOT NULL', [vm.cluster_id]);
    const vmid = await pve.nextVmid(appConfig.vmidStart, rows.map(r => r.vmid));
    await c.query('UPDATE vms SET vmid = $2 WHERE id = $1', [vm.id, vmid]);
    return vmid;
  });
}

/** Pulls the guest's disks out of the row; rows from before multi-disk support have one disk. */
function disksOf(vm: any): Disk[] {
  const d = vm.disks as Disk[];
  return d?.length ? d : [{ gib: vm.disk_gib, storageClassId: vm.storage_class }];
}

const createVm: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  if (vm.kind === 'lxc') return createContainer(vm, log);
  const pve = await clientFor(vm.cluster_id);
  const spec = vm.spec as {
    source: { type: 'iso'; iso: string } | { type: 'template'; node: string; vmid: number } | { type: 'blank' };
    cloudInit?: { user?: string; password?: string; sshKeys?: string; nameserver?: string; searchdomain?: string };
    nics: Nic[];
    start?: boolean;
  };
  const o = (vm.options ?? {}) as Options;
  const disks = disksOf(vm);
  await query(`UPDATE vms SET state = 'provisioning' WHERE id = $1`, [vm.id]);
  const stores: string[] = [];
  for (const d of disks) stores.push(await pickStorage(vm, d));
  const vmid = vm.vmid ?? (await claimVmid(vm, pve));
  await log(`placing ${vm.name} as ${vmid} on ${vm.node}, ${disks.length} disk(s) on ${[...new Set(stores)].join(', ')}`);

  const nets = await Promise.all(spec.nics.map(async (n, i) => {
    const { rows: [net] } = await query('SELECT * FROM networks WHERE id = $1', [n.networkId]);
    if (!net) throw permanent(`network ${n.networkId} not found`);
    return { i, net, nic: n };
  }));
  const sockets = o.sockets && vm.vcpu % o.sockets === 0 ? o.sockets : 1;
  const isWin = spec.source.type === 'iso' && /win/i.test(spec.source.iso);
  const config: Record<string, unknown> = {
    name: vm.name, cores: vm.vcpu / sockets, sockets, memory: vm.mem_mib, cpu: vm.cpu_model,
    agent: o.agent === false ? 0 : 1, scsihw: 'virtio-scsi-single', ostype: o.ostype ?? (isWin ? 'win11' : 'l26'),
    bios: o.bios, machine: o.machine, balloon: o.balloonMiB, cpulimit: o.cpuLimit || undefined,
    onboot: o.onboot ? 1 : undefined, protection: o.protection ? 1 : undefined, tags: o.tags || undefined,
  };
  for (const { i, net, nic } of nets) {
    config[`net${i}`] = nicValue(net, nic);
    // IP settings reach the guest through cloud-init; ISO and empty-disk installs set their own.
    if (net.cidr && (spec.source.type === 'template' || spec.cloudInit)) {
      config[`ipconfig${i}`] = nic.ip ? `ip=${nic.ip}/${parseCidr(net.cidr).prefix}${net.gateway && i === 0 ? `,gw=${net.gateway}` : ''}` : 'ip=dhcp';
    }
  }
  const ci = spec.cloudInit;
  if (ci?.user) config.ciuser = ci.user;
  if (ci?.password) config.cipassword = ci.password;
  // Proxmox expects sshkeys URL-encoded inside the form value.
  if (ci?.sshKeys) config.sshkeys = encodeURIComponent(ci.sshKeys).replace(/'/g, '%27');
  if (ci?.nameserver) config.nameserver = ci.nameserver;
  if (ci?.searchdomain) config.searchdomain = ci.searchdomain;
  for (const k of Object.keys(config)) if (config[k] === undefined) delete config[k];

  // Disk slots: scsi0, scsi1, virtio0, sata0 ... numbered per bus.
  const used: Record<string, number> = {};
  const slot = (bus: string) => `${bus}${(used[bus] = (used[bus] ?? -1) + 1)}`;

  if (spec.source.type === 'template') {
    const upid = await pve.post(`/nodes/${spec.source.node}/qemu/${spec.source.vmid}/clone`, {
      newid: vmid, name: vm.name, target: vm.node, full: 1, storage: stores[0], pool: vm.pve_pool,
    });
    await log('cloning template');
    await pve.waitTask(spec.source.node, upid);
    // The template's boot disk becomes disk 1: keep its volume, apply our options, grow it.
    const cur = await pve.get<Record<string, any>>(`/nodes/${vm.node}/qemu/${vmid}/config`);
    const bootKey = String(cur.boot ?? '').match(/order=([a-z]+\d+)/)?.[1]
      ?? Object.keys(cur).find(k => /^(scsi|virtio|sata|ide)\d+$/.test(k) && !/media=cdrom|cloudinit/.test(String(cur[k])));
    for (const k of Object.keys(cur)) { const m = k.match(/^(scsi|virtio|sata|ide)(\d+)$/); if (m) used[m[1]] = Math.max(used[m[1]] ?? -1, Number(m[2])); }
    if (bootKey) {
      const volid = String(cur[bootKey]).split(',')[0];
      config[bootKey] = [volid, ...qemuDiskOpts(disks[0])].join(',');
    }
    disks.slice(1).forEach((d, j) => { config[slot(d.bus ?? 'scsi')] = [`${stores[j + 1]}:${d.gib}`, ...qemuDiskOpts(d)].join(','); });
    if (o.bios === 'ovmf' && !cur.efidisk0) config.efidisk0 = `${stores[0]}:1,efitype=4m,pre-enrolled-keys=0`;
    await pve.post(`/nodes/${vm.node}/qemu/${vmid}/config`, config);
    if (bootKey) await pve.put(`/nodes/${vm.node}/qemu/${vmid}/resize`, { disk: bootKey, size: `${disks[0].gib}G` }).catch(e => log(`resize skipped: ${e.message}`));
  } else {
    const diskCfg: Record<string, string> = {};
    let boot = '';
    disks.forEach((d, j) => {
      const k = slot(d.bus ?? 'scsi');
      if (j === 0) boot = k;
      diskCfg[k] = [`${stores[j]}:${d.gib}`, ...qemuDiskOpts(d)].join(',');
    });
    const upid = await pve.post(`/nodes/${vm.node}/qemu`, {
      vmid, pool: vm.pve_pool, ...config, ...diskCfg,
      efidisk0: o.bios === 'ovmf' ? `${stores[0]}:1,efitype=4m,pre-enrolled-keys=${isWin ? 1 : 0}` : undefined,
      ide0: ci ? `${stores[0]}:cloudinit` : undefined,
      ide2: spec.source.type === 'iso' ? `${spec.source.iso},media=cdrom` : undefined,
      boot: spec.source.type === 'iso' ? `order=${boot};ide2` : `order=${boot}`,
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

/** Creates an LXC container from a container template, with a root disk and optional mount points. */
async function createContainer(vm: any, log: (l: string) => Promise<void>) {
  const pve = await clientFor(vm.cluster_id);
  const spec = vm.spec as { source: { type: 'vztmpl'; volid: string }; cloudInit?: { password?: string; sshKeys?: string; nameserver?: string; searchdomain?: string }; nics: Nic[]; start?: boolean };
  const o = (vm.options ?? {}) as Options;
  const disks = disksOf(vm);
  await query(`UPDATE vms SET state = 'provisioning' WHERE id = $1`, [vm.id]);
  const stores: string[] = [];
  for (const d of disks) stores.push(await pickStorage(vm, d, 'rootdir'));
  const vmid = vm.vmid ?? (await claimVmid(vm, pve));
  await log(`placing container ${vm.name} as ${vmid} on ${vm.node}`);

  const mountOpts = (d: Disk) => [d.discard !== false ? 'mountoptions=discard;noatime' : '', d.backup === false ? 'backup=0' : ''].filter(Boolean);
  const cfg: Record<string, unknown> = {
    vmid, hostname: vm.name, ostemplate: spec.source.volid, pool: vm.pve_pool,
    cores: vm.vcpu, memory: vm.mem_mib, swap: o.swapMiB ?? 512, cpulimit: o.cpuLimit || undefined,
    unprivileged: o.unprivileged === false ? 0 : 1, features: o.nesting === false ? undefined : 'nesting=1',
    onboot: o.onboot ? 1 : undefined, protection: o.protection ? 1 : undefined, tags: o.tags || undefined,
    rootfs: [`${stores[0]}:${disks[0].gib}`, ...mountOpts(disks[0])].join(','),
    password: spec.cloudInit?.password, 'ssh-public-keys': spec.cloudInit?.sshKeys,
    nameserver: spec.cloudInit?.nameserver, searchdomain: spec.cloudInit?.searchdomain,
  };
  disks.slice(1).forEach((d, j) => {
    cfg[`mp${j}`] = [`${stores[j + 1]}:${d.gib}`, `mp=${d.mountPath ?? `/mnt/data${j + 1}`}`, ...mountOpts(d)].join(',');
  });
  for (const [i, n] of spec.nics.entries()) {
    const { rows: [net] } = await query('SELECT * FROM networks WHERE id = $1', [n.networkId]);
    if (!net) throw permanent(`network ${n.networkId} not found`);
    const ip = n.ip ? `ip=${n.ip}/${parseCidr(net.cidr).prefix}` : net.cidr ? 'ip=dhcp' : '';
    cfg[`net${i}`] = [
      `name=eth${i}`, `bridge=${net.kind === 'bridge' ? net.bridge : net.vnet}`, net.kind === 'bridge' && net.tag ? `tag=${net.tag}` : '',
      n.mac ? `hwaddr=${n.mac}` : '', ip, n.ip && net.gateway && i === 0 ? `gw=${net.gateway}` : '',
      `firewall=${n.firewall === false ? 0 : 1}`, n.rateMBps ? `rate=${n.rateMBps}` : '', n.mtu ? `mtu=${n.mtu}` : '',
    ].filter(Boolean).join(',');
  }
  for (const k of Object.keys(cfg)) if (cfg[k] === undefined) delete cfg[k];
  await log('creating container');
  await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/lxc`, cfg));
  if (spec.start !== false) {
    await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/lxc/${vmid}/status/start`));
    await log('started');
  }
  await query(`UPDATE vms SET state = $2 WHERE id = $1`, [vm.id, spec.start === false ? 'stopped' : 'running']);
}

const power: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  const pve = await clientFor(vm.cluster_id);
  const action = job.payload.action as 'start' | 'stop' | 'shutdown' | 'reboot' | 'reset' | 'suspend' | 'resume';
  if (vm.kind === 'lxc' && action === 'reset') throw permanent('containers have no reset; use reboot');
  await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/status/${action}`));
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
  const status = await pve.get(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/status/current`);
  const online = status.status === 'running';
  await query(`UPDATE vms SET state = 'migrating' WHERE id = $1`, [vm.id]);
  // Containers can't move live: Proxmox stops them, moves them and starts them again (a short restart).
  await log(`moving ${vm.name} ${vm.node} -> ${target.name} (${!online ? 'offline' : vm.kind === 'lxc' ? 'restart' : 'live'})`);
  const upid = await pve.post(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/migrate`, vm.kind === 'lxc'
    ? { target: target.name, restart: online ? 1 : 0 }
    : { target: target.name, online: online ? 1 : 0, 'with-local-disks': 1 });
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
  if (Object.keys(cfg).length) await pve.put(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/config`, cfg);
  let bootDisk = 'rootfs';
  if (vm.kind === 'qemu') {
    const cur = await pve.get<Record<string, any>>(`/nodes/${vm.node}/qemu/${vm.vmid}/config`).catch(() => ({} as Record<string, any>));
    bootDisk = String(cur.boot ?? '').match(/order=([a-z]+\d+)/)?.[1] ?? 'scsi0';
  }
  if (diskGiB) {
    await pve.put(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/resize`, { disk: bootDisk, size: `${diskGiB}G` });
    const disks = disksOf(vm);
    disks[0] = { ...disks[0], gib: diskGiB };
    await query('UPDATE vms SET disks = $2, disk_gib = $3 WHERE id = $1', [vm.id, JSON.stringify(disks), disks.reduce((a, d) => a + d.gib, 0)]);
  }
  await query('UPDATE vms SET vcpu = COALESCE($2, vcpu), mem_mib = COALESCE($3, mem_mib) WHERE id = $1', [vm.id, vcpu ?? null, memMiB ?? null]);
  await log('config updated (CPU/RAM changes apply at next reboot unless hot-plug is enabled)');
};

const remove: Handler = async (job, log) => {
  const vm = await vmRow(job.vm_id!);
  if (vm.vmid && vm.node) {
    const pve = await clientFor(vm.cluster_id);
    const st = await pve.get(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/status/current`).catch(() => null);
    if (st?.status === 'running') await pve.waitTask(vm.node, await pve.post(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}/status/stop`));
    if (st) await pve.waitTask(vm.node, await pve.del(`/nodes/${vm.node}/${vm.kind}/${vm.vmid}`, { purge: 1, 'destroy-unreferenced-disks': 1 }));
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
