# Try ProxMAXX on one Proxmox node with Docker

This guide runs ProxMAXX in Docker on a small VM or LXC in your network and connects it to one
standalone Proxmox VE node (no cluster needed). Everything basic works on one node: creating VMs from
templates or ISOs, cloud-init, networks, the console, tenants and quotas. Moving VMs between nodes and
rebalancing have nothing to do with one node, so they stay idle until you add more nodes.

## What ProxMAXX does with what is already on the node

You can connect a node that already runs VMs, containers, bridges and SDN networks. ProxMAXX is built to
leave them alone:

| Already on the node | What ProxMAXX does |
|---|---|
| VMs and containers | Never stops, changes, moves or deletes them, and doesn't list them as its own. It counts the CPU and memory of the **running** ones as used capacity, so it won't overfill the node. The Nodes page shows them as "unmanaged". |
| VM ids | New VMs get ids from **10000** up (`VMID_START` in `.env`), so they don't mix with your 100, 101, ... ids. Proxmox confirms that each id is free. |
| Tags, notes, pools, firewall rules | Not touched. Each tenant gets its own Proxmox resource pool named `tenant-<name>`, which holds only ProxMAXX VMs. |
| Bridges (vmbr0, vmbr1, ...) | Never changed. A "bridge" network in ProxMAXX only attaches new VMs to a bridge you name. |
| SDN zones and vnets | Kept as they are. ProxMAXX adds its own VXLAN zone named `ppool`, and vnets named `p` + a short code, skipping any names and VXLAN ids that already exist. If a zone named `ppool` already exists and ProxMAXX didn't make it, ProxMAXX stops and tells you instead of changing it. |
| Unapplied SDN changes | Saving SDN in Proxmox applies every pending SDN change, not only ours. If you have unapplied SDN edits of your own, ProxMAXX refuses to create or delete networks until you apply or revert them in Datacenter > SDN. |
| Templates | Your templates show up as images that new VMs can be cloned from. Cloning never changes the template. |

ProxMAXX doesn't import existing VMs yet. They stay managed in the Proxmox UI as before.

## 1. Make a small machine for ProxMAXX

Any Linux VM or LXC that can reach the node on port 8006 works. A Debian 12 or Ubuntu 24.04 VM with
1 vCPU, 1 GiB RAM and 8 GiB disk is enough. On an LXC, enable **nesting** (Options > Features), which
Docker needs.

Install Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

## 2. Create an API token on the Proxmox node

Open a shell on the node (Proxmox UI > node > Shell) and run:

```bash
# A user only for ProxMAXX
pveum user add proxmaxx@pve --comment "ProxMAXX control plane"

# Most rights through the built-in PVEAdmin role, plus Sys.Modify for "download ISO from URL"
pveum role add ProxMAXXExtra --privs "Sys.Modify"
pveum acl modify / --users proxmaxx@pve --roles PVEAdmin,ProxMAXXExtra

# The token. --privsep 0 makes it use the user's rights above.
pveum user token add proxmaxx@pve control --privsep 0
```

The last command prints the token **secret** once. Copy it. The token id is `proxmaxx@pve!control`.

PVEAdmin can't change node settings, users or permissions, and can't reboot the node.

## 3. Optional: a cloud-init template to clone from

ProxMAXX creates VMs fastest from a cloud image template. If you don't have one, this makes an Ubuntu
24.04 template with id 9000 (change `local-lvm` if your VM storage has another name):

```bash
cd /var/lib/vz/template/iso
wget https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
qm create 9000 --name ubuntu-24.04-cloud --memory 2048 --cores 2 --net0 virtio,bridge=vmbr0 \
  --scsihw virtio-scsi-single --agent 1 --serial0 socket --vga serial0
qm set 9000 --scsi0 local-lvm:0,import-from=/var/lib/vz/template/iso/noble-server-cloudimg-amd64.img
qm set 9000 --ide2 local-lvm:cloudinit --boot order=scsi0
qm template 9000
```

You can also install from an ISO instead.

## 4. Install ProxMAXX

On the Docker machine:

```bash
git clone https://github.com/Langeboi/proxpool.git proxmaxx
cd proxmaxx
./install.sh
```

The first run writes `.env` with random secrets and prints the admin password. Keep it. Then it builds
and starts two containers: the app and Postgres. Open `http://<docker-machine-ip>:8080` and sign in as
`admin`.

To set your own values instead, copy `.env.docker.example` to `.env`, fill it in, and run
`docker compose up -d --build`.

## 5. Add the node

1. Go to **Infrastructure > Nodes** and choose **Add node or cluster**. For a cluster, one node's address is enough.
2. Fill in:
   - **Name**: anything, for example `homelab`
   - **API address**: `https://<node-ip>:8006`
   - **Token ID**: `proxmaxx@pve!control` (already filled in)
   - **Token secret**: the secret from step 2
   - **Accept the self-signed certificate**: leave on, unless the node has a trusted certificate
3. Save. ProxMAXX tests the connection first, then reads the node, its storages and templates within a few seconds.
4. Go to **Infrastructure > Storage policies** and create a policy pointing at your VM storage (for example `local-lvm`).
5. Create a tenant under **Infrastructure > Tenants**, then a network and a VM under **Compute**.

## Capacity in a lab

By default ProxMAXX counts a node as full by what it **actually uses** right now, not by the configured
size of its guests. Idle lab VMs leave room for more, so assigning 48 vCPU to an 8-thread node is fine.
A new guest still needs its full RAM free at that moment (plus the reserve, 4 GiB by default), and no node
takes new guests while its CPU is above 90%. You can switch to "configured size" with overcommit ratios
under **Infrastructure > Placement** when you run something that must never be squeezed.

## Containers, disks and images

- Pick a **container template** as the image (or use **Compute > Containers**) to create an LXC container.
  Get templates under **Compute > Images > Add image > Container template**.
- Add several **disks** (or mount points for containers). Each can sit on its own storage policy; under
  **Advanced** you pick the exact storage, bus, cache, discard, SSD emulation, IO thread and backup.
- Every part of the create dialog has an **Advanced** section: firmware (BIOS/UEFI), machine type and guest
  agent under Image; CPU type, sockets, CPU limit and ballooning under Flavor; model, MAC, rate limit, MTU
  and firewall per network interface; DNS and search domain under Access.

## Networks on one node

- **Tenant networks (VXLAN)** use Proxmox SDN. On one node they work as private networks between the VMs
  on that node. The node needs the line `source /etc/network/interfaces.d/*` at the end of
  `/etc/network/interfaces`, which Proxmox VE 8.1 and newer add on new installs.
- **WAN or LAN access**: create a network of kind **bridge** with your existing bridge (for example `vmbr0`)
  and give it to the tenants that need it. ProxMAXX hands out addresses from the range you set.

## Day to day

```bash
docker compose logs -f app        # logs
git pull && docker compose up -d --build   # update
docker compose down               # stop (data stays in the dbdata volume)
```

Back up the `dbdata` volume and your `.env`. `APP_SECRET` encrypts the stored API token, so the database
can't be used without it.

## Known limits while testing

- One admin account (from `.env`).
- Existing VMs aren't imported.
- Migration and rebalancing need a second node in the same Proxmox cluster.
