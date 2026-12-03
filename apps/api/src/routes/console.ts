import { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { query } from '../db.js';
import { clientFor } from '../proxmox/registry.js';

/**
 * Browser console. The panel asks for a session, then opens a websocket to us;
 * we open the matching VNC websocket to Proxmox and pipe bytes both ways.
 * Admins never talk to the Proxmox hosts directly.
 */
const sessions = new Map<string, { vmId: string; expires: number }>();

export async function consoleRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>('/vms/:id/console', async req => {
    const { rows: [v] } = await query('SELECT id FROM vms WHERE id = $1 AND vmid IS NOT NULL', [req.params.id]);
    if (!v) throw Object.assign(new Error('vm not provisioned yet'), { statusCode: 409 });
    const sessionId = randomUUID();
    sessions.set(sessionId, { vmId: v.id, expires: Date.now() + 60_000 });
    return { sessionId, wsPath: `/api/console/${sessionId}` };
  });

  app.get<{ Params: { sessionId: string } }>('/console/:sessionId', { websocket: true }, async (socket, req) => {
    const s = sessions.get(req.params.sessionId);
    sessions.delete(req.params.sessionId);
    if (!s || s.expires < Date.now()) return socket.close(4401, 'console session expired');
    const { rows: [v] } = await query('SELECT v.cluster_id, v.vmid, n.name AS node FROM vms v JOIN nodes n ON n.id = v.node_id WHERE v.id = $1', [s.vmId]);
    if (!v) return socket.close(4404, 'vm not found');
    const pve = await clientFor(v.cluster_id);
    let upstream: Awaited<ReturnType<typeof pve.openVnc>>;
    try {
      upstream = await pve.openVnc(v.node, v.vmid);
    } catch (e: any) {
      return socket.close(4502, String(e.message).slice(0, 100));
    }
    const { ws, password } = upstream;
    const pending: Buffer[] = [];
    // The first text frame tells the browser which VNC password (the one-time ticket) to use.
    socket.send(JSON.stringify({ type: 'auth', password }));
    socket.on('message', (d: Buffer) => (ws.readyState === ws.OPEN ? ws.send(d) : pending.push(d)));
    ws.on('open', () => pending.splice(0).forEach(d => ws.send(d)));
    ws.on('message', (d: Buffer) => socket.send(d, { binary: true }));
    ws.on('close', () => socket.close());
    ws.on('error', () => socket.close(4502, 'upstream error'));
    socket.on('close', () => ws.close());
  });
}
