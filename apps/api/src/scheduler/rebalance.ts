import { NodeState, PlacementPolicy, defaultPolicy, memCapacityMiB, memTakenMiB, place, withVm } from './placement.js';

export interface VmState {
  id: string;
  name: string;
  nodeId: string;
  vcpu: number;
  memMiB: number;
  storages: string[];
  pinned: boolean;
  antiAffinity?: string;
}

export interface Move {
  vmId: string;
  vmName: string;
  from: string;
  to: string;
  reason: 'drain' | 'memory-pressure';
}

export interface RebalanceOptions {
  /** Move VMs off a node once its committed memory passes this share of capacity. */
  memThreshold: number;
  /** Stop after this many moves per run, so rebalancing never floods the network. */
  maxMoves: number;
}

/**
 * Proposes live migrations: first drain nodes in maintenance, then relieve nodes
 * over the memory threshold. Moves are planned against a simulated copy of the
 * pool, so one run never sends two VMs into the same last slot.
 */
export function planRebalance(
  nodesIn: NodeState[],
  vms: VmState[],
  p: PlacementPolicy = defaultPolicy,
  opts: RebalanceOptions = { memThreshold: 0.85, maxMoves: 4 },
): { moves: Move[]; stuck: string[] } {
  const nodes = new Map(nodesIn.map(n => [n.id, { ...n }]));
  const moves: Move[] = [];
  const stuck: string[] = [];

  const tryMove = (vm: VmState, reason: Move['reason']) => {
    const from = nodes.get(vm.nodeId)!;
    const res = place([...nodes.values()], { ...vm, excludeNodeIds: [vm.nodeId] }, p);
    if (!res.node) return false;
    nodes.set(from.id, withVm(from, vm, -1));
    nodes.set(res.node.id, withVm(res.node, vm, +1));
    moves.push({ vmId: vm.id, vmName: vm.name, from: from.name, to: res.node.name, reason });
    vm.nodeId = res.node.id;
    return true;
  };

  // 1. Drain maintenance nodes (pinned VMs too: maintenance means everything leaves).
  for (const vm of vms) {
    if (moves.length >= opts.maxMoves) break;
    if (nodes.get(vm.nodeId)?.maintenance && !tryMove(vm, 'drain')) stuck.push(vm.name);
  }

  // 2. Relieve memory pressure, moving the smallest VMs first (cheapest to migrate).
  for (const n of [...nodes.values()]) {
    const over = () => {
      const cur = nodes.get(n.id)!;
      return memTakenMiB(cur, p) > memCapacityMiB(cur, p) * opts.memThreshold;
    };
    if (n.maintenance || !over()) continue;
    const candidates = vms.filter(v => v.nodeId === n.id && !v.pinned).sort((a, b) => a.memMiB - b.memMiB);
    for (const vm of candidates) {
      if (!over() || moves.length >= opts.maxMoves) break;
      tryMove(vm, 'memory-pressure');
    }
  }
  return { moves, stuck };
}
