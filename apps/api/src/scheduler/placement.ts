/**
 * Placement: picks the node a VM should run on. Pure functions, no I/O,
 * so the rules are easy to test and reason about.
 */

export interface NodeState {
  id: string;
  name: string;
  online: boolean;
  maintenance: boolean;
  /** Physical CPU threads on the host. A VM can never have more vCPUs than this. */
  cpuThreads: number;
  memTotalMiB: number;
  /** Sum of vCPUs / memory already committed to VMs on this node (including reservations). */
  vcpuAllocated: number;
  memAllocatedMiB: number;
  /** 0..1 live CPU load, used only as a tie-breaker. */
  cpuLoad: number;
  /** Proxmox storage ids usable from this node. */
  storages: string[];
  /** Anti-affinity group name -> number of VMs of that group on this node. */
  groups?: Record<string, number>;
}

export interface PlacementRequest {
  vcpu: number;
  memMiB: number;
  /** Any of these storages will do (the storage class resolved to storage ids). Empty = no storage constraint. */
  storages: string[];
  antiAffinity?: string;
  /** Nodes that must not be chosen (e.g. the node a VM is moving away from). */
  excludeNodeIds?: string[];
}

export interface PlacementPolicy {
  strategy: 'spread' | 'pack';
  cpuOvercommit: number;
  memOvercommit: number;
  memReservedMiB: number;
}

export const defaultPolicy: PlacementPolicy = {
  strategy: 'spread',
  cpuOvercommit: 4,
  memOvercommit: 1,
  memReservedMiB: 4096,
};

export type Rejection =
  | 'offline'
  | 'maintenance'
  | 'excluded'
  | 'too-few-cores'
  | 'cpu-full'
  | 'memory-full'
  | 'no-storage';

export interface PlacementResult {
  node?: NodeState;
  score?: number;
  /** Why each node was ruled out, for a clear error in the UI. */
  rejected: { node: string; reason: Rejection }[];
}

export function vcpuCapacity(n: NodeState, p: PlacementPolicy) {
  return Math.floor(n.cpuThreads * p.cpuOvercommit);
}

export function memCapacityMiB(n: NodeState, p: PlacementPolicy) {
  return Math.floor((n.memTotalMiB - p.memReservedMiB) * p.memOvercommit);
}

export function check(n: NodeState, r: PlacementRequest, p: PlacementPolicy): Rejection | null {
  if (!n.online) return 'offline';
  if (n.maintenance) return 'maintenance';
  if (r.excludeNodeIds?.includes(n.id)) return 'excluded';
  // The core rule: a 6 vCPU VM never lands on a 4-thread host, whatever the overcommit.
  if (r.vcpu > n.cpuThreads) return 'too-few-cores';
  if (n.vcpuAllocated + r.vcpu > vcpuCapacity(n, p)) return 'cpu-full';
  if (n.memAllocatedMiB + r.memMiB > memCapacityMiB(n, p)) return 'memory-full';
  if (r.storages.length && !r.storages.some(s => n.storages.includes(s))) return 'no-storage';
  return null;
}

/** Higher is better. Free share after placement, weighted towards memory (the scarce resource). */
export function score(n: NodeState, r: PlacementRequest, p: PlacementPolicy): number {
  const memFree = 1 - (n.memAllocatedMiB + r.memMiB) / memCapacityMiB(n, p);
  const cpuFree = 1 - (n.vcpuAllocated + r.vcpu) / vcpuCapacity(n, p);
  const headroom = 0.6 * memFree + 0.3 * cpuFree + 0.1 * (1 - n.cpuLoad);
  let s = p.strategy === 'spread' ? headroom : 1 - headroom;
  if (r.antiAffinity) s -= (n.groups?.[r.antiAffinity] ?? 0) * 10;
  return s;
}

export function place(nodes: NodeState[], r: PlacementRequest, p: PlacementPolicy = defaultPolicy): PlacementResult {
  const rejected: PlacementResult['rejected'] = [];
  let best: { node: NodeState; score: number } | undefined;
  for (const n of nodes) {
    const why = check(n, r, p);
    if (why) {
      rejected.push({ node: n.name, reason: why });
      continue;
    }
    const s = score(n, r, p);
    if (!best || s > best.score || (s === best.score && n.name < best.node.name)) best = { node: n, score: s };
  }
  return { node: best?.node, score: best?.score, rejected };
}

/** Human-readable reason for a failed placement. */
export function explain(res: PlacementResult): string {
  if (res.node) return `placed on ${res.node.name}`;
  if (!res.rejected.length) return 'no nodes in the pool';
  const counts = new Map<Rejection, number>();
  for (const r of res.rejected) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
  const labels: Record<Rejection, string> = {
    offline: 'offline',
    maintenance: 'in maintenance',
    excluded: 'excluded',
    'too-few-cores': 'have fewer cores than requested',
    'cpu-full': 'have no CPU headroom',
    'memory-full': 'have no free memory',
    'no-storage': 'lack the storage class',
  };
  return 'no node fits: ' + [...counts].map(([k, v]) => `${v} ${labels[k]}`).join(', ');
}

/** Returns a copy of the node with a VM's resources added (used to plan several moves in a row). */
export function withVm(n: NodeState, vm: { vcpu: number; memMiB: number; antiAffinity?: string }, sign = 1): NodeState {
  const groups = { ...(n.groups ?? {}) };
  if (vm.antiAffinity) groups[vm.antiAffinity] = (groups[vm.antiAffinity] ?? 0) + sign;
  return {
    ...n,
    vcpuAllocated: n.vcpuAllocated + sign * vm.vcpu,
    memAllocatedMiB: n.memAllocatedMiB + sign * vm.memMiB,
    groups,
  };
}
