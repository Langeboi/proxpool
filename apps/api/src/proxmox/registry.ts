import { query } from '../db.js';
import { decrypt } from '../lib/crypto.js';
import { ProxmoxClient } from './client.js';

const cache = new Map<string, ProxmoxClient>();

/** Returns a client for a registered cluster (token decrypted on first use). */
export async function clientFor(clusterId: string): Promise<ProxmoxClient> {
  const hit = cache.get(clusterId);
  if (hit) return hit;
  const { rows } = await query('SELECT * FROM clusters WHERE id = $1', [clusterId]);
  if (!rows[0]) throw new Error(`unknown cluster ${clusterId}`);
  const c = rows[0];
  const client = new ProxmoxClient({ apiUrl: c.api_url, tokenId: c.token_id, tokenSecret: decrypt(c.token_secret), tlsInsecure: c.tls_insecure });
  cache.set(clusterId, client);
  return client;
}

export function forgetClient(clusterId: string) {
  cache.delete(clusterId);
}
