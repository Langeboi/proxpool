import { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { query } from '../db.js';
import { clientFor } from '../proxmox/registry.js';

/**
 * Browser console. The panel asks for a session (we fetch a one-time VNC ticket from
 * Proxmox and hand its password to the panel), then opens a websocket to us; we open
 * the matching VNC websocket to Proxmox and pipe bytes both ways.
 * Admins never talk to the Proxmox hosts directly.
 */
interface Session { clusterId: string; node: string; vmid: number; kind: 'qemu' | 'lxc'; port: string; ticket: string; expires: number }
const sessions = new Map<string, Session>();

export async function consoleRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>('/vms/:id/console', async req => {
    const { rows: [v] } = await query(
      'SELECT v.cluster_id, v.vmid, v.kind, n.name AS node FROM vms v JOIN nodes n ON n.id = v.node_id WHERE v.id = $1 AND v.vmid IS NOT NULL', [req.params.id]);
    if (!v) throw Object.assign(new Error('vm not provisioned yet'), { statusCode: 409 });
    const pve = await clientFor(v.cluster_id);
    const t = await pve.vncTicket(v.node, v.vmid, v.kind);
    const sessionId = randomUUID();
    sessions.set(sessionId, { clusterId: v.cluster_id, node: v.node, vmid: v.vmid, kind: v.kind, ...t, expires: Date.now() + 30_000 });
    return { sessionId, wsPath: `/api/console/${sessionId}`, password: t.ticket };
  });

  app.get<{ Params: { sessionId: string } }>('/console/:sessionId', { websocket: true }, async (socket, req) => {
    const s = sessions.get(req.params.sessionId);
    sessions.delete(req.params.sessionId);
    if (!s || s.expires < Date.now()) return socket.close(4401, 'console session expired');
    const pve = await clientFor(s.clusterId);
    const ws = pve.connectVnc(s.node, s.vmid, s, s.kind);
    const pending: Buffer[] = [];
    socket.on('message', (d: Buffer) => (ws.readyState === ws.OPEN ? ws.send(d) : pending.push(d)));
    ws.on('open', () => pending.splice(0).forEach(d => ws.send(d)));
    ws.on('message', (d: Buffer) => socket.send(d, { binary: true }));
    ws.on('close', () => socket.close());
    ws.on('error', () => socket.close(4502, 'upstream error'));
    socket.on('close', () => ws.close());
  });
}
