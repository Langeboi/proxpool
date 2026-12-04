import { Agent } from 'undici';
import WebSocket from 'ws';

export interface ClusterConn {
  apiUrl: string;      // https://host:8006
  tokenId: string;     // user@realm!tokenname
  tokenSecret: string; // uuid
  tlsInsecure: boolean;
}

export class ProxmoxError extends Error {
  constructor(public status: number, message: string, public errors?: unknown) {
    super(message);
  }
}

/**
 * Thin client for the Proxmox VE REST API (/api2/json), authenticated with an API token.
 * Docs: https://pve.proxmox.com/pve-docs/api-viewer/
 */
export class ProxmoxClient {
  private dispatcher?: Agent;
  constructor(private c: ClusterConn) {
    if (c.tlsInsecure) this.dispatcher = new Agent({ connect: { rejectUnauthorized: false } });
  }

  private get auth() {
    return `PVEAPIToken=${this.c.tokenId}=${this.c.tokenSecret}`;
  }

  async request<T = any>(method: string, path: string, params?: Record<string, unknown>): Promise<T> {
    const url = new URL(`/api2/json${path}`, this.c.apiUrl);
    let body: string | undefined;
    const clean = Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null);
    if (method === 'GET' || method === 'DELETE') clean.forEach(([k, v]) => url.searchParams.set(k, String(v)));
    else body = new URLSearchParams(clean.map(([k, v]) => [k, typeof v === 'boolean' ? (v ? '1' : '0') : String(v)])).toString();
    const res = await fetch(url, {
      method,
      headers: { Authorization: this.auth, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body,
      // @ts-expect-error undici dispatcher is supported by Node's fetch
      dispatcher: this.dispatcher,
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new ProxmoxError(res.status, `${method} ${path}: ${res.status} ${res.statusText}`, json?.errors);
    return json.data as T;
  }

  get = <T = any>(p: string, q?: Record<string, unknown>) => this.request<T>('GET', p, q);
  post = <T = any>(p: string, b?: Record<string, unknown>) => this.request<T>('POST', p, b);
  put = <T = any>(p: string, b?: Record<string, unknown>) => this.request<T>('PUT', p, b);
  del = <T = any>(p: string, q?: Record<string, unknown>) => this.request<T>('DELETE', p, q);

  /** Waits for a task (UPID) to finish; throws if it did not end with "OK". */
  async waitTask(node: string, upid: string, timeoutMs = 30 * 60_000, onLog?: (line: string) => void) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const s = await this.get<{ status: string; exitstatus?: string }>(`/nodes/${node}/tasks/${encodeURIComponent(upid)}/status`);
      if (s.status === 'stopped') {
        if (s.exitstatus !== 'OK') throw new Error(`task failed: ${s.exitstatus}`);
        return;
      }
      await new Promise(r => setTimeout(r, 2000));
    }
    onLog?.('timed out waiting for task');
    throw new Error(`task ${upid} timed out`);
  }

  // ---- convenience wrappers ----
  version = () => this.get<{ version: string; release: string }>('/version');
  resources = (type?: 'node' | 'vm' | 'storage' | 'sdn') => this.get<any[]>('/cluster/resources', { type });
  nodeStatus = (node: string) => this.get<any>(`/nodes/${node}/status`);
  clusterStatus = () => this.get<any[]>('/cluster/status');
  /** Lowest free VM id at or above `min`, so our VMs stay in their own range, away from existing guests. */
  nextVmid = async (min = 100, alsoTaken: number[] = []) => {
    const used = new Set([...alsoTaken, ...(await this.resources('vm')).map((v: any) => Number(v.vmid))]);
    let id = Math.max(100, min);
    while (used.has(id)) id++;
    // Proxmox confirms the id is free (it also knows ids reserved by running tasks).
    for (;; id++) {
      if (used.has(id)) continue;
      const ok = await this.get('/cluster/nextid', { vmid: id }).then(() => true, () => false);
      if (ok) return id;
    }
  };

  /** Asks Proxmox for a one-time VNC ticket. The ticket is also the VNC password noVNC must send. */
  vncTicket = (node: string, vmid: number, kind: 'qemu' | 'lxc' = 'qemu') =>
    this.post<{ port: string; ticket: string }>(`/nodes/${node}/${kind}/${vmid}/vncproxy`, { websocket: 1 });

  /** Opens the VNC websocket for a ticket. The socket speaks raw RFB for noVNC. */
  connectVnc(node: string, vmid: number, t: { port: string; ticket: string }, kind: 'qemu' | 'lxc' = 'qemu') {
    const url = new URL(`/api2/json/nodes/${node}/${kind}/${vmid}/vncwebsocket`, this.c.apiUrl);
    url.protocol = url.protocol.replace('http', 'ws');
    url.searchParams.set('port', t.port);
    url.searchParams.set('vncticket', t.ticket);
    return new WebSocket(url, ['binary'], {
      headers: { Authorization: this.auth },
      rejectUnauthorized: !this.c.tlsInsecure,
    });
  }
}
