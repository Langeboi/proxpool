import { query } from '../db.js';
import { enqueue } from '../jobs/queue.js';
import { classStorages, loadPolicy, loadPool } from './pool.js';
import { planRebalance } from './rebalance.js';

/** Builds the current rebalance plan for a cluster from live data. */
export async function currentPlan(clusterId: string) {
  const policy = await loadPolicy();
  const { rows } = await query(`SELECT id, name, node_id, vcpu, mem_mib, storage_class, pinned, anti_affinity FROM vms
     WHERE cluster_id = $1 AND node_id IS NOT NULL AND state IN ('running','stopped')`, [clusterId]);
  const vms = await Promise.all(rows.map(async r => ({
    id: r.id, name: r.name, nodeId: r.node_id, vcpu: r.vcpu, memMiB: r.mem_mib,
    storages: await classStorages(r.storage_class), pinned: r.pinned, antiAffinity: r.anti_affinity ?? undefined,
  })));
  const nodes = await loadPool(clusterId);
  const plan = planRebalance(nodes, vms, policy, { memThreshold: policy.rebalanceMemPct, maxMoves: 4 });
  return { ...plan, nodes, policy };
}

/** Queues the planned moves. */
export async function applyPlan(clusterId: string) {
  const { moves, nodes } = await currentPlan(clusterId);
  const byName = new Map(nodes.map(n => [n.name, n.id]));
  const jobs: number[] = [];
  for (const m of moves) jobs.push(await enqueue('vm.migrate', { targetNodeId: byName.get(m.to), reason: m.reason }, { vmId: m.vmId }));
  return { moves, jobs };
}

/** In "auto" mode, applies the plan once a minute while no other moves are in flight. */
export function startAutoRebalance(log: (msg: string) => void, everyMs = 60_000) {
  return setInterval(async () => {
    try {
      const { rows: [p] } = await query('SELECT rebalance_mode FROM placement_policy WHERE id = 1');
      if (p.rebalance_mode !== 'auto') return;
      const { rows: [busy] } = await query(`SELECT count(*)::int AS c FROM jobs WHERE kind = 'vm.migrate' AND status IN ('queued','running')`);
      if (busy.c) return;
      for (const c of (await query('SELECT id, name FROM clusters')).rows) {
        const { moves } = await applyPlan(c.id);
        if (moves.length) log(`auto-rebalance ${c.name}: queued ${moves.length} moves`);
      }
    } catch (e: any) {
      log(`auto-rebalance failed: ${e.message}`);
    }
  }, everyMs);
}
