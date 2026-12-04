import { query } from '../db.js';
import { clientFor } from '../proxmox/registry.js';

const MiB = 1024 * 1024, GiB = MiB * 1024;

/**
 * Pulls nodes, storages and VM placement from one cluster into our database.
 * Proxmox is the truth for what runs where; we only update placement and state.
 */
export async function syncCluster(clusterId: string) {
  const pve = await clientFor(clusterId);
  const [nodes, storages, vms, status] = await Promise.all([
    pve.resources('node'), pve.resources('storage'), pve.resources('vm'), pve.clusterStatus().catch(() => []),
  ]);
  const ips = new Map<string, string>(status.filter((s: any) => s.type === 'node').map((s: any) => [s.name, s.ip]));

  for (const n of nodes) {
    await query(
      `INSERT INTO nodes (cluster_id, name, online, cpu_threads, mem_total_mib, cpu_load, mem_used_mib, ip, last_seen_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
       ON CONFLICT (cluster_id, name) DO UPDATE SET online = EXCLUDED.online, cpu_threads = EXCLUDED.cpu_threads,
         mem_total_mib = EXCLUDED.mem_total_mib, cpu_load = EXCLUDED.cpu_load, mem_used_mib = EXCLUDED.mem_used_mib,
         ip = COALESCE(EXCLUDED.ip, nodes.ip), last_seen_at = now()`,
      [clusterId, n.node, n.status === 'online', n.maxcpu ?? 0, Math.round((n.maxmem ?? 0) / MiB), n.cpu ?? 0, Math.round((n.mem ?? 0) / MiB), ips.get(n.node) ?? null],
    );
  }

  // Storages: one row per storage id, with the list of nodes that can reach it.
  const byId = new Map<string, any>();
  for (const s of storages) {
    const cur = byId.get(s.storage) ?? { ...s, nodes: [] as string[] };
    if (s.status === 'available') cur.nodes.push(s.node);
    byId.set(s.storage, cur);
  }
  for (const s of byId.values()) {
    await query(
      `INSERT INTO storages (cluster_id, name, type, shared, content, nodes, total_gib, used_gib)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (cluster_id, name) DO UPDATE SET type = EXCLUDED.type, shared = EXCLUDED.shared, content = EXCLUDED.content,
         nodes = EXCLUDED.nodes, total_gib = EXCLUDED.total_gib, used_gib = EXCLUDED.used_gib`,
      [clusterId, s.storage, s.plugintype ?? 'unknown', !!s.shared, String(s.content ?? '').split(',').filter(Boolean), s.nodes, Math.round((s.maxdisk ?? 0) / GiB), Math.round((s.disk ?? 0) / GiB)],
    );
  }

  // Guests we did not create are never changed. Their running load is counted per node so placement
  // leaves room for them.
  const { rows: ours } = await query<{ vmid: number }>(`SELECT vmid FROM vms WHERE cluster_id = $1 AND vmid IS NOT NULL AND state <> 'deleted'`, [clusterId]);
  const managed = new Set(ours.map(r => r.vmid));
  const foreign = new Map<string, { vcpu: number; mem: number; n: number }>();
  for (const v of vms) {
    if (managed.has(v.vmid) || v.template) continue;
    const f = foreign.get(v.node) ?? { vcpu: 0, mem: 0, n: 0 };
    f.n++;
    if (v.status === 'running') { f.vcpu += v.maxcpu ?? 0; f.mem += Math.round((v.maxmem ?? 0) / MiB); }
    foreign.set(v.node, f);
  }
  for (const n of nodes) {
    const f = foreign.get(n.node) ?? { vcpu: 0, mem: 0, n: 0 };
    await query('UPDATE nodes SET foreign_vcpu = $3, foreign_mem_mib = $4, foreign_guests = $5 WHERE cluster_id = $1 AND name = $2', [clusterId, n.node, f.vcpu, f.mem, f.n]);
  }

  // VM placement and power state for VMs we manage.
  for (const v of vms.filter((v: any) => v.type === 'qemu' || v.type === 'lxc')) {
    await query(
      `UPDATE vms SET node_id = (SELECT id FROM nodes WHERE cluster_id = $1 AND name = $2),
         state = CASE WHEN state IN ('pending','provisioning','migrating','deleted') THEN state
                      WHEN $4 = 'running' THEN 'running' ELSE 'stopped' END
       WHERE cluster_id = $1 AND vmid = $3`,
      [clusterId, v.node, v.vmid, v.status],
    );
  }
}

export function startSyncLoop(intervalSeconds: number, log: (msg: string) => void) {
  const tick = async () => {
    const { rows } = await query<{ id: string; name: string }>('SELECT id, name FROM clusters');
    for (const c of rows) await syncCluster(c.id).catch(e => log(`sync ${c.name} failed: ${e.message}`));
  };
  tick();
  return setInterval(tick, intervalSeconds * 1000);
}
