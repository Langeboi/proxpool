# ProxMAXX

ProxMAXX (repo name: proxpool) is a control plane that turns a Proxmox VE cluster into one fluid pool of CPU, memory and storage,
with isolated tenants, per-tenant networks, shared global networks (such as a WAN), and
automatic VM placement and rebalancing.

The UI is a light console with a slim icon rail and a collapsible section sidebar:

- **Dashboard** (`/`): CPU, memory and IP usage, storage per policy, VM status and top VMs.
- **Compute** (`/compute/...`): the day-to-day tool for network admins. Virtual machines (with details,
  console, migrate, resize), images and ISOs, volumes, networks with subnets/DHCP/DNS/allocation pools, SSH keys.
  The tenant switcher in the header scopes every page to one tenant or all of them.
- **Infrastructure** (`/infra/...`): tenants and quotas, nodes and maintenance, storage policies,
  placement and rebalancing, activity log.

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

## Install with Docker (real Proxmox)

`./install.sh` starts ProxMAXX and Postgres with Docker Compose on port 8080. See
[docs/docker-single-node.md](docs/docker-single-node.md) for the full guide: API token, adding a single
node, and what happens to VMs and networks that already exist on it.

## Quick start (no hardware needed)

```bash
cp .env.example .env            # set ADMIN_PASSWORD and APP_SECRET
docker compose -f docker-compose.dev.yml up -d   # Postgres 17 for development
npm install
npm run mock-pve -w @proxpool/api   # fake Proxmox API on :8006 (3 nodes, Ceph, a cloud template)
npm run dev:api                 # API on :8080 (runs migrations on start)
npm run dev:web                 # UI on http://localhost:5173
```

For a populated demo, run `npm run seed -w @proxpool/api` once the API is up. It adds the mock cluster,
two storage policies, a shared Internet_WAN network, three tenants with LANs, an SSH key and 11 VMs.

To do it by hand instead: sign in, open **Infrastructure > Nodes**, add a cluster with API address
`http://localhost:8006`, any token id containing `!` and any secret. Then create a storage policy,
a tenant, a network and a VM.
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
- Backups through Proxmox Backup Server, security groups, virtual routers, VPN, load balancers and floating IPs
  (the UI has no pages for these yet)
- Moves between separate clusters (Proxmox remote migration is still experimental)
- The SDN zone's VXLAN peer list is refreshed when a network is created; after adding a node,
  create or re-save a network (or run Sync) so the new node joins the overlay
- Tested against the bundled mock API, not yet against a real Proxmox cluster
