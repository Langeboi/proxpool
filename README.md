# Proxpool

A control plane that turns a Proxmox VE cluster into one fluid pool of CPU, memory and storage,
with isolated tenants, per-tenant networks, shared global networks (such as a WAN), and
automatic VM placement and rebalancing.

- **Management console** (`/`): the day-to-day tool for network admins. Tenants, VMs, networks, consoles, activity.
- **Infrastructure admin** (`/infra/...`): add clusters, see nodes, maintenance mode and rebalancing, storage classes, ISO library, placement policy.

Proxmox stays the hypervisor. Proxpool drives it only through the REST API with an API token,
so nodes keep running if Proxpool is down.

## How placement works

When a VM is created, the scheduler (`apps/api/src/scheduler/placement.ts`) filters nodes that are
online, not in maintenance, reach the requested storage class, have **at least as many CPU threads
as the VM has vCPUs** (a 6 vCPU VM never lands on a 4-thread host), and have CPU and memory headroom
under the overcommit policy. It then scores them (spread or pack, anti-affinity groups, live load)
and reserves the resources in Postgres inside a lock, so two parallel creates never take the same slot.

The rebalancer (`rebalance.ts`) drains nodes in maintenance and relieves nodes over a memory threshold
with live migrations, a few at a time. Policy mode `approve` shows the plan in the Infrastructure admin;
`auto` applies it once a minute.

## Quick start (no hardware needed)

```bash
cp .env.example .env            # set ADMIN_PASSWORD and APP_SECRET
docker compose up -d db         # Postgres 17
npm install
npm run mock-pve -w @proxpool/api   # fake Proxmox API on :8006 (3 nodes, Ceph, a cloud template)
npm run dev:api                 # API on :8080 (runs migrations on start)
npm run dev:web                 # UI on http://localhost:5173
```

Sign in, open **Clusters and nodes**, add a cluster with API address `http://localhost:8006`,
any token id containing `!` and any secret. Then create a storage class, a tenant, a network and a VM.
The mock has no real VMs, so the console only works against real Proxmox.

## Connecting real Proxmox

1. Put all nodes in **one Proxmox cluster**. Live migration only works inside a cluster.
2. Shared storage (Ceph RBD or NFS) is strongly recommended: moves then copy only memory and pause the VM
   for well under a second. Local ZFS or LVM-thin works too, but every move copies the whole disk.
3. Install SDN support on every node (`apt install libpve-network-perl ifupdown2`, included in recent
   versions) and add `source /etc/network/interfaces.d/*` to `/etc/network/interfaces`.
   Proxpool creates a VXLAN zone `ppool` and one vnet per tenant network.
   Allow UDP 4789 between nodes and keep VM MTU at 1450 on VXLAN networks.
4. Create a user (e.g. `proxpool@pve`), give it the `PVEAdmin` role on `/`, and create an API token
   with privilege separation off. Add the cluster in the Infrastructure admin with that token.
5. Use a CPU model every node supports (default `x86-64-v2-AES`). `host` breaks live moves between CPU generations.
6. For cloud-init, import a cloud image (Ubuntu, Debian, Rocky...) on shared storage, add a cloud-init drive,
   and convert it to a template. It appears in the create wizard.

## Layout

```
apps/api   Fastify + Postgres. Scheduler, Proxmox client, job worker, inventory sync, console proxy
apps/web   React + Vite. Management console and Infrastructure admin, noVNC console
```

Every change runs as a job in a Postgres-backed queue (`jobs` table) so it is logged, visible under
Activity, and safe to run from several API instances.

## Tests

```bash
npm test     # scheduler, rebalancer and IPAM unit tests
```

## Status and known gaps

This is the MVP scaffold (phases 1 to 3 of the plan). Not built yet:
- More than one admin account and per-admin tenant scoping (one admin from `.env` for now)
- HA failover handling (Proxmox HA can be enabled per VM in Proxmox itself)
- Backups through Proxmox Backup Server, security groups, virtual routers and floating IPs
- Moves between separate clusters (Proxmox remote migration is still experimental)
- The SDN zone's VXLAN peer list is refreshed when a network is created; after adding a node,
  create or re-save a network (or run Sync) so the new node joins the overlay
- Tested against the bundled mock API, not yet against a real Proxmox cluster
