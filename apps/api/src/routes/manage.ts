import { FastifyInstance } from 'fastify';
import { clientFor } from '../proxmox/registry.js';
import { z } from 'zod';
import { query, tx } from '../db.js';
import { enqueue } from '../jobs/queue.js';
import { nextFree } from '../lib/ipam.js';
import { explain, place } from '../scheduler/placement.js';
import { classStorages, loadPolicy, loadPool } from '../scheduler/pool.js';
import { applyPlan, currentPlan } from '../scheduler/service.js';

const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/** Management console: tenants, networks, VMs, jobs, pool overview and rebalancing. */
export async function manageRoutes(app: FastifyInstance) {
  // ---------- overview ----------
  app.get('/overview', async () => {
    const { rows: [pool] } = await query(`SELECT
        COALESCE(SUM(cpu_threads) FILTER (WHERE online), 0)::int AS cpu_threads,
        COALESCE(SUM(mem_total_mib) FILTER (WHERE online), 0)::bigint AS mem_total_mib,
        count(*) FILTER (WHERE online)::int AS nodes_online, count(*)::int AS nodes_total FROM nodes`);
    const { rows: [use] } = await query(`SELECT COALESCE(SUM(vcpu),0)::int AS vcpu, COALESCE(SUM(mem_mib),0)::bigint AS mem_mib,
        COALESCE(SUM(disk_gib),0)::bigint AS disk_gib, count(*)::int AS vms,
        count(*) FILTER (WHERE state = 'running')::int AS running FROM vms WHERE state <> 'deleted'`);
    const { rows: [disk] } = await query('SELECT COALESCE(SUM(total_gib),0)::bigint AS total, COALESCE(SUM(used_gib),0)::bigint AS used FROM storages');
    const { rows: [t] } = await query('SELECT count(*)::int AS tenants FROM tenants');
    const policy = await loadPolicy();
    return { pool, usage: use, disk, tenants: t.tenants, policy };
  });

  // ---------- tenants ----------
  const tenantBody = z.object({
    name: z.string().min(1).max(80), description: z.string().default(''),
    quotaVcpu: z.number().int().positive().nullable().optional(), quotaMemMiB: z.number().int().positive().nullable().optional(),
    quotaDiskGiB: z.number().int().positive().nullable().optional(), quotaVms: z.number().int().positive().nullable().optional(),
  });

  app.get('/tenants', async () => (await query(`SELECT t.*,
      (SELECT count(*) FROM vms v WHERE v.tenant_id = t.id AND v.state <> 'deleted')::int AS vm_count,
      (SELECT COALESCE(SUM(vcpu),0) FROM vms v WHERE v.tenant_id = t.id AND v.state <> 'deleted')::int AS vcpu_used,
      (SELECT COALESCE(SUM(mem_mib),0) FROM vms v WHERE v.tenant_id = t.id AND v.state <> 'deleted')::bigint AS mem_used_mib,
      (SELECT COALESCE(SUM(disk_gib),0) FROM vms v WHERE v.tenant_id = t.id AND v.state <> 'deleted')::bigint AS disk_used_gib,
      (SELECT count(*) FROM networks n WHERE n.tenant_id = t.id)::int AS network_count
      FROM tenants t ORDER BY name`)).rows);

  app.get<{ Params: { id: string } }>('/tenants/:id', async req => {
    const { rows: [t] } = await query('SELECT * FROM tenants WHERE id = $1', [req.params.id]);
    if (!t) throw httpError(404, 'tenant not found');
    return t;
  });

  app.post('/tenants', async (req, reply) => {
    const b = tenantBody.parse(req.body);
    const slug = slugify(b.name);
    const { rows: [t] } = await query(
      `INSERT INTO tenants (name, slug, description, quota_vcpu, quota_mem_mib, quota_disk_gib, quota_vms, pve_pool)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [b.name, slug, b.description, b.quotaVcpu ?? null, b.quotaMemMiB ?? null, b.quotaDiskGiB ?? null, b.quotaVms ?? null, `tenant-${slug}`]);
    await enqueue('tenant.create', {}, { tenantId: t.id });
    reply.code(201);
    return t;
  });

  app.patch<{ Params: { id: string } }>('/tenants/:id', async req => {
    const b = tenantBody.partial().parse(req.body);
    const { rows: [t] } = await query(
      `UPDATE tenants SET name = COALESCE($2, name), description = COALESCE($3, description),
         quota_vcpu = CASE WHEN $8 THEN $4 ELSE quota_vcpu END, quota_mem_mib = CASE WHEN $9 THEN $5 ELSE quota_mem_mib END,
         quota_disk_gib = CASE WHEN $10 THEN $6 ELSE quota_disk_gib END, quota_vms = CASE WHEN $11 THEN $7 ELSE quota_vms END
       WHERE id = $1 RETURNING *`,
      [req.params.id, b.name ?? null, b.description ?? null, b.quotaVcpu ?? null, b.quotaMemMiB ?? null, b.quotaDiskGiB ?? null, b.quotaVms ?? null,
        'quotaVcpu' in b, 'quotaMemMiB' in b, 'quotaDiskGiB' in b, 'quotaVms' in b]);
    return t;
  });

  app.delete<{ Params: { id: string } }>('/tenants/:id', async req => {
    const { rows: [n] } = await query(`SELECT count(*)::int AS c FROM vms WHERE tenant_id = $1 AND state <> 'deleted'`, [req.params.id]);
    if (n.c) throw httpError(409, 'delete the tenant VMs first');
    await query('DELETE FROM vms WHERE tenant_id = $1', [req.params.id]);
    await query('DELETE FROM tenants WHERE id = $1', [req.params.id]);
    return { ok: true };
  });

  // ---------- networks ----------
  app.get<{ Querystring: { tenantId?: string } }>('/networks', async req => {
    const t = req.query.tenantId;
    return (await query(`SELECT n.*, t.name AS tenant_name,
        (SELECT count(*) FROM ip_allocations a WHERE a.network_id = n.id)::int AS ips_used,
        ARRAY(SELECT tenant_id FROM network_shares s WHERE s.network_id = n.id) AS shared_with,
        ARRAY(SELECT host(x) FROM unnest(n.dns) x) AS dns, host(n.pool_start) AS pool_start, host(n.pool_end) AS pool_end,
        host(n.gateway) AS gateway, n.cidr::text AS cidr
      FROM networks n LEFT JOIN tenants t ON t.id = n.tenant_id
      WHERE $1::uuid IS NULL OR n.tenant_id = $1 OR n.id IN (SELECT network_id FROM network_shares WHERE tenant_id = $1)
      ORDER BY n.tenant_id NULLS FIRST, n.name`, [t ?? null])).rows;
  });

  app.post('/networks', async (req, reply) => {
    const b = z.object({
      clusterId: z.string().uuid(), tenantId: z.string().uuid().nullable(), name: z.string().min(1),
      kind: z.enum(['vxlan', 'vlan', 'bridge']).default('vxlan'),
      bridge: z.string().optional(), tag: z.number().int().optional(), zone: z.string().optional(),
      cidr: z.string().regex(/^\d+\.\d+\.\d+\.\d+\/\d+$/).optional(), gateway: z.string().optional(),
      dhcp: z.boolean().default(true), dns: z.array(z.string()).default([]),
      poolStart: z.string().optional(), poolEnd: z.string().optional(),
    }).parse(req.body);
    if (b.kind === 'bridge' && !b.bridge) throw httpError(400, 'bridge networks need a bridge name, e.g. vmbr1');
    if (b.kind === 'vlan' && (!b.zone || !b.tag)) throw httpError(400, 'VLAN networks need an SDN VLAN zone and a tag');
    // Existing vnets in Proxmox (made by hand or another tool) keep their names and VXLAN ids.
    const taken = b.kind === 'bridge' ? [] : await (await clientFor(b.clusterId)).get<any[]>('/cluster/sdn/vnets').catch(() => []);
    const takenTags = new Set(taken.map(v => Number(v.tag)).filter(Boolean));
    const takenNames = new Set(taken.map(v => v.vnet));
    const net = await tx(async c => {
      await c.query('SELECT pg_advisory_xact_lock(42)');
      let tag = b.tag ?? null;
      if (b.kind === 'vxlan') {
        const { rows: [m] } = await c.query(`SELECT COALESCE(MAX(tag), 9999) + 1 AS next FROM networks WHERE cluster_id = $1 AND kind = 'vxlan'`, [b.clusterId]);
        tag = m.next;
        while (takenTags.has(tag!) || takenNames.has(`p${tag!.toString(36)}`)) tag!++;
      }
      // Proxmox vnet ids: max 8 chars, letters and digits.
      const vnet = b.kind === 'bridge' ? null : `p${(tag! + (b.kind === 'vlan' ? 500000 : 0)).toString(36)}`.slice(0, 8);
      const { rows: [n] } = await c.query(
        `INSERT INTO networks (cluster_id, tenant_id, name, kind, vnet, bridge, tag, cidr, gateway, dhcp, dns, pool_start, pool_end)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [b.clusterId, b.tenantId, b.name, b.kind, vnet, b.bridge ?? null, tag, b.cidr ?? null, b.gateway ?? null,
          !!b.cidr && b.dhcp, b.dns, b.poolStart ?? null, b.poolEnd ?? null]);
      return n;
    });
    await enqueue('network.create', { networkId: net.id, zone: b.zone }, { tenantId: b.tenantId ?? undefined });
    reply.code(201);
    return net;
  });

  app.post<{ Params: { id: string } }>('/networks/:id/shares', async req => {
    const b = z.object({ tenantIds: z.array(z.string().uuid()) }).parse(req.body);
    const { rows: [n] } = await query('SELECT tenant_id FROM networks WHERE id = $1', [req.params.id]);
    if (!n) throw httpError(404, 'network not found');
    if (n.tenant_id) throw httpError(400, 'only global networks can be shared');
    await tx(async c => {
      await c.query('DELETE FROM network_shares WHERE network_id = $1', [req.params.id]);
      for (const t of b.tenantIds) await c.query('INSERT INTO network_shares VALUES ($1,$2)', [req.params.id, t]);
    });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/networks/:id', async req => {
    const { rows: [n] } = await query('SELECT * FROM networks WHERE id = $1', [req.params.id]);
    if (!n) throw httpError(404, 'network not found');
    const { rows: [u] } = await query(`SELECT count(*)::int AS c FROM vms WHERE state <> 'deleted' AND spec->'nics' @> $1::jsonb`, [JSON.stringify([{ networkId: n.id }])]);
    if (u.c) throw httpError(409, 'network is in use by VMs');
    await query('DELETE FROM networks WHERE id = $1', [n.id]);
    await enqueue('network.delete', { clusterId: n.cluster_id, vnet: n.vnet });
    return { ok: true };
  });

  // ---------- VMs ----------
  app.get<{ Querystring: { tenantId?: string } }>('/vms', async req =>
    (await query(`SELECT v.*, t.name AS tenant_name, n.name AS node_name FROM vms v
       JOIN tenants t ON t.id = v.tenant_id LEFT JOIN nodes n ON n.id = v.node_id
       WHERE v.state <> 'deleted' AND ($1::uuid IS NULL OR v.tenant_id = $1) ORDER BY t.name, v.name`, [req.query.tenantId ?? null])).rows);

  app.get<{ Params: { id: string } }>('/vms/:id', async req => {
    const { rows: [v] } = await query(`SELECT v.*, t.name AS tenant_name, n.name AS node_name FROM vms v
       JOIN tenants t ON t.id = v.tenant_id LEFT JOIN nodes n ON n.id = v.node_id WHERE v.id = $1`, [req.params.id]);
    if (!v) throw httpError(404, 'vm not found');
    const { rows: ips } = await query('SELECT network_id, host(address) AS address FROM ip_allocations WHERE vm_id = $1', [v.id]);
    return { ...v, ips };
  });

  const diskSchema = z.object({
    gib: z.number().int().min(1).max(65536),
    storageClassId: z.string().uuid().nullable().default(null),
    /** Advanced: a specific Proxmox storage instead of "any storage in the policy". */
    storage: z.string().regex(/^[\w.-]+$/).optional(),
    bus: z.enum(['scsi', 'virtio', 'sata']).default('scsi'),
    cache: z.enum(['none', 'writeback', 'writethrough', 'directsync', 'unsafe']).default('none'),
    discard: z.boolean().default(true),
    ssd: z.boolean().default(true),
    iothread: z.boolean().default(true),
    backup: z.boolean().default(true),
    /** Containers: where an extra disk is mounted, e.g. /data. */
    mountPath: z.string().regex(/^\/[\w\/.-]*$/).optional(),
  });
  const createVm = z.object({
    tenantId: z.string().uuid(), clusterId: z.string().uuid(), name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,62}$/, 'use letters, digits, dots and dashes'),
    kind: z.enum(['qemu', 'lxc']).default('qemu'),
    vcpu: z.number().int().min(1).max(512), memMiB: z.number().int().min(64),
    /** Older clients send one disk as diskGiB + storageClassId. */
    diskGiB: z.number().int().min(1).optional(),
    storageClassId: z.string().uuid().nullable().default(null),
    disks: z.array(diskSchema).min(1).max(16).optional(),
    cpuModel: z.string().default('x86-64-v2-AES'),
    antiAffinity: z.string().optional(),
    pinNodeId: z.string().uuid().optional(),
    source: z.discriminatedUnion('type', [
      z.object({ type: z.literal('iso'), iso: z.string() }),
      z.object({ type: z.literal('template'), node: z.string(), vmid: z.number().int() }),
      z.object({ type: z.literal('vztmpl'), volid: z.string() }),
      z.object({ type: z.literal('blank') }),
    ]),
    options: z.object({
      bios: z.enum(['seabios', 'ovmf']), machine: z.enum(['i440fx', 'q35']), ostype: z.string().regex(/^[\w]+$/),
      agent: z.boolean(), sockets: z.number().int().min(1).max(4), balloonMiB: z.number().int().min(0),
      cpuLimit: z.number().min(0).max(512), onboot: z.boolean(), protection: z.boolean(),
      unprivileged: z.boolean(), nesting: z.boolean(), swapMiB: z.number().int().min(0),
      tags: z.string().regex(/^[\w;,. -]*$/),
    }).partial().default({}),
    cloudInit: z.object({ user: z.string().optional(), password: z.string().optional(), sshKeys: z.string().optional(), nameserver: z.string().optional(), searchdomain: z.string().optional() }).optional(),
    sshKeyIds: z.array(z.string().uuid()).default([]),
    nics: z.array(z.object({
      networkId: z.string().uuid(), ipMode: z.enum(['auto', 'dhcp', 'none']).default('auto'),
      model: z.enum(['virtio', 'e1000', 'vmxnet3', 'rtl8139']).default('virtio'),
      mac: z.string().regex(/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/).optional(),
      firewall: z.boolean().default(true), rateMBps: z.number().positive().optional(), mtu: z.number().int().min(576).max(9000).optional(),
    })).min(1).max(8),
    start: z.boolean().default(true),
  }).superRefine((b, ctx) => {
    if (!b.disks && !b.diskGiB) ctx.addIssue({ code: 'custom', message: 'add at least one disk' });
    if ((b.kind === 'lxc') !== (b.source.type === 'vztmpl')) ctx.addIssue({ code: 'custom', message: 'containers start from a container template, VMs from an image' });
  });

  /** Create a VM: quota check, placement and resource reservation in one transaction, then a job does the Proxmox work. */
  app.post('/vms', async (req, reply) => {
    const b = createVm.parse(req.body);
    const disks = b.disks ?? [diskSchema.parse({ gib: b.diskGiB, storageClassId: b.storageClassId })];
    const diskGiB = disks.reduce((a, d) => a + d.gib, 0);
    // Every disk needs a storage the node can reach: its own storage if set, else any storage of its policy.
    const sets = await Promise.all(disks.map(async d => (d.storage ? [d.storage] : await classStorages(d.storageClassId))));
    const [storages, ...moreStorages] = sets;
    const policy = await loadPolicy();
    const vm = await tx(async c => {
      // One placement at a time per cluster, so two creates never take the same last slot.
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [b.clusterId]);
      const { rows: [t] } = await c.query(`SELECT t.*,
          (SELECT COALESCE(SUM(vcpu),0) FROM vms WHERE tenant_id = t.id AND state <> 'deleted')::int AS vcpu,
          (SELECT COALESCE(SUM(mem_mib),0) FROM vms WHERE tenant_id = t.id AND state <> 'deleted')::bigint AS mem,
          (SELECT COALESCE(SUM(disk_gib),0) FROM vms WHERE tenant_id = t.id AND state <> 'deleted')::bigint AS disk,
          (SELECT count(*) FROM vms WHERE tenant_id = t.id AND state <> 'deleted')::int AS n
        FROM tenants t WHERE t.id = $1`, [b.tenantId]);
      if (!t) throw httpError(404, 'tenant not found');
      const over = [
        t.quota_vcpu != null && t.vcpu + b.vcpu > t.quota_vcpu && 'vCPU',
        t.quota_mem_mib != null && Number(t.mem) + b.memMiB > Number(t.quota_mem_mib) && 'memory',
        t.quota_disk_gib != null && Number(t.disk) + diskGiB > Number(t.quota_disk_gib) && 'disk',
        t.quota_vms != null && t.n + 1 > t.quota_vms && 'VM count',
      ].filter(Boolean);
      if (over.length) throw httpError(422, `tenant quota exceeded: ${over.join(', ')}`);

      // Networks must belong to the tenant or be global networks shared with it.
      for (const nic of b.nics) {
        const { rows: [ok] } = await c.query(
          `SELECT 1 FROM networks n WHERE n.id = $1 AND (n.tenant_id = $2 OR n.id IN (SELECT network_id FROM network_shares WHERE tenant_id = $2))`,
          [nic.networkId, b.tenantId]);
        if (!ok) throw httpError(403, 'network not available to this tenant');
      }

      let nodeId = b.pinNodeId ?? null;
      const nodes = await loadPool(b.clusterId);
      const result = place(nodes.filter(n => !nodeId || n.id === nodeId), { vcpu: b.vcpu, memMiB: b.memMiB, storages, moreStorages, antiAffinity: b.antiAffinity }, policy);
      if (!result.node) throw httpError(409, explain(result));
      nodeId = result.node.id;

      const { rows: [v] } = await c.query(
        `INSERT INTO vms (tenant_id, cluster_id, node_id, name, kind, vcpu, mem_mib, disk_gib, storage_class, cpu_model, pinned, anti_affinity, spec, disks, options)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [b.tenantId, b.clusterId, nodeId, b.name, b.kind, b.vcpu, b.memMiB, diskGiB, disks[0].storageClassId, b.cpuModel, !!b.pinNodeId, b.antiAffinity ?? null, {},
          JSON.stringify(disks), b.options]);

      // IPAM: give each NIC a static address from its subnet unless DHCP was chosen.
      const nics: (typeof b.nics[number] & { ip?: string })[] = [];
      for (const nic of b.nics) {
        const { rows: [net] } = await c.query('SELECT id, cidr::text, host(gateway) AS gateway, host(pool_start) AS pool_start, host(pool_end) AS pool_end FROM networks WHERE id = $1 FOR UPDATE', [nic.networkId]);
        let ip: string | undefined;
        if (nic.ipMode === 'auto' && net.cidr) {
          const { rows: used } = await c.query('SELECT host(address) AS a FROM ip_allocations WHERE network_id = $1', [net.id]);
          ip = nextFree(net.cidr, used.map(u => u.a), net.gateway, { start: net.pool_start, end: net.pool_end }) ?? undefined;
          if (!ip) throw httpError(409, 'no free IP addresses in the subnet');
          await c.query('INSERT INTO ip_allocations (network_id, address, vm_id) VALUES ($1,$2,$3)', [net.id, ip, v.id]);
        }
        nics.push({ ...nic, ip });
      }
      let cloudInit = b.cloudInit;
      if (b.sshKeyIds.length) {
        const { rows: keys } = await c.query('SELECT public_key FROM ssh_keys WHERE id = ANY($1) AND (tenant_id IS NULL OR tenant_id = $2)', [b.sshKeyIds, b.tenantId]);
        cloudInit = { ...(cloudInit ?? {}), sshKeys: [cloudInit?.sshKeys, ...keys.map(k => k.public_key)].filter(Boolean).join('\n') };
      }
      // DNS servers of the first network with any become the VM's nameservers.
      if (cloudInit && !cloudInit.nameserver) {
        const { rows: [d] } = await c.query(`SELECT array_to_string(ARRAY(SELECT host(x) FROM unnest(dns) x), ' ') AS dns FROM networks WHERE id = ANY($1) AND cardinality(dns) > 0 ORDER BY array_position($1::uuid[], id) LIMIT 1`, [b.nics.map(n => n.networkId)]);
        if (d?.dns) cloudInit = { ...cloudInit, nameserver: d.dns };
      }
      const spec = { source: b.source, cloudInit, nics, start: b.start };
      await c.query('UPDATE vms SET spec = $2 WHERE id = $1', [v.id, spec]);
      return { ...v, spec, node_name: result.node.name };
    });
    const jobId = await enqueue('vm.create', {}, { vmId: vm.id, tenantId: vm.tenant_id });
    reply.code(202);
    return { vm, jobId };
  });

  app.post<{ Params: { id: string } }>('/vms/:id/power', async (req, reply) => {
    const b = z.object({ action: z.enum(['start', 'stop', 'shutdown', 'reboot', 'reset', 'suspend', 'resume']) }).parse(req.body);
    reply.code(202);
    return { jobId: await enqueue('vm.power', b, { vmId: req.params.id }) };
  });

  /** Move a VM. Without a target, the scheduler picks the best other node. */
  app.post<{ Params: { id: string } }>('/vms/:id/migrate', async (req, reply) => {
    const b = z.object({ targetNodeId: z.string().uuid().optional() }).parse(req.body ?? {});
    const { rows: [v] } = await query('SELECT * FROM vms WHERE id = $1', [req.params.id]);
    if (!v) throw httpError(404, 'vm not found');
    let target = b.targetNodeId;
    if (!target) {
      const res = place(await loadPool(v.cluster_id), { vcpu: v.vcpu, memMiB: v.mem_mib, storages: await classStorages(v.storage_class), antiAffinity: v.anti_affinity, excludeNodeIds: [v.node_id] }, await loadPolicy());
      if (!res.node) throw httpError(409, explain(res));
      target = res.node.id;
    }
    reply.code(202);
    return { jobId: await enqueue('vm.migrate', { targetNodeId: target }, { vmId: v.id, tenantId: v.tenant_id }) };
  });

  app.patch<{ Params: { id: string } }>('/vms/:id', async (req, reply) => {
    const b = z.object({ vcpu: z.number().int().min(1).optional(), memMiB: z.number().int().min(64).optional(), diskGiB: z.number().int().min(1).optional(), pinned: z.boolean().optional() }).parse(req.body);
    if (b.pinned !== undefined) await query('UPDATE vms SET pinned = $2 WHERE id = $1', [req.params.id, b.pinned]);
    if (b.vcpu || b.memMiB || b.diskGiB) {
      reply.code(202);
      return { jobId: await enqueue('vm.update', b, { vmId: req.params.id }) };
    }
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/vms/:id', async (req, reply) => {
    reply.code(202);
    return { jobId: await enqueue('vm.delete', {}, { vmId: req.params.id }) };
  });

  // ---------- jobs ----------
  app.get<{ Querystring: { vmId?: string; limit?: string } }>('/jobs', async req =>
    (await query(`SELECT j.*, v.name AS vm_name FROM jobs j LEFT JOIN vms v ON v.id = j.vm_id
      WHERE $1::uuid IS NULL OR j.vm_id = $1 ORDER BY j.id DESC LIMIT $2`, [req.query.vmId ?? null, Number(req.query.limit ?? 50)])).rows);

  // ---------- rebalancing ----------
  app.get<{ Params: { clusterId: string } }>('/clusters/:clusterId/rebalance', async req => {
    const { moves, stuck } = await currentPlan(req.params.clusterId);
    return { moves, stuck };
  });

  app.post<{ Params: { clusterId: string } }>('/clusters/:clusterId/rebalance', async req => applyPlan(req.params.clusterId));

  // ---------- SSH keys ----------
  app.get<{ Querystring: { tenantId?: string } }>('/ssh-keys', async req =>
    (await query(`SELECT k.*, t.name AS tenant_name FROM ssh_keys k LEFT JOIN tenants t ON t.id = k.tenant_id
       WHERE $1::uuid IS NULL OR k.tenant_id IS NULL OR k.tenant_id = $1 ORDER BY k.name`, [req.query.tenantId ?? null])).rows);

  app.post('/ssh-keys', async (req, reply) => {
    const b = z.object({ name: z.string().min(1), publicKey: z.string().regex(/^(ssh-|ecdsa-)\S+ \S+/, 'paste an OpenSSH public key'), tenantId: z.string().uuid().nullable().default(null) }).parse(req.body);
    const { rows: [k] } = await query('INSERT INTO ssh_keys (name, public_key, tenant_id) VALUES ($1,$2,$3) RETURNING *', [b.name, b.publicKey.trim(), b.tenantId]);
    reply.code(201);
    return k;
  });

  app.delete<{ Params: { id: string } }>('/ssh-keys/:id', async req => {
    await query('DELETE FROM ssh_keys WHERE id = $1', [req.params.id]);
    return { ok: true };
  });
}
