import { query } from '../db.js';
import { NodeState, PlacementPolicy } from './placement.js';

/** Loads the pool as the scheduler sees it: capacity from Proxmox, allocations from our own VM records
 * plus the running guests on each node that we did not create. */
export async function loadPool(clusterId: string): Promise<NodeState[]> {
  const { rows } = await query(
    `SELECT n.id, n.name, n.online, n.maintenance, n.cpu_threads, n.mem_total_mib, n.cpu_load,
            n.mem_used_mib + COALESCE(SUM(v.mem_mib) FILTER (WHERE v.state IN ('pending','provisioning')), 0) AS mem_used,
            (n.foreign_vcpu + COALESCE(SUM(v.vcpu), 0))::int AS vcpu_alloc, (n.foreign_mem_mib + COALESCE(SUM(v.mem_mib), 0))::bigint AS mem_alloc,
            (SELECT COALESCE(jsonb_object_agg(g.k, g.c), '{}') FROM
               (SELECT anti_affinity AS k, count(*)::int AS c FROM vms
                 WHERE node_id = n.id AND anti_affinity IS NOT NULL AND state <> 'deleted' GROUP BY 1) g) AS groups,
            ARRAY(SELECT s.name FROM storages s WHERE s.cluster_id = n.cluster_id AND n.name = ANY(s.nodes)) AS storages
       FROM nodes n LEFT JOIN vms v ON v.node_id = n.id AND v.state <> 'deleted'
      WHERE n.cluster_id = $1
      GROUP BY n.id`,
    [clusterId],
  );
  return rows.map(r => ({
    id: r.id, name: r.name, online: r.online, maintenance: r.maintenance,
    cpuThreads: r.cpu_threads, memTotalMiB: Number(r.mem_total_mib), cpuLoad: r.cpu_load,
    memUsedMiB: Number(r.mem_used),
    vcpuAllocated: r.vcpu_alloc, memAllocatedMiB: Number(r.mem_alloc), storages: r.storages, groups: r.groups,
  }));
}

export async function loadPolicy(): Promise<PlacementPolicy & { rebalanceMode: string; rebalanceMemPct: number }> {
  const { rows: [p] } = await query('SELECT * FROM placement_policy WHERE id = 1');
  return {
    strategy: p.strategy, cpuOvercommit: p.cpu_overcommit, memOvercommit: p.mem_overcommit,
    memReservedMiB: p.mem_reserved_mib, rebalanceMode: p.rebalance_mode, rebalanceMemPct: p.rebalance_mem_pct,
    capacityMode: p.capacity_mode, maxCpuLoad: p.max_cpu_load,
  };
}

/** Storage ids (Proxmox names) that a storage class resolves to. */
export async function classStorages(classId: string | null): Promise<string[]> {
  if (!classId) return [];
  const { rows } = await query('SELECT s.name FROM storage_classes c JOIN storages s ON s.id = ANY(c.storage_ids) WHERE c.id = $1', [classId]);
  return rows.map(r => r.name);
}
