import { describe, expect, it } from 'vitest';
import { NodeState, explain, place, defaultPolicy } from './placement.js';
import { planRebalance, VmState } from './rebalance.js';

const GiB = 1024;
const node = (id: string, threads: number, memGiB: number, extra: Partial<NodeState> = {}): NodeState => ({
  id, name: id, online: true, maintenance: false,
  cpuThreads: threads, memTotalMiB: memGiB * GiB,
  vcpuAllocated: 0, memAllocatedMiB: 0, cpuLoad: 0,
  storages: ['ceph'], ...extra,
});

describe('place', () => {
  it('never puts a 6 vCPU VM on a 4-thread host', () => {
    const res = place([node('small', 4, 64), node('big', 16, 64)], { vcpu: 6, memMiB: 4 * GiB, storages: [] });
    expect(res.node?.name).toBe('big');
    expect(res.rejected).toEqual([{ node: 'small', reason: 'too-few-cores' }]);
  });

  it('rejects when memory is committed, keeping the host reserve', () => {
    const n = node('a', 16, 32, { memAllocatedMiB: 26 * GiB });
    const res = place([n], { vcpu: 2, memMiB: 4 * GiB, storages: [] });
    expect(res.node).toBeUndefined();
    expect(explain(res)).toContain('no free memory');
  });

  it('spread picks the emptiest node, pack the fullest', () => {
    const nodes = [node('a', 16, 64, { memAllocatedMiB: 40 * GiB }), node('b', 16, 64, { memAllocatedMiB: 8 * GiB })];
    const r = { vcpu: 2, memMiB: 4 * GiB, storages: [] };
    expect(place(nodes, r).node?.name).toBe('b');
    expect(place(nodes, r, { ...defaultPolicy, strategy: 'pack' }).node?.name).toBe('a');
  });

  it('skips offline, maintenance and nodes without the storage', () => {
    const res = place(
      [node('off', 16, 64, { online: false }), node('mnt', 16, 64, { maintenance: true }), node('zfs', 16, 64, { storages: ['local-zfs'] }), node('ok', 16, 64)],
      { vcpu: 2, memMiB: GiB, storages: ['ceph'] },
    );
    expect(res.node?.name).toBe('ok');
    expect(res.rejected.map(r => r.reason)).toEqual(['offline', 'maintenance', 'no-storage']);
  });

  it('honours anti-affinity groups', () => {
    const nodes = [node('a', 16, 64, { groups: { db: 1 } }), node('b', 16, 64, { memAllocatedMiB: 30 * GiB })];
    expect(place(nodes, { vcpu: 2, memMiB: GiB, storages: [], antiAffinity: 'db' }).node?.name).toBe('b');
  });

  it('respects the CPU overcommit ratio', () => {
    const n = node('a', 8, 256, { vcpuAllocated: 30 });
    expect(place([n], { vcpu: 2, memMiB: GiB, storages: [] }).node?.name).toBe('a'); // 32 of 32
    expect(place([n], { vcpu: 4, memMiB: GiB, storages: [] }).rejected[0].reason).toBe('cpu-full');
  });
});

describe('planRebalance', () => {
  const vm = (id: string, nodeId: string, memGiB: number, extra: Partial<VmState> = {}): VmState => ({
    id, name: id, nodeId, vcpu: 2, memMiB: memGiB * GiB, storages: ['ceph'], pinned: false, ...extra,
  });

  it('drains a node in maintenance across the others', () => {
    const nodes = [node('a', 16, 64, { maintenance: true, memAllocatedMiB: 16 * GiB, vcpuAllocated: 4 }), node('b', 16, 64), node('c', 16, 64)];
    const { moves, stuck } = planRebalance(nodes, [vm('v1', 'a', 8), vm('v2', 'a', 8)]);
    expect(stuck).toEqual([]);
    expect(moves.map(m => m.from)).toEqual(['a', 'a']);
    expect(new Set(moves.map(m => m.to))).toEqual(new Set(['b', 'c'])); // spread, not both on b
  });

  it('relieves memory pressure without moving pinned VMs', () => {
    const nodes = [node('a', 16, 36, { memAllocatedMiB: 30 * GiB, vcpuAllocated: 6 }), node('b', 16, 64)];
    const vms = [vm('pinned', 'a', 4, { pinned: true }), vm('big', 'a', 20), vm('small', 'a', 6)];
    const { moves } = planRebalance(nodes, vms);
    expect(moves.map(m => m.vmName)).toEqual(['small']);
    expect(moves[0].reason).toBe('memory-pressure');
  });

  it('reports VMs that have nowhere to go', () => {
    const nodes = [node('a', 16, 64, { maintenance: true, memAllocatedMiB: 8 * GiB }), node('b', 4, 64)];
    const { stuck } = planRebalance(nodes, [vm('wide', 'a', 8, { vcpu: 8 })]);
    expect(stuck).toEqual(['wide']);
  });
});

describe('usage mode (lab)', () => {
  const lab = { ...defaultPolicy, capacityMode: 'usage' as const, maxCpuLoad: 0.9 };

  it('places on an overcommitted node when the guests are idle', () => {
    // 48 vCPU and 53 GiB configured on an 8-thread, 32 GiB node, but only 18 GiB actually in use.
    const n = node('think', 8, 32, { vcpuAllocated: 48, memAllocatedMiB: 53 * GiB, memUsedMiB: 18 * GiB, cpuLoad: 0.3 });
    expect(place([n], { vcpu: 4, memMiB: 8 * GiB, storages: [] }, lab).node?.name).toBe('think');
    expect(place([n], { vcpu: 4, memMiB: 8 * GiB, storages: [] }, defaultPolicy).node).toBeUndefined();
  });

  it('still needs the new guest RAM free right now, plus the reserve', () => {
    const n = node('think', 8, 32, { memUsedMiB: 26 * GiB });
    expect(explain(place([n], { vcpu: 2, memMiB: 4 * GiB, storages: [] }, lab))).toContain('no free memory');
  });

  it('skips a node whose CPU is busy', () => {
    const n = node('busy', 8, 64, { memUsedMiB: 4 * GiB, cpuLoad: 0.95 });
    expect(explain(place([n], { vcpu: 2, memMiB: 2 * GiB, storages: [] }, lab))).toContain('no CPU headroom');
  });

  it('keeps the core rule: never more vCPUs than threads', () => {
    expect(place([node('small', 4, 64, { memUsedMiB: 0 })], { vcpu: 6, memMiB: GiB, storages: [] }, lab).node).toBeUndefined();
  });

  it('every disk needs a reachable storage', () => {
    const nodes = [node('a', 8, 64, { storages: ['local-lvm'] }), node('b', 8, 64, { storages: ['local-lvm', 'tank'] })];
    expect(place(nodes, { vcpu: 1, memMiB: GiB, storages: ['local-lvm'], moreStorages: [['tank']] }, lab).node?.name).toBe('b');
  });
});
