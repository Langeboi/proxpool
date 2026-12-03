import { query } from '../db.js';

export type JobKind = 'vm.create' | 'vm.power' | 'vm.migrate' | 'vm.delete' | 'vm.update' | 'network.create' | 'network.delete' | 'tenant.create';

export interface Job {
  id: number;
  kind: JobKind;
  payload: any;
  attempts: number;
  vm_id: string | null;
  tenant_id: string | null;
}

export async function enqueue(kind: JobKind, payload: object, refs: { vmId?: string; tenantId?: string } = {}) {
  const { rows } = await query<{ id: number }>(
    'INSERT INTO jobs (kind, payload, vm_id, tenant_id) VALUES ($1,$2,$3,$4) RETURNING id',
    [kind, payload, refs.vmId ?? null, refs.tenantId ?? null],
  );
  return rows[0].id;
}

export type Handler = (job: Job, log: (line: string) => Promise<void>) => Promise<void>;

/**
 * Postgres-backed worker: claims one queued job at a time with SKIP LOCKED,
 * so several API instances can run workers safely.
 */
export function startWorker(handlers: Record<JobKind, Handler>, opts = { concurrency: 2, maxAttempts: 3 }) {
  let stopped = false;
  const loop = async () => {
    while (!stopped) {
      const { rows } = await query<Job>(
        `UPDATE jobs SET status = 'running', started_at = now(), attempts = attempts + 1
          WHERE id = (SELECT id FROM jobs WHERE status = 'queued' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
          RETURNING id, kind, payload, attempts, vm_id, tenant_id`,
      ).catch(() => ({ rows: [] as Job[] }));
      const job = rows[0];
      if (!job) {
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      const log = async (line: string) => {
        await query('UPDATE jobs SET log = array_append(log, $2) WHERE id = $1', [job.id, `${new Date().toISOString()} ${line}`]);
      };
      try {
        await handlers[job.kind](job, log);
        await query(`UPDATE jobs SET status = 'done', finished_at = now() WHERE id = $1`, [job.id]);
      } catch (e: any) {
        await log(`error: ${e.message}`);
        const retry = job.attempts < opts.maxAttempts && e.retryable !== false;
        await query(`UPDATE jobs SET status = $2, error = $3, finished_at = CASE WHEN $2 = 'failed' THEN now() END WHERE id = $1`,
          [job.id, retry ? 'queued' : 'failed', e.message]);
        if (!retry && job.vm_id) await query(`UPDATE vms SET state = 'error' WHERE id = $1`, [job.vm_id]);
      }
    }
  };
  for (let i = 0; i < opts.concurrency; i++) loop();
  return () => { stopped = true; };
}

/** Marks an error as permanent (no retry). */
export function permanent(message: string) {
  return Object.assign(new Error(message), { retryable: false });
}
