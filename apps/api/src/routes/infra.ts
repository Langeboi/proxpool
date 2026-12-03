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
      strategy: z.enum(['spread', 'pack']), cpuOvercommit: z.number().min(1).max(16), memOvercommit: z.number().min(1).max(2),
      memReservedMiB: z.number().int().min(0), rebalanceMode: z.enum(['off', 'approve', 'auto']), rebalanceMemPct: z.number().min(0.5).max(1),
    }).parse(req.body);
    await query(`UPDATE placement_policy SET strategy=$1, cpu_overcommit=$2, mem_overcommit=$3, mem_reserved_mib=$4, rebalance_mode=$5, rebalance_mem_pct=$6 WHERE id = 1`,
      [b.strategy, b.cpuOvercommit, b.memOvercommit, b.memReservedMiB, b.rebalanceMode, b.rebalanceMemPct]);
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
