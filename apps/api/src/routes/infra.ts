import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db.js';
import { encrypt } from '../lib/crypto.js';
import { ProxmoxClient } from '../proxmox/client.js';
import { clientFor, forgetClient } from '../proxmox/registry.js';
import { syncCluster } from '../sync/inventory.js';
import { loadPolicy } from '../scheduler/pool.js';

/** Infrastructure admin: clusters, nodes, storage, placement policy, ISO library. */
export async function infraRoutes(app: FastifyInstance) {
  app.get('/clusters', async () =>
    (await query(`SELECT c.id, c.name, c.api_url, c.token_id, c.tls_insecure, c.vxlan_zone, c.created_at,
       (SELECT count(*) FROM nodes n WHERE n.cluster_id = c.id)::int AS node_count FROM clusters c ORDER BY name`)).rows);

  app.post('/clusters', async (req, reply) => {
    const b = z.object({
      name: z.string().min(1), apiUrl: z.string().url(), tokenId: z.string().includes('!'),
      tokenSecret: z.string().min(1), tlsInsecure: z.boolean().default(false),
    }).parse(req.body);
    // Test the connection before saving anything.
    const pve = new ProxmoxClient({ apiUrl: b.apiUrl, tokenId: b.tokenId, tokenSecret: b.tokenSecret, tlsInsecure: b.tlsInsecure });
    const version = await pve.version().catch(e => { throw Object.assign(new Error(`cannot reach Proxmox: ${e.message}`), { statusCode: 400 }); });
    const { rows: [c] } = await query(
      'INSERT INTO clusters (name, api_url, token_id, token_secret, tls_insecure) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [b.name, b.apiUrl, b.tokenId, encrypt(b.tokenSecret), b.tlsInsecure]);
    await syncCluster(c.id);
    reply.code(201);
    return { id: c.id, version: version.version };
  });

  app.delete<{ Params: { id: string } }>('/clusters/:id', async req => {
    const { rows: [n] } = await query(`SELECT count(*)::int AS c FROM vms WHERE cluster_id = $1 AND state <> 'deleted'`, [req.params.id]);
    if (n.c > 0) throw Object.assign(new Error('cluster still has VMs'), { statusCode: 409 });
    await query('DELETE FROM clusters WHERE id = $1', [req.params.id]);
    forgetClient(req.params.id);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/clusters/:id/sync', async req => {
    await syncCluster(req.params.id);
    return { ok: true };
  });

  app.get('/nodes', async () =>
    (await query(`SELECT n.*, c.name AS cluster,
       (n.foreign_vcpu + COALESCE((SELECT SUM(vcpu) FROM vms v WHERE v.node_id = n.id AND v.state <> 'deleted'), 0))::int AS vcpu_alloc,
       (n.foreign_mem_mib + COALESCE((SELECT SUM(mem_mib) FROM vms v WHERE v.node_id = n.id AND v.state <> 'deleted'), 0))::bigint AS mem_alloc_mib,
       (SELECT count(*) FROM vms v WHERE v.node_id = n.id AND v.state <> 'deleted')::int AS vm_count
       FROM nodes n JOIN clusters c ON c.id = n.cluster_id ORDER BY c.name, n.name`)).rows);

  app.patch<{ Params: { id: string } }>('/nodes/:id', async req => {
    const b = z.object({ maintenance: z.boolean() }).parse(req.body);
    await query('UPDATE nodes SET maintenance = $2 WHERE id = $1', [req.params.id, b.maintenance]);
    return { ok: true };
  });

  app.get('/storages', async () => (await query('SELECT * FROM storages ORDER BY name')).rows);

  app.get('/storage-classes', async () => (await query('SELECT * FROM storage_classes ORDER BY name')).rows);
  app.post('/storage-classes', async (req, reply) => {
    const b = z.object({ name: z.string().min(1), description: z.string().default(''), storageIds: z.array(z.string().uuid()).min(1) }).parse(req.body);
    const { rows: [r] } = await query('INSERT INTO storage_classes (name, description, storage_ids) VALUES ($1,$2,$3) RETURNING *', [b.name, b.description, b.storageIds]);
    reply.code(201);
    return r;
  });
  app.delete<{ Params: { id: string } }>('/storage-classes/:id', async req => {
    await query('DELETE FROM storage_classes WHERE id = $1', [req.params.id]);
    return { ok: true };
  });

  app.get('/policy', async () => loadPolicy());
  app.put('/policy', async req => {
    const b = z.object({
      strategy: z.enum(['spread', 'pack']), cpuOvercommit: z.number().min(1).max(32), memOvercommit: z.number().min(1).max(4),
      capacityMode: z.enum(['committed', 'usage']), maxCpuLoad: z.number().min(0.3).max(1),
      memReservedMiB: z.number().int().min(0), rebalanceMode: z.enum(['off', 'approve', 'auto']), rebalanceMemPct: z.number().min(0.5).max(1),
    }).parse(req.body);
    await query(`UPDATE placement_policy SET strategy=$1, cpu_overcommit=$2, mem_overcommit=$3, mem_reserved_mib=$4, rebalance_mode=$5, rebalance_mem_pct=$6, capacity_mode=$7, max_cpu_load=$8 WHERE id = 1`,
      [b.strategy, b.cpuOvercommit, b.memOvercommit, b.memReservedMiB, b.rebalanceMode, b.rebalanceMemPct, b.capacityMode, b.maxCpuLoad]);
    return loadPolicy();
  });

  /** ISO images on every ISO-capable storage, de-duplicated for shared storage. */
  app.get('/isos', async () => {
    const { rows } = await query(`SELECT cluster_id, name, nodes, shared FROM storages WHERE 'iso' = ANY(content) AND array_length(nodes, 1) > 0`);
    const out = new Map<string, any>();
    for (const s of rows) {
      const pve = await clientFor(s.cluster_id);
      const list = await pve.get<any[]>(`/nodes/${s.nodes[0]}/storage/${s.name}/content`, { content: 'iso' }).catch(() => []);
      for (const i of list) out.set(`${s.cluster_id}:${i.volid}`, { clusterId: s.cluster_id, volid: i.volid, size: i.size, storage: s.name, shared: s.shared });
    }
    return [...out.values()];
  });

  /** Downloads an ISO from a URL straight onto a Proxmox storage. */
  app.post('/isos/download', async req => {
    const b = z.object({ storageId: z.string().uuid(), url: z.string().url(), filename: z.string().regex(/^[\w.-]+\.iso$/) }).parse(req.body);
    const { rows: [s] } = await query('SELECT * FROM storages WHERE id = $1', [b.storageId]);
    if (!s) throw Object.assign(new Error('storage not found'), { statusCode: 404 });
    const pve = await clientFor(s.cluster_id);
    const upid = await pve.post(`/nodes/${s.nodes[0]}/storage/${s.name}/download-url`, { url: b.url, filename: b.filename, content: 'iso' });
    return { task: upid };
  });

  /**
   * Everything a new guest can start from, in one list: VM templates (cloned, cloud-init),
   * ISO files (installed by hand) and container templates (LXC).
   */
  app.get('/images', async () => {
    const out: any[] = [];
    const { rows: clusters } = await query('SELECT id FROM clusters');
    for (const c of clusters) {
      const pve = await clientFor(c.id);
      for (const v of await pve.resources('vm').catch(() => [])) {
        if (v.template && v.type === 'qemu') out.push({ id: `${c.id}:tpl:${v.vmid}`, clusterId: c.id, type: 'template', guest: 'qemu', name: v.name ?? `template-${v.vmid}`, node: v.node, vmid: v.vmid, size: v.maxdisk });
      }
    }
    const { rows } = await query(`SELECT cluster_id, name, nodes, shared, content FROM storages WHERE ('iso' = ANY(content) OR 'vztmpl' = ANY(content)) AND array_length(nodes, 1) > 0`);
    const seen = new Set<string>();
    for (const s of rows) {
      const pve = await clientFor(s.cluster_id);
      for (const content of ['iso', 'vztmpl'].filter(x => s.content.includes(x))) {
        const list = await pve.get<any[]>(`/nodes/${s.nodes[0]}/storage/${s.name}/content`, { content }).catch(() => []);
        for (const i of list) {
          const id = `${s.cluster_id}:${i.volid}`;
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({ id, clusterId: s.cluster_id, type: content === 'iso' ? 'iso' : 'container', guest: content === 'iso' ? 'qemu' : 'lxc',
            name: String(i.volid).split('/').pop(), volid: i.volid, storage: s.name, nodes: s.nodes, size: i.size });
        }
      }
    }
    return out;
  });

  /** Container templates Proxmox offers for download (the same list as "Templates" in the Proxmox UI). */
  app.get('/images/catalog', async () => {
    const { rows: [n] } = await query(`SELECT cluster_id, name FROM nodes WHERE online ORDER BY name LIMIT 1`);
    if (!n) return [];
    const pve = await clientFor(n.cluster_id);
    const list = await pve.get<any[]>(`/nodes/${n.name}/aplinfo`).catch(() => []);
    return list.filter(a => a.type === 'lxc').map(a => ({ template: a.template, os: a.os, section: a.section, description: a.headline ?? a.description, version: a.version }));
  });

  /** Downloads a container template from the Proxmox catalog onto a storage. */
  app.post('/images/catalog', async req => {
    const b = z.object({ storageId: z.string().uuid(), template: z.string().min(1) }).parse(req.body);
    const { rows: [s] } = await query('SELECT * FROM storages WHERE id = $1', [b.storageId]);
    if (!s) throw Object.assign(new Error('storage not found'), { statusCode: 404 });
    const pve = await clientFor(s.cluster_id);
    return { task: await pve.post(`/nodes/${s.nodes[0]}/aplinfo`, { storage: s.name, template: b.template }) };
  });

  /** VM templates (for cloud-init images) across clusters. */
  app.get('/templates', async () => {
    const { rows } = await query('SELECT id, name FROM clusters');
    const out: any[] = [];
    for (const c of rows) {
      const pve = await clientFor(c.id);
      for (const v of await pve.resources('vm').catch(() => [])) if (v.template) out.push({ clusterId: c.id, node: v.node, vmid: v.vmid, name: v.name });
    }
    return out;
  });
}
